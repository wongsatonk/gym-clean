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
//
// Holes and gaps (`vertical` only; pitch is read straight from the attitude): the speed can't be
// integrated across missing frames, and a wrong speed would skew the height for seconds (the
// leak), costing the reps after it too. So after a hole (attitude.ts HOLE_MIN_MS) or a gap the
// samples are held until the head has been quiet for `anchorMs` (the top or the bottom of a rep).
// That fixes the speed the held samples started from, and they are replayed with it, events and
// all (a little late). The target is the speed the signal itself read at the last quiet moment
// of the same kind (top or bottom), not 0: the leak pulls a still head's speed off 0 (by about
// −(height above the trough) / leak at the top), and the thresholds are tuned on that signal, so
// a 0 at a top would inflate the next climb. Over a hole the height is bridged with the mean of
// the speeds either side, so a hole in a top hold keeps its rep; a gap restarts the climb.
// No quiet moment in time (another hole first, reps without a pause for `anchorWithinMs`, or the
// set ends: `flush`): the held samples are integrated across the hole after all, the acceleration
// taken as a straight line over it (after a gap, from speed 0). Nothing held is ever dropped.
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
  /** After a hole or a gap: quiet (|a| below `stillAcc`) this long (ms) anchors the speed to the last quiet reading of the same kind (top or bottom). */
  anchorMs: number;
  /** No quiet moment this long (ms) after a hole or a gap: integrate across the hole instead (bridged) and replay. */
  anchorWithinMs: number;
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
  anchorMs: 150,
  anchorWithinMs: 3000,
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
  /** The set is over: replay any samples still held after a hole (their events, late). */
  flush(): HeadCountEvent[];
  readonly reps: number;
  readonly partials: number;
};

/** The vertical signal's state (restored to integrate across a hole after all). */
type SignalState = {
  smooth: number;
  v: number;
  moving: boolean;
  height: number;
  quiet: { t: number; a: number }[];
};

/** Samples held after a hole or a gap until a quiet moment fixes the speed. */
type Held = {
  /** The first one is the sample after the hole / gap. */
  samples: HeadSample[];
  /** The state just before a hole; null after a gap (the speed there is unknown: 0). */
  before: SignalState | null;
  /** Sign of the last clear acceleration while held (see `sign`). */
  lastSign: number;
};

