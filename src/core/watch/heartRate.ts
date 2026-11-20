/**
 * M14 heart rate on the phone (SPEC M14 Goal 4, Data model, recovery rule). Pure: every function
 * takes samples on the **phone clock** (the caller maps watch time with the protocol's clock
 * offset first) and `now` as an argument.
 *
 * Privacy: raw samples live in an in-memory session buffer only (`mergeSamples`), dropped when the
 * session ends; what is kept is the per-set summary on `SetLog.hr` (backed up like sets, never
 * sent to a coach/brain, the dev log, the copy report or share images).
 *
 * Late samples: the watch batches samples (~5 s), so the last seconds of a set usually arrive
 * after Set done. Keep the session buffer and call `attachLate(logs, buffer)` on each batch: it
 * recomputes the summary of every saved set whose window gained samples.
 */
import type { HrSample, SetLog, WatchSettings } from '../types';
import { RECOVERY_LINE } from './copy';
import { HR_RULES, type HrRules } from './hrRules';

export type SetHr = NonNullable<SetLog['hr']>;
type Window = Pick<SetLog, 'startedAt' | 'endedAt'>;

const valid = (s: HrSample, rules: HrRules): boolean =>
  Number.isFinite(s.t) &&
  Number.isFinite(s.bpm) &&
  s.bpm >= rules.validBpm.low &&
  s.bpm <= rules.validBpm.high;

function median(values: readonly number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 === 1 ? (v[mid] ?? 0) : ((v[mid - 1] ?? 0) + (v[mid] ?? 0)) / 2;
}

/**
 * Adds a batch to the in-memory session buffer: sorted by time, one sample per timestamp,
 * implausible readings dropped. Returns `buffer` itself when nothing new arrives.
 */
export function mergeSamples(
  buffer: readonly HrSample[],
  incoming: readonly HrSample[],
  rules: HrRules = HR_RULES,
): readonly HrSample[] {
  const seen = new Set(buffer.map((s) => s.t));
  const fresh = incoming.filter((s) => {
    if (!valid(s, rules) || seen.has(s.t)) return false;
    seen.add(s.t);
    return true;
  });
  if (fresh.length === 0) return buffer;
  return [...buffer, ...fresh.map((s) => ({ t: s.t, bpm: s.bpm }))].sort((a, b) => a.t - b.t);
}

/** Per-set average and highest reading inside `startedAt..endedAt` (both ends included). */
export function setHr(
  samples: readonly HrSample[],
  set: Window,
  rules: HrRules = HR_RULES,
): SetHr | undefined {
  const inSet = samples.filter((s) => s.t >= set.startedAt && s.t <= set.endedAt && valid(s, rules));
  if (inSet.length < rules.minSetSamples) return undefined;
  const sum = inSet.reduce((acc, s) => acc + s.bpm, 0);
  return {
    avgBpm: Math.round(sum / inSet.length),
    maxBpm: Math.round(Math.max(...inSet.map((s) => s.bpm))),
    samples: inSet.length,
  };
}

/**
 * The log as saved at Set done: with `hr` when Heart rate in the app is on and the set has enough
 * samples, else the log unchanged. Never mutates the input.
 */
export function withSetHr<L extends SetLog>(
  log: L,
  samples: readonly HrSample[],
  settings: Pick<WatchSettings, 'hrInApp'>,
  rules: HrRules = HR_RULES,
): L {
  if (!settings.hrInApp) return log;
  const hr = setHr(samples, log, rules);
  return hr ? { ...log, hr } : log;
}

const sameHr = (a: SetHr | undefined, b: SetHr | undefined): boolean =>
  a?.avgBpm === b?.avgBpm && a?.maxBpm === b?.maxBpm && a?.samples === b?.samples;

/**
 * Saved sets whose summary changes with the current buffer (late samples), each with its new
 * `hr`. Persist with `attachSetHr` (src/data/setHr.ts) and update the in-memory log the same way.
 */
export function attachLate<L extends SetLog>(
  logs: readonly L[],
  samples: readonly HrSample[],
  rules: HrRules = HR_RULES,
): { log: L; hr: SetHr }[] {
  const out: { log: L; hr: SetHr }[] = [];
  for (const log of logs) {
    const hr = setHr(samples, log, rules);
    if (hr && !sameHr(hr, log.hr)) out.push({ log, hr });
  }
  return out;
}

/** The newest sample at or before `now`, if it is fresh (the link is up). */
function newest(samples: readonly HrSample[], now: number, rules: HrRules): HrSample | undefined {
  for (let i = samples.length - 1; i >= 0; i--) {
    const s = samples[i];
    if (!s || s.t > now || !valid(s, rules)) continue;
    return now - s.t <= rules.maxSampleAgeMs ? s : undefined;
  }
  return undefined;
}

/** The current heart rate for the Rest screen (rounded), or nothing when no fresh sample. */
export function latestBpm(
  samples: readonly HrSample[],
  now: number,
  rules: HrRules = HR_RULES,
): number | undefined {
  const s = newest(samples, now, rules);
  return s ? Math.round(s.bpm) : undefined;
}

/** Median of the samples in the window ending at sample `end` (exclusive start). */
function windowMedian(
  samples: readonly HrSample[],
  end: number,
  rules: HrRules,
): number | null {
  const inWin = samples.filter(
    (s) => s.t <= end && s.t > end - rules.medianWindowMs && valid(s, rules),
  );
  return inWin.length >= rules.minWindowSamples ? median(inWin.map((s) => s.bpm)) : null;
}

