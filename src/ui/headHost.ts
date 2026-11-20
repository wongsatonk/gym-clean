// M14 wiring B (main): AirPods head motion inside a workout. One HeadSet per running set of an
// exercise with a head rule (and the AirPods switch on): frames → still / neck hints spoken
// between reps (through the camera view's hint input when the camera is open, so both share one
// cooldown; else the voice queue), head-counted reps → SET_COUNTED (the camera wins when it is on),
// and the set's head numbers saved with it. Never in Practice (no session), nothing stored but
// the per-set numbers, no network.
import type { HeadFrame, HeadMotionSettings, SetLog } from '../core/types';
import type { SessionState } from '../core/session';
import { currentPlanned } from '../core/session';
import { headRuleFor, repCounterFor } from '../core/exercises/headRules';
import {
  createHeadSet,
  type HeadHintResult,
  type HeadSay,
  type HeadSet,
  type HeadStep,
  type HeadSummary,
} from '../core/headmotion/hints';
import type { GymDb } from '../data/db';
import {
  HEAD_MOTION_SETTINGS_DEFAULT,
  getHeadMotionSettings,
  headUses,
  setHeadMotionSettings,
} from '../data/wristEars';
import type { HeadMotion } from '../native/headMotion';

export type HeadHostDeps = {
  db: GymDb;
  now: () => number;
  /** The bridge (native only); null on the web. */
  loadHeadMotion: () => Promise<HeadMotion | null>;
  /** True while the camera view counts this set. */
  cameraOn: () => boolean;
  /** The camera view's hint input (25a), or null when no camera view is open. */
  cameraHint: (text: string, kind: HeadSay['kind'], onSpoken: () => void) => HeadHintResult | null;
  /** Head-counted reps (SET_COUNTED). */
  count: (reps: number, partials: number) => void;
  /** The count word for a head-counted rep (camera off). `queue`: after the word before it (late reps). */
  speakCount: (reps: number, queue?: boolean) => void;
  /** A hint on the voice queue (kind 'hint'). */
  speakHint: (text: string) => void;
  logError: (err: unknown) => void;
};

export type HeadHost = {
  start(): Promise<void>;
  /** After every session change: a set starts / ends. */
  sessionChanged(prev: SessionState | null, s: SessionState | null): void;
  /** Just before Set done: reps still held after an AirPods hole (null when none). */
  flushCount(): { reps: number; partials: number } | null;
  /** The camera counted a rep (its count word has just started). */
  cameraRep(): void;
  /** The camera opened or closed mid-set. */
  cameraChanged(): void;
  /** The set as saved at Set done: its head numbers added when the set had them. */
  saveLog<L extends SetLog>(log: L): L;
  settings(): HeadMotionSettings;
  setSettings(next: HeadMotionSettings): Promise<void>;
  bridge(): HeadMotion | null;
};

const running = (s: SessionState | null): s is SessionState =>
  s !== null && s.phase === 'exercise' && !s.paused;

export function createHeadHost(d: HeadHostDeps): HeadHost {
  let motion: HeadMotion | null = null;
  let settings: HeadMotionSettings = { ...HEAD_MOTION_SETTINGS_DEFAULT };
  let set: { head: HeadSet; exerciseId: string; neck: boolean; reps: number } | null = null;
  let pending: { exerciseId: string; head: HeadSummary } | null = null;

  function deliver(step: HeadStep): void {
    const cur = set;
    if (!cur || !step.say) return;
    const say = step.say;
    const r =
      d.cameraHint(say.text, say.kind, () => cur.head.hintSpoken(say.kind, d.now())) ?? 'none';
    const v = cur.head.hintResult(r, d.now());
    if (v) d.speakHint(v.text);
  }

  function onFrame(f: HeadFrame): void {
    const cur = set;
    if (!cur) return;
    const step = cur.head.push(f);
    if (step.count) {
      const { reps, partials, newReps } = step.count;
      d.count(reps, partials);
      // After an AirPods hole several late reps can land at once: speak each count word.
      const first = reps - newReps + 1;
      for (let n = first; n <= reps; n++) {
        if (!d.cameraOn()) d.speakCount(n, n > first);
        firstRep(cur);
      }
    }
    deliver(step);
  }

  /** Push-ups and bent-over rows: the reference is taken in position, at the first counted rep. */
  function firstRep(cur: NonNullable<typeof set>): void {
    cur.reps += 1;
    if (cur.reps === 1 && cur.neck) cur.head.rebase();
  }

  function startSet(s: SessionState): void {
    const id = currentPlanned(s).exerciseId;
    const rule = headRuleFor(id);
    const use = headUses(settings);
    if (!motion || !rule || !(use.still || use.neck || use.count)) return;
    set = {
      head: createHeadSet({
        rule,
        use,
        counter: repCounterFor(id, { cameraOn: d.cameraOn(), headCount: use.count }),
        now: d.now(),
      }),
      exerciseId: id,
      neck: Boolean(rule.neck),
      reps: 0,
    };
    // Only with Motion access already granted: the prompt belongs after the why page (Settings →
    // AirPods), never mid-set. A 'headMotion' row restored from another phone's backup can say
    // on while this phone was never asked.
    const m = motion;
    const mine = set;
    void m
      .authorization()
      .then((a) => (a === 'granted' && set === mine ? m.start() : undefined))
      .catch(d.logError);
  }

  /**
   * Set done: reps the counter still held (an AirPods hole in the last rep) are counted before
   * the set is saved. Ends the head set early; endSet's own end() is then a no-op.
   */
  function flushCount(): { reps: number; partials: number } | null {
    const cur = set;
    if (!cur) return null;
    const c = cur.head.end(d.now()).count;
    return c ? { reps: c.reps, partials: c.partials } : null;
  }

  function endSet(): void {
    const cur = set;
    if (!cur) return;
    set = null;
    cur.head.end(d.now());
    const head = cur.head.summary();
    pending = head ? { exerciseId: cur.exerciseId, head } : null;
    void motion?.stop().catch(d.logError);
  }

  return {
    async start() {
      try {
        settings = await getHeadMotionSettings(d.db);
      } catch (err) {
        d.logError(err);
      }
      motion = await d.loadHeadMotion().catch(() => null);
      motion?.onFrame(onFrame);
    },
    flushCount,

    sessionChanged(prev, s) {
      const was = running(prev);
      const is = running(s);
      const sameSet =
        was &&
        is &&
        prev.sessionId === s.sessionId &&
        prev.exIndex === s.exIndex &&
        prev.setIndex === s.setIndex &&
        prev.logs.length === s.logs.length;
      if (was && !sameSet) endSet();
      if (is && !sameSet) startSet(s);
    },
    cameraRep() {
      const cur = set;
      if (!cur) return;
      firstRep(cur);
      deliver(cur.head.onRep(d.now()));
    },
    cameraChanged() {
      const cur = set;
      if (!cur) return;
      cur.head.setCounter(
        repCounterFor(cur.exerciseId, {
          cameraOn: d.cameraOn(),
          headCount: headUses(settings).count,
        }),
      );
    },
    saveLog(log) {
      const p = pending;
      if (!p || p.exerciseId !== log.exerciseId) return log;
      pending = null;
      return { ...log, head: p.head };
    },
    settings: () => settings,
    async setSettings(next) {
      settings = { ...next };
      await setHeadMotionSettings(d.db, settings);
    },
    bridge: () => motion,
  };
}
