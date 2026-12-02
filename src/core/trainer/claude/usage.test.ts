import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ClaudeUsage, ClaudeUsageDay } from '../../types';
import {
  USAGE_KEEP_DAYS,
  capState,
  emptyUsageDay,
  monthTotals,
  prune,
  recordUsage,
  todayTotals,
  usageDay,
  usageOf,
} from './usage';

// Made-up counts only.
const day = (requests: number, over: Partial<ClaudeUsageDay> = {}): ClaudeUsageDay => ({
  requests,
  inputTokens: requests * 1000,
  outputTokens: requests * 100,
  cacheReadTokens: requests * 50,
  cacheWriteTokens: requests * 10,
  ...over,
});

let tz: string | undefined;
const useTz = (zone: string) => {
  beforeEach(() => {
    tz = process.env.TZ;
    process.env.TZ = zone;
  });
  afterEach(() => {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  });
};

describe('recordUsage', () => {
  it('adds a response to an empty day', () => {
    const u = recordUsage({ days: {} }, '2030-03-04', day(1));
    expect(u).toEqual({ days: { '2030-03-04': day(1) } });
  });

  it('adds to the same day and leaves other days alone', () => {
    const start: ClaudeUsage = { days: { '2030-03-03': day(2), '2030-03-04': day(1) } };
    const u = recordUsage(start, '2030-03-04', day(1));
    expect(u.days['2030-03-04']).toEqual(day(2));
    expect(u.days['2030-03-03']).toEqual(day(2));
  });

  it('does not mutate its input', () => {
    const start: ClaudeUsage = { days: { '2030-03-04': day(1) } };
    const copy = structuredClone(start);
    recordUsage(start, '2030-03-04', day(3));
    expect(start).toEqual(copy);
  });

  it('a request with no usage back (429, timeout) still counts as sent', () => {
    const u = recordUsage({ days: {} }, '2030-03-04', { requests: 1 });
    expect(u.days['2030-03-04']).toEqual({ ...emptyUsageDay(), requests: 1 });
  });

  it('junk deltas count as 0 (negative, NaN, fractions floored)', () => {
    const u = recordUsage({ days: {} }, '2030-03-04', {
      requests: 1,
      inputTokens: -50,
      outputTokens: Number.NaN,
      cacheReadTokens: 10.9,
    });
    expect(u.days['2030-03-04']).toEqual({ ...emptyUsageDay(), requests: 1, cacheReadTokens: 10 });
  });

  it('rejects a malformed day key', () => {
    expect(() => recordUsage({ days: {} }, '2030-3-4', day(1))).toThrow();
  });
});

describe('prune', () => {
  it(`keeps today and the ${61} days before it (62 days), drops older ones`, () => {
    expect(USAGE_KEEP_DAYS).toBe(62);
    const u: ClaudeUsage = {
      days: {
        '2030-05-31': day(1), // today
        '2030-03-31': day(1), // 61 days before: kept
        '2030-03-30': day(1), // 62 days before: dropped
        '2029-12-01': day(1),
      },
    };
    expect(Object.keys(prune(u, '2030-05-31').days).sort()).toEqual(['2030-03-31', '2030-05-31']);
  });

  it('drops malformed keys and keeps a day after today (clock moved back)', () => {
    const u = { days: { junk: day(1), '2030-06-01': day(1), '2030-05-31': day(1) } };
    expect(Object.keys(prune(u, '2030-05-31').days).sort()).toEqual(['2030-05-31', '2030-06-01']);
  });

  it('does not mutate its input', () => {
    const u: ClaudeUsage = { days: { '2020-01-01': day(1) } };
    prune(u, '2030-05-31');
    expect(Object.keys(u.days)).toEqual(['2020-01-01']);
  });
});

describe('todayTotals and monthTotals', () => {
  const u: ClaudeUsage = {
    days: {
      '2030-04-30': day(5),
      '2030-05-01': day(2),
      '2030-05-14': day(3),
      '2030-05-15': day(4),
      '2030-06-01': day(9),
    },
  };

  it('today: that day, or zeros', () => {
    expect(todayTotals(u, '2030-05-14')).toEqual(day(3));
    expect(todayTotals(u, '2030-05-20')).toEqual(emptyUsageDay());
  });

  it('month: the calendar month of today, up to and including today', () => {
    expect(monthTotals(u, '2030-05-14')).toEqual(day(5));
    expect(monthTotals(u, '2030-05-31')).toEqual(day(9));
    expect(monthTotals(u, '2030-04-30')).toEqual(day(5));
  });
});

