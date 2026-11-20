import { describe, expect, it } from 'vitest';
import exercisesJson from '../../data/exercises.json';
import programJson from '../../data/program.json';
import { headRuleFor } from './headRules';
import { HISTORY_LIFTS, isHistoryLift, isOneSided, ruleFor } from './index';

// Decision 2026-11-18 ("Add to app"): lifts from his imported training log that the catalog
// lacked, vendored so history and the Library show them and they can be logged again. They are
// history/Library exercises only: never in the program, never picked by the coach.
const ids = new Set((exercisesJson as { id: string }[]).map((e) => e.id));
const programIds = new Set(programJson.days.flatMap((d) => d.exercises.map((e) => e.exerciseId)));

describe('HISTORY_LIFTS', () => {
  it('lists the seven imported-log lifts', () => {
    expect([...HISTORY_LIFTS]).toEqual([
      'Smith_Machine_Bench_Press',
      'Smith_Machine_Incline_Bench_Press',
      'Smith_Machine_Close-Grip_Bench_Press',
      'Bent_Over_Barbell_Row',
      'Smith_Machine_Bent_Over_Row',
      'Romanian_Deadlift',
      'Barbell_Hip_Thrust',
    ]);
    expect(Object.isFrozen(HISTORY_LIFTS)).toBe(true);
  });

  it('every id is in exercises.json and none is in the program', () => {
    for (const id of HISTORY_LIFTS) {
      expect(ids.has(id), id).toBe(true);
      expect(programIds.has(id), id).toBe(false);
    }
  });

  it('isHistoryLift reads the list (own ids only)', () => {
    expect(isHistoryLift('Romanian_Deadlift')).toBe(true);
    expect(isHistoryLift('Dumbbell_Bench_Press')).toBe(false);
    expect(isHistoryLift('Nope')).toBe(false);
    expect(isHistoryLift('')).toBe(false);
    expect(isHistoryLift('toString')).toBe(false);
  });

  it('are counted by hand: no camera rule, no head rule, two-sided', () => {
    for (const id of HISTORY_LIFTS) {
      expect(ruleFor(id), id).toBeUndefined();
      expect(headRuleFor(id), id).toBeUndefined();
      expect(isOneSided(id), id).toBe(false);
    }
  });
});
