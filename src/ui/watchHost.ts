// M14 wiring A (main): the Apple Watch link inside the app. One place keeps the link state (revs,
// clock pairs, handled ids), the session's heart-rate buffer and the watch settings, so app.ts
// only calls in at a few points:
// - `sessionChanged(s)` after every session change → a snapshot to the watch (throttled ~1/s,
//   at once on a phase or position change); `null` when no workout runs (idle, today's day name).
// - watch taps → `watchEventToSession` → the same reducer events the phone's buttons send
//   (Next arm goes through the app's own Next arm path, so the switch is spoken).
// - heart rate → the in-memory buffer (phone clock), the per-set summary at Set done
//   (`saveLog`), late samples attached to saved sets, the Rest line (`restStrip`).
// Nothing here makes a network request; heart rate never leaves this phone (no coach, no dev log).
import type { HrSample, SetLog, WatchMessage, WatchSettings } from '../core/types';
import type { SessionEvent, SessionState } from '../core/session';
import type { Unit } from '../core/units';
import {
  attachLate,
  mergeSamples,
  restHrView,
  sessionAvgBpm,
  withSetHr,
  type SetHr,
} from '../core/watch/heartRate';
import {
  clockOffset,
  createWatchLink,
  noteWatchHello,
  sendWatchSnapshot,
  toPhoneTime,
  watchEventToSession,
  watchPositionKey,
  type WatchLink as ProtocolLink,
} from '../core/watch/protocol';
import { restElapsedMs } from '../core/session';
import type { GymDb } from '../data/db';
import {
  WATCH_SETTINGS_DEFAULT,
  attachSetHr,
  getWatchSettings,
  setWatchSettings,
} from '../data/wristEars';
import type { Watch, WatchStatus } from '../native/watch';
import type { HrLine, WatchLink as ChipLink } from './watch/hrLine';

/** Snapshots go out at most this often while nothing but the clock changes. */
export const WATCH_SNAPSHOT_MS = 1000;

export type WatchHostDeps = {
  db: GymDb;
  now: () => number;
  unit: () => Unit;
  exerciseName: (id: string) => string;
  /** Today's day name for the idle screen ("Start on your iPhone" + the day). */
  dayName: () => string | undefined;
  /** The running workout, or null (Today, Practice, Summary left). */
  session: () => SessionState | null;
  /** A watch tap, as the phone's own button would dispatch it. */
  dispatch: (e: SessionEvent) => void;
  /** The phone's Next arm handler (records the side, speaks the switch, resets the count). */
  nextSide: () => void;
  /** Re-render after a status / settings / heart-rate change that is on screen. */
  onChange: () => void;
  /** "Say it": the back-down line through the voice queue. */
  speak: (text: string) => void;
  /** The watch bridge (native only); null on the web. */
  loadWatch: () => Promise<Watch | null>;
  logError: (err: unknown) => void;
};

export type WatchHost = {
  start(): Promise<void>;
  sessionChanged(s: SessionState | null): void;
  /** The set as saved at Set done: its heart-rate summary added when there is one. */
  saveLog<L extends SetLog>(log: L): L;
  /** Rest screen + camera rest panel inputs; fires the back-down line once per rest. */
  restStrip(s: SessionState): { hrLine: HrLine | null; watch: ChipLink | null };
  /** Summary: the session's average heart rate (late samples included). */
  summaryAvg(logs: readonly SetLog[]): number | undefined;
  settings(): WatchSettings;
  setSettings(next: WatchSettings): Promise<void>;
  status(): WatchStatus;
  healthAccess(): 'notAsked' | 'granted' | 'denied' | undefined;
  /** The bridge, for Self-check (null on the web). */
  bridge(): Watch | null;
};

const setKey = (
  l: Pick<SetLog, 'sessionId' | 'exerciseId' | 'setIndex' | 'startedAt' | 'warmup'>,
) => `${l.sessionId}|${l.exerciseId}|${l.setIndex}|${l.startedAt}|${l.warmup ? 'w' : ''}`;

