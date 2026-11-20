import { describe, expect, it } from 'vitest';
import { createCoachSpeech, type SpeechDecision } from '../coachSpeech';
import { headRuleFor, type HeadRuleSpec } from '../exercises/headRules';
import type { HeadFrame } from '../types';
import { HEAD_HINT_COPY } from './copy';
import {
  createHeadSet,
  setHead,
  type HeadCount,
  type HeadCounterSource,
  type HeadHintResult,
  type HeadSay,
  type HeadSet,
  type HeadStep,
  type HeadUse,
} from './hints';
import { framesFrom, loadClips, must, pulse, type Clip } from './clips.testutil';

const STILL = must(headRuleFor('Dumbbell_Bicep_Curl'), 'curl rule');
const ROW = must(headRuleFor('Bent_Over_Two-Dumbbell_Row'), 'row rule');
const PUSH = must(headRuleFor('Pushups'), 'push-up rule');
const CALF = must(headRuleFor('Standing_Dumbbell_Calf_Raise'), 'calf rule');
const ALL: HeadUse = { still: true, neck: true, count: true };
const HOLD = must(STILL.still).holdMs;
const NECK_HOLD = must(PUSH.neck).holdMs;

/** 20 s at 25 Hz: head still except looks to the side (yaw 35°) starting at `looks` (s), 2 s each. */
function looksClip(looks: number[], opts: { pitchDrops?: number[]; seconds?: number } = {}) {
  return framesFrom(
    {
      yaw: (s) => 35 * looks.reduce((a, t0) => a + pulse(s, t0, 0.3, 1.6, 0.3), 0),
      pitch: (s) =>
        -30 * (opts.pitchDrops ?? []).reduce((a, t0) => a + pulse(s, t0, 0.3, 1.6, 0.3), 0),
    },
    { rateHz: 25, seconds: opts.seconds ?? 20 },
  );
}

type Spoken = { t: number; text: string; kind: HeadSay['kind'] };

/**
 * Feeds frames, with camera reps (onRep) at `repTimes`, and delivers every say through
 * `deliver` (default: the voice lane, 'none'). Returns what was handed to the voice and when.
 */
function drive(
  set: HeadSet,
  frames: readonly HeadFrame[],
  opts: {
    repTimes?: number[];
    deliver?: (say: HeadSay, t: number) => HeadHintResult;
    onStep?: (step: HeadStep, t: number, from: 'push' | 'rep') => void;
  } = {},
): Spoken[] {
  const spoken: Spoken[] = [];
  const reps = [...(opts.repTimes ?? [])];
  const deliver = (step: HeadStep, t: number, from: 'push' | 'rep') => {
    opts.onStep?.(step, t, from);
    const say = step.say;
    if (!say) return;
    const r = opts.deliver ? opts.deliver(say, t) : 'none';
    if (r === 'spoken') spoken.push({ t, ...say });
    const v = set.hintResult(r, t);
    if (v) spoken.push({ t, ...v });
  };
  for (const f of frames) {
    while (reps.length > 0 && must(reps[0]) <= f.t) {
      const t = must(reps.shift());
      deliver(set.onRep(t), t, 'rep');
    }
    deliver(set.push(f), f.t, 'push');
  }
  return spoken;
}

const repEvery = (from: number, every: number, n: number) =>
  Array.from({ length: n }, (_, i) => from + i * every);

