import { describe, expect, it } from 'vitest';
import { exerciseById } from '../../data/catalog';
import type { HeadRule } from '../types';
import { detectDrift } from '../headmotion/drift';
import { countHeadReps } from '../headmotion/headCounter';
import { loadClips, must } from '../headmotion/clips.testutil';
import { HEAD_RULES, headRuleFor, repCounterFor } from './headRules';
import { ruleFor } from './index';
import { ONE_SIDED } from './oneSided';

const ids = Object.keys(HEAD_RULES);
const withPart = (part: keyof HeadRule) => ids.filter((id) => HEAD_RULES[id]?.[part]).sort();

describe('head rules (SPEC M14 goal 6, data)', () => {
  it('every id is a catalog exercise', () => {
    for (const id of ids) expect(exerciseById(id), id).toBeDefined();
  });

  it('head still: curls, rows, presses, lateral raise, triceps extension (two-sided only)', () => {
    expect(withPart('still')).toEqual(
      [
        'Dumbbell_Bicep_Curl',
        'Hammer_Curls',
        'Incline_Dumbbell_Curl',
        'Seated_Cable_Rows',
        'Bent_Over_Two-Dumbbell_Row',
        'Seated_Dumbbell_Press',
        'Dumbbell_Shoulder_Press',
        'Side_Lateral_Raise',
        'Standing_Dumbbell_Triceps_Extension',
      ].sort(),
    );
  });

  it('neck neutral: push-up, rows, bent-over row, goblet squat', () => {
    expect(withPart('neck')).toEqual(
      ['Pushups', 'Seated_Cable_Rows', 'Bent_Over_Two-Dumbbell_Row', 'Goblet_Squat'].sort(),
    );
  });

  it('head-counted: the three standing calf raises and the dumbbell shrug, all learning', () => {
    expect(withPart('count')).toEqual(
      [
        'Standing_Calf_Raises',
        'Standing_Dumbbell_Calf_Raise',
        'Smith_Machine_Calf_Raise',
        'Dumbbell_Shrug',
      ].sort(),
    );
    for (const id of withPart('count')) {
      const c = must(HEAD_RULES[id]?.count, id);
      expect(c.status, id).toBe('learning');
      expect(c.signal, id).toBe('vertical');
      expect(c.partialRise, id).toBeGreaterThan(0);
      expect(c.partialRise, id).toBeLessThan(c.fullRise);
    }
  });

  it('no head rule for anything on the one-sided (Next arm / Next leg) list', () => {
    for (const id of Object.keys(ONE_SIDED)) expect(headRuleFor(id), id).toBeUndefined();
  });

  it('every rule has a part, and sane limits and hold times', () => {
    for (const id of ids) {
      const r = must(HEAD_RULES[id], id);
      expect(Boolean(r.still || r.neck || r.count), id).toBe(true);
      if (r.still) {
        expect(r.still.maxYawDeg, id).toBeGreaterThanOrEqual(10);
        expect(r.still.maxRollDeg, id).toBeGreaterThanOrEqual(10);
        expect(r.still.holdMs, id).toBeGreaterThanOrEqual(500);
      }
      if (r.neck) {
        expect(r.neck.maxPitchDeg, id).toBeGreaterThanOrEqual(10);
        expect(r.neck.holdMs, id).toBeGreaterThanOrEqual(500);
      }
    }
  });

  it('headRuleFor returns the data, undefined for others', () => {
    expect(headRuleFor('Dumbbell_Shrug')).toBe(HEAD_RULES.Dumbbell_Shrug);
    expect(headRuleFor('Leg_Press')).toBeUndefined();
    expect(headRuleFor('toString')).toBeUndefined();
  });
});

describe('repCounterFor: the camera wins when an exercise has both', () => {
  it('no exercise has a head count the camera would silently override', () => {
    // Today no head-counted move has a camera rule; if one ever gets both, the camera counts
    // whenever it is on.
    for (const id of withPart('count')) {
      const camera = ruleFor(id) !== undefined;
      expect(repCounterFor(id, { cameraOn: true, headCount: true }), id).toBe(
        camera ? 'camera' : 'head',
      );
    }
  });

  it('camera rule + camera on → camera; head count only with its switch on', () => {
    expect(repCounterFor('Dumbbell_Bicep_Curl', { cameraOn: true, headCount: true })).toBe(
      'camera',
    );
    expect(repCounterFor('Dumbbell_Bicep_Curl', { cameraOn: false, headCount: true })).toBeNull();
    expect(repCounterFor('Dumbbell_Shrug', { cameraOn: false, headCount: true })).toBe('head');
    expect(repCounterFor('Dumbbell_Shrug', { cameraOn: true, headCount: false })).toBeNull();
    expect(repCounterFor('Leg_Press', { cameraOn: true, headCount: true })).toBeNull();
  });
});

describe('the shipped rules on the committed clips (fixtures/headmotion)', () => {
  const clips = loadClips();

  it.each(clips.map((c) => [c.rel, c] as const))('%s', (_rel, clip) => {
    const rule = headRuleFor(clip.meta.exerciseId);
    expect(rule, clip.meta.exerciseId).toBeDefined();
    if (!rule) return;
    // Drift clips fire their count; clean ones (and counted moves) fire none.
    expect(detectDrift(clip.frames, rule)).toHaveLength(clip.drifts);
    if (rule.count) {
      const r = countHeadReps(clip.frames, rule.count);
      expect(r.reps).toBe(clip.reps);
      expect(r.partials).toBe(clip.partials);
    }
  });
});
