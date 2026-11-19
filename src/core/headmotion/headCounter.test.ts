import { describe, expect, it } from 'vitest';
import type { HeadFrame } from '../types';
import { createAttitudeTracker } from './attitude';
import {
  HEAD_COUNT_DEFAULTS,
  countHeadReps,
  createHeadCounter,
  type HeadCountEvent,
  type HeadCountRule,
} from './headCounter';
import { framesFrom, loadClips, must, pulse, type Clip } from './clips.testutil';

const CALF: HeadCountRule = {
  ...HEAD_COUNT_DEFAULTS,
  signal: 'vertical',
  status: 'learning',
  fullRise: 3.5,
  partialRise: 1.2,
};

/** `n` raises of `heightM`, starting after 2 s still: rise, hold, fall, rest (seconds). */
function raises(
  n: number,
  heightM: number,
  o: { rise?: number; top?: number; fall?: number; bottom?: number; halfAt?: number[] } = {},
) {
  const rise = o.rise ?? 0.7;
  const top = o.top ?? 0.4;
  const fall = o.fall ?? 0.8;
  const bottom = o.bottom ?? 0.4;
  const period = rise + top + fall + bottom;
  return {
    seconds: 2 + n * period + 1.5,
    up: (s: number) => {
      let h = 0;
      for (let i = 0; i < n; i++) {
        const k = o.halfAt?.includes(i) ? 0.4 : 1;
        h += k * heightM * pulse(s, 2 + i * period, rise, top, fall);
      }
      return h;
    },
    /** End of each rep's way down (ms). */
    ends: Array.from({ length: n }, (_, i) => (2 + i * period + rise + top + fall) * 1000),
  };
}

const reps = (ev: HeadCountEvent[]) => ev.filter((e) => e.type === 'rep');

