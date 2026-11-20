// M14 task 5 (SPEC M14 goal 1, data model): the phone side of the Apple Watch protocol. Pure.
//
// The session reducer stays the only source of truth. The phone sends `WatchSnapshot`s built
// from its `SessionState`; the watch sends `WatchEvent`s that map onto existing reducer events
// (no new reducer event):
//   SET_DONE → SET_DONE · START_SET → START_SET · EXTEND_REST → EXTEND_REST (+30 s) ·
//   PAUSE → PAUSE · RESUME → RESUME · SKIP_EXERCISE → SKIP_EXERCISE · NEXT_SIDE → NEXT_SIDE.
//
// Snapshot: `current` is the state's set (running in "exercise", upcoming in "rest"); `next` is
// the one-step lookahead after `current`'s primary action (Set done, or Next arm/leg on the first
// side of a one-sided set), so the watch can go on while the phone is out of reach. Both come
// from running the reducer itself, so they can't drift from what the phone will do.
//
// Events: each is applied once (dedupe by id) and only while the session is still where the
// watch saw it: the "position" (session, phase, exercise, logged-set count, side) of the
// snapshot `basedOnRev` must equal the current one. A watch event that is applied moves its rev's
// position along with it, so an offline queue (Set done, Start now, Set done … all based on the
// last rev the watch got) replays in order, while anything the phone did meanwhile makes the
// rest of the queue stale (dropped; the next snapshot wins). Every handled id is acked.
//
// Times: the tap time is on the watch clock; `clockOffset` (from `hello` pairs) maps it to the
// phone clock, then it is clamped like the M5c backdates: never after the arrival, never before
// the snapshot it was based on was sent, never before the set / rest it acts on began.
import { oneSidedLimb, ONE_SIDED_COPY } from '../exercises/oneSided';
import {
  currentPlanned,
  currentWarmup,
  next,
  restElapsedMs,
  summarize,
  type SessionEvent,
  type SessionState,
} from '../session';
import type {
  PlannedExercise,
  WatchEvent,
  WatchEventType,
  WatchSetView,
  WatchSettings,
  WatchSnapshot,
} from '../types';
import { formatWeight, type Unit } from '../units';

/** The watch's "+30 s" (same as the phone's Rest button). */
export const WATCH_EXTEND_REST_SEC = 30;

/** How many hello pairs the clock offset looks at (the newest). */
const CLOCK_PAIRS = 8;
/** Memory bounds on the link: handled event ids and sent revs. */
const SEEN_CAP = 1000;
const SENT_CAP = 1000;

export type WatchSnapshotContext = {
  unit: Unit;
  /** Display name of an exercise id (the catalog's `exerciseName`). */
  exerciseName: (exerciseId: string) => string;
  /** settings 'watch'; `sayRecovery` stays on the phone (the watch never speaks). */
  settings: WatchSettings;
  /** Idle only: today's day name ("Start on your iPhone" + the day). */
  dayName?: string;
  /** Summary: the session's average heart rate when the caller has a better one than the sets'. */
  avgBpm?: number;
  /** Rest only: the "back down" line the phone showed for this rest (the watch shows it as is). */
  readyLine?: string;
};

const WATCH_EVENT_TYPES: readonly WatchEventType[] = [
  'SET_DONE',
  'START_SET',
  'EXTEND_REST',
  'PAUSE',
  'RESUME',
  'SKIP_EXERCISE',
  'NEXT_SIDE',
];

// ---------- snapshot ----------

function repsText(min: number, max: number): string {
  if (min === max) return `${max} ${max === 1 ? 'rep' : 'reps'}`;
  return `${min}–${max} reps`;
}

/** The state's set (running or upcoming) as the watch shows it; null on Summary. */
function setView(s: SessionState, ctx: WatchSnapshotContext): WatchSetView | null {
  if (s.phase === 'summary' || !s.day.exercises[s.exIndex]) return null;
  const p: PlannedExercise = currentPlanned(s);
  const warm = currentWarmup(s);
  const view: WatchSetView = {
    name: ctx.exerciseName(p.exerciseId),
    setNo: warm ? warm.index + 1 : s.setIndex + 1,
    setCount: warm ? warm.of : p.sets,
    ...(warm ? { warmup: true as const } : {}),
    repsText: warm ? repsText(warm.reps, warm.reps) : repsText(p.targetReps[0], p.targetReps[1]),
    weightText: `${formatWeight(s.weightKg, ctx.unit)} ${ctx.unit}`,
  };
  const limb = oneSidedLimb(p.exerciseId);
  if (limb && s.side !== undefined) {
    view.side = {
      now: s.side,
      label: ONE_SIDED_COPY[limb].sideLabel[s.side],
      nextButton: ONE_SIDED_COPY[limb].nextButton,
      first: s.doneSide === undefined,
    };
  }
  return view;
}

