import { describe, expect, it } from 'vitest';
import type { HeadRule } from '../types';
import type { HeadSample } from './attitude';
import { REARM_DEG, createDriftDetector, detectDrift, stillPct } from './drift';
import { framesFrom, loadClips, must, pulse } from './clips.testutil';

/** Samples at `rateHz` for `seconds` (relative angles straight from `angles(s)`). */
function samples(
  rateHz: number,
  seconds: number,
  angles: (s: number) => Partial<Pick<HeadSample, 'yaw' | 'pitch' | 'roll'>>,
  segmentOf: (s: number) => number = () => 0,
): HeadSample[] {
  const out: HeadSample[] = [];
  let prev: HeadSample | null = null;
  for (let k = 0; k / rateHz <= seconds; k++) {
    const s = k / rateHz;
    const segment = segmentOf(s);
    const t = s * 1000;
    const dtMs = prev && prev.segment === segment ? t - prev.t : 0;
    const x: HeadSample = {
      yaw: 0,
      pitch: 0,
      roll: 0,
      up: 0,
      ...angles(s),
      t,
      dtMs,
      hole: false,
      segment,
    };
    out.push(x);
    prev = x;
  }
  return out;
}

const STILL: HeadRule = { still: { maxYawDeg: 20, maxRollDeg: 15, holdMs: 1000 } };
const NECK: HeadRule = { neck: { maxPitchDeg: 15, holdMs: 800 } };
const BOTH: HeadRule = { ...STILL, ...NECK };

function run(rule: HeadRule, list: HeadSample[], use?: { still?: boolean; neck?: boolean }) {
  const d = createDriftDetector(rule, use);
  const events = list.flatMap((s) => d.push(s));
  return { events, stats: d.stats() };
}

describe('still rule (yaw / roll beyond the limit for holdMs)', () => {
  it('fires once when a side look lasts the hold time, at the moment it does', () => {
    // Yaw 30° from 2.0 s to 3.5 s.
    const { events } = run(
      STILL,
      samples(25, 6, (s) => ({ yaw: s >= 2 && s < 3.5 ? 30 : 0 })),
    );
    expect(events).toEqual([{ type: 'drift', t: 3000 }]);
  });

  it('stays quiet when the look is shorter than the hold time', () => {
    const { events } = run(
      STILL,
      samples(25, 6, (s) => ({ yaw: s >= 2 && s < 2.96 ? 30 : 0 })),
    );
    expect(events).toEqual([]);
  });

  it('counts both directions and roll as well as yaw', () => {
    const list = samples(25, 12, (s) => ({
      yaw: s >= 1 && s < 2.5 ? -25 : 0,
      roll: s >= 5 && s < 6.5 ? 18 : s >= 8 && s < 9.5 ? -18 : 0,
    }));
    expect(run(STILL, list).events.map((e) => e.t)).toEqual([2000, 6000, 9000]);
  });

  it('fires once per excursion, re-arming only back inside the limit minus REARM_DEG', () => {
    // A long look (4 s) = one event; wobbling just inside the limit doesn't re-arm.
    const wobble = samples(25, 12, (s) => {
      if (s >= 1 && s < 5) return { yaw: 30 };
      if (s >= 5 && s < 6) return { yaw: 20 - REARM_DEG / 2 };
      if (s >= 6 && s < 7.5) return { yaw: 30 };
      return { yaw: 0 };
    });
    expect(run(STILL, wobble).events.map((e) => e.t)).toEqual([2000]);
    const back = samples(25, 12, (s) => ({
      yaw: (s >= 1 && s < 3) || (s >= 6 && s < 7.5) ? 30 : 0,
    }));
    expect(run(STILL, back).events.map((e) => e.t)).toEqual([2000, 7000]);
  });

  it('times the hold from frame t, not frame counts (10 Hz, 60 Hz and uneven frames agree)', () => {
    const angle = (s: number) => ({ yaw: s >= 2 && s < 4 ? 30 : 0 });
    for (const rate of [10, 25, 60]) {
      expect(run(STILL, samples(rate, 6, angle)).events, `${rate} Hz`).toEqual([
        { type: 'drift', t: 3000 },
      ]);
    }
    const uneven = samples(50, 6, angle).filter((_, i) => i % 3 !== 1);
    let prevT = 0;
    for (const s of uneven) {
      s.dtMs = s.t === 0 ? 0 : s.t - prevT;
      prevT = s.t;
    }
    const ev = run(STILL, uneven).events;
    expect(ev).toHaveLength(1);
    expect(must(ev[0]).t).toBeGreaterThanOrEqual(3000);
    expect(must(ev[0]).t).toBeLessThanOrEqual(3040);
  });

  it('resets on a gap (new segment) without an event', () => {
    // Look starts at 2 s; the AirPods drop out from 2.6 s to 3.6 s; after the gap the head is
    // still turned, but the hold restarts with the new segment.
    const list = samples(
      25,
      6,
      (s) => ({ yaw: s >= 2 ? 30 : 0 }),
      (s) => (s >= 3.59 ? 1 : 0),
    ).filter((x) => x.t < 2590 || x.t > 3590);
    // First sample after the gap: t = 3600, segment 1, dtMs 0.
    const firstAfter = list.find((x) => x.segment === 1);
    expect(firstAfter?.dtMs).toBe(0);
    const ev = run(STILL, list).events;
    expect(ev).toHaveLength(1);
    expect(must(ev[0]).t).toBeCloseTo(4600, 6);
  });

  it('counts only seen time toward the hold over a hole (a blip shorter than a gap)', () => {
    // Look from 2 s; no frames from 2.4 s to 2.8 s (a hole, same segment): 400 ms seen before
    // it, so the hold is reached 600 ms after it, not at 3 s.
    const list = withHole(
      samples(25, 6, (s) => ({ yaw: s >= 2 ? 30 : 0 })),
      2400,
      2800,
    );
    const ev = run(STILL, list).events;
    expect(ev).toEqual([{ type: 'drift', t: 3400 }]);
  });
});

