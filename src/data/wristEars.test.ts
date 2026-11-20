import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SetLog } from '../core/types';
import { buildReport } from '../core/todo/report';
import { exportAll, importAll } from './backup';
import { GymDb, saveSet } from './db';
import { gatherFacts } from './todos/facts';
import { TODO_TOPICS } from './todos/topics';
import {
  HEAD_MOTION_SETTINGS_DEFAULT,
  HEAD_MOTION_SETTINGS_KEY,
  WATCH_SETTINGS_DEFAULT,
  WATCH_SETTINGS_KEY,
  attachSetHr,
  getHeadMotionSettings,
  getWatchSettings,
  headUses,
  parseHeadMotionSettings,
  parseWatchSettings,
  setHeadMotionSettings,
  setWatchSettings,
} from './wristEars';

// Made-up data only (public repo).
const T0 = 1_800_000_000_000;

let db: GymDb;
let n = 0;

beforeEach(async () => {
  db = new GymDb(`wrist-${n++}`);
  await db.open();
});
afterEach(async () => {
  db.close();
  await db.delete();
});

describe("settings 'watch' (M14)", () => {
  it('defaults: heart rate in the app on, ready hint on, say it off, Save to Apple Health off', async () => {
    expect(WATCH_SETTINGS_KEY).toBe('watch');
    expect(WATCH_SETTINGS_DEFAULT).toEqual({
      hrInApp: true,
      recoveryHint: true,
      sayRecovery: false,
      saveToHealth: false,
    });
    expect(Object.isFrozen(WATCH_SETTINGS_DEFAULT)).toBe(true);
    expect(await getWatchSettings(db)).toEqual(WATCH_SETTINGS_DEFAULT);
  });

  it('remembers every switch', async () => {
    const s = { hrInApp: false, recoveryHint: false, sayRecovery: true, saveToHealth: true };
    await setWatchSettings(db, s);
    expect(await getWatchSettings(db)).toEqual(s);
    expect((await db.settings.get('watch'))?.value).toEqual(s);
  });

  it('a bad or missing field falls back to its default; only a real true turns Save on', () => {
    expect(parseWatchSettings(undefined)).toEqual(WATCH_SETTINGS_DEFAULT);
    expect(parseWatchSettings('on')).toEqual(WATCH_SETTINGS_DEFAULT);
    expect(parseWatchSettings({ saveToHealth: 'yes', hrInApp: 0, sayRecovery: true })).toEqual({
      ...WATCH_SETTINGS_DEFAULT,
      sayRecovery: true,
    });
  });

  it('stores only the four switches (nothing else rides along)', async () => {
    await setWatchSettings(db, {
      ...WATCH_SETTINGS_DEFAULT,
      lastBpm: 150,
    } as unknown as typeof WATCH_SETTINGS_DEFAULT);
    expect(Object.keys((await db.settings.get('watch'))?.value as object).sort()).toEqual(
      ['hrInApp', 'recoveryHint', 'sayRecovery', 'saveToHealth'].sort(),
    );
  });
});

describe("settings 'headMotion' (M14)", () => {
  it('defaults: AirPods off; the three uses are ready for when AirPods are turned on', async () => {
    expect(HEAD_MOTION_SETTINGS_KEY).toBe('headMotion');
    expect(HEAD_MOTION_SETTINGS_DEFAULT).toEqual({ on: false, still: true, neck: true, count: true });
    expect(Object.isFrozen(HEAD_MOTION_SETTINGS_DEFAULT)).toBe(true);
    expect(await getHeadMotionSettings(db)).toEqual(HEAD_MOTION_SETTINGS_DEFAULT);
  });

  it('nothing is used while AirPods are off, whatever the three switches say', () => {
    expect(headUses(HEAD_MOTION_SETTINGS_DEFAULT)).toEqual({ still: false, neck: false, count: false });
    expect(headUses({ on: true, still: true, neck: false, count: true })).toEqual({
      still: true,
      neck: false,
      count: true,
    });
  });

  it('remembers every switch; bad fields fall back', async () => {
    const s = { on: true, still: false, neck: true, count: false };
    await setHeadMotionSettings(db, s);
    expect(await getHeadMotionSettings(db)).toEqual(s);
    expect(parseHeadMotionSettings({ on: 'true', neck: false })).toEqual({
      ...HEAD_MOTION_SETTINGS_DEFAULT,
      neck: false,
    });
    expect(parseHeadMotionSettings(null)).toEqual(HEAD_MOTION_SETTINGS_DEFAULT);
  });
});

