import { describe, expect, it } from 'vitest';
import type { HrSample, SetLog, WatchSettings } from '../types';
import { RECOVERY_LINE } from './copy';
import {
  attachLate,
  latestBpm,
  mergeSamples,
  recentMedian,
  recoveryReady,
  recoveryThreshold,
  restHrView,
  sessionAvgBpm,
  sessionBaseline,
  setHr,
  withSetHr,
  type RecoveryRest,
  type RestHrInput,
} from './heartRate';
import { HR_RULES } from './hrRules';

// Made-up numbers only (the repo is public). Phone clock, ms.
const T0 = 1_800_000_000_000;
const S = 1000;

/** One sample every `stepMs` from `from` to `to` (inclusive), bpm from `bpm(t)`. */
function series(from: number, to: number, stepMs: number, bpm: (t: number) => number): HrSample[] {
  const out: HrSample[] = [];
  for (let t = from; t <= to; t += stepMs) out.push({ t, bpm: bpm(t) });
  return out;
}

function log(over: Partial<SetLog> = {}): SetLog {
  return {
    sessionId: 'w1',
    exerciseId: 'Dumbbell_Bicep_Curl',
    setIndex: 0,
    reps: 10,
    weightKg: 10,
    restTakenSec: 90,
    startedAt: T0,
    endedAt: T0 + 40 * S,
    ...over,
  };
}

const ON: WatchSettings = { hrInApp: true, recoveryHint: true, sayRecovery: false, saveToHealth: false };

describe('setHr: per-set average and highest reading inside startedAt..endedAt', () => {
  it('averages and takes the highest sample inside the window, rounding to whole bpm', () => {
    const samples = [
      { t: T0 - 1, bpm: 200 }, // before the set: ignored
      { t: T0, bpm: 100 },
      { t: T0 + 10 * S, bpm: 120.4 },
      { t: T0 + 20 * S, bpm: 131 },
      { t: T0 + 40 * S, bpm: 110 }, // at endedAt: inside
      { t: T0 + 40 * S + 1, bpm: 199 }, // after: ignored
    ];
    expect(setHr(samples, log())).toEqual({ avgBpm: 115, maxBpm: 131, samples: 4 });
  });

  it('gives nothing with fewer than 3 samples (sparse readings)', () => {
    expect(setHr([{ t: T0, bpm: 100 }, { t: T0 + S, bpm: 110 }], log())).toBeUndefined();
    expect(setHr([], log())).toBeUndefined();
    expect(HR_RULES.minSetSamples).toBe(3);
  });

  it('ignores readings that are not a plausible heart rate (NaN, 0, negative, absurd)', () => {
    const samples = [
      { t: T0, bpm: Number.NaN },
      { t: T0 + S, bpm: 0 },
      { t: T0 + 2 * S, bpm: -5 },
      { t: T0 + 3 * S, bpm: 900 },
      { t: T0 + 4 * S, bpm: 100 },
      { t: T0 + 5 * S, bpm: 102 },
    ];
    expect(setHr(samples, log())).toBeUndefined();
    expect(setHr([...samples, { t: T0 + 6 * S, bpm: 104 }], log())).toEqual({
      avgBpm: 102,
      maxBpm: 104,
      samples: 3,
    });
  });

  it('a one-sided set uses the whole startedAt..endedAt window (both sides together)', () => {
    const set = log({
      exerciseId: 'Dumbbell_Seated_One-Leg_Calf_Raise',
      sides: { right: { reps: 12, partials: 0 }, left: { reps: 11, partials: 0 } },
      endedAt: T0 + 80 * S,
    });
    const samples = series(T0, T0 + 80 * S, 10 * S, (t) => (t < T0 + 40 * S ? 100 : 140));
    const hr = setHr(samples, set);
    expect(hr?.samples).toBe(9);
    expect(hr?.maxBpm).toBe(140);
  });

  it('warm-up sets get a summary too (the warmup flag marks them, not the numbers)', () => {
    const warm = log({ warmup: true });
    expect(setHr(series(T0, T0 + 30 * S, 5 * S, () => 95), warm)).toEqual({
      avgBpm: 95,
      maxBpm: 95,
      samples: 7,
    });
  });
});

