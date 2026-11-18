import { describe, expect, it } from 'vitest';
import type { HeadFrame } from '../types';
import {
  HEAD_COUNT_DEFAULTS,
  countHeadReps,
  type HeadCountEvent,
  type HeadCountRule,
} from './headCounter';
import { framesFrom, loadClips, must, pulse } from './clips.testutil';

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
