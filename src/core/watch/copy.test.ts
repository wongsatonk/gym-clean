import { describe, expect, it } from 'vitest';
import { checkHealthCopy } from '../health/copy';
import { checkCopy } from '../trainer/replies';
import {
  HEALTH_ACCESS_COPY,
  HR_LINE_LABEL,
  IPHONE_ONLY_LINE,
  RECOVERY_LINE,
  SAVE_TO_HEALTH_COPY,
  WATCH_SETTINGS_COPY,
  watchCopyStrings,
} from './copy';

/** The M13 anyone-scan: "you", never a gendered or owner word (the app has a second user). */
const GENDERED = /\b(he|she|his|her|him|hers|himself|herself|wongsaton|owner)\b/i;
/** Coaching only: no zones, no age-based maximum, no safe/unsafe, no alarm about a high value. */
const NO_HR_JUDGEMENT = /\b(zones?|max|maximum|peak|target heart|safe|unsafe|too high|dangerous|normal)\b/i;
/** Wrong once task 1 found the session's samples stay in Health even with Save off. */
const NOTHING_SAVED = /nothing else|nothing is saved|nothing in health|nothing goes to health|nothing reaches health|no data|deleted from health/i;

describe('watch copy (SPEC M14)', () => {
  it('the recovery line is the SPEC text, with no number in it', () => {
    expect(RECOVERY_LINE).toBe('Heart rate back down. Ready when you are.');
    expect(RECOVERY_LINE).not.toMatch(/\d/);
    expect(HR_LINE_LABEL).toBe('Heart rate');
  });

  it('Save to Apple Health says what it saves, and the "Either way" line, word for word', () => {
    expect(SAVE_TO_HEALTH_COPY.label).toBe('Save to Apple Health');
    expect(SAVE_TO_HEALTH_COPY.on).toBe(
      'Saves each gym session as a Strength Training workout in Apple Health.',
    );
    expect(SAVE_TO_HEALTH_COPY.eitherWay).toBe(
      'Either way, the heart rate and calories your watch measures during the session stay in Health, like your other Apple Watch readings.',
    );
  });

  it('no Save-to-Health or Health-access string says or implies nothing reaches Health when off', () => {
    const health = [
      ...Object.values(SAVE_TO_HEALTH_COPY),
      ...Object.values(HEALTH_ACCESS_COPY),
      ...watchCopyStrings(),
    ];
    for (const s of health) expect(s, s).not.toMatch(NOTHING_SAVED);
  });

  it('Health access lines: not asked yet, on, and off (how to allow it, the watch still works)', () => {
    expect(HEALTH_ACCESS_COPY.notAsked).toBe(
      'Your watch asks for Health access the first time you start a workout with it.',
    );
    expect(HEALTH_ACCESS_COPY.denied).toMatch(/heart rate is off/i);
    expect(HEALTH_ACCESS_COPY.denied).toMatch(/Health app/);
    expect(HEALTH_ACCESS_COPY.denied).toMatch(/remote/);
    expect(HEALTH_ACCESS_COPY.granted).toMatch(/heart rate/i);
  });

  it('Settings explainers cover every watch switch and the phone setup', () => {
    expect(Object.keys(WATCH_SETTINGS_COPY).sort()).toEqual(
      ['hrInApp', 'keepUnlocked', 'recoveryHint', 'sayRecovery'].sort(),
    );
    expect(WATCH_SETTINGS_COPY.hrInApp.label).toBe('Heart rate in the app');
    expect(WATCH_SETTINGS_COPY.sayRecovery.label).toBe('Say it');
    expect(WATCH_SETTINGS_COPY.recoveryHint.help).toContain(RECOVERY_LINE);
    expect(WATCH_SETTINGS_COPY.keepUnlocked).toMatch(/Keep your iPhone unlocked with the screen on/);
    expect(IPHONE_ONLY_LINE).toBe('Apple Watch and AirPods work in the iPhone app.');
  });

  it('every string passes checkCopy, the M11 banned list, the anyone-scan and the no-judgement scan', () => {
    const all = watchCopyStrings();
    expect(all.length).toBeGreaterThanOrEqual(14);
    for (const s of all) {
      expect(checkCopy(s).hits, s).toEqual([]);
      expect(checkHealthCopy(s).hits, s).toEqual([]);
      expect(s, s).not.toMatch(GENDERED);
      expect(s, s).not.toMatch(NO_HR_JUDGEMENT);
      expect(s.trim(), s).toBe(s);
      expect(s, s).toMatch(/^[A-Z"]/);
    }
  });

  it('the scans catch what they should (so a clean result means something)', () => {
    expect(checkHealthCopy('Your heart rate has recovered.').ok).toBe(false);
    expect(checkCopy('Your heart rate is safe now.').ok).toBe(false);
    expect('Stay in zone 2.').toMatch(NO_HR_JUDGEMENT);
    expect('Nothing else is saved.').toMatch(NOTHING_SAVED);
    expect('Ask him first.').toMatch(GENDERED);
  });

  it('is read-only data', () => {
    expect(Object.isFrozen(WATCH_SETTINGS_COPY)).toBe(true);
    expect(Object.isFrozen(SAVE_TO_HEALTH_COPY)).toBe(true);
    expect(Object.isFrozen(HEALTH_ACCESS_COPY)).toBe(true);
  });
});