describe('withSetHr: the log as saved at Set done', () => {
  const samples = series(T0, T0 + 40 * S, 5 * S, () => 120);

  it('adds hr when Heart rate in the app is on and there are enough samples', () => {
    expect(withSetHr(log(), samples, ON).hr).toEqual({ avgBpm: 120, maxBpm: 120, samples: 9 });
  });

  it('adds nothing when Heart rate in the app is off', () => {
    const out = withSetHr(log(), samples, { ...ON, hrInApp: false });
    expect(out).toEqual(log());
    expect('hr' in out).toBe(false);
  });

  it('adds nothing with too few samples, and never mutates the input', () => {
    const l = log();
    const out = withSetHr(l, samples.slice(0, 2), ON);
    expect('hr' in out).toBe(false);
    expect(withSetHr(l, samples, ON)).not.toBe(l);
    expect('hr' in l).toBe(false);
  });
});

describe('mergeSamples: the in-memory session buffer', () => {
  it('sorts by time, drops duplicates by time and implausible readings', () => {
    const buf = mergeSamples(
      [
        { t: 3, bpm: 100 },
        { t: 1, bpm: 90 },
      ],
      [
        { t: 2, bpm: 95 },
        { t: 3, bpm: 100 },
        { t: 4, bpm: Number.POSITIVE_INFINITY },
        { t: 5, bpm: 10 },
      ],
    );
    expect(buf).toEqual([
      { t: 1, bpm: 90 },
      { t: 2, bpm: 95 },
      { t: 3, bpm: 100 },
    ]);
  });

  it('returns the same array when nothing new arrives', () => {
    const buf = [{ t: 1, bpm: 90 }];
    expect(mergeSamples(buf, [])).toBe(buf);
  });
});

describe('attachLate: samples that arrive after the set was saved', () => {
  const a = log({ setIndex: 0, startedAt: T0, endedAt: T0 + 30 * S });
  const b = log({ setIndex: 1, startedAt: T0 + 120 * S, endedAt: T0 + 150 * S });

  it('recomputes only the sets whose window gained samples, and returns them with their key', () => {
    // At Set done for `a`, only 2 samples had arrived: no hr yet.
    const early = series(T0, T0 + 5 * S, 5 * S, () => 110);
    const aSaved = withSetHr(a, early, ON);
    expect(aSaved.hr).toBeUndefined();
    // The last batch for `a` arrives during the next rest.
    const all = mergeSamples(early, series(T0 + 10 * S, T0 + 30 * S, 5 * S, () => 130));
    const out = attachLate([aSaved, b], all);
    expect(out).toHaveLength(1);
    expect(out[0]?.log).toBe(aSaved);
    expect(out[0]?.hr).toEqual({ avgBpm: 124, maxBpm: 130, samples: 7 });
  });

  it('updates a set that already had hr when more samples land in it', () => {
    const first = series(T0, T0 + 20 * S, 5 * S, () => 100);
    const saved = withSetHr(a, first, ON);
    expect(saved.hr?.samples).toBe(5);
    const all = mergeSamples(first, [{ t: T0 + 25 * S, bpm: 150 }]);
    expect(attachLate([saved], all)).toEqual([
      { log: saved, hr: { avgBpm: 108, maxBpm: 150, samples: 6 } },
    ]);
  });

  it('returns nothing when the recomputed summary is unchanged or still too sparse', () => {
    const all = series(T0, T0 + 30 * S, 5 * S, () => 100);
    const saved = withSetHr(a, all, ON);
    expect(attachLate([saved], all)).toEqual([]);
    expect(attachLate([b], [{ t: T0 + 121 * S, bpm: 100 }])).toEqual([]);
  });

  it('keeps warm-up set 0 and working set 0 apart (same setIndex, different windows)', () => {
    const warm = log({ setIndex: 0, warmup: true, startedAt: T0, endedAt: T0 + 20 * S });
    const work = log({ setIndex: 0, startedAt: T0 + 80 * S, endedAt: T0 + 110 * S });
    const all = series(T0 + 80 * S, T0 + 110 * S, 10 * S, () => 140);
    const out = attachLate([warm, work], all);
    expect(out.map((o) => o.log)).toEqual([work]);
  });

  it('attaches to a one-sided set with sides, leaving its sides untouched', () => {
    const one = log({
      sides: { right: { reps: 10, partials: 0 }, left: { reps: 9, partials: 1 } },
      endedAt: T0 + 70 * S,
    });
    const out = attachLate([one], series(T0, T0 + 70 * S, 10 * S, () => 125));
    expect(out[0]?.hr).toEqual({ avgBpm: 125, maxBpm: 125, samples: 8 });
    expect(out[0]?.log.sides).toEqual(one.sides);
  });
});

