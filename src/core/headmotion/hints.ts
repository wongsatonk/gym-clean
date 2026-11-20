// One set of AirPods head motion (SPEC M14 goals 5, 6, 8; PROGRESS M14 task 10). Pure: the
// caller feeds HeadFrames from the bridge and reports counted reps and what became of each hint;
// this owns the attitude tracker, the still / neck detector and the head rep counter, decides
// when a head hint is said, and keeps the per-set numbers for SetLog.head.
//
// When a hint is said (SPEC M14 goal 6):
//  - A drift ('drift' = head still, 'neck' = neck neutral) is held until the next counted rep:
//    the camera's (`onRep`) or the head counter's (returned by `push` with that rep's count, so the
//    count word goes first and the hint queues behind it). `push` never offers a hint while a
//    counter runs, so a hint never lands mid-rep or over a count word.
//  - Nothing counting: said from `push` as soon as the detector fires (the drift has lasted the
//    rule's hold time).
//  - At most once per set per kind. One hint per release point; a second kind waits for the next.
//  - Shared cooldown: through the camera view, its own coach-speech policy decides ('dropped' =
//    inside the camera hints' gap). Without one ('none'), this set's own `createCoachSpeech`
//    policy (src/core/coachSpeech.ts, same rules) gates it and `hintResult` returns the line for
//    the voice queue (kind 'hint': it queues and never cuts a count).
//  - 'dropped' / 'off', and a 'waiting' hint never confirmed by `hintSpoken`, are offered again at
//    the next release point (the next counted rep; with nothing counting, NO_COUNT_RETRY_MS after
//    the last offer).
//  - Nothing after `end` (SET_DONE, pause, leaving): a held hint is dropped, rest stays quiet.
//
// Times are the HeadFrame.t clock (epoch ms, src/native/headMotion.ts): pass Date.now()-style
// times to onRep / hintResult / hintSpoken / end.
import { createCoachSpeech } from '../coachSpeech';
import type { HeadRuleSpec } from '../exercises/headRules';
import type { HeadFrame, SetLog } from '../types';
import { createAttitudeTracker } from './attitude';
import { HEAD_HINT_COPY, type HeadHintKind } from './copy';
import { createDriftDetector, stillPct } from './drift';
import { createHeadCounter, type HeadCountEvent, type HeadCounter } from './headCounter';

export type { HeadHintKind } from './copy';

/** Who counts this set's reps: `repCounterFor` (src/core/exercises/headRules.ts). */
export type HeadCounterSource = 'camera' | 'head' | null;

/** The switches in use (`headUses` in src/data/wristEars.ts). */
export type HeadUse = { still: boolean; neck: boolean; count: boolean };

/** A head hint to deliver now. */
export type HeadSay = { text: string; kind: HeadHintKind };

/**
 * Head-counted reps changed (counter 'head'): feed SET_COUNTED. `newReps`: full reps counted by
 * this call, usually 0 or 1; after an AirPods hole, reps held until a quiet moment can arrive
 * together (speak each: reps − newReps + 1 … reps). `rep`: newReps > 0.
 */
export type HeadCount = { reps: number; partials: number; rep: boolean; newReps: number };

/** What one call produced. With both, speak the count word first, then deliver the hint. */
export type HeadStep = { count?: HeadCount; say?: HeadSay };

/**
 * What became of an offered hint: cameraView's `hint()` result (OutsideHintResult, task 25a), or
 * 'none' when no camera view speaks it (camera off, or a view with no coach speech).
 */
export type HeadHintResult = 'spoken' | 'waiting' | 'dropped' | 'off' | 'none';

export type HeadSummary = NonNullable<SetLog['head']>;

export type HeadSetOptions = {
  /** `headRuleFor(exerciseId)`. */
  rule: HeadRuleSpec;
  use: HeadUse;
  counter: HeadCounterSource;
  /** Set start (START_SET): frames measured before it are ignored. */
  now: number;
};