export function createWatchHost(d: WatchHostDeps): WatchHost {
  let watch: Watch | null = null;
  let status: WatchStatus = 'noWatch';
  let settings: WatchSettings = { ...WATCH_SETTINGS_DEFAULT };
  let healthAccess: 'notAsked' | 'granted' | 'denied' | undefined;
  let link: ProtocolLink = createWatchLink(d.now());
  let buffer: readonly HrSample[] = [];
  let bufferSession: string | null = null;
  /** Heart rate per saved set (Set done + late samples), for the Summary average. */
  const hrBySet = new Map<string, SetHr>();
  let fired = false;
  let firedKey = '';
  /** The back-down line shown for the rest at `readyKey`, sent to the watch with that rest. */
  let readyKey = '';
  let readyText = '';
  let lastKey = '';
  let lastSentAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const linked = () => watch !== null && (status === 'reachable' || status === 'notReachable');

  function send(s: SessionState | null): void {
    if (!watch || !linked()) return;
    const now = d.now();
    const dayName = s ? undefined : d.dayName();
    const avgBpm = s && s.phase === 'summary' ? summaryAvg(s.logs) : undefined;
    const readyLine =
      s && s.phase === 'rest' && readyKey === `${s.sessionId}:${s.logs.length}` ? readyText : '';
    const ctx = {
      unit: d.unit(),
      exerciseName: d.exerciseName,
      settings,
      ...(dayName !== undefined ? { dayName } : {}),
      ...(avgBpm !== undefined ? { avgBpm } : {}),
      ...(readyLine ? { readyLine } : {}),
    };
    const r = sendWatchSnapshot(link, s, ctx, now);
    link = r.link;
    lastSentAt = now;
    lastKey = `${watchPositionKey(s)}|${s?.paused ? 'p' : ''}`;
    void watch.sendSnapshot(r.snapshot).catch(d.logError);
  }

  function sessionChanged(s: SessionState | null): void {
    if (s && s.sessionId !== bufferSession) {
      bufferSession = s.sessionId;
      buffer = [];
      hrBySet.clear(); // per-set summaries of the last session only
      fired = false;
      firedKey = '';
    }
    if (!s && bufferSession !== null) {
      bufferSession = null;
      buffer = [];
    }
    if (!watch || !linked()) return;
    const key = `${watchPositionKey(s)}|${s?.paused ? 'p' : ''}`;
    if (timer) clearTimeout(timer);
    timer = undefined;
    const wait = WATCH_SNAPSHOT_MS - (d.now() - lastSentAt);
    if (key !== lastKey || wait <= 0) {
      send(s);
      return;
    }
    timer = setTimeout(() => {
      timer = undefined;
      send(d.session());
    }, wait);
  }

  function onHr(samples: readonly HrSample[]): void {
    const s = d.session();
    if (!s) return; // heart rate is kept only while a workout runs
    const now = d.now();
    const offset = clockOffset(link.clock);
    const mapped = samples.map((x) => ({ t: toPhoneTime(x.t, offset, now), bpm: x.bpm }));
    const merged = mergeSamples(buffer, mapped);
    if (merged === buffer) return;
    buffer = merged;
    if (settings.hrInApp) {
      const logs = s.logs.map((l) => {
        const hr = hrBySet.get(setKey(l));
        return hr ? { ...l, hr } : l;
      });
      for (const { log, hr } of attachLate(logs, buffer)) {
        hrBySet.set(setKey(log), hr);
        void attachSetHr(d.db, log, hr).catch(d.logError);
      }
    }
    if (s.phase === 'rest') d.onChange();
  }

  function onMessage(m: WatchMessage): void {
    switch (m.kind) {
      case 'event': {
        const r = watchEventToSession(m.event, d.session(), link, { now: d.now() });
        link = r.link;
        if (r.event) {
          if (r.event.type === 'NEXT_SIDE') d.nextSide();
          else d.dispatch(r.event);
        }
        if (r.ackId) void watch?.ack([r.ackId]).catch(d.logError);
        return;
      }
      case 'hr':
        onHr(m.samples);
        return;
      case 'hello':
        link = noteWatchHello(link, m, d.now());
        if (m.healthAccess) healthAccess = m.healthAccess;
        send(d.session()); // a watch that just woke gets the current state at once
        d.onChange();
        return;
      case 'ack':
        return;
    }
  }

  function summaryAvg(logs: readonly SetLog[]): number | undefined {
    return sessionAvgBpm(
      logs.map((l) => {
        const hr = hrBySet.get(setKey(l)) ?? l.hr;
        return hr ? { hr } : {};
      }),
    );
  }

  return {
    async start() {
      try {
        settings = await getWatchSettings(d.db);
      } catch (err) {
        d.logError(err);
      }
      watch = await d.loadWatch().catch(() => null);
      if (!watch) return;
      watch.onMessage(onMessage);
      watch.onStatus((st) => {
        const was = status;
        status = st;
        if (st !== was) {
          if (linked()) send(d.session());
          d.onChange();
        }
      });
      status = await watch.status().catch((): WatchStatus => 'noWatch');
      if (linked()) send(d.session());
    },
    sessionChanged,
    saveLog(log) {
      const saved = withSetHr(log, buffer, settings);
      if (saved.hr) hrBySet.set(setKey(saved), saved.hr);
      return saved;
    },
    restStrip(s) {
      const chip: ChipLink | null = !watch
        ? null
        : status === 'reachable'
          ? 'connected'
          : status === 'notReachable'
            ? 'offline'
            : null;
      if (!watch || !linked()) return { hrLine: null, watch: chip };
      const key = `${s.sessionId}:${s.logs.length}`;
      if (key !== firedKey) {
        firedKey = key;
        fired = false;
      }
      const last = s.logs.at(-1);
      const v = restHrView({
        settings,
        samples: buffer,
        now: d.now(),
        rest: {
          elapsedMs: restElapsedMs(s, d.now()),
          targetSec: s.restTargetSec,
          paused: s.paused,
        },
        ...(last ? { lastSet: last } : {}),
        logs: s.logs,
        fired,
      });
      if (v.fire) {
        fired = true;
        if (v.say) d.speak(v.say);
        if (v.recovery) {
          readyKey = key;
          readyText = v.recovery;
          send(s); // the watch shows the same line on its Rest screen
        }
      }
      const line: HrLine = {
        ...(v.bpm !== undefined ? { bpm: v.bpm } : {}),
        ...(v.recovery ? { recovery: v.recovery } : {}),
      };
      return { hrLine: v.bpm !== undefined || v.recovery ? line : null, watch: chip };
    },
    summaryAvg,
    settings: () => settings,
    async setSettings(next) {
      settings = { ...next };
      await setWatchSettings(d.db, settings);
      send(d.session()); // Save to Health and the switches reach the watch in the next snapshot
    },
    status: () => status,
    healthAccess: () => healthAccess,
    bridge: () => watch,
  };
}
