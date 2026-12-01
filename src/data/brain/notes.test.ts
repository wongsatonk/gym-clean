import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkCopy } from '../../core/trainer/replies';
import type { BrainErrorCode, BrainUnavailableReason } from '../../core/types';
import { GymDb } from '../db';
import { COACH_UI_KEY, getCoachUi, patchCoachUi } from '../chat/store';
import {
  BRAIN_ERROR_CODES,
  BRAIN_UNAVAILABLE_REASONS,
  BrainError,
  CLAUDE_STATUS,
  CLAUDE_UNAVAILABLE_REASONS,
  ERROR_NOTE,
  UNAVAILABLE_COPY,
  brainErrorCode,
  claudeNote,
  coachClaudeNoteStore,
  coachNoteStore,
  errorNote,
  isClaudeUnavailableReason,
  isUnavailableReason,
  memoryClaudeNoteStore,
  memoryNoteStore,
  noteCopy,
  parseBrainNotes,
  parseClaudeNotes,
} from './notes';

const REASONS: BrainUnavailableReason[] = [
  'deviceNotEligible',
  'appleIntelligenceNotEnabled',
  'modelNotReady',
  'unsupported',
  'notNative',
];
const CODES: BrainErrorCode[] = [
  'guardrail',
  'contextTooLong',
  'unsupportedLanguage',
  'timeout',
  'other',
  'auth',
  'rateLimited',
  'busy',
  'offline',
];

describe('brain note copy (data)', () => {
  it('has a status line and a chat note for every unavailable reason', () => {
    expect([...BRAIN_UNAVAILABLE_REASONS].sort()).toEqual([...REASONS].sort());
    for (const r of REASONS) {
      expect(UNAVAILABLE_COPY[r].status.length).toBeGreaterThan(5);
      expect(UNAVAILABLE_COPY[r].note).toMatch(/[.!]$/);
    }
  });

  it('uses the planned wording for the three common reasons', () => {
    expect(UNAVAILABLE_COPY.appleIntelligenceNotEnabled.note).toBe(
      "Apple Intelligence is off, so I'm using quick replies. Turn it on in Settings > Apple Intelligence & Siri.",
    );
    expect(UNAVAILABLE_COPY.modelNotReady.note).toBe(
      "Apple Intelligence is still downloading. Quick replies until it's ready.",
    );
    expect(UNAVAILABLE_COPY.deviceNotEligible.note).toBe(
      "This iPhone can't run Apple Intelligence. Quick replies still work.",
    );
  });

  it('has a one-line error note for every error code, naming who answered', () => {
    expect([...BRAIN_ERROR_CODES].sort()).toEqual([...CODES].sort());
    for (const c of CODES) {
      const line = errorNote(c, 'apple', 'rules');
      expect(line).toContain('Apple Intelligence');
      expect(line).toContain('quick replies');
      expect(line).not.toMatch(/\{|\}/);
      expect(line.split(/(?<=[.!?])\s+/)).toHaveLength(1);
      expect(ERROR_NOTE[c].length).toBeGreaterThan(5);
    }
    expect(errorNote('timeout', 'apple', 'claude')).toContain('Claude');
  });

  it('every line passes the copy check and has no numbers', () => {
    const all = noteCopy();
    expect(all.length).toBeGreaterThanOrEqual(REASONS.length * 2 + CODES.length);
    for (const line of all) {
      expect(checkCopy(line), line).toEqual({ ok: true, hits: [] });
      expect(line).not.toMatch(/\d/);
    }
  });
});

describe('brain error convention', () => {
  it('reads a known code from an Error or a plain object', () => {
    expect(brainErrorCode(new BrainError('guardrail'))).toBe('guardrail');
    expect(brainErrorCode(Object.assign(new Error('x'), { code: 'timeout' }))).toBe('timeout');
    expect(brainErrorCode({ code: 'contextTooLong' })).toBe('contextTooLong');
  });

  it('gives undefined for anything without a known code', () => {
    for (const e of [new Error('x'), { code: 'nope' }, 'boom', null, undefined, 42, { code: 7 }])
      expect(brainErrorCode(e)).toBeUndefined();
  });

  it('BrainError is an Error with a code and no message text from the model', () => {
    const e = new BrainError('unsupportedLanguage');
    expect(e).toBeInstanceOf(Error);
    expect(e.code).toBe('unsupportedLanguage');
    expect(e.message).toBe('brain error: unsupportedLanguage');
  });

  it('isUnavailableReason accepts only the five reasons', () => {
    for (const r of REASONS) expect(isUnavailableReason(r)).toBe(true);
    for (const r of ['off', '', null, 3]) expect(isUnavailableReason(r)).toBe(false);
  });
});

