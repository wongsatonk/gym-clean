/**
 * M12 slice 3 task 7: Claude usage counts (settings 'claudeUsage', counts only, backed up) and the
 * daily question limit.
 *
 * Pure: the caller passes the local day (`usageDay(now)`), nothing here reads the clock. Days are
 * local `YYYY-MM-DD`, so the limit resets at local midnight whatever DST does. The limit counts
 * requests actually sent (a routed answer is never recorded; a 429 or timeout still is).
 */
import type { ClaudeUsage, ClaudeUsageDay } from '../../types';
import { addDate, localDate } from '../plan';

/** Today and the 61 days before it: enough for this month and the last. */
export const USAGE_KEEP_DAYS = 62;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

const FIELDS = [
  'requests',
  'inputTokens',
  'outputTokens',
  'cacheReadTokens',
  'cacheWriteTokens',
] as const satisfies readonly (keyof ClaudeUsageDay)[];

export const emptyUsageDay = (): ClaudeUsageDay => ({
  requests: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
});

const count = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;

function add(a: ClaudeUsageDay, b: Partial<Record<keyof ClaudeUsageDay, unknown>>): ClaudeUsageDay {
  const out = { ...a };
  for (const f of FIELDS) out[f] = a[f] + count(b[f]);
  return out;
}

/** The local usage day of the instant `ms` (device time zone). */
export function usageDay(ms: number): string {
  return localDate(ms);
}

/** Adds one response (or a bare `{ requests: 1 }` when none came back) to `day`. */
export function recordUsage(
  usage: ClaudeUsage,
  day: string,
  delta: Partial<ClaudeUsageDay>,
): ClaudeUsage {
  if (!DAY.test(day)) throw new Error(`Not a YYYY-MM-DD day: ${day}`);
  return { days: { ...usage.days, [day]: add(usage.days[day] ?? emptyUsageDay(), delta) } };
}

/** Keeps the last `USAGE_KEEP_DAYS` days up to `today` (and any later day); drops junk keys. */
export function prune(usage: ClaudeUsage, today: string): ClaudeUsage {
  const oldest = addDate(today, -(USAGE_KEEP_DAYS - 1));
  const days: Record<string, ClaudeUsageDay> = {};
  for (const [d, v] of Object.entries(usage.days)) if (DAY.test(d) && d >= oldest) days[d] = v;
  return { days };
}

export function todayTotals(usage: ClaudeUsage, today: string): ClaudeUsageDay {
  return add(emptyUsageDay(), usage.days[today] ?? {});
}

/** Totals for the calendar month of `today`, up to and including `today`. */
export function monthTotals(usage: ClaudeUsage, today: string): ClaudeUsageDay {
  const month = today.slice(0, 8);
  let sum = emptyUsageDay();
  for (const [d, v] of Object.entries(usage.days))
    if (d.startsWith(month) && d <= today) sum = add(sum, v);
  return sum;
}

/** Questions left today under `cap`; `reached` at exactly `cap` requests. */
export function capState(
  usage: ClaudeUsage,
  today: string,
  cap: number,
): { left: number; reached: boolean } {
  const used = todayTotals(usage, today).requests;
  return { left: Math.max(0, cap - used), reached: used >= cap };
}

/** The stored row read defensively: valid days with clean counts, nothing else. */
export function usageOf(raw: unknown): ClaudeUsage {
  const days: Record<string, ClaudeUsageDay> = {};
  const src =
    typeof raw === 'object' && raw !== null ? (raw as { days?: unknown }).days : undefined;
  if (typeof src !== 'object' || src === null || Array.isArray(src)) return { days };
  for (const [d, v] of Object.entries(src as Record<string, unknown>))
    if (DAY.test(d) && typeof v === 'object' && v !== null && !Array.isArray(v))
      days[d] = add(emptyUsageDay(), v as Record<string, unknown>);
  return { days };
}
