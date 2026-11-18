/**
 * M14 heart-rate rules as data (SPEC M14 "Recovery rule"; provisional, tuned at Checkpoint L).
 *
 * Recovery line: after ≥ 45 s of rest and with ≥ 15 s left, the 5 s median heart rate is
 * ≤ baseline + 30% of (the set's highest reading − baseline); baseline = the lowest 5 s median in
 * the minute before the session's first working set, else the set's highest − 25 bpm. Once per
 * rest. All times come from sample timestamps (phone clock), never sample counts.
 */
export type HrRules = Readonly<{
  /** A set gets `SetLog.hr` only with at least this many samples inside its window. */
  minSetSamples: number;
  /** The line waits until the rest has run this long (pauses excluded). */
  minRestMs: number;
  /** …and only fires while at least this much of the rest target is left. */
  minLeftMs: number;
  /** The median window, ending at the newest sample. */
  medianWindowMs: number;
  /** Samples a median window needs (the watch sends about one every 1–5 s). */
  minWindowSamples: number;
  /** A newest sample older than this (link down) means "no current heart rate". */
  maxSampleAgeMs: number;
  /** Share of the set's rise above the baseline that may remain. */
  riseFraction: number;
  /** The baseline looks at this long before the first working set. */
  baselineWindowMs: number;
  /** Samples the baseline minute needs, else there is no baseline. */
  baselineMinSamples: number;
  /** No baseline: the line fires this many bpm under the set's highest reading. */
  fallbackDropBpm: number;
  /** Readings outside this range are dropped as sensor noise. */
  validBpm: Readonly<{ low: number; high: number }>;
}>;

export const HR_RULES: HrRules = Object.freeze({
  minSetSamples: 3,
  minRestMs: 45_000,
  minLeftMs: 15_000,
  medianWindowMs: 5_000,
  minWindowSamples: 1,
  maxSampleAgeMs: 10_000,
  riseFraction: 0.3,
  baselineWindowMs: 60_000,
  baselineMinSamples: 3,
  fallbackDropBpm: 25,
  validBpm: Object.freeze({ low: 25, high: 250 }),
});