describe('capState', () => {
  it('counts down to the cap and is reached at exactly N', () => {
    const at = (n: number) => capState({ days: { '2030-05-14': day(n) } }, '2030-05-14', 30);
    expect(at(0)).toEqual({ left: 30, reached: false });
    expect(at(29)).toEqual({ left: 1, reached: false });
    expect(at(30)).toEqual({ left: 0, reached: true });
    expect(at(31)).toEqual({ left: 0, reached: true });
  });

  it('only today counts', () => {
    const u = { days: { '2030-05-13': day(10) } };
    expect(capState(u, '2030-05-14', 10)).toEqual({ left: 10, reached: false });
    expect(capState(u, '2030-05-13', 10)).toEqual({ left: 0, reached: true });
  });
});

describe('usageDay: the local day boundary', () => {
  describe('Asia/Bangkok', () => {
    useTz('Asia/Bangkok');
    it('rolls at local midnight, not UTC midnight', () => {
      expect(usageDay(Date.parse('2030-05-14T23:59:00+07:00'))).toBe('2030-05-14');
      expect(usageDay(Date.parse('2030-05-15T00:00:00+07:00'))).toBe('2030-05-15');
      // 06:30 local = 23:30 UTC the day before: still the local day.
      expect(usageDay(Date.parse('2030-05-15T06:30:00+07:00'))).toBe('2030-05-15');
    });
  });

  describe('America/New_York across DST', () => {
    useTz('America/New_York');
    it('spring forward (2030-03-10, 23-hour day): the cap resets at local midnight', () => {
      const before = Date.parse('2030-03-09T23:59:00-05:00');
      const after = Date.parse('2030-03-10T00:01:00-05:00');
      const lateDst = Date.parse('2030-03-10T23:59:00-04:00');
      const nextDay = Date.parse('2030-03-11T00:00:30-04:00');
      expect([before, after, lateDst, nextDay].map(usageDay)).toEqual([
        '2030-03-09',
        '2030-03-10',
        '2030-03-10',
        '2030-03-11',
      ]);
      let u: ClaudeUsage = { days: {} };
      for (let i = 0; i < 10; i++) u = recordUsage(u, usageDay(before), { requests: 1 });
      expect(capState(u, usageDay(before), 10).reached).toBe(true);
      expect(capState(u, usageDay(after), 10)).toEqual({ left: 10, reached: false });
    });

    it('fall back (2030-11-03, 25-hour day): both 01:30s are the same day', () => {
      const first = Date.parse('2030-11-03T01:30:00-04:00');
      const second = Date.parse('2030-11-03T01:30:00-05:00');
      const late = Date.parse('2030-11-03T23:59:00-05:00');
      const next = Date.parse('2030-11-04T00:00:00-05:00');
      expect([first, second, late, next].map(usageDay)).toEqual([
        '2030-11-03',
        '2030-11-03',
        '2030-11-03',
        '2030-11-04',
      ]);
    });
  });
});

describe('usageOf: reading the stored settings row', () => {
  it('keeps valid days and fixes junk counts', () => {
    const raw = {
      days: {
        '2030-05-14': { requests: 2, inputTokens: 10, outputTokens: 'x', cacheReadTokens: -1 },
        junk: day(1),
        '2030-05-15': 'nope',
      },
      extra: true,
    };
    expect(usageOf(raw)).toEqual({
      days: {
        '2030-05-14': { ...emptyUsageDay(), requests: 2, inputTokens: 10 },
      },
    });
  });

  it('anything else → empty usage', () => {
    for (const raw of [undefined, null, 3, 'x', [], { days: [] }, { days: null }])
      expect(usageOf(raw)).toEqual({ days: {} });
  });

  it('never invents a key-like field', () => {
    const raw = { days: {}, apiKey: 'sk-ant-test-0000000000000000' };
    expect(JSON.stringify(usageOf(raw))).not.toContain('sk-ant');
  });
});