/** First side of a one-sided set: its primary action is Next arm/leg, not Set done. */
const onFirstSide = (s: SessionState) =>
  s.phase === 'exercise' && s.side !== undefined && s.doneSide === undefined;

/**
 * The set after `s`'s current one, reached by its primary action, with the rest before it
 * (0 between the sides of a one-sided set); null when the day ends there.
 */
function lookahead(
  s: SessionState,
  ctx: WatchSnapshotContext,
  now: number,
): (WatchSetView & { restSec: number }) | null {
  if (s.phase === 'summary') return null;
  let sim: SessionState = s.paused ? { ...s, paused: false } : s;
  if (sim.phase === 'rest') sim = next(sim, { type: 'START_SET', now });
  if (onFirstSide(sim)) {
    const view = setView(next(sim, { type: 'NEXT_SIDE', now }), ctx);
    return view ? { ...view, restSec: 0 } : null;
  }
  const after = next(sim, { type: 'SET_DONE', now });
  if (after.phase === 'summary') return null;
  const view = setView(after, ctx);
  return view ? { ...view, restSec: after.restTargetSec } : null;
}

/** Average heart rate of the logged sets, weighted by their sample counts; undefined without any. */
function setsAvgBpm(s: SessionState): number | undefined {
  let sum = 0;
  let n = 0;
  for (const l of s.logs) {
    if (!l.hr || !(l.hr.samples > 0) || !Number.isFinite(l.hr.avgBpm)) continue;
    sum += l.hr.avgBpm * l.hr.samples;
    n += l.hr.samples;
  }
  return n > 0 ? Math.round(sum / n) : undefined;
}

/**
 * What the watch shows for `state` (null = no session: idle), sent as revision `rev` at phone
 * time `now`. Texts are made here in the user's unit; the rest end is on the phone clock (the
 * watch maps it with `sentAt`). While paused the countdown is frozen: `endsAt − sentAt` is the
 * time left.
 */
export function watchSnapshot(
  state: SessionState | null,
  ctx: WatchSnapshotContext,
  rev: number,
  now: number,
): WatchSnapshot {
  const settings = {
    hrInApp: ctx.settings.hrInApp,
    recoveryHint: ctx.settings.recoveryHint,
    saveToHealth: ctx.settings.saveToHealth,
  };
  if (!state) {
    return {
      v: 1,
      rev,
      sentAt: now,
      sessionId: null,
      phase: 'idle',
      paused: false,
      ...(ctx.dayName !== undefined ? { dayName: ctx.dayName } : {}),
      settings,
    };
  }
  const base = {
    v: 1 as const,
    rev,
    sentAt: now,
    sessionId: state.sessionId,
    paused: state.paused,
    dayName: state.day.name,
    settings,
  };
  if (state.phase === 'summary') {
    const sum = summarize(state);
    const avgBpm = ctx.avgBpm ?? setsAvgBpm(state);
    return {
      ...base,
      phase: 'summary',
      summary: {
        sets: sum.setsDone,
        minutes: Math.max(1, Math.round(sum.durationSec / 60)),
        ...(avgBpm !== undefined ? { avgBpm } : {}),
      },
    };
  }
  const current = setView(state, ctx);
  const ahead = lookahead(state, ctx, now);
  const rest =
    state.phase === 'rest'
      ? {
          endsAt: now + state.restTargetSec * 1000 - restElapsedMs(state, now),
          targetSec: state.restTargetSec,
          ...(ctx.readyLine ? { readyLine: ctx.readyLine } : {}),
        }
      : null;
  return {
    ...base,
    phase: state.phase,
    ...(current ? { current } : {}),
    ...(rest ? { rest } : {}),
    ...(ahead ? { next: ahead } : {}),
  };
}

/**
 * Where the session is, as far as a watch tap cares: session, phase, exercise, logged-set count
 * and side. Not changed by +30 s, pause, rep edits or live counts.
 */
export function watchPositionKey(state: SessionState | null): string {
  if (!state) return 'idle';
  if (state.phase === 'summary') return `${state.sessionId}|summary`;
  const p = state.day.exercises[state.exIndex];
  return [
    state.sessionId,
    state.phase,
    p?.exerciseId ?? '-',
    state.logs.length,
    state.side ?? '-',
  ].join('|');
}

// ---------- link (phone-side memory of the conversation) ----------

/** A snapshot the phone sent: its rev, the position it showed, and when. */
export type WatchSentRev = { readonly rev: number; readonly key: string; readonly sentAt: number };