describe('head rep counter (vertical signal)', () => {
  it('counts each full raise once, numbered, at most a leg after it ends', () => {
    const m = raises(6, 0.07);
    const r = countHeadReps(framesFrom({ up: m.up }, { rateHz: 25, seconds: m.seconds }), CALF);
    expect(r.reps).toBe(6);
    expect(r.partials).toBe(0);
    const got = reps(r.events);
    expect(got.map((e) => e.index)).toEqual([1, 2, 3, 4, 5, 6]);
    got.forEach((e, i) => {
      expect(e.t).toBeLessThanOrEqual(must(m.ends[i]) + 100);
      expect(e.t).toBeGreaterThan(must(m.ends[i]) - 800);
    });
  });

  it('gives the same count at 12, 25, 60 Hz and on an epoch-like clock', () => {
    const m = raises(5, 0.07);
    for (const rateHz of [12, 25, 60]) {
      const frames = framesFrom({ up: m.up }, { rateHz, seconds: m.seconds, startMs: 1.7e12 });
      expect(countHeadReps(frames, CALF).reps, `${rateHz} Hz`).toBe(5);
    }
  });

  it('reports half raises as partials, never as reps', () => {
    const m = raises(8, 0.07, { halfAt: [2, 5] });
    const r = countHeadReps(framesFrom({ up: m.up }, { rateHz: 25, seconds: m.seconds }), CALF);
    expect(r.reps).toBe(6);
    expect(r.partials).toBe(2);
    expect(r.events.map((e) => e.type)).toEqual([
      'rep',
      'rep',
      'partial',
      'rep',
      'rep',
      'partial',
      'rep',
      'rep',
    ]);
  });

  it('counts raises with no pause at the top or bottom', () => {
    const m = raises(6, 0.07, { top: 0, bottom: 0 });
    const r = countHeadReps(framesFrom({ up: m.up }, { rateHz: 25, seconds: m.seconds }), CALF);
    expect(r.reps).toBe(6);
  });

  it('counts slow raises (1.5 s up, 1.5 s down): steady speed is not read as still', () => {
    const m = raises(5, 0.07, { rise: 1.5, fall: 1.5, top: 0.3 });
    const r = countHeadReps(framesFrom({ up: m.up }, { rateHz: 25, seconds: m.seconds }), CALF);
    expect(r.reps).toBe(5);
    expect(r.partials).toBe(0);
  });

  it('a pause halfway up does not split the rep', () => {
    const up = (s: number) =>
      [0, 1, 2].reduce(
        (h, i) =>
          h +
          0.035 * pulse(s, 2 + 4 * i, 0.5, 0.6 + 0.5 + 0.4, 0.8) +
          0.035 * pulse(s, 2 + 4 * i + 0.5 + 0.6, 0.5, 0.4, 0.8),
        0,
      );
    const r = countHeadReps(framesFrom({ up }, { rateHz: 25, seconds: 15 }), CALF);
    expect(r.reps).toBe(3);
    expect(r.partials).toBe(0);
  });

  it('ignores a jerk faster than the minimum leg time', () => {
    const m = raises(3, 0.05, { rise: 0.06, top: 0, fall: 0.06, bottom: 1 });
    const frames = framesFrom({ up: m.up }, { rateHz: 100, seconds: m.seconds });
    // Without the leg-time check these read as partials (2 cm after smoothing).
    expect(countHeadReps(frames, { ...CALF, minLegMs: 0 }).partials).toBe(3);
    expect(countHeadReps(frames, CALF).events).toEqual([]);
  });

  it('does not build reps from a small accelerometer bias while still', () => {
    const frames = framesFrom({}, { rateHz: 25, seconds: 30 }).map((f): HeadFrame =>
      f.t < 1000 ? f : { ...f, acc: [0, 0, -0.006] },
    );
    expect(countHeadReps(frames, CALF).events).toEqual([]);
  });

  it('never makes a rep out of a gap (up before, down after)', () => {
    // One raise whose top hold is cut by a 1.5 s dropout.
    const m = raises(1, 0.07, { top: 2 });
    const frames = framesFrom(
      { up: m.up },
      { rateHz: 25, seconds: m.seconds, skip: (s) => s > 2.9 && s < 4.4 },
    );
    expect(countHeadReps(frames, CALF).reps).toBe(0);
  });

  it('keeps counting after a hole even when the head never pauses for long', () => {
    // 6 raises with no pause at the top or bottom, a 300 ms hole in the 2nd, then a rest and 4
    // raises with pauses. Nothing quiet for seconds after the hole: no wrong reps, and counting
    // is back by the rest.
    const a = raises(6, 0.07, { top: 0, bottom: 0 });
    const b = raises(4, 0.07);
    const restS = a.seconds + 1;
    const up = (s: number) => a.up(s) + b.up(s - restS);
    const frames = framesFrom(
      { up },
      { rateHz: 50, seconds: restS + b.seconds, skip: (s) => s >= 3.5 && s < 3.8 },
    );
    const r = countHeadReps(frames, CALF);
    expect(r.reps).toBeLessThanOrEqual(10);
    expect(r.reps).toBeGreaterThanOrEqual(9);
    const after = reps(r.events).filter((e) => e.t > restS * 1000);
    expect(after.length).toBe(4);
  });

  it('stays at zero on curl clips (the body bobs a few millimetres)', () => {
    for (const clip of loadClips().filter((c) => c.folder === 'curl')) {
      expect(countHeadReps(clip.frames, CALF).events, clip.rel).toEqual([]);
    }
  });
});

describe('head rep counter (pitch signal)', () => {
  const NOD: HeadCountRule = {
    ...HEAD_COUNT_DEFAULTS,
    signal: 'pitch',
    status: 'learning',
    fullRise: 12,
    partialRise: 5,
  };

  it('counts nods past fullRise degrees; small nods are partials', () => {
    const big = (s: number) =>
      [0, 1, 2].reduce((p, i) => p + 20 * pulse(s, 2 + 2 * i, 0.5, 0.3, 0.6), 0);
    const small = (s: number) => 8 * pulse(s, 8, 0.5, 0.3, 0.6);
    const frames = framesFrom({ pitch: (s) => big(s) + small(s) }, { rateHz: 25, seconds: 11 });
    const r = countHeadReps(frames, NOD);
    expect(r.reps).toBe(3);
    expect(r.partials).toBe(1);
  });

  it('reads pitch straight across a hole (no speed to integrate)', () => {
    const nods = (s: number) =>
      [0, 1, 2].reduce((p, i) => p + 20 * pulse(s, 2 + 2 * i, 0.5, 0.3, 0.6), 0);
    // 300 ms without frames halfway up the 2nd nod.
    const frames = framesFrom(
      { pitch: nods },
      { rateHz: 50, seconds: 9, skip: (s) => s >= 4.1 && s < 4.4 },
    );
    expect(countHeadReps(frames, NOD).reps).toBe(3);
  });
});