/** The samples without those strictly between `from` and `to` (ms); the one at `to` is a hole. */
function withHole(list: HeadSample[], from: number, to: number): HeadSample[] {
  return list
    .filter((x) => x.t <= from || x.t >= to)
    .map((x) => (x.t === to ? { ...x, dtMs: to - from, hole: true } : x));
}

describe('neck rule (pitch beyond the band for holdMs)', () => {
  it('fires for a chin drop and a chin lift', () => {
    const list = samples(25, 8, (s) => ({
      pitch: s >= 1 && s < 2 ? -20 : s >= 4 && s < 5 ? 20 : 0,
    }));
    expect(run(NECK, list).events).toEqual([
      { type: 'neck', t: 1800 },
      { type: 'neck', t: 4800 },
    ]);
  });

  it('ignores yaw and roll; the still rule ignores pitch', () => {
    const list = samples(25, 8, (s) =>
      s >= 1 && s < 3 ? { yaw: 40, roll: 30 } : s >= 4 && s < 6 ? { pitch: -40 } : {},
    );
    expect(run(NECK, list).events.map((e) => e.t)).toEqual([4800]);
    expect(run(STILL, list).events.map((e) => e.t)).toEqual([2000]);
  });
});

describe('switches and per-set numbers', () => {
  const list = samples(25, 10, (s) =>
    s >= 1 && s < 3 ? { yaw: 40 } : s >= 5 && s < 7 ? { pitch: -40 } : {},
  );

  it('runs only the parts switched on', () => {
    expect(run(BOTH, list).events.map((e) => e.type)).toEqual(['drift', 'neck']);
    expect(run(BOTH, list, { still: false }).events.map((e) => e.type)).toEqual(['neck']);
    expect(run(BOTH, list, { neck: false }).events.map((e) => e.type)).toEqual(['drift']);
    expect(run(BOTH, list, { still: false, neck: false }).events).toEqual([]);
  });

  it('measures tracked time and time inside the limits of the parts in use', () => {
    const both = run(BOTH, list).stats;
    expect(both.trackedMs).toBeCloseTo(10_000, 6);
    expect(both.insideMs).toBeCloseTo(6000, 6);
    expect(stillPct(both)).toBe(60);
    expect(run(BOTH, list, { neck: false }).stats.insideMs).toBeCloseTo(8000, 6);
    expect(stillPct({ trackedMs: 0, insideMs: 0 })).toBeUndefined();
  });

  it('does not count the time across a gap', () => {
    const gapped = samples(
      25,
      4,
      () => ({}),
      (s) => (s >= 2 ? 1 : 0),
    );
    expect(run(STILL, gapped).stats.trackedMs).toBeCloseTo(3960, 6);
  });

  it('does not count the time across a hole', () => {
    // Inside until 2 s, then beyond; frames missing from 2.4 s to 2.8 s.
    const holed = withHole(
      samples(25, 4, (s) => ({ yaw: s >= 2 ? 30 : 0 })),
      2400,
      2800,
    );
    const stats = run(STILL, holed).stats;
    expect(stats.trackedMs).toBeCloseTo(3600, 6);
    expect(stats.insideMs).toBeCloseTo(1960, 6);
  });

  it('a rule with neither part never fires and tracks nothing', () => {
    expect(run({ count: { signal: 'vertical', status: 'learning' } }, list)).toEqual({
      events: [],
      stats: { trackedMs: 0, insideMs: 0 },
    });
  });
});

describe('detectDrift (frames in)', () => {
  it('reads raw frames through the set reference, arbitrary yaw included', () => {
    const frames = framesFrom(
      { yaw: (s) => 123 + 35 * pulse(s, 3, 0.3, 1.4, 0.3), pitch: () => -6 },
      { rateHz: 25, seconds: 7, startMs: 1_763_100_000_000 },
    );
    const ev = detectDrift(frames, STILL);
    expect(ev).toHaveLength(1);
    expect(must(ev[0]).type).toBe('drift');
  });
});

describe('committed clips (fixtures/headmotion)', () => {
  // Task 8 rules for the detector itself; the shipped data (headRules.ts) is checked on the same
  // clips in headRules.test.ts.
  const RULE_BY_FOLDER: Record<string, HeadRule> = { curl: STILL, 'push-up': NECK };
  const clips = loadClips().filter((c) => c.folder in RULE_BY_FOLDER);

  it('has the curl and push-up clips', () => {
    expect(clips.length).toBeGreaterThanOrEqual(7);
  });

  it.each(clips.map((c) => [c.rel, c] as const))('%s fires its drift count', (_rel, clip) => {
    const ev = detectDrift(clip.frames, must(RULE_BY_FOLDER[clip.folder]));
    expect(ev).toHaveLength(clip.drifts);
    const truth = clip.meta.truth?.events ?? [];
    if (clip.meta.source === 'synthetic') {
      // Each event lands inside its own truth window (in order, one each).
      ev.forEach((e, i) => {
        expect(e.t).toBeGreaterThanOrEqual(must(truth[i]).start);
        expect(e.t).toBeLessThanOrEqual(must(truth[i]).end);
      });
    }
  });
});
