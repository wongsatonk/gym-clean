import { describe, expect, it } from 'vitest';
import { wordCount } from '../advice';
import { checkCopy } from '../trainer/replies';
import { HEAD_HINT_COPY, headHintText } from './copy';

/** The M13 anyone-scan: "you", never a gendered or owner word (the app has a second user). */
const GENDERED = /\b(he|she|his|her|him|hers|himself|herself|wongsaton|owner)\b/i;

describe('head hint copy (SPEC M14 goal 6)', () => {
  it('is the SPEC text, word for word', () => {
    expect(HEAD_HINT_COPY.drift).toBe('Keep your head still.');
    expect(HEAD_HINT_COPY.neck).toBe('Keep your neck long, eyes ahead.');
    expect(headHintText('drift')).toBe(HEAD_HINT_COPY.drift);
    expect(headHintText('neck')).toBe(HEAD_HINT_COPY.neck);
  });

  it('coaching words only, for anyone, short enough to say mid-set', () => {
    for (const text of Object.values(HEAD_HINT_COPY)) {
      expect(checkCopy(text), text).toEqual({ ok: true, hits: [] });
      expect(text, text).not.toMatch(GENDERED);
      expect(text, text).toMatch(/\byour\b/);
      expect(wordCount(text), text).toBeLessThanOrEqual(8);
    }
  });

  it('has exactly the two hint kinds and is frozen', () => {
    expect(Object.keys(HEAD_HINT_COPY).sort()).toEqual(['drift', 'neck']);
    expect(Object.isFrozen(HEAD_HINT_COPY)).toBe(true);
  });
});