describe('createHeadSet: hint timing with a counter (between reps)', () => {
  it('holds a drift until the next counted rep, then says it once', () => {
    const set = createHeadSet({ rule: STILL, use: ALL, counter: 'camera', now: 0 });
    const steps: { t: number; from: string; say?: HeadSay }[] = [];
    const spoken = drive(set, looksClip([5]), {
      repTimes: repEvery(2500, 2500, 7),
      onStep: (step, t, from) => {
        if (step.say) steps.push({ t, from, say: step.say });
      },
    });
    // The look starts at 5.0 s (beyond 20° at ~5.1 s), fires at ~6.1 s; next rep at 7.5 s.
    expect(steps).toEqual([
      { t: 7500, from: 'rep', say: { text: HEAD_HINT_COPY.drift, kind: 'drift' } },
    ]);
    expect(spoken).toEqual([{ t: 7500, text: 'Keep your head still.', kind: 'drift' }]);
    expect(set.summary()?.hints).toBe(1);
  });

  it('push() never offers a hint while a counter is active (it would land mid-rep)', () => {
    for (const counter of ['camera', 'head'] as const) {
      const set = createHeadSet({ rule: STILL, use: ALL, counter, now: 0 });
      for (const f of looksClip([3, 9])) expect(set.push(f).say).toBeUndefined();
    }
  });

  it('at most once per set per kind, however many drifts', () => {
    const set = createHeadSet({ rule: STILL, use: ALL, counter: 'camera', now: 0 });
    const spoken = drive(set, looksClip([3, 8, 13], { seconds: 20 }), {
      repTimes: repEvery(2000, 2000, 9),
    });
    expect(spoken.map((s) => s.text)).toEqual([HEAD_HINT_COPY.drift]);
    expect(set.summary()?.hints).toBe(1);
  });

  it('both kinds on one set: one hint per release point, each once', () => {
    const set = createHeadSet({ rule: ROW, use: ALL, counter: 'camera', now: 0 });
    // A side look and a chin drop at the same time, then both again.
    const frames = looksClip([4, 12], { pitchDrops: [4, 12] });
    // The camera lane says both (its own gap is the camera's business, tested below).
    const spoken = drive(set, frames, {
      repTimes: repEvery(2000, 2000, 9),
      deliver: () => 'spoken',
    });
    // Both fire ~5 s; rep at 6 s says the first, rep at 8 s the other; nothing after.
    expect(spoken.map((s) => s.t)).toEqual([6000, 8000]);
    expect(spoken.map((s) => s.kind).sort()).toEqual(['drift', 'neck']);
    expect(set.summary()?.hints).toBe(2);
  });

  it('a dropped or off hint is offered again after the next rep', () => {
    for (const miss of ['dropped', 'off'] as const) {
      const set = createHeadSet({ rule: STILL, use: ALL, counter: 'camera', now: 0 });
      const offers: number[] = [];
      const spoken = drive(set, looksClip([3]), {
        repTimes: repEvery(5000, 2000, 6),
        deliver: (_say, t) => {
          offers.push(t);
          return offers.length === 1 ? miss : 'spoken';
        },
      });
      expect(offers, miss).toEqual([5000, 7000]);
      expect(
        spoken.map((s) => s.t),
        miss,
      ).toEqual([7000]);
      expect(set.summary()?.hints, miss).toBe(1);
    }
  });

  it("'waiting' counts once the camera reports it spoken; unconfirmed, it is offered again", () => {
    // Confirmed.
    const a = createHeadSet({ rule: STILL, use: ALL, counter: 'camera', now: 0 });
    let confirm: (() => void) | null = null;
    drive(a, looksClip([3]), {
      repTimes: repEvery(5000, 2000, 6),
      deliver: (say, t) => {
        confirm = () => a.hintSpoken(say.kind, t + 400);
        return 'waiting';
      },
    });
    expect(a.summary()?.hints).toBe(0);
    must(confirm as (() => void) | null)();
    expect(a.summary()?.hints).toBe(1);

    // Never confirmed (the camera dropped it stale): offered again at the next rep.
    const b = createHeadSet({ rule: STILL, use: ALL, counter: 'camera', now: 0 });
    const offers: number[] = [];
    drive(b, looksClip([3]), {
      repTimes: repEvery(5000, 2000, 3),
      deliver: (_say, t) => {
        offers.push(t);
        return offers.length === 1 ? 'waiting' : 'spoken';
      },
    });
    expect(offers).toEqual([5000, 7000]);
    expect(b.summary()?.hints).toBe(1);
  });

  it('a late confirmation of an old waiting hint still counts it once (no second offer after)', () => {
    const set = createHeadSet({ rule: STILL, use: ALL, counter: 'camera', now: 0 });
    let offers = 0;
    drive(set, looksClip([3]), {
      repTimes: [5000],
      deliver: () => {
        offers++;
        return 'waiting';
      },
    });
    set.hintSpoken('drift', 5600);
    set.hintSpoken('drift', 5700); // a repeat report changes nothing
    const later = set.onRep(9000);
    expect(later.say).toBeUndefined();
    expect(offers).toBe(1);
    expect(set.summary()?.hints).toBe(1);
  });

  it("the voice lane ('none') keeps the 6 s hint gap between head hints (coachSpeech rules)", () => {
    const set = createHeadSet({ rule: ROW, use: ALL, counter: 'camera', now: 0 });
    // Both fire ~5 s; reps every 2 s from 6 s: drift-or-neck at 6 s, the other blocked at 8 and
    // 10 s (inside 6 s), said at 12 s.
    const spoken = drive(set, looksClip([4], { pitchDrops: [4] }), {
      repTimes: repEvery(6000, 2000, 6),
    });
    expect(spoken.map((s) => s.t)).toEqual([6000, 12000]);
    expect(set.summary()?.hints).toBe(2);
  });

  it('a pending drift is dropped when the set ends with no further rep', () => {
    const set = createHeadSet({ rule: STILL, use: ALL, counter: 'camera', now: 0 });
    const spoken = drive(set, looksClip([3]), { repTimes: [1000, 2500] });
    set.end(20_000);
    expect(spoken).toEqual([]);
    expect(set.onRep(21_000)).toEqual({});
    expect(set.summary()?.hints).toBe(0);
  });
});