describe('attachSetHr: late heart-rate samples land on the saved set', () => {
  const HR = { avgBpm: 131, maxBpm: 152, samples: 9 };
  const base: SetLog = {
    sessionId: 'w1',
    exerciseId: 'Dumbbell_Bicep_Curl',
    setIndex: 0,
    reps: 10,
    weightKg: 10,
    restTakenSec: 0,
    startedAt: T0,
    endedAt: T0 + 30_000,
  };
  const warm: SetLog = { ...base, warmup: true, weightKg: 5 };
  const work: SetLog = { ...base, startedAt: T0 + 120_000, endedAt: T0 + 150_000 };
  const work1: SetLog = { ...base, setIndex: 1, startedAt: T0 + 240_000, endedAt: T0 + 270_000 };
  const other: SetLog = { ...work, sessionId: 'w0' };
  const oneSided: SetLog = {
    ...base,
    exerciseId: 'Dumbbell_One-Arm_Row',
    sides: { right: { reps: 10, partials: 0 }, left: { reps: 9, partials: 0 } },
    startedAt: T0 + 400_000,
    endedAt: T0 + 470_000,
  };

  const rows = async () =>
    (await db.sets.toArray()).sort((a, b) => a.startedAt - b.startedAt || a.sessionId.localeCompare(b.sessionId));

  it('updates only the matching set (not warm-up set 0, not set 1, not another session)', async () => {
    for (const l of [warm, work, work1, other]) await saveSet(db, l);
    expect(await attachSetHr(db, work, HR)).toBe(1);
    const all = await rows();
    const hrOf = (l: SetLog) =>
      all.find((r) => r.sessionId === l.sessionId && r.startedAt === l.startedAt && r.warmup === l.warmup)?.hr;
    expect(hrOf(work)).toEqual(HR);
    expect(hrOf(warm)).toBeUndefined();
    expect(hrOf(work1)).toBeUndefined();
    expect(hrOf(other)).toBeUndefined();
  });

  it('matches the warm-up set by its flag', async () => {
    for (const l of [warm, work]) await saveSet(db, l);
    expect(await attachSetHr(db, warm, HR)).toBe(1);
    const all = await rows();
    expect(all.find((r) => r.warmup === true)?.hr).toEqual(HR);
    expect(all.find((r) => r.warmup !== true)?.hr).toBeUndefined();
  });

  it('a one-sided set keeps its sides and gets hr', async () => {
    await saveSet(db, oneSided);
    expect(await attachSetHr(db, oneSided, HR)).toBe(1);
    const [row] = await rows();
    expect(row?.hr).toEqual(HR);
    expect(row?.sides).toEqual(oneSided.sides);
    expect(row?.reps).toBe(10);
  });

  it('replaces an older summary, leaves the other fields, and returns 0 when nothing matches', async () => {
    await saveSet(db, { ...work, hr: { avgBpm: 120, maxBpm: 140, samples: 4 }, effort: 'hard' });
    expect(await attachSetHr(db, work, HR)).toBe(1);
    const [row] = await rows();
    expect(row?.hr).toEqual(HR);
    expect(row?.effort).toBe('hard');
    expect(await attachSetHr(db, { ...work, sessionId: 'nope' }, HR)).toBe(0);
  });

  it('stores a copy with only the three numbers', async () => {
    await saveSet(db, work);
    const extra = { ...HR, samplesList: [{ t: 1, bpm: 150 }] };
    await attachSetHr(db, work, extra);
    const [row] = await rows();
    expect(row?.hr).toEqual(HR);
  });
});

describe('the copy report ignores SetLog.hr / head (gathered from the real db)', () => {
  const HR = { avgBpm: 147, maxBpm: 173, samples: 31 };
  const HEAD = { stillPct: 87, hints: 2, counted: 12 };

  async function seed(target: GymDb, extra: Partial<SetLog>): Promise<void> {
    await target.sessions.put({ sessionId: 'r1', dayId: 'push-a', startedAt: T0, endedAt: T0 + 3.6e6 });
    for (let i = 0; i < 4; i++)
      await saveSet(target, {
        sessionId: 'r1',
        exerciseId: 'Dumbbell_Bicep_Curl',
        setIndex: i,
        reps: 10,
        weightKg: 10,
        restTakenSec: 90,
        startedAt: T0 + i * 1e5,
        endedAt: T0 + i * 1e5 + 3e4,
        cues: [],
        effort: 'good',
        ...extra,
      });
  }

  it('the same facts and the same report text with and without the fields', async () => {
    const other = new GymDb(`wrist-other-${n++}`);
    await other.open();
    try {
      await seed(db, { hr: HR, head: HEAD });
      await seed(other, {});
      const now = T0 + 86_400_000;
      const a = await gatherFacts(other, 'native', now);
      const b = await gatherFacts(db, 'native', now);
      expect(b).toEqual(a);
      const report = (facts: typeof a) =>
        buildReport({
          topics: TODO_TOPICS,
          answers: [],
          facts,
          release: '9.9.9',
          build: 'test',
          platform: 'native',
          now,
          all: true,
        }).text;
      expect(report(b)).toBe(report(a));
      expect(report(b)).not.toMatch(/bpm|\b147\b|\b173\b|stillPct/i);
    } finally {
      other.close();
      await other.delete();
    }
  });
});

describe("backups carry the 'watch' and 'headMotion' rows", () => {
  it('round-trips both settings rows', async () => {
    const watch = { hrInApp: false, recoveryHint: true, sayRecovery: true, saveToHealth: true };
    const head = { on: true, still: false, neck: true, count: true };
    await setWatchSettings(db, watch);
    await setHeadMotionSettings(db, head);
    const other = new GymDb(`wrist-restore-${n++}`);
    await other.open();
    try {
      await importAll(other, JSON.stringify(await exportAll(db, { appVersion: 't', now: T0 })));
      expect(await getWatchSettings(other)).toEqual(watch);
      expect(await getHeadMotionSettings(other)).toEqual(head);
    } finally {
      other.close();
      await other.delete();
    }
  });
});
