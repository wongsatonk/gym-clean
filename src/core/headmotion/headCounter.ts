// Head-counted reps (SPEC M14 goal 6, PROGRESS M14 task 9): calf raises and shrugs, which the
// camera can't see well, counted from the AirPods. Pure and streaming: HeadSamples
// (attitude.ts) in, rep / partial events out. Follows SPEC §3's ideas on a height signal:
//
//  - `vertical`: upward acceleration (m/s², bias removed by the set reference) is smoothed with an
//    EMA whose factor comes from each frame's dt (time constant `emaMs`), integrated to a
//    velocity with a leak (`leakMs`; the reference window's bias estimate is off by ~0.01 m/s²,
//    which alone would drift the speed ~1 cm/s every second), set to 0 after a real hold (|a|
//    below `stillAcc` for `stillMs`; strict on purpose: a steady slow raise also has near-zero
//    acceleration for a while), and integrated again to a height (cm) only while the head moves
//    (|v| above `moveOn` until below `moveOff`), so the height doesn't wander between reps.
//  - `pitch`: the EMA-smoothed relative pitch (deg) is the height.
//
// Turning points with hysteresis (partialRise / 2) on that height: a climb from a trough to a
// peak is decided once the head is back down `returnFrac` of it (of a full rep's `fullRise` when
// it climbed more): a rep if it climbed `fullRise`, else a partial (never counted). A full climb
// that turns up again before that is a partial; a smaller dip on the way up is merged into the
// climb. Both legs must take `minLegMs`. A gap (new segment) drops the climb in progress.
// Thresholds are data (src/core/exercises/headRules.ts); tuned on synthetic clips only so far.
import type { HeadFrame, HeadRule } from '../types';
import { createAttitudeTracker, type HeadSample } from './attitude';

export type HeadCountTuning = {
  /** EMA time constant for the signal (ms; the factor is 1 − e^(−dt/τ), from frame t). */
  emaMs: number;
  /** Velocity leak time constant (ms): bounds drift when the head never stops. */
  leakMs: number;
  /** Still for this long (ms) with |a| below `stillAcc` → velocity is 0. */
  stillMs: number;
  /** m/s². */
  stillAcc: number;
  /** Speed (m/s) at which a movement starts / ends for the height integral. */
  moveOn: number;
  moveOff: number;
  /** A full rep climbs at least this much (cm for `vertical`, degrees for `pitch`). */
  fullRise: number;
  /** Smaller climbs are ignored; between this and fullRise = a partial. */
  partialRise: number;
  /** A climb is decided once back down this share of it (of fullRise, if it climbed more). */
  returnFrac: number;
  /** Minimum time (ms) of the way up and of the way down. */
  minLegMs: number;
};

/** HeadRule['count'] with its thresholds (SPEC M14 data model: "thresholds as in §3"). */
export type HeadCountRule = NonNullable<HeadRule['count']> & HeadCountTuning;

/** Shared signal settings; a rule spreads these and sets fullRise / partialRise. */
export const HEAD_COUNT_DEFAULTS = {
  emaMs: 100,
  leakMs: 2000,
  stillMs: 400,
  stillAcc: 0.05,
  moveOn: 0.02,
  moveOff: 0.005,
  returnFrac: 0.6,
  minLegMs: 200,
} as const satisfies Partial<HeadCountTuning>;

export type HeadCountEvent =
  | {
      type: 'rep';
      t: number;
      /** 1-based, like HeadEvent. */
      index: number;
      /** How far the head rose (cm or deg). */
      rise: number;
      upMs: number;
      downMs: number;
    }
  | { type: 'partial'; t: number; rise: number };

export type HeadCounter = {
  push(sample: HeadSample): HeadCountEvent[];
  readonly reps: number;
  readonly partials: number;
};