describe('createHeadSet: shared cooldown with the camera hints (cameraView policy)', () => {
  /**
   * The camera view's outside-hint path (src/ui/cameraView.ts `hint`), on the same
   * createCoachSpeech policy: count words take 500 ms; partial hints of its own come at `ownHints`.
   */
  function fakeCamera() {
    const policy = createCoachSpeech();
    const log: { t: number; text: string; kind: 'count' | 'hint' }[] = [];
    const ends: { id: number; at: number }[] = [];
    let waiting: { text: string; onSpoken: () => void } | null = null;
    let speaking: { kind: 'count' | 'hint'; until: number } | null = null;
    const apply = (ds: SpeechDecision[], t: number) => {
      for (const d of ds) {
        if (d.action !== 'speak') continue;
        if (d.kind === 'hint') {
          // Never over a count word.
          expect(speaking && speaking.kind === 'count' && speaking.until > t).toBeFalsy();
        }
        log.push({ t, text: d.text, kind: d.kind });
        speaking = { kind: d.kind, until: t + 500 };
        ends.push({ id: d.id, at: t + 500 });
        if (d.kind === 'hint' && waiting?.text === d.text) {
          const w = waiting;
          waiting = null;
          w.onSpoken();
        }
      }
    };
    const advance = (t: number) => {
      const due = ends.filter((x) => x.at <= t);
      const rest = ends.filter((x) => x.at > t);
      ends.length = 0;
      ends.push(...rest);
      for (const e of due) apply(policy.ended(e.id, e.at), e.at);
      apply(policy.tick(t), t);
    };
    return {
      log,
      count(t: number) {
        advance(t);
        apply(policy.count('Rep', t), t);
      },
      ownHint(text: string, t: number) {
        advance(t);
        apply(policy.hint(text, t), t);
      },
      hint(text: string, t: number, onSpoken: () => void): HeadHintResult {
        advance(t);
        const ds = policy.hint(text, t);
        const spoke = ds.some((d) => d.action === 'speak' && d.text === text);
        const result = spoke ? 'spoken' : policy.pending === text ? 'waiting' : 'dropped';
        if (result === 'waiting') waiting = { text, onSpoken };
        if (spoke) {
          apply(ds, t);
          onSpoken();
        } else apply(ds, t);
        return result;
      },
      advance,
    };
  }

  it('a camera hint just before the rep pushes the head hint to a later rep, ≥ 6 s apart', () => {
    const cam = fakeCamera();
    const set = createHeadSet({ rule: STILL, use: ALL, counter: 'camera', now: 0 });
    const reps = repEvery(3000, 2000, 8);
    const frames = looksClip([3]);
    for (const f of frames) {
      cam.advance(f.t);
      if (f.t === 4000) cam.ownHint('Lower all the way.', f.t);
      if (reps[0] !== undefined && reps[0] <= f.t) {
        const t = must(reps.shift());
        cam.count(t);
        const say = set.onRep(t).say;
        if (say) {
          const r = cam.hint(say.text, t, () => set.hintSpoken(say.kind, t));
          set.hintResult(r, t);
        }
      }
      set.push(f);
    }
    const hints = cam.log.filter((u) => u.kind === 'hint');
    expect(hints.map((u) => u.text)).toEqual(['Lower all the way.', HEAD_HINT_COPY.drift]);
    // Drift fires ~4.1 s; reps at 5 and 7 s are inside the camera hint's 6 s gap; 9 s or later.
    expect(must(hints[1]).t - must(hints[0]).t).toBeGreaterThanOrEqual(6000);
    expect(set.summary()?.hints).toBe(1);
  });

  it('the head hint waits for the count word to end, then is spoken (never over the count)', () => {
    const cam = fakeCamera();
    const set = createHeadSet({ rule: STILL, use: ALL, counter: 'camera', now: 0 });
    const reps = repEvery(3000, 2000, 6);
    for (const f of looksClip([3])) {
      cam.advance(f.t);
      if (reps[0] !== undefined && reps[0] <= f.t) {
        const t = must(reps.shift());
        cam.count(t);
        const say = set.onRep(t).say;
        if (say) {
          expect(cam.hint(say.text, t, () => set.hintSpoken(say.kind, t + 500))).toBe('waiting');
          set.hintResult('waiting', t);
        }
      }
      set.push(f);
    }
    const head = cam.log.find((u) => u.text === HEAD_HINT_COPY.drift);
    expect(head?.t).toBe(5500);
    expect(set.summary()?.hints).toBe(1);
  });
});