describe('sessionBaseline: lowest 5 s median in the minute before the first working set', () => {
  const firstWork = log({ startedAt: T0 + 120 * S, endedAt: T0 + 150 * S });
  const warm = log({ warmup: true, startedAt: T0, endedAt: T0 + 30 * S });

  it('uses the minute before the first working set, skipping warm-ups as the anchor', () => {
    const samples = [
      ...series(T0, T0 + 59 * S, 1 * S, () => 150), // warm-up, more than a minute before
      ...series(T0 + 60 * S, T0 + 119 * S, 1 * S, (t) => (t < T0 + 90 * S ? 100 : 80)),
      ...series(T0 + 120 * S, T0 + 150 * S, 1 * S, () => 60), // the set itself: not baseline
    ];
    expect(sessionBaseline(samples, [warm, firstWork])).toBe(80);
  });

  it('one low spike does not set the baseline (it is a 5 s median)', () => {
    const samples = series(T0 + 60 * S, T0 + 119 * S, 1 * S, (t) => (t === T0 + 100 * S ? 40 : 90));
    expect(sessionBaseline(samples, [firstWork])).toBe(90);
  });

  it('is null with no working set yet, or with too few samples in that minute', () => {
    const samples = series(T0 + 60 * S, T0 + 119 * S, 1 * S, () => 90);
    expect(sessionBaseline(samples, [warm])).toBeNull();
    expect(sessionBaseline(samples.slice(0, 2), [firstWork])).toBeNull();
    expect(sessionBaseline([], [firstWork])).toBeNull();
  });
});

describe('recoveryThreshold', () => {
  it('baseline + 30% of the rise', () => {
    expect(recoveryThreshold(160, 80)).toBe(104);
  });

  it('missing baseline: the set max − 25 bpm', () => {
    expect(recoveryThreshold(160, null)).toBe(135);
  });

  it('no rise (set max at or under the baseline): the baseline itself', () => {
    expect(recoveryThreshold(80, 90)).toBe(90);
  });
});

describe('recentMedian', () => {
  it('median of the 5 s ending at the latest sample', () => {
    const samples = series(T0, T0 + 20 * S, 1 * S, (t) => (t > T0 + 15 * S ? 100 : 200));
    expect(recentMedian(samples, T0 + 20 * S)).toBe(100);
  });

  it('null when the latest sample is stale (link down) or nothing has arrived', () => {
    const samples = series(T0, T0 + 10 * S, 1 * S, () => 100);
    expect(recentMedian(samples, T0 + 10 * S + HR_RULES.maxSampleAgeMs)).toBe(100);
    expect(recentMedian(samples, T0 + 10 * S + HR_RULES.maxSampleAgeMs + 1)).toBeNull();
    expect(recentMedian([], T0)).toBeNull();
  });

  it('ignores samples stamped after now', () => {
    expect(recentMedian([{ t: T0 + 1, bpm: 100 }], T0)).toBeNull();
  });
});

describe('recoveryReady: SPEC M14 rule at its edges', () => {
  // Rest starts at R; samples every second; HR well down to 90 (baseline 80, set max 160 → 104).
  const R = T0 + 100 * S;
  const low = series(R, R + 200 * S, 1 * S, () => 90);
  const rest = (elapsedSec: number, over: Partial<RecoveryRest> = {}): RecoveryRest => ({
    now: R + elapsedSec * S,
    elapsedMs: elapsedSec * S,
    targetSec: 120,
    paused: false,
    fired: false,
    setMaxBpm: 160,
    ...over,
  });

  it('44 s of rest: not yet; 45 s: ready', () => {
    expect(recoveryReady(rest(44.999), low, 80)).toBe(false);
    expect(recoveryReady(rest(45), low, 80)).toBe(true);
  });

  it('15 s left: still ready; 14 s left: too late', () => {
    expect(recoveryReady(rest(105), low, 80)).toBe(true); // 120 − 105 = 15 s left
    expect(recoveryReady(rest(106), low, 80)).toBe(false); // 14 s left
  });

  it('a +30 s rest moves the late edge', () => {
    expect(recoveryReady(rest(106, { targetSec: 150 }), low, 80)).toBe(true);
  });

  it('heart rate still above the threshold: not ready', () => {
    const high = series(R, R + 200 * S, 1 * S, () => 105);
    expect(recoveryReady(rest(60), high, 80)).toBe(false);
    const atLine = series(R, R + 200 * S, 1 * S, () => 104);
    expect(recoveryReady(rest(60), atLine, 80)).toBe(true);
  });

  it('missing baseline: falls back to the set max − 25 bpm', () => {
    const mid = series(R, R + 200 * S, 1 * S, () => 136);
    expect(recoveryReady(rest(60), mid, null)).toBe(false);
    const under = series(R, R + 200 * S, 1 * S, () => 135);
    expect(recoveryReady(rest(60), under, null)).toBe(true);
  });

  it('once per rest: never again after it fired', () => {
    expect(recoveryReady(rest(60, { fired: true }), low, 80)).toBe(false);
  });

  it('not while paused, not without the set max, not with stale samples', () => {
    expect(recoveryReady(rest(60, { paused: true }), low, 80)).toBe(false);
    const noMax = rest(60);
    delete noMax.setMaxBpm;
    expect(recoveryReady(noMax, low, 80)).toBe(false);
    const old = series(R, R + 10 * S, 1 * S, () => 90);
    expect(recoveryReady(rest(60), old, 80)).toBe(false);
  });

  it('one low reading inside a high 5 s window does not fire', () => {
    const samples = series(R, R + 60 * S, 1 * S, (t) => (t === R + 60 * S ? 70 : 140));
    expect(recoveryReady(rest(60), samples, 80)).toBe(false);
  });
});