export function createHeadCounter(rule: HeadCountRule): HeadCounter {
  const vertical = rule.signal === 'vertical';
  let reps = 0;
  let partials = 0;
  let segment: number | null = null;

  // Signal state.
  let smooth = 0;
  let v = 0;
  let moving = false;
  let height = 0;
  let quiet: { t: number; a: number }[] = [];
  let held: Held | null = null;
  /**
   * Sign of the last clear acceleration (|a| ≥ 2 · stillAcc): + = slowing the way down (or
   * starting up), so a quiet moment after it is a bottom; − = a top. `quietSpeed`: the speed the
   * signal last read at a quiet moment of each kind. The leak pulls the speed of a still head off
   * 0 (about −(height above the trough) / leak at the top), so that, not 0, is what an anchored
   * speed must match, or the next climb reads too big or too small.
   */
  let sign = 0;
  const quietSpeed = new Map<number, number>();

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

  /** Turning points start again from here (the climb in progress is dropped). */
  function restartTurns(h: number, t: number): void {
    up = true;
    startLo = lo = hi = h;
    startLoT = loT = hiT = t;
    pending = null;
  }

  function reset(s: HeadSample): void {
    segment = s.segment;
    smooth = vertical ? s.up : s.pitch;
    v = 0;
    moving = false;
    height = vertical ? 0 : smooth;
    quiet = [];
    held = null;
    restartTurns(height, s.t);
  }

  const emaK = (dtMs: number) => 1 - Math.exp(-dtMs / rule.emaMs);
  const leak = (dtMs: number) => Math.exp(-dtMs / rule.leakMs);

  /** Adds |smooth| at `t` to the quiet window (kept as long as the longest check needs). */
  function noteQuiet(t: number): void {
    quiet.push({ t, a: Math.abs(smooth) });
    const keep = Math.max(rule.stillMs, rule.anchorMs);
    while (quiet.length > 1 && (quiet[1]?.t ?? Infinity) <= t - keep) quiet.shift();
  }

  /** |a| below stillAcc over the last `ms` (needs a sample at least that old). */
  function quietFor(t: number, ms: number): boolean {
    let i = quiet.length - 1;
    while (i > 0 && (quiet[i]?.t ?? -Infinity) > t - ms) i--;
    if (t - (quiet[i]?.t ?? Infinity) < ms) return false;
    return quiet.slice(i).every((q) => q.a < rule.stillAcc);
  }

  /** Speed gained over a step: the end value, or a trapezoid across a hole inside held samples. */
  const gain = (prev: number, next: number, x: HeadSample) =>
    (x.hole ? (prev + next) / 2 : next) * (x.dtMs / 1000);

  function signal(s: HeadSample): number {
    if (!vertical) {
      smooth += emaK(s.dtMs) * (s.pitch - smooth);
      return smooth;
    }
    const prevSmooth = smooth;
    const prevV = v;
    smooth += emaK(s.dtMs) * (s.up - smooth);
    v = (v + gain(prevSmooth, smooth, s)) * leak(s.dtMs);
    noteQuiet(s.t);
    if (quietFor(s.t, rule.stillMs)) v = 0;
    if (Math.abs(smooth) >= 2 * rule.stillAcc) sign = Math.sign(smooth);
    if (sign !== 0 && quietFor(s.t, rule.anchorMs)) quietSpeed.set(sign, v);
    moving = moving ? Math.abs(v) >= rule.moveOff : Math.abs(v) >= rule.moveOn;
    if (moving) height += gain(prevV, v, s) * 100;
    return height;
  }

  /** Hold samples from `s` (after a hole, or a gap with `before` null) until a quiet moment. */
  function hold(s: HeadSample, before: SignalState | null): void {
    held = { samples: [s], before, lastSign: 0 };
    smooth = s.up;
    quiet = [];
    noteQuiet(s.t);
  }

  function pushHeld(h: Held, s: HeadSample): HeadCountEvent[] {
    h.samples.push(s);
    smooth += emaK(s.dtMs) * (s.up - smooth);
    if (Math.abs(smooth) >= 2 * rule.stillAcc) h.lastSign = Math.sign(smooth);
    noteQuiet(s.t);
    if (quietFor(s.t, rule.anchorMs)) return anchored(h);
    if (s.t - (h.samples[0]?.t ?? s.t) >= rule.anchorWithinMs) return bridged(h);
    return [];
  }

  /**
   * The head is quiet now: solve the speed v0 the held samples started from so the last one
   * reads what the signal read at the last quiet moment of this kind (0 if none yet). Speed at
   * sample n is v0 · K_n + w_n (K: the leak since the first; w: what the samples add from 0).
   * Over a hole the height is bridged with the mean of the speeds either side.
   */
  function anchored(h: Held): HeadCountEvent[] {
    held = null;
    const [first, ...rest] = h.samples;
    if (!first) return [];
    let sm = first.up;
    let w = 0;
    let k = 1;
    for (const x of rest) {
      const prev = sm;
      sm += emaK(x.dtMs) * (x.up - sm);
      w = (w + gain(prev, sm, x)) * leak(x.dtMs);
      k *= leak(x.dtMs);
    }
    const v0 = ((quietSpeed.get(h.lastSign) ?? 0) - w) / k;
    if (h.before) height = h.before.height + ((h.before.v + v0) / 2) * (first.dtMs / 1000) * 100;
    smooth = first.up;
    v = v0;
    moving = Math.abs(v) >= rule.moveOn;
    quiet = [];
    noteQuiet(first.t);
    return rest.flatMap((x) => turns(x, signal(x)));
  }

  /**
   * No quiet moment in time (another hole, reps without a pause, the end of the set): integrate
   * across the hole after all, the acceleration taken as a straight line over it (a gap: from
   * speed 0), and replay the held samples.
   */
  function bridged(h: Held): HeadCountEvent[] {
    held = null;
    const [first, ...rest] = h.samples;
    if (!first) return [];
    if (h.before) {
      ({ smooth, v, moving, height } = h.before);
      quiet = [...h.before.quiet];
      return h.samples.flatMap((x) => turns(x, signal(x)));
    }
    smooth = first.up;
    v = 0;
    moving = false;
    quiet = [];
    noteQuiet(first.t);
    return rest.flatMap((x) => turns(x, signal(x)));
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

  /** Turning points on the height `h` at sample `s`. */
  function turns(s: HeadSample, h: number): HeadCountEvent[] {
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
  }

  return {
    push(s) {
      if (s.segment !== segment || s.dtMs <= 0) {
        const first = segment === null;
        if (!vertical || first) {
          // The set's first segment starts still (and pitch takes the new reference as is).
          reset(s);
          return [];
        }
        // A gap: the head may be moving and the climb restarts. Held samples go first.
        const out = held ? bridged(held) : [];
        segment = s.segment;
        restartTurns(height, s.t);
        hold(s, null);
        return out;
      }
      if (vertical && s.hole) {
        // Another hole before a quiet moment: what is held is bridged first, then held again.
        const out = held ? bridged(held) : [];
        hold(s, { smooth, v, moving, height, quiet: [...quiet] });
        return out;
      }
      if (held) return pushHeld(held, s);
      return turns(s, signal(s));
    },
    flush() {
      return held ? bridged(held) : [];
    },
    get reps() {
      return reps;
    },
    get partials() {
      return partials;
    },
  };
}

/** Batch form over raw frames (fixtures, tests): attitude tracker + counter, flushed at the end. */
export function countHeadReps(
  frames: readonly HeadFrame[],
  rule: HeadCountRule,
): { events: HeadCountEvent[]; reps: number; partials: number } {
  const tracker = createAttitudeTracker();
  const counter = createHeadCounter(rule);
  const events = frames.flatMap((f) => tracker.push(f).flatMap((s) => counter.push(s)));
  events.push(...counter.flush());
  return { events, reps: counter.reps, partials: counter.partials };
}
