// AirPods head-motion rules per exercise, as data (SPEC M14 goals 5-6, PROGRESS M14 task 9).
// `still` → "Keep your head still." (yaw / roll), `neck` → "Keep your neck long, eyes ahead."
// (pitch), `count` → head-counted reps (vertical movement) for moves the camera can't see well.
// Angles are relative to the set's first second (src/core/headmotion/attitude.ts).
//
// PROVISIONAL: tuned on the synthetic clips in fixtures/headmotion/synthetic only (M14 task 9).
// His AirPods clips (task 28) retune these in task 29; a count rule turns `ready` only when real
// clips count ≥ 90% of sets exactly. Nothing on the one-sided list (src/core/exercises/oneSided.ts)
// gets a rule: one-arm rows and concentration curls turn the head toward the working side, and
// SPEC M14 keeps head counting off one-sided sets.
import type { HeadRule } from '../types';
import { HEAD_COUNT_DEFAULTS, type HeadCountRule } from '../headmotion/headCounter';
import { ruleFor } from './index';

/** A HeadRule whose `count` carries its thresholds (assignable to HeadRule). */
export type HeadRuleSpec = Omit<HeadRule, 'count'> & { count?: HeadCountRule };

/**
 * Head still: a deliberate look away (35° held 1.3 s in the synthetic clips) fires; the wander of
 * a still head (±3°, and ±2° of roll from turning with the chin a little down) doesn't.
 */
export const HEAD_STILL: NonNullable<HeadRule['still']> = {
  maxYawDeg: 20,
  maxRollDeg: 15,
  holdMs: 1000,
};

/** Neck neutral: a 30° chin drop held 1.2 s fires; the 3° nod of each push-up doesn't. */
export const HEAD_NECK: NonNullable<HeadRule['neck']> = { maxPitchDeg: 15, holdMs: 800 };

/** Goblet squat: the head tips a little with the torso as you sit down; a wider band. */
const HEAD_NECK_SQUAT: NonNullable<HeadRule['neck']> = { maxPitchDeg: 25, holdMs: 800 };

/**
 * Calf raise: the head rises with the heels (7 cm in the synthetic clips; measured 4.4-9.3 cm
 * there, half raises 1.8-2.4 cm).
 */
const CALF_COUNT: HeadCountRule = {
  ...HEAD_COUNT_DEFAULTS,
  signal: 'vertical',
  status: 'learning',
  fullRise: 3.5,
  partialRise: 1.2,
};

/**
 * Shrug: the head rises with the shoulders (4.5 cm in the synthetic clips; measured 3.2-7.2 cm,
 * half shrugs 2.0 cm, one read 3.3 cm but never came back down far enough and stays a partial).
 */
const SHRUG_COUNT: HeadCountRule = {
  ...HEAD_COUNT_DEFAULTS,
  signal: 'vertical',
  status: 'learning',
  fullRise: 2.5,
  partialRise: 0.8,
};

export const HEAD_RULES: Readonly<Record<string, HeadRuleSpec>> = Object.freeze({
  // Head still.
  Dumbbell_Bicep_Curl: { still: HEAD_STILL },
  Hammer_Curls: { still: HEAD_STILL },
  Incline_Dumbbell_Curl: { still: HEAD_STILL },
  Seated_Dumbbell_Press: { still: HEAD_STILL },
  Dumbbell_Shoulder_Press: { still: HEAD_STILL },
  Side_Lateral_Raise: { still: HEAD_STILL },
  Standing_Dumbbell_Triceps_Extension: { still: HEAD_STILL },
  // Head still + neck neutral.
  Seated_Cable_Rows: { still: HEAD_STILL, neck: HEAD_NECK },
  'Bent_Over_Two-Dumbbell_Row': { still: HEAD_STILL, neck: HEAD_NECK },
  // Neck neutral.
  Pushups: { neck: HEAD_NECK },
  Goblet_Squat: { neck: HEAD_NECK_SQUAT },
  // Head-counted (learning).
  Standing_Calf_Raises: { count: CALF_COUNT },
  Standing_Dumbbell_Calf_Raise: { count: CALF_COUNT },
  Smith_Machine_Calf_Raise: { count: CALF_COUNT },
  Dumbbell_Shrug: { count: SHRUG_COUNT },
});

/** The exercise's head rule, undefined when it has none. */
export function headRuleFor(exerciseId: string): HeadRuleSpec | undefined {
  return Object.prototype.hasOwnProperty.call(HEAD_RULES, exerciseId)
    ? HEAD_RULES[exerciseId]
    : undefined;
}

/**
 * Who counts this set's reps (SPEC M14: "The camera wins when an exercise has both"). `cameraOn`:
 * the camera is running for the set. `headCount`: AirPods on with the Count reps switch on and
 * head frames flowing. Null: nobody (manual count).
 */
export function repCounterFor(
  exerciseId: string,
  opts: { cameraOn: boolean; headCount: boolean },
): 'camera' | 'head' | null {
  if (opts.cameraOn && ruleFor(exerciseId)) return 'camera';
  if (opts.headCount && headRuleFor(exerciseId)?.count) return 'head';
  return null;
}