describe('synthetic calf-raise and shrug clips', () => {
  // Task 9 tuning for the detector itself; the shipped data is checked in headRules.test.ts.
  const SHRUG: HeadCountRule = { ...CALF, fullRise: 2.5, partialRise: 0.8 };
  const RULES: Record<string, HeadCountRule> = { 'calf-raise': CALF, shrug: SHRUG };
  const clips = loadClips().filter((c) => c.folder in RULES);

  it('has them', () => {
    expect(clips.length).toBeGreaterThanOrEqual(5);
  });

  it.each(clips.map((c) => [c.rel, c] as const))('%s counts exactly', (_rel, clip) => {
    const r = countHeadReps(clip.frames, must(RULES[clip.folder]));
    expect(r.reps).toBe(clip.reps);
    expect(r.partials).toBe(clip.partials);
    if (clip.meta.truth) {
      // One rep event per full truth rep, near its end.
      const full = clip.meta.truth.reps.filter((x) => x.full);
      reps(r.events).forEach((e, i) => {
        expect(e.t).toBeLessThanOrEqual(must(full[i]).t + 100);
        expect(e.t).toBeGreaterThan(must(full[i]).t - 1000);
      });
    }
  });
});

describe('short holes (an AirPods blip shorter than GAP_MS)', () => {
  // On the phone a disconnect / connect blip happens each time the app becomes active, and a bud
  // out and back in reconnects within seconds (PROGRESS M14 "Task 2 results"). A hole shorter
  // than GAP_MS is no new segment; it must cost at most the rep it lands in, never later ones.
  const SHRUG: HeadCountRule = { ...CALF, fullRise: 2.5, partialRise: 0.8 };
  /** Rep shape (s) from fixtures/headmotion/gen-synthetic.mjs. */
  const SHAPES = {
    shrug: { rule: SHRUG, rise: 0.6, top: 0.6, fall: 0.7, bottom: 0.3 },
    'calf-raise': { rule: CALF, rise: 0.7, top: 0.5, fall: 0.8, bottom: 0.4 },
  } as const;
  type Shape = (typeof SHAPES)[keyof typeof SHAPES];

  /** Where the hole goes in rep 7, as its start (ms) from that rep's end (truth t). */
  const WHERE: Record<string, (sh: Shape, lenMs: number) => number> = {
    'mid-rise': (sh, len) => -1000 * (sh.fall + sh.top + sh.rise / 2) - len / 2,
    'top hold': (sh, len) => -1000 * (sh.fall + sh.top / 2) - len / 2,
    'start of the way down': (sh) => -1000 * sh.fall,
    'end of the way down': (_sh, len) => -len,
    rest: () => 0,
  };

  /** The clip without the frames in [start, start + lenMs). */
  const holed = (frames: readonly HeadFrame[], start: number, lenMs: number) =>
    frames.filter((f) => f.t < start || f.t >= start + lenMs);

  const clips = loadClips().filter((c) => c.folder in SHAPES && c.meta.truth?.gaps.length === 0);
  const ruleOf = (c: Clip) => SHAPES[c.folder as keyof typeof SHAPES].rule;
  const cases = clips.flatMap((clip) =>
    Object.keys(WHERE).flatMap((where) =>
      // 100-700 ms: holes (one segment); 800 and 1000 ms: gaps (a new segment and reference).
      [100, 200, 300, 400, 700, 800, 1000].map((lenMs) => [clip.rel, where, lenMs, clip] as const),
    ),
  );

  it('has clips to cut, half raises included', () => {
    expect(clips.map((c) => c.folder)).toEqual(expect.arrayContaining(['calf-raise', 'shrug']));
    expect(clips.filter((c) => c.partials > 0).length).toBeGreaterThanOrEqual(2);
  });

  it.each(cases)('%s, %s, %i ms: at most the interrupted rep is lost', (_rel, where, len, clip) => {
    const sh = SHAPES[clip.folder as keyof typeof SHAPES];
    const end = must(clip.meta.truth?.reps[6]).t;
    const start = end + must(WHERE[where])(sh, len);
    const r = countHeadReps(holed(clip.frames, start, len), sh.rule);
    expect(r.reps).toBeGreaterThanOrEqual(clip.reps - 1);
    expect(r.reps).toBeLessThanOrEqual(clip.reps);
    expect(r.partials).toBeLessThanOrEqual(clip.partials + 1);
  });

  // Anywhere in the set, not only in rep 7. A half raise (45% of a full one) measures close to
  // fullRise even without holes, so on the half-rep clips a hole can tip one either way: those
  // are held to a share of positions (HEAD before the hole fix: calf 6.5%, shrug 2.9% over).
  it.each(clips.flatMap((c) => [120, 300, 700].map((len) => [c.rel, len, c] as const)))(
    '%s, one %i ms hole anywhere: at most one lost; over-count only on half-rep clips, ≤ 4% of positions',
    (_rel, len, clip) => {
      const t0 = must(clip.frames[0]).t;
      const tEnd = must(clip.frames.at(-1)).t;
      const over: number[] = [];
      const under: number[] = [];
      let n = 0;
      for (let start = t0 + 2500; start < tEnd - 2000; start += 97) {
        n++;
        const r = countHeadReps(holed(clip.frames, start, len), ruleOf(clip));
        if (r.reps > clip.reps) over.push(start - t0);
        if (r.reps < clip.reps - 1) under.push(start - t0);
      }
      if (clip.partials === 0) {
        expect({ over, under }).toEqual({ over: [], under: [] });
      } else {
        expect(over.length / n).toBeLessThanOrEqual(0.04);
        expect(under.length / n).toBeLessThanOrEqual(0.01);
      }
    },
  );

  /** The clip with `lenMs` of frames missing every `everyMs`, from 2.5 s on. */
  const holedEvery = (frames: readonly HeadFrame[], everyMs: number, lenMs: number) => {
    const t0 = must(frames[0]).t + 2500;
    return frames.filter((f) => f.t < t0 || (f.t - t0) % everyMs >= lenMs);
  };

  // A rate that dips (5 s windows measured down to 33 Hz) can mean a short hole every second.
  // Before the fix: 150 ms every 1 s → 0 reps on every clip (HEAD 9-12).
  it.each(
    loadClips()
      .filter((c) => c.folder in SHAPES)
      .flatMap((c) => [1000, 1500, 3000].map((every) => [c.rel, every, c] as const)),
  )('%s, a 150 ms hole every %i ms: keeps counting', (_rel, every, clip) => {
    const r = countHeadReps(holedEvery(clip.frames, every, 150), ruleOf(clip));
    if (clip.partials === 0) {
      expect(r.reps).toBeGreaterThanOrEqual(clip.reps - 1);
      expect(r.reps).toBeLessThanOrEqual(clip.reps);
    } else {
      // A hole every second blurs half raises against full ones (HEAD: 9 and 9, 3 short).
      expect(Math.abs(r.reps - clip.reps)).toBeLessThanOrEqual(2);
    }
  });

  // [hole ms, every ms, at least]: HEAD counted 7, 9, 8, 10 / 5, 9, 7, 9 / 7, 1, 8 of 10.
  it.each([
    [120, 700, 8],
    [120, 1000, 9],
    [120, 1500, 9],
    [120, 2000, 9],
    [150, 700, 7],
    [150, 1000, 9],
    [150, 1500, 9],
    [150, 2000, 9],
    [300, 1000, 7],
    [300, 1500, 7],
    [300, 2000, 8],
  ])('10 raises, a %i ms hole every %i ms: at least %i counted', (len, every, least) => {
    const m = raises(10, 0.07);
    const frames = framesFrom({ up: m.up }, { rateHz: 50, seconds: m.seconds });
    const r = countHeadReps(holedEvery(frames, every, len), CALF);
    expect(r.reps).toBeGreaterThanOrEqual(least);
    expect(r.reps).toBeLessThanOrEqual(10);
  });

  it('counts the last rep when the set ends while samples are held (flush)', () => {
    // A hole in the last rep's top hold; the frames stop as it comes down (Set done).
    const m = raises(3, 0.07);
    const lastEnd = must(m.ends[2]);
    const frames = framesFrom({ up: m.up }, { rateHz: 50, seconds: lastEnd / 1000 + 0.1 }).filter(
      (f) => f.t < lastEnd - 1150 || f.t >= lastEnd - 850,
    );
    const counter = createHeadCounter(CALF);
    const tracker = createAttitudeTracker();
    const pushed = frames.flatMap((f) => tracker.push(f).flatMap((x) => counter.push(x)));
    expect(reps(pushed)).toHaveLength(2);
    const flushed = counter.flush();
    expect(reps(flushed).map((e) => e.index)).toEqual([3]);
    expect(counter.reps).toBe(3);
    expect(counter.flush()).toEqual([]);
    // The batch form flushes at the end.
    expect(countHeadReps(frames, CALF).reps).toBe(3);
  });
});
