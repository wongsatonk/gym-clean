/**
 * M12 slice 3 task 10: the Claude usage counts in settings 'claudeUsage' (requests and token
 * counts per local day; counts only, backed up like other settings). `record` loads, adds, prunes
 * to the last USAGE_KEEP_DAYS and saves in one transaction, so two answers at once both count.
 * The math is core usage.ts; nothing here reads the clock (the caller passes `now`).
 */
import type { ClaudeUsage, ClaudeUsageDay } from '../../core/types';
import { prune, recordUsage, usageDay, usageOf } from '../../core/trainer/claude/usage';
import type { GymDb } from '../db';

export const CLAUDE_USAGE_KEY = 'claudeUsage';

export type ClaudeUsageStore = {
  load(): Promise<ClaudeUsage>;
  /** Adds `delta` to the local day of `now`, prunes, saves; resolves to the saved usage. */
  record(now: number, delta: Partial<ClaudeUsageDay>): Promise<ClaudeUsage>;
};

function added(prev: unknown, now: number, delta: Partial<ClaudeUsageDay>): ClaudeUsage {
  const day = usageDay(now);
  return prune(recordUsage(usageOf(prev), day, delta), day);
}

const copy = (u: ClaudeUsage): ClaudeUsage => usageOf(u);

/** In memory (tests, the eval runner). */
export function memoryClaudeUsageStore(initial: ClaudeUsage = { days: {} }): ClaudeUsageStore {
  let usage = usageOf(initial);
  return {
    load: () => Promise.resolve(copy(usage)),
    record: (now, delta) => {
      usage = added(usage, now, delta);
      return Promise.resolve(copy(usage));
    },
  };
}

/** The settings row 'claudeUsage'. */
export function claudeUsageStore(db: GymDb): ClaudeUsageStore {
  return {
    async load() {
      return usageOf((await db.settings.get(CLAUDE_USAGE_KEY))?.value);
    },
    async record(now, delta) {
      return db.transaction('rw', db.settings, async () => {
        const next = added((await db.settings.get(CLAUDE_USAGE_KEY))?.value, now, delta);
        await db.settings.put({ key: CLAUDE_USAGE_KEY, value: next });
        return next;
      });
    },
  };
}