/** A `hello` from the watch: its clock, and the phone time it arrived. */
export type WatchClockPair = { readonly watchNow: number; readonly phoneAt: number };

/**
 * The phone's memory of the watch link (in memory; a reload starts a new one). `rev` is the
 * last rev sent; revs start at the creation time, so a reload never reuses an old rev.
 */
export type WatchLink = {
  readonly rev: number;
  readonly sent: readonly WatchSentRev[];
  /** Event ids already handled (applied or dropped), oldest first. */
  readonly seen: readonly string[];
  readonly clock: readonly WatchClockPair[];
};

export function createWatchLink(now: number): WatchLink {
  return { rev: Math.floor(now) - 1, sent: [], seen: [], clock: [] };
}

const capped = <T>(list: readonly T[], cap: number): readonly T[] =>
  list.length > cap ? list.slice(list.length - cap) : list;

/** Build the next snapshot of `state` and remember what it showed. */
export function sendWatchSnapshot(
  link: WatchLink,
  state: SessionState | null,
  ctx: WatchSnapshotContext,
  now: number,
): { link: WatchLink; snapshot: WatchSnapshot } {
  const rev = link.rev + 1;
  const snapshot = watchSnapshot(state, ctx, rev, now);
  const entry: WatchSentRev = { rev, key: watchPositionKey(state), sentAt: now };
  return {
    link: { ...link, rev, sent: capped([...link.sent, entry], SENT_CAP) },
    snapshot,
  };
}

/** Remember a `hello` (watch clock `watchNow`, arrived at phone time `phoneAt`) for the offset. */
export function noteWatchHello(
  link: WatchLink,
  hello: { watchNow: number },
  phoneAt: number,
): WatchLink {
  if (!Number.isFinite(hello.watchNow) || !Number.isFinite(phoneAt)) return link;
  return {
    ...link,
    clock: capped([...link.clock, { watchNow: hello.watchNow, phoneAt }], CLOCK_PAIRS),
  };
}

// ---------- clock ----------

/**
 * Phone clock − watch clock, from `hello` pairs: the smallest gap of the newest 8 (the one with
 * the least delivery delay). Null without any pair.
 */
export function clockOffset(pairs: readonly WatchClockPair[]): number | null {
  let best: number | null = null;
  for (const p of pairs.slice(-CLOCK_PAIRS)) {
    const gap = p.phoneAt - p.watchNow;
    if (Number.isFinite(gap) && (best === null || gap < best)) best = gap;
  }
  return best;
}

/** A watch-clock time on the phone clock; never later than `now`; `now` without an offset. */
export function toPhoneTime(watchT: number, offsetMs: number | null, now: number): number {
  if (offsetMs === null || !Number.isFinite(watchT)) return now;
  return Math.min(watchT + offsetMs, now);
}

/** The earliest time a tap can act on `s`: when its set or its (running) rest began. */
function floorOf(s: SessionState): number {
  if (s.phase === 'exercise') return Math.max(s.setStartedAt, s.doneSide?.at ?? -Infinity);
  if (s.phase === 'rest') {
    if (s.restRunningSince !== null) return s.restRunningSince;
    // Paused rest: the pause came after the rest time already run.
    const restStart = s.logs.at(-1)?.endedAt ?? s.startedAt;
    return restStart + s.restAccumMs;
  }
  return s.startedAt;
}

// ---------- events ----------

/** Phone time + an offset override (else the link's `hello` pairs decide). */
export type WatchClock = { now: number; offsetMs?: number | null };

export type WatchEventOutcome =
  /** Turned into `event`; dispatch it. */
  | 'applied'
  /** This id was handled before. */
  | 'duplicate'
  /** Based on a rev the phone doesn't know, or the session moved on since. */
  | 'stale'
  /** The reducer would do nothing (wrong phase, paused, Set done on a first side, …). */
  | 'ignored'
  /** No session running. */
  | 'noSession'
  /** Not a watch event. */
  | 'invalid';

export type WatchEventResult = {
  /** The reducer event to dispatch, null unless `outcome` is 'applied'. */
  event: SessionEvent | null;
  outcome: WatchEventOutcome;
  link: WatchLink;
  /** The id to ack to the watch (every handled event, so its queue empties); null without an id. */
  ackId: string | null;
};

function isWatchEventType(t: unknown): t is WatchEventType {
  return typeof t === 'string' && (WATCH_EVENT_TYPES as readonly string[]).includes(t);
}