export function createHeadCounter(rule: HeadCountRule): HeadCounter {
  let reps = 0;
  let partials = 0;
  let segment: number | null = null;

  // Signal state.
  let smooth = 0;
  let v = 0;
  let moving = false;
  let height = 0;
  let quiet: { t: number; a: number }[] = [];

  // Turning points with hysteresis `turn`: climbing (`up`) toward a peak, or coming down.
  const turn = rule.partialRise / 2;
  let up = true;
  /** The trough the current climb started from. */
  let startLo = 0;
  let startLoT = 0;
  let hi = 0;
  let hiT = 0;
  /** Lowest point since the last peak. */
  let lo = 0;
  let loT = 0;
  /** The climb from startLo to the last peak, until its rep / partial is decided. */
  let pending: { climb: number; upMs: number; peakT: number } | null = null;

  function reset(s: HeadSample): void {
    segment = s.segment;
    smooth = rule.signal === 'pitch' ? s.pitch : s.up;
    v = 0;
    moving = false;
    height = rule.signal === 'pitch' ? smooth : 0;
    quiet = [];
    up = true;
    startLo = lo = hi = height;
    startLoT = loT = hiT = s.t;
    pending = null;
  }

  function signal(s: HeadSample): number {
    const dt = s.dtMs / 1000;
    const k = 1 - Math.exp(-s.dtMs / rule.emaMs);
    if (rule.signal === 'pitch') {
      smooth += k * (s.pitch - smooth);
      return smooth;
    }
    smooth += k * (s.up - smooth);
    v = (v + smooth * dt) * Math.exp(-s.dtMs / rule.leakMs);
    quiet.push({ t: s.t, a: Math.abs(smooth) });
    while (quiet.length > 1 && (quiet[1]?.t ?? Infinity) <= s.t - rule.stillMs) quiet.shift();
    const head = quiet[0];
    if (head && s.t - head.t >= rule.stillMs && quiet.every((q) => q.a < rule.stillAcc)) v = 0;
    moving = moving ? Math.abs(v) >= rule.moveOff : Math.abs(v) >= rule.moveOn;
    if (moving) height += v * dt * 100;
    return height;
  }

  /** The pending climb is back down far enough: a rep (full climb) or a partial. */
  function decide(t: number): HeadCountEvent[] {
    const p = pending;
    pending = null;
    if (!p) return [];
    const downMs = t - p.peakT;
    if (p.climb < rule.partialRise || p.upMs < rule.minLegMs || downMs < rule.minLegMs) return [];
    if (p.climb >= rule.fullRise) {
      reps++;
      return [{ type: 'rep', t, index: reps, rise: p.climb, upMs: p.upMs, downMs }];
    }
    partials++;
    return [{ type: 'partial', t, rise: p.climb }];
  }

  return {
    push(s) {
      if (s.segment !== segment || s.dtMs <= 0) {
        reset(s);
        return [];
      }
      const h = signal(s);
      const out: HeadCountEvent[] = [];
      if (up) {
        if (h >= hi) {
          hi = h;
          hiT = s.t;
        } else if (hi - h >= turn) {
          // A peak: the climb waits for its way down.
          pending = { climb: hi - startLo, upMs: hiT - startLoT, peakT: hiT };
          up = false;
          lo = h;
          loT = s.t;
        }
        return out;
      }
      if (h <= lo) {
        lo = h;
        loT = s.t;
      }
      // Decided once back down returnFrac of the climb (of a full rep, if it climbed more: the
      // measured height drifts a little over a set, so a big climb never needs a matching drop).
      if (pending && hi - h >= rule.returnFrac * Math.min(pending.climb, rule.fullRise)) {
        out.push(...decide(s.t));
      }
      if (h - lo >= turn) {
        // Climbing again. Still undecided: a full climb that didn't come back down is a partial;
        // a smaller one was only a dip on the way up, so the climb goes on from the earlier trough.
        if (pending && pending.climb >= rule.fullRise) {
          partials++;
          out.push({ type: 'partial', t: s.t, rise: pending.climb });
          pending = null;
        }
        if (pending) {
          startLo = Math.min(startLo, lo);
        } else {
          startLo = lo;
          startLoT = loT;
        }
        pending = null;
        up = true;
        hi = h;
        hiT = s.t;
      }
      return out;
    },
    get reps() {
      return reps;
    },
    get partials() {
      return partials;
    },
  };
}

/** Batch form over raw frames (fixtures, tests): attitude tracker + counter. */
export function countHeadReps(
  frames: readonly HeadFrame[],
  rule: HeadCountRule,
): { events: HeadCountEvent[]; reps: number; partials: number } {
  const tracker = createAttitudeTracker();
  const counter = createHeadCounter(rule);
  const events = frames.flatMap((f) => tracker.push(f).flatMap((s) => counter.push(s)));
  return { events, reps: counter.reps, partials: counter.partials };
}
