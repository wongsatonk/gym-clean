/**
 * M12 slice 3 task 10: settings 'claudeUsage' (counts only). Made-up numbers.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GymDb } from '../db';
import { USAGE_KEEP_DAYS } from '../../core/trainer/claude/usage';
import { CLAUDE_USAGE_KEY, claudeUsageStore, memoryClaudeUsageStore } from './claudeUsageStore';

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const ONE = {
  requests: 1,
  inputTokens: 100,
  outputTokens: 20,
  cacheReadTokens: 5,
  cacheWriteTokens: 7,
};

describe('claudeUsageStore (settings row "claudeUsage")', () => {
  let db: GymDb;
  let n = 0;
  beforeEach(async () => {
    db = new GymDb(`claude-usage-${n++}`);
    await db.open();
  });
  afterEach(async () => {
    db.close();
    await db.delete();
  });

  it('a fresh database reads empty usage', async () => {
    expect(CLAUDE_USAGE_KEY).toBe('claudeUsage');
    expect(await claudeUsageStore(db).load()).toEqual({ days: {} });
  });

  it('record adds to the local day and saves counts only', async () => {
    const store = claudeUsageStore(db);
    await store.record(at(2026, 11, 20, 9), ONE);
    const after = await store.record(at(2026, 11, 20, 23), { requests: 1 });
    expect(after.days['2026-11-20']).toEqual({ ...ONE, requests: 2 });
    const row = (await db.settings.get(CLAUDE_USAGE_KEY))?.value;
    expect(row).toEqual({ days: { '2026-11-20': { ...ONE, requests: 2 } } });
  });

  it('prunes days older than the keep window when saving', async () => {
    await db.settings.put({
      key: CLAUDE_USAGE_KEY,
      value: { days: { '2026-01-01': ONE, '2026-11-19': ONE } },
    });
    const store = claudeUsageStore(db);
    const out = await store.record(at(2026, 11, 20), ONE);
    expect(Object.keys(out.days).sort()).toEqual(['2026-11-19', '2026-11-20']);
    expect(USAGE_KEEP_DAYS).toBe(62);
    expect(
      Object.keys(((await db.settings.get(CLAUDE_USAGE_KEY))?.value as { days: object }).days),
    ).not.toContain('2026-01-01');
  });

  it('reads junk defensively (bad days, negative and text counts)', async () => {
    await db.settings.put({
      key: CLAUDE_USAGE_KEY,
      value: {
        days: { nope: ONE, '2026-11-20': { requests: -3, inputTokens: 'x', outputTokens: 4 } },
      },
    });
    expect(await claudeUsageStore(db).load()).toEqual({
      days: {
        '2026-11-20': {
          requests: 0,
          inputTokens: 0,
          outputTokens: 4,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      },
    });
  });

  it('two records at once both count (one transaction each)', async () => {
    const store = claudeUsageStore(db);
    await Promise.all([store.record(at(2026, 11, 20), ONE), store.record(at(2026, 11, 20), ONE)]);
    expect((await store.load()).days['2026-11-20']?.requests).toBe(2);
  });
});

describe('memoryClaudeUsageStore', () => {
  it('records, prunes and returns copies', async () => {
    const store = memoryClaudeUsageStore({ days: { '2025-01-01': ONE } });
    const out = await store.record(at(2026, 11, 20), ONE);
    expect(out.days).toEqual({ '2026-11-20': ONE });
    out.days['2026-11-20'] = { ...ONE, requests: 99 };
    expect((await store.load()).days['2026-11-20']?.requests).toBe(1);
  });
});