function toSessionEvent(type: WatchEventType, now: number): SessionEvent {
  switch (type) {
    case 'EXTEND_REST':
      return { type: 'EXTEND_REST', sec: WATCH_EXTEND_REST_SEC, now };
    case 'SET_DONE':
    case 'START_SET':
    case 'PAUSE':
    case 'RESUME':
    case 'SKIP_EXERCISE':
    case 'NEXT_SIDE':
      return { type, now };
  }
}

const markSeen = (link: WatchLink, id: string): WatchLink => ({
  ...link,
  seen: capped([...link.seen, id], SEEN_CAP),
});

/**
 * One watch event against the current session `state`: the reducer event to dispatch (or null
 * and why) and the updated link. Pure: the caller dispatches `event` through the same path as
 * the phone's own button (for NEXT_SIDE that is the phone's Next arm handler, so the switch is
 * spoken and the live count resets as usual) and acks `ackId`.
 */
export function watchEventToSession(
  raw: unknown,
  state: SessionState | null,
  link: WatchLink,
  clock: WatchClock,
): WatchEventResult {
  const ev = raw as Partial<WatchEvent> | null;
  const id = ev && typeof ev.id === 'string' && ev.id.length > 0 ? ev.id : null;
  const drop = (outcome: WatchEventOutcome, l: WatchLink): WatchEventResult => ({
    event: null,
    outcome,
    link: l,
    ackId: id,
  });
  if (
    id === null ||
    !isWatchEventType(ev?.type) ||
    typeof ev.basedOnRev !== 'number' ||
    !Number.isFinite(ev.basedOnRev) ||
    typeof ev.watchT !== 'number' ||
    !Number.isFinite(ev.watchT)
  ) {
    return drop('invalid', link);
  }
  if (link.seen.includes(id)) return drop('duplicate', link);
  const seen = markSeen(link, id);
  if (!state) return drop('noSession', seen);

  let sentIdx = link.sent.length - 1;
  while (sentIdx >= 0 && link.sent[sentIdx]?.rev !== ev.basedOnRev) sentIdx--;
  const based = sentIdx >= 0 ? link.sent[sentIdx] : undefined;
  if (!based || based.key !== watchPositionKey(state)) return drop('stale', seen);

  // Same rule as the phone: the first side of a one-sided set ends with Next arm, not Set done.
  if (ev.type === 'SET_DONE' && onFirstSide(state)) {
    return drop('ignored', seen);
  }

  const offset = clock.offsetMs === undefined ? clockOffset(link.clock) : clock.offsetMs;
  const mapped = toPhoneTime(ev.watchT, offset, clock.now);
  const now = Math.min(clock.now, Math.max(mapped, based.sentAt, floorOf(state)));
  const event = toSessionEvent(ev.type, now);
  const after = next(state, event);
  if (after === state) return drop('ignored', seen);

  // The watch moved along with this tap: its later taps on the same rev act on `after`.
  const sent = seen.sent.map((r, i) =>
    i === sentIdx ? { ...r, key: watchPositionKey(after) } : r,
  );
  return { event, outcome: 'applied', link: { ...seen, sent }, ackId: id };
}

export type WatchReplayResult = {
  /** Reducer events to dispatch, in order. */
  events: SessionEvent[];
  /** Per event, in the order handled. */
  outcomes: { id: string | null; outcome: WatchEventOutcome }[];
  /** Ids to ack. */
  ack: string[];
  link: WatchLink;
  /** `state` after `events` (the caller's dispatch lands on the same position). */
  state: SessionState | null;
};

/**
 * A batch of watch events (an offline queue arriving after a reconnect), handled in tap order
 * (`watchT`, stable), each against the state the earlier ones led to.
 */
export function replayWatchEvents(
  events: readonly unknown[],
  state: SessionState | null,
  link: WatchLink,
  clock: WatchClock,
): WatchReplayResult {
  const tapT = (e: unknown) => {
    const t = (e as Partial<WatchEvent> | null)?.watchT;
    return typeof t === 'number' && Number.isFinite(t) ? t : Infinity;
  };
  const ordered = events
    .map((e, i) => ({ e, i }))
    .sort((a, b) => tapT(a.e) - tapT(b.e) || a.i - b.i)
    .map((x) => x.e);
  const out: WatchReplayResult = { events: [], outcomes: [], ack: [], link, state };
  for (const e of ordered) {
    const r = watchEventToSession(e, out.state, out.link, clock);
    out.link = r.link;
    out.outcomes.push({ id: r.ackId, outcome: r.outcome });
    if (r.ackId !== null) out.ack.push(r.ackId);
    if (r.event && out.state) {
      out.events.push(r.event);
      out.state = next(out.state, r.event);
    }
  }
  return out;
}