export type HeadSet = {
  /** A frame from the bridge (any rate, uneven spacing, gaps). */
  push(frame: HeadFrame): HeadStep;
  /** The camera counted a rep (its count word has just started): a held hint may go now. */
  onRep(now: number): HeadStep;
  /**
   * Report what became of the last `say`. For 'none' this set's own policy decides: it returns
   * the hint to speak on the voice queue now (kind 'hint'), or null (inside the gap; retried).
   */
  hintResult(result: HeadHintResult, now: number): HeadSay | null;
  /** A 'waiting' hint reached the voice (cameraView's `onSpoken`). */
  hintSpoken(kind: HeadHintKind, now: number): void;
  /** The counter changed mid-set (camera opened or closed): the camera wins. */
  setCounter(counter: HeadCounterSource): void;
  /** Take a fresh reference from the next second of frames (in position, e.g. a plank). */
  rebase(): void;
  /**
   * The set is over (or paused / left): nothing more is said or counted after this. Returns the
   * reps still held after an AirPods hole (counter 'head'), now counted: feed SET_COUNTED.
   */
  end(now: number): HeadStep;
  /** SetLog.head, or undefined when nothing was measured (AirPods out, nothing in use). */
  summary(): HeadSummary | undefined;
  readonly counted: number;
  readonly partials: number;
};

/**
 * With nothing counting, a missed hint is offered again this long after the last offer: the
 * camera hints' gap (createCoachSpeech's default `hintGapMs`), so a retry isn't dropped again.
 */
export const NO_COUNT_RETRY_MS = 6000;

type KindState = 'idle' | 'pending' | 'offered' | 'waiting' | 'done';

const KINDS: readonly HeadHintKind[] = ['drift', 'neck'];

export function createHeadSet(opts: HeadSetOptions): HeadSet {
  const { rule, use } = opts;
  const startT = opts.now;
  let source = opts.counter;

  const tracker = createAttitudeTracker();
  const detector = createDriftDetector(rule, { still: use.still, neck: use.neck });
  const countRule = use.count ? rule.count : undefined;
  const counter: HeadCounter | null = countRule ? createHeadCounter(countRule) : null;
  const hintsInUse = Boolean((rule.still && use.still) || (rule.neck && use.neck));
  /** The voice-lane gate: the same rules as the camera view's policy. */
  const voice = createCoachSpeech();

  const state: Record<HeadHintKind, KindState> = { drift: 'idle', neck: 'idle' };
  const since: Record<HeadHintKind, number> = { drift: 0, neck: 0 };
  let offered: HeadHintKind | null = null;
  let lastOfferT = -Infinity;
  let hints = 0;
  let headCounted = false;
  let closed = false;

  const sayOf = (kind: HeadHintKind): HeadSay => ({ text: HEAD_HINT_COPY[kind], kind });

  /** Record a hint start in the voice-lane policy too, so a later voice-lane hint keeps the gap. */
  function note(kind: HeadHintKind, now: number): void {
    for (const d of voice.hint(HEAD_HINT_COPY[kind], now)) {
      if (d.action === 'speak') voice.ended(d.id, now);
    }
  }

  function done(kind: HeadHintKind): void {
    state[kind] = 'done';
    hints++;
    if (offered === kind) offered = null;
  }

  /** A release point: offer the oldest held hint, if any. */
  function release(now: number): HeadSay | undefined {
    // An offer with no result, or a 'waiting' one never confirmed, was missed.
    for (const k of KINDS)
      if (state[k] === 'offered' || state[k] === 'waiting') state[k] = 'pending';
    offered = null;
    const next = KINDS.filter((k) => state[k] === 'pending').sort((a, b) => since[a] - since[b])[0];
    if (next === undefined) return undefined;
    state[next] = 'offered';
    offered = next;
    lastOfferT = now;
    return sayOf(next);
  }

  const counting = () => source === 'head' && counter !== null;

  /** The counter's events as a HeadCount (with `before` reps already counted in this call). */
  function countOf(events: readonly HeadCountEvent[], before: number): HeadCount | undefined {
    if (events.length === 0 || !counter) return undefined;
    const newReps = before + events.filter((e) => e.type === 'rep').length;
    return { reps: counter.reps, partials: counter.partials, rep: newReps > 0, newReps };
  }

  return {
    push(frame) {
      if (closed || frame.t < startT) return {};
      const step: HeadStep = {};
      let newReps = 0;
      for (const s of tracker.push(frame)) {
        for (const ev of detector.push(s)) {
          if (ev.type !== 'drift' && ev.type !== 'neck') continue;
          if (state[ev.type] !== 'idle') continue;
          state[ev.type] = 'pending';
          since[ev.type] = ev.t;
        }
        if (!counting() || counter === null) continue;
        headCounted = true;
        const count = countOf(counter.push(s), newReps);
        if (count) {
          newReps = count.newReps;
          step.count = count;
        }
      }
      let say: HeadSay | undefined;
      if (counting()) {
        if (newReps > 0) say = release(frame.t);
      } else if (source === null) {
        const held = KINDS.some((k) => state[k] === 'pending');
        if (held && offered === null && frame.t - lastOfferT >= NO_COUNT_RETRY_MS) {
          say = release(frame.t);
        }
      }
      if (say) step.say = say;
      return step;
    },

    onRep(now) {
      if (closed || source === 'head') return {};
      const say = release(now);
      return say ? { say } : {};
    },

    hintResult(result, now) {
      if (closed || offered === null) return null;
      const kind = offered;
      offered = null;
      switch (result) {
        case 'spoken':
          note(kind, now);
          done(kind);
          return null;
        case 'waiting':
          state[kind] = 'waiting';
          return null;
        case 'dropped':
        case 'off':
          state[kind] = 'pending';
          return null;
        case 'none': {
          const go = voice.hint(HEAD_HINT_COPY[kind], now).find((d) => d.action === 'speak');
          if (!go) {
            state[kind] = 'pending';
            return null;
          }
          // The voice queue orders it behind any count word; the policy only keeps the gap.
          voice.ended(go.id, now);
          done(kind);
          return sayOf(kind);
        }
      }
    },

    hintSpoken(kind, now) {
      if (closed) return;
      const s = state[kind];
      if (s === 'idle' || s === 'done') return;
      note(kind, now);
      done(kind);
    },

    setCounter(next) {
      source = next;
    },

    rebase() {
      tracker.rebase();
    },

    end() {
      if (closed) return {};
      const step: HeadStep = {};
      if (counting() && counter) {
        const count = countOf(counter.flush(), 0);
        if (count) step.count = count;
      }
      closed = true;
      offered = null;
      for (const k of KINDS) if (state[k] !== 'done') state[k] = 'idle';
      return step;
    },

    summary() {
      const out: HeadSummary = {};
      const pct = stillPct(detector.stats());
      if (pct !== undefined) {
        out.stillPct = pct;
        if (hintsInUse) out.hints = hints;
      }
      if (headCounted && counter) out.counted = counter.reps;
      return Object.keys(out).length > 0 ? out : undefined;
    },

    get counted() {
      return counter?.reps ?? 0;
    },
    get partials() {
      return counter?.partials ?? 0;
    },
  };
}