describe('createHeadSet: nothing counts', () => {
  it('speaks once the drift has lasted the hold time, from push()', () => {
    const set = createHeadSet({ rule: STILL, use: ALL, counter: null, now: 0 });
    const spoken = drive(set, looksClip([5, 12]));
    expect(spoken).toHaveLength(1);
    const t = must(spoken[0]).t;
    // Beyond 20° from ~5.1 s; the hold is 1 s.
    expect(t).toBeGreaterThanOrEqual(5000 + HOLD);
    expect(t).toBeLessThanOrEqual(5300 + HOLD);
  });

  it('a dropped hint is offered again after the hint gap, while frames flow', () => {
    const set = createHeadSet({ rule: STILL, use: ALL, counter: null, now: 0 });
    const offers: number[] = [];
    drive(set, looksClip([3]), {
      deliver: (_s, t) => {
        offers.push(t);
        return offers.length === 1 ? 'dropped' : 'spoken';
      },
    });
    expect(offers).toHaveLength(2);
    expect(must(offers[1]) - must(offers[0])).toBeGreaterThanOrEqual(6000);
    expect(must(offers[1]) - must(offers[0])).toBeLessThan(6100);
    expect(set.summary()?.hints).toBe(1);
  });
});

describe('createHeadSet: head-counted reps', () => {
  const calf = framesFrom(
    {
      up: (s) =>
        0.07 *
        Array.from({ length: 6 }, (_, i) => pulse(s, 2 + i * 2.4, 0.8, 0.4, 0.8)).reduce(
          (a, b) => a + b,
          0,
        ),
    },
    { rateHz: 25, seconds: 18 },
  );

  it('reports counts from push() for SET_COUNTED, with `rep` on a new full rep', () => {
    const set = createHeadSet({ rule: CALF, use: ALL, counter: 'head', now: 0 });
    const counts: HeadCount[] = [];
    for (const f of calf) {
      const c = set.push(f).count;
      if (c) counts.push(c);
    }
    expect(counts.map((c) => c.reps)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(counts.every((c) => c.rep && c.newReps === 1 && c.partials === 0)).toBe(true);
    expect(set.counted).toBe(6);
    expect(set.summary()).toEqual({ counted: 6 });
  });

  it('after a hole, reps can arrive together: newReps says how many to speak', () => {
    // Raises with no pause at all and a hole in the first: no quiet moment to fix the speed, so
    // the held reps are counted together later.
    const frames = framesFrom(
      {
        up: (s) =>
          0.07 *
          Array.from({ length: 8 }, (_, i) => pulse(s, 2 + i * 1.0, 0.5, 0, 0.5)).reduce(
            (a, b) => a + b,
            0,
          ),
      },
      { rateHz: 50, seconds: 12, skip: (s) => s >= 2.2 && s < 2.5 },
    );
    const set = createHeadSet({ rule: CALF, use: ALL, counter: 'head', now: 0 });
    const counts: HeadCount[] = [];
    for (const f of frames) {
      const c = set.push(f).count;
      if (c) counts.push(c);
    }
    expect(counts.some((c) => c.newReps >= 2)).toBe(true);
    let total = 0;
    for (const c of counts) {
      total += c.newReps;
      expect(c.reps).toBe(total);
      expect(c.rep).toBe(c.newReps > 0);
    }
    expect(total).toBe(set.counted);
    expect(set.counted).toBeGreaterThanOrEqual(6);
  });

  it('end() counts the reps still held after a hole in the last rep, and returns them', () => {
    // 3 raises; a hole in the last top hold; Set done as the head comes down.
    const up = (s: number) =>
      0.07 *
      Array.from({ length: 3 }, (_, i) => pulse(s, 2 + i * 2.3, 0.7, 0.4, 0.8)).reduce(
        (a, b) => a + b,
        0,
      );
    const frames = framesFrom({ up }, { rateHz: 50, seconds: 8.6 }).filter(
      (f) => f.t < 7350 || f.t >= 7650,
    );
    const set = createHeadSet({ rule: CALF, use: ALL, counter: 'head', now: 0 });
    for (const f of frames) set.push(f);
    expect(set.counted).toBe(2);
    expect(set.end(8600)).toEqual({ count: { reps: 3, partials: 0, rep: true, newReps: 1 } });
    expect(set.counted).toBe(3);
    expect(set.summary()).toEqual({ counted: 3 });
    expect(set.end(8700)).toEqual({});
  });

  it('counts nothing when the Count reps switch is off, or the camera counts', () => {
    for (const [counter, use] of [
      ['head', { ...ALL, count: false }],
      ['camera', ALL],
      [null, ALL],
    ] as [HeadCounterSource, HeadUse][]) {
      const set = createHeadSet({ rule: CALF, use, counter, now: 0 });
      for (const f of calf) expect(set.push(f).count).toBeUndefined();
      expect(set.summary()).toBeUndefined();
    }
  });

  it('the camera taking over mid-set stops head counting (camera wins)', () => {
    const set = createHeadSet({ rule: CALF, use: ALL, counter: 'head', now: 0 });
    for (const f of calf) {
      if (f.t === 7000) set.setCounter('camera');
      set.push(f);
    }
    expect(set.counted).toBe(2);
    expect(set.summary()).toEqual({ counted: 2 });
  });

  it('a drift on a head-counted set is offered with the next rep, after its count word', () => {
    const rule: HeadRuleSpec = { ...CALF, still: must(STILL.still) };
    const frames = framesFrom(
      {
        up: (s) =>
          0.07 *
          Array.from({ length: 6 }, (_, i) => pulse(s, 2 + i * 2.4, 0.8, 0.4, 0.8)).reduce(
            (a, b) => a + b,
            0,
          ),
        yaw: (s) => 35 * pulse(s, 4.5, 0.3, 1.6, 0.3),
      },
      { rateHz: 25, seconds: 18 },
    );
    const set = createHeadSet({ rule, use: ALL, counter: 'head', now: 0 });
    const withSay: HeadStep[] = [];
    for (const f of frames) {
      const step = set.push(f);
      if (step.say) {
        withSay.push(step);
        set.hintResult('none', f.t);
      }
    }
    expect(withSay).toHaveLength(1);
    expect(withSay[0]?.count?.rep).toBe(true);
    expect(set.summary()).toMatchObject({ hints: 1, counted: 6 });
  });
});

describe('createHeadSet: switches, end of set, summary', () => {
  it('a switched-off use never fires; with neither still nor neck on, no stillPct', () => {
    const set = createHeadSet({
      rule: ROW,
      use: { still: false, neck: true, count: true },
      counter: 'camera',
      now: 0,
    });
    const spoken = drive(set, looksClip([4]), { repTimes: repEvery(2000, 2000, 9) });
    expect(spoken).toEqual([]);
    expect(set.summary()).toEqual({ stillPct: 100, hints: 0 });

    const off = createHeadSet({
      rule: ROW,
      use: { still: false, neck: false, count: true },
      counter: 'camera',
      now: 0,
    });
    drive(off, looksClip([4], { pitchDrops: [8] }), { repTimes: repEvery(2000, 2000, 9) });
    expect(off.summary()).toBeUndefined();
  });

  it('nothing after end(): no hint, no count, no change to the numbers (rest)', () => {
    const set = createHeadSet({ rule: STILL, use: ALL, counter: null, now: 0 });
    const frames = looksClip([12]);
    for (const f of frames.filter((x) => x.t < 10_000)) set.push(f);
    set.end(10_000);
    const before = set.summary();
    for (const f of frames.filter((x) => x.t >= 10_000)) expect(set.push(f)).toEqual({});
    expect(set.onRep(15_000)).toEqual({});
    expect(set.hintResult('none', 15_000)).toBeNull();
    expect(set.summary()).toEqual(before);
    expect(before).toEqual({ stillPct: 100, hints: 0 });
  });

  it('stillPct is a 0-100 integer share of the tracked time inside the limits', () => {
    const set = createHeadSet({ rule: STILL, use: ALL, counter: null, now: 0 });
    // 20 s, the first second is the reference; a 2 s look (≈ 1.7 s beyond 20°).
    drive(set, looksClip([10]));
    const pct = must(set.summary()?.stillPct);
    expect(Number.isInteger(pct)).toBe(true);
    expect(pct).toBeGreaterThan(85);
    expect(pct).toBeLessThan(95);
  });

  it('no frames (AirPods out the whole set): no numbers to keep', () => {
    const set = createHeadSet({ rule: STILL, use: ALL, counter: 'camera', now: 0 });
    expect(set.onRep(3000)).toEqual({});
    set.end(9000);
    expect(set.summary()).toBeUndefined();
  });

  it('rebase() takes a fresh reference: the new position is the still one', () => {
    const set = createHeadSet({ rule: PUSH, use: ALL, counter: null, now: 0 });
    // Standing for 2 s, then face down (pitch -70°) for the rest: in position from 3 s.
    const frames = framesFrom(
      { pitch: (s) => -70 * pulse(s, 2, 0.8, 100, 0.1) },
      { rateHz: 25, seconds: 14 },
    );
    let rebased = false;
    const spoken = drive(set, frames, {
      onStep: (_step, t) => {
        if (t >= 2850 && !rebased) {
          rebased = true;
          set.rebase();
        }
      },
    });
    expect(spoken).toEqual([]);
    expect(set.summary()?.stillPct).toBeGreaterThan(70);
    // Without the rebase, the plank reads as a held chin drop.
    const plain = createHeadSet({ rule: PUSH, use: ALL, counter: null, now: 0 });
    const plainSays = drive(plain, frames).map((s) => s.t);
    expect(plainSays).toHaveLength(1);
    expect(must(plainSays[0])).toBeGreaterThanOrEqual(2000 + NECK_HOLD);
  });
});

// ---------------------------------------------------------------------------------------------
// The committed clips (fixtures/headmotion): drift, clean and count clips at both rates.

const CLIPS = loadClips();
const byFolder = (folder: string) => CLIPS.filter((c) => c.folder === folder);
const truthReps = (c: Clip) => (c.meta.truth?.reps ?? []).filter((r) => r.full).map((r) => r.t);

describe('fixture clips: per-set numbers and hint timing', () => {
  const hintClips = CLIPS.filter((c) => {
    const r = headRuleFor(c.meta.exerciseId);
    return r && (r.still || r.neck);
  });

  it('there are drift, clean and dropout clips to check', () => {
    expect(hintClips.filter((c) => c.drifts > 0).length).toBeGreaterThanOrEqual(3);
    expect(hintClips.filter((c) => c.drifts === 0).length).toBeGreaterThanOrEqual(3);
  });

  it.each(hintClips.map((c) => [c.rel, c] as const))(
    '%s: camera counting → one hint at a rep after the first drift, or none',
    (_rel, clip) => {
      const rule = must(headRuleFor(clip.meta.exerciseId));
      const reps = truthReps(clip);
      const set = createHeadSet({ rule, use: ALL, counter: 'camera', now: must(clip.frames[0]).t });
      const spoken = drive(set, clip.frames, { repTimes: reps });
      set.end(must(clip.frames.at(-1)).t);
      const summary = must(set.summary());
      if (clip.drifts === 0) {
        expect(spoken).toEqual([]);
        expect(summary.hints).toBe(0);
        expect(must(summary.stillPct)).toBeGreaterThanOrEqual(97);
        return;
      }
      const first = must(clip.meta.truth?.events[0]);
      const kind = first.type;
      const hold = kind === 'drift' ? must(rule.still).holdMs : must(rule.neck).holdMs;
      // Between reps: the first counted rep after the drift has lasted its hold time.
      const expected = must(reps.find((t) => t >= first.start + hold));
      expect(spoken).toEqual([{ t: expected, text: HEAD_HINT_COPY[kind], kind }]);
      expect(summary.hints).toBe(1);
      expect(must(summary.stillPct)).toBeGreaterThan(50);
      expect(must(summary.stillPct)).toBeLessThan(97);
    },
  );

  it.each(hintClips.map((c) => [c.rel, c] as const))(
    '%s: nothing counting → spoken inside the first drift, once',
    (_rel, clip) => {
      const rule = must(headRuleFor(clip.meta.exerciseId));
      const r = setHead(clip.frames, { rule, use: ALL, counter: null });
      if (clip.drifts === 0) {
        expect(r.said).toEqual([]);
        return;
      }
      const first = must(clip.meta.truth?.events[0]);
      expect(r.said).toHaveLength(1);
      expect(must(r.said[0]).t).toBeGreaterThanOrEqual(first.start);
      expect(must(r.said[0]).t).toBeLessThanOrEqual(first.end);
      expect(r.head?.hints).toBe(1);
    },
  );

  it('the dropout clip (AirPods out mid-set) stays quiet and keeps numbers for the tracked time', () => {
    const clip = must(byFolder('curl').find((c) => c.rel.includes('dropout')));
    const r = setHead(clip.frames, {
      rule: STILL,
      use: ALL,
      counter: 'camera',
      repTimes: truthReps(clip),
    });
    expect(r.said).toEqual([]);
    expect(r.head).toEqual({ stillPct: expect.any(Number), hints: 0 });
    expect(must(r.head?.stillPct)).toBeGreaterThanOrEqual(97);
  });

  const countClips = CLIPS.filter((c) => headRuleFor(c.meta.exerciseId)?.count);

  it.each(countClips.map((c) => [c.rel, c] as const))(
    '%s: head-counted reps exact, partials not counted, no hint',
    (_rel, clip) => {
      const rule = must(headRuleFor(clip.meta.exerciseId));
      const r = setHead(clip.frames, { rule, use: ALL, counter: 'head' });
      expect(r.head).toEqual({ counted: clip.reps });
      expect(r.partials).toBe(clip.partials);
      expect(r.said).toEqual([]);
    },
  );

  it('the same clip at 50 Hz and 25 Hz jittered gives the same numbers', () => {
    for (const folder of ['curl', 'calf-raise']) {
      const pairs = byFolder(folder).filter(
        (c) => c.drifts === 0 && !c.rel.includes('dropout') && c.partials === 0,
      );
      expect(pairs.length, folder).toBe(2);
      const results = pairs.map((c) => {
        const rule = must(headRuleFor(c.meta.exerciseId));
        return setHead(c.frames, {
          rule,
          use: ALL,
          counter: rule.count ? 'head' : 'camera',
          repTimes: truthReps(c),
        });
      });
      expect(results[0]?.head?.counted, folder).toBe(results[1]?.head?.counted);
      expect(results[0]?.said, folder).toEqual([]);
      expect(results[1]?.said, folder).toEqual([]);
    }
    // The hint lands on the same rep in both; the jittered clip's times are a few ms off, so
    // compare within one 25 Hz frame (whichever file sorts first).
    const looks = byFolder('curl').filter((c) => c.drifts > 0);
    expect(looks.length).toBe(2);
    const said = looks.map((c) =>
      setHead(c.frames, {
        rule: STILL,
        use: ALL,
        counter: 'camera',
        repTimes: truthReps(c),
      }).said.map((s) => s.t - must(c.frames[0]).t),
    );
    const [a = [], b = []] = said;
    expect(a.length).toBeGreaterThan(0);
    expect(a.length).toBe(b.length);
    a.forEach((t, i) => expect(Math.abs(t - must(b[i])), `hint ${i}`).toBeLessThanOrEqual(40));
  });
});