describe('brainNotes parsing and stores', () => {
  it('keeps only known reasons with positive finite times', () => {
    expect(
      parseBrainNotes({
        modelNotReady: 5,
        deviceNotEligible: -1,
        bogus: 3,
        unsupported: Number.NaN,
        notNative: '7',
      }),
    ).toEqual({ modelNotReady: 5 });
    expect(parseBrainNotes(null)).toEqual({});
    expect(parseBrainNotes([1])).toEqual({});
  });

  it('memory store round-trips', async () => {
    const s = memoryNoteStore({ modelNotReady: 1 });
    expect(await s.load()).toEqual({ modelNotReady: 1 });
    await s.save({ modelNotReady: 1, unsupported: 2 });
    expect(await s.load()).toEqual({ modelNotReady: 1, unsupported: 2 });
  });

  describe('coachNoteStore (settings row "coach")', () => {
    let db: GymDb;
    let n = 0;
    beforeEach(async () => {
      db = new GymDb(`brain-notes-${n++}`);
      await db.open();
    });
    afterEach(async () => {
      db.close();
      await db.delete();
    });

    it('reads empty notes from a fresh database', async () => {
      expect(await coachNoteStore(db).load()).toEqual({});
    });

    it('saves brainNotes into the coach row and keeps the other fields', async () => {
      await patchCoachUi(db, { missedAnswered: ['2030-01-02'], lastWeekRecap: '2030-01-06' });
      await db.settings.put({
        key: COACH_UI_KEY,
        value: {
          ...((await db.settings.get(COACH_UI_KEY))?.value as object),
          appleCardReasons: false,
          speakReplies: 'always',
        },
      });
      const store = coachNoteStore(db);
      await store.save({ appleIntelligenceNotEnabled: 1000 });
      expect(await store.load()).toEqual({ appleIntelligenceNotEnabled: 1000 });
      const row = (await db.settings.get(COACH_UI_KEY))?.value as Record<string, unknown>;
      expect(row.appleCardReasons).toBe(false);
      expect(row.speakReplies).toBe('always');
      expect(row.brainNotes).toEqual({ appleIntelligenceNotEnabled: 1000 });
      expect((await getCoachUi(db)).missedAnswered).toEqual(['2030-01-02']);
    });

    it('drops junk stored by someone else', async () => {
      await db.settings.put({
        key: COACH_UI_KEY,
        value: { brainNotes: { x: 1, modelNotReady: 9 } },
      });
      expect(await coachNoteStore(db).load()).toEqual({ modelNotReady: 9 });
    });
  });
});

describe('Claude notes (M12 slice 3 task 11)', () => {
  it('a status line per Claude reason; the noKey and capReached notes name who answered', () => {
    expect([...CLAUDE_UNAVAILABLE_REASONS].sort()).toEqual(
      ['capReached', 'noKey', 'notNative', 'off', 'offline'].sort(),
    );
    for (const r of CLAUDE_UNAVAILABLE_REASONS) expect(CLAUDE_STATUS[r].length).toBeGreaterThan(5);
    expect(claudeNote('noKey', 'apple')).toBe(
      'Claude is on but has no key yet, so Apple Intelligence answered. Add it in Settings > Coach > Claude coach.',
    );
    expect(claudeNote('noKey', 'rules')).toBe(
      'Claude is on but has no key yet, so quick replies answered. Add it in Settings > Coach > Claude coach.',
    );
    expect(claudeNote('capReached', 'apple')).toBe(
      "Today's Claude limit is used up. Apple Intelligence answers until tomorrow.",
    );
    expect(claudeNote('capReached', 'rules')).toBe(
      "Today's Claude limit is used up. Quick replies answer until tomorrow.",
    );
  });

  it('Claude notes are in noteCopy and pass the copy check', () => {
    const all = noteCopy();
    for (const who of ['apple', 'rules'] as const) {
      expect(all).toContain(claudeNote('noKey', who));
      expect(all).toContain(claudeNote('capReached', who));
    }
    for (const line of all) expect(checkCopy(line).ok, line).toBe(true);
  });

  it('isClaudeUnavailableReason', () => {
    expect(isClaudeUnavailableReason('capReached')).toBe(true);
    expect(isClaudeUnavailableReason('modelNotReady')).toBe(false);
  });

  describe('coachClaudeNoteStore (settings row "coach" → claudeNotes)', () => {
    let db: GymDb;
    let n = 0;
    beforeEach(async () => {
      db = new GymDb(`claude-notes-${n++}`);
      await db.open();
    });
    afterEach(async () => {
      db.close();
      await db.delete();
    });

    it('round trip, keeps the other coach fields, drops junk', async () => {
      await db.settings.put({
        key: COACH_UI_KEY,
        value: { speakReplies: 'always', brainNotes: { modelNotReady: 3 } },
      });
      const store = coachClaudeNoteStore(db);
      expect(await store.load()).toEqual({});
      await store.save({ noKey: 7, capReachedDay: '2026-11-20' });
      expect(await store.load()).toEqual({ noKey: 7, capReachedDay: '2026-11-20' });
      const row = (await db.settings.get(COACH_UI_KEY))?.value as Record<string, unknown>;
      expect(row.speakReplies).toBe('always');
      expect(row.brainNotes).toEqual({ modelNotReady: 3 });
      expect(parseClaudeNotes({ noKey: -1, capReachedDay: 'tomorrow', x: 1 })).toEqual({});
    });

    it('memoryClaudeNoteStore keeps copies', async () => {
      const m = memoryClaudeNoteStore({ noKey: 1 });
      await m.save({ capReachedDay: '2026-11-20' });
      expect(await m.load()).toEqual({ capReachedDay: '2026-11-20' });
    });
  });
});