describe('restHrView: what the Rest screen and the watch get', () => {
  const setLog = log({ startedAt: T0, endedAt: T0 + 40 * S });
  const R = setLog.endedAt;
  const samples = [
    ...series(T0 - 60 * S, T0 - 1 * S, 1 * S, () => 80), // baseline minute: 80
    ...series(T0, R, 1 * S, () => 160), // the set: max 160 → line at 104
    ...series(R + 1 * S, R + 200 * S, 1 * S, () => 92),
  ];
  const input = (elapsedSec: number, over: Partial<RestHrInput> = {}): RestHrInput => ({
    settings: ON,
    samples: samples.filter((x) => x.t <= R + elapsedSec * S),
    now: R + elapsedSec * S,
    rest: { elapsedMs: elapsedSec * S, targetSec: 120, paused: false },
    lastSet: setLog,
    logs: [setLog],
    fired: false,
    ...over,
  });

  it('shows the latest heart rate during rest, rounded', () => {
    expect(restHrView(input(20))).toEqual({ bpm: 92, fire: false });
  });

  it('fires the line once the rule holds; the caller marks it fired', () => {
    expect(restHrView(input(50))).toEqual({ bpm: 92, recovery: RECOVERY_LINE, fire: true });
  });

  it('after it fired the line stays shown but does not fire again', () => {
    expect(restHrView(input(70, { fired: true }))).toEqual({
      bpm: 92,
      recovery: RECOVERY_LINE,
      fire: false,
    });
  });

  it('says the line only with Say it on (never a number)', () => {
    const v = restHrView(input(50, { settings: { ...ON, sayRecovery: true } }));
    expect(v.say).toBe(RECOVERY_LINE);
    expect(v.say).not.toMatch(/\d/);
  });

  it('Ready hint off: heart rate only, never the line', () => {
    const v = restHrView(input(50, { settings: { ...ON, recoveryHint: false, sayRecovery: true } }));
    expect(v).toEqual({ bpm: 92, fire: false });
  });

  it('Heart rate in the app off: nothing at all', () => {
    expect(restHrView(input(50, { settings: { ...ON, hrInApp: false } }))).toEqual({ fire: false });
  });

  it('no fresh samples (watch out of reach): no number, no line', () => {
    const v = restHrView(input(50, { samples: samples.filter((x) => x.t <= R), now: R + 50 * S }));
    expect(v).toEqual({ fire: false });
  });

  it('no set just done (first rest of the day): heart rate but no line', () => {
    const noSet = input(50);
    delete noSet.lastSet;
    expect(restHrView(noSet)).toEqual({ bpm: 92, fire: false });
  });
});

describe('latestBpm and sessionAvgBpm', () => {
  it('latestBpm: the newest fresh sample, rounded', () => {
    expect(latestBpm([{ t: T0, bpm: 99.6 }], T0 + 5 * S)).toBe(100);
    expect(latestBpm([{ t: T0, bpm: 99.6 }], T0 + HR_RULES.maxSampleAgeMs + 1)).toBeUndefined();
  });

  it('sessionAvgBpm: sample-weighted over every set with hr, warm-ups included', () => {
    const logs = [
      log({ warmup: true, hr: { avgBpm: 100, maxBpm: 110, samples: 10 } }),
      log({ setIndex: 0, hr: { avgBpm: 140, maxBpm: 160, samples: 30 } }),
      log({ setIndex: 1 }),
    ];
    expect(sessionAvgBpm(logs)).toBe(130);
    expect(sessionAvgBpm([log()])).toBeUndefined();
  });
});