/** The 5 s median ending at the newest fresh sample, or null (nothing fresh). */
export function recentMedian(
  samples: readonly HrSample[],
  now: number,
  rules: HrRules = HR_RULES,
): number | null {
  const last = newest(samples, now, rules);
  return last ? windowMedian(samples, last.t, rules) : null;
}

/**
 * Lowest 5 s median in the minute before the session's first working set (warm-ups don't anchor
 * it), or null: no working set yet, or too few samples in that minute.
 */
export function sessionBaseline(
  samples: readonly HrSample[],
  logs: readonly Pick<SetLog, 'startedAt' | 'warmup'>[],
  rules: HrRules = HR_RULES,
): number | null {
  const working = logs.filter((l) => l.warmup !== true).map((l) => l.startedAt);
  if (working.length === 0) return null;
  const anchor = Math.min(...working);
  const minute = samples.filter(
    (s) => s.t >= anchor - rules.baselineWindowMs && s.t < anchor && valid(s, rules),
  );
  if (minute.length < rules.baselineMinSamples) return null;
  let low: number | null = null;
  for (const s of minute) {
    const m = windowMedian(minute, s.t, rules);
    if (m !== null && (low === null || m < low)) low = m;
  }
  return low;
}

/** The heart rate the 5 s median must reach: baseline + 30% of the rise, else max − 25 bpm. */
export function recoveryThreshold(
  setMaxBpm: number,
  baseline: number | null,
  rules: HrRules = HR_RULES,
): number {
  if (baseline === null) return setMaxBpm - rules.fallbackDropBpm;
  return baseline + rules.riseFraction * Math.max(0, setMaxBpm - baseline);
}

/** The rest as the recovery rule sees it (phone clock; rest time excludes pauses). */
export type RecoveryRest = {
  now: number;
  /** `restElapsedMs(state, now)`. */
  elapsedMs: number;
  /** `state.restTargetSec` (includes any +30 s). */
  targetSec: number;
  paused: boolean;
  /** The line already showed in this rest (once per rest). */
  fired: boolean;
  /** The highest reading of the set just done (`setHr(...).maxBpm`); none → no line. */
  setMaxBpm?: number;
};

/** SPEC M14 recovery rule: ≥ 45 s rested, ≥ 15 s left, 5 s median at or under the threshold. */
export function recoveryReady(
  rest: RecoveryRest,
  samples: readonly HrSample[],
  baseline: number | null,
  rules: HrRules = HR_RULES,
): boolean {
  if (rest.fired || rest.paused || rest.setMaxBpm === undefined) return false;
  if (rest.elapsedMs < rules.minRestMs) return false;
  if (rest.targetSec * 1000 - rest.elapsedMs < rules.minLeftMs) return false;
  const m = recentMedian(samples, rest.now, rules);
  return m !== null && m <= recoveryThreshold(rest.setMaxBpm, baseline, rules);
}

export type RestHrInput = {
  settings: Pick<WatchSettings, 'hrInApp' | 'recoveryHint' | 'sayRecovery'>;
  /** The in-memory session buffer, phone clock. */
  samples: readonly HrSample[];
  now: number;
  rest: { elapsedMs: number; targetSec: number; paused: boolean };
  /** The set just done (the last log); none before the first set. */
  lastSet?: Window;
  /** The session's logs so far (for the baseline). */
  logs: readonly Pick<SetLog, 'startedAt' | 'warmup'>[];
  /** The line already showed in this rest. */
  fired: boolean;
};

/**
 * What the Rest screen, the camera rest panel and the watch snapshot show during rest: `bpm`
 * (the heart-rate line), `recovery` (the line, once fired it stays for the rest), `fire` (true
 * once, the moment it fires: haptic/voice then, and the caller sets `fired`), `say` (the text to
 * speak, only with Say it on). Nothing at all with Heart rate in the app off.
 */
export type RestHrView = { bpm?: number; recovery?: string; fire: boolean; say?: string };

export function restHrView(input: RestHrInput, rules: HrRules = HR_RULES): RestHrView {
  const { settings } = input;
  if (!settings.hrInApp) return { fire: false };
  const bpm = latestBpm(input.samples, input.now, rules);
  const view: RestHrView = { fire: false };
  if (bpm !== undefined) view.bpm = bpm;
  if (!settings.recoveryHint) return view;
  if (input.fired) return { ...view, recovery: RECOVERY_LINE };
  const setMaxBpm = input.lastSet ? setHr(input.samples, input.lastSet, rules)?.maxBpm : undefined;
  const ready = recoveryReady(
    {
      now: input.now,
      elapsedMs: input.rest.elapsedMs,
      targetSec: input.rest.targetSec,
      paused: input.rest.paused,
      fired: false,
      ...(setMaxBpm !== undefined ? { setMaxBpm } : {}),
    },
    input.samples,
    sessionBaseline(input.samples, input.logs, rules),
    rules,
  );
  if (!ready) return view;
  return {
    ...view,
    recovery: RECOVERY_LINE,
    fire: true,
    ...(settings.sayRecovery ? { say: RECOVERY_LINE } : {}),
  };
}

/** Sample-weighted average over every set with `hr` (warm-ups included), for the Summary. */
export function sessionAvgBpm(logs: readonly Pick<SetLog, 'hr'>[]): number | undefined {
  let n = 0;
  let sum = 0;
  for (const l of logs) {
    if (!l.hr || l.hr.samples <= 0) continue;
    n += l.hr.samples;
    sum += l.hr.avgBpm * l.hr.samples;
  }
  return n > 0 ? Math.round(sum / n) : undefined;
}