export type SetHeadOptions = Omit<HeadSetOptions, 'now'> & {
  /** Camera rep times (counter 'camera'). */
  repTimes?: readonly number[];
  /** Delivers a say (default 'none': the voice lane). */
  deliver?: (say: HeadSay, t: number) => HeadHintResult;
};

export type SetHeadResult = {
  /** Hints handed to the voice, and when. */
  said: (HeadSay & { t: number })[];
  head: HeadSummary | undefined;
  reps: number;
  partials: number;
};

/** Batch form over a recorded set (fixtures, tests): one HeadSet from the first frame to the last. */
export function setHead(frames: readonly HeadFrame[], opts: SetHeadOptions): SetHeadResult {
  const first = frames[0];
  const set = createHeadSet({ ...opts, now: first ? first.t : 0 });
  const said: SetHeadResult['said'] = [];
  const reps = [...(opts.repTimes ?? [])].sort((a, b) => a - b);
  let r = 0;
  const deliver = (step: HeadStep, t: number) => {
    const say = step.say;
    if (!say) return;
    const result = opts.deliver ? opts.deliver(say, t) : 'none';
    if (result === 'spoken') said.push({ ...say, t });
    const voiced = set.hintResult(result, t);
    if (voiced) said.push({ ...voiced, t });
  };
  for (const f of frames) {
    for (; r < reps.length && (reps[r] ?? Infinity) <= f.t; r++) {
      const t = reps[r] ?? f.t;
      deliver(set.onRep(t), t);
    }
    deliver(set.push(f), f.t);
  }
  const last = frames.at(-1);
  set.end(last ? last.t : 0);
  return { said, head: set.summary(), reps: set.counted, partials: set.partials };
}
