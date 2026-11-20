// Decision 2026-11-18 ("Add to app"): lifts from his imported training log that the catalog
// lacked, vendored verbatim from free-exercise-db (f00c92c) so history shows them by name, the
// Library lists them, and they can be logged again. They are history and Library exercises
// only: never in the program, and the coach never picks them (swap candidates, go-easy swaps,
// focus blocks, starter plans; see `coachCanPick` in src/core/trainer/swapCandidates.ts).

/** Exercise ids (src/data/exercises.json) that stay out of everything the coach builds. */
export const HISTORY_LIFTS: readonly string[] = Object.freeze([
  'Smith_Machine_Bench_Press',
  'Smith_Machine_Incline_Bench_Press',
  'Smith_Machine_Close-Grip_Bench_Press',
  'Bent_Over_Barbell_Row',
  'Smith_Machine_Bent_Over_Row',
  'Romanian_Deadlift',
  // His hip-thrust machine; upstream has no machine entry, the barbell one is closest.
  'Barbell_Hip_Thrust',
]);

const HISTORY_SET: ReadonlySet<string> = new Set(HISTORY_LIFTS);

export function isHistoryLift(exerciseId: string): boolean {
  return HISTORY_SET.has(exerciseId);
}
