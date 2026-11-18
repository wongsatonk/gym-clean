/**
 * M14 "Wrist and ears" persistence: the settings rows 'watch' and 'headMotion' (backed up with
 * the other settings rows) and the late heart-rate attach for a saved set. No Dexie version
 * change: `SetLog.hr` / `head` are optional, unindexed fields (SPEC M14 data model).
 *
 * Raw heart-rate samples and head frames are never written here (or anywhere): only the per-set
 * summary from src/core/watch/heartRate.ts.
 */
import type { HeadMotionSettings, SetLog, WatchSettings } from '../core/types';
import { isWarmup } from '../core/warmup';
import type { GymDb } from './db';

export const WATCH_SETTINGS_KEY = 'watch';
export const HEAD_MOTION_SETTINGS_KEY = 'headMotion';

/**
 * SPEC M14 Goal 4: Heart rate in the app on, Recovery ("Ready") hint on, Say it off, Save to
 * Apple Health off. Only an explicit stored value changes a switch.
 */
export const WATCH_SETTINGS_DEFAULT: Readonly<WatchSettings> = Object.freeze({
  hrInApp: true,
  recoveryHint: true,
  sayRecovery: false,
  saveToHealth: false,
});

/**
 * SPEC M14 Goal 6: AirPods (`on`) start off, so nothing is used. The three uses are stored on
 * so that turning AirPods on (after the why page) turns them all on; each can then be switched off.
 * Read the effective uses through `headUses`.
 */
export const HEAD_MOTION_SETTINGS_DEFAULT: Readonly<HeadMotionSettings> = Object.freeze({
  on: false,
  still: true,
  neck: true,
  count: true,
});

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const flag = (o: Record<string, unknown>, k: string, fallback: boolean): boolean =>
  typeof o[k] === 'boolean' ? (o[k] as boolean) : fallback;

/** A stored value as WatchSettings; each bad or missing field falls back to its default. */
export function parseWatchSettings(v: unknown): WatchSettings {
  const o = isObj(v) ? v : {};
  const d = WATCH_SETTINGS_DEFAULT;
  return {
    hrInApp: flag(o, 'hrInApp', d.hrInApp),
    recoveryHint: flag(o, 'recoveryHint', d.recoveryHint),
    sayRecovery: flag(o, 'sayRecovery', d.sayRecovery),
    saveToHealth: flag(o, 'saveToHealth', d.saveToHealth),
  };
}

/** A stored value as HeadMotionSettings; each bad or missing field falls back to its default. */
export function parseHeadMotionSettings(v: unknown): HeadMotionSettings {
  const o = isObj(v) ? v : {};
  const d = HEAD_MOTION_SETTINGS_DEFAULT;
  return {
    on: flag(o, 'on', d.on),
    still: flag(o, 'still', d.still),
    neck: flag(o, 'neck', d.neck),
    count: flag(o, 'count', d.count),
  };
}

/** What is actually used: nothing while AirPods are off. */
export function headUses(s: HeadMotionSettings): { still: boolean; neck: boolean; count: boolean } {
  return { still: s.on && s.still, neck: s.on && s.neck, count: s.on && s.count };
}

export async function getWatchSettings(db: GymDb): Promise<WatchSettings> {
  return parseWatchSettings((await db.settings.get(WATCH_SETTINGS_KEY))?.value);
}

/** Stores the four switches only. */
export async function setWatchSettings(db: GymDb, s: WatchSettings): Promise<void> {
  await db.settings.put({ key: WATCH_SETTINGS_KEY, value: parseWatchSettings(s) });
}

export async function getHeadMotionSettings(db: GymDb): Promise<HeadMotionSettings> {
  return parseHeadMotionSettings((await db.settings.get(HEAD_MOTION_SETTINGS_KEY))?.value);
}

/** Stores the four switches only. */
export async function setHeadMotionSettings(db: GymDb, s: HeadMotionSettings): Promise<void> {
  await db.settings.put({ key: HEAD_MOTION_SETTINGS_KEY, value: parseHeadMotionSettings(s) });
}

/** The saved set a late summary belongs to (a `SetLog` fits). */
export type SetRef = Pick<SetLog, 'sessionId' | 'exerciseId' | 'setIndex' | 'startedAt' | 'warmup'>;

/**
 * Writes a recomputed heart-rate summary (`attachLate` in src/core/watch/heartRate.ts) onto the
 * saved set: matched by session, exercise, set index, the warm-up flag (warm-ups reuse indexes
 * 0, 1, …) and `startedAt`. Only `hr` changes. Resolves to the number of rows updated (0 or 1).
 */
export async function attachSetHr(
  db: GymDb,
  ref: SetRef,
  hr: NonNullable<SetLog['hr']>,
): Promise<number> {
  const value = { avgBpm: hr.avgBpm, maxBpm: hr.maxBpm, samples: hr.samples };
  return db.sets
    .where('sessionId')
    .equals(ref.sessionId)
    .filter(
      (r) =>
        r.exerciseId === ref.exerciseId &&
        r.setIndex === ref.setIndex &&
        r.startedAt === ref.startedAt &&
        isWarmup(r) === isWarmup(ref),
    )
    .modify((r) => {
      r.hr = { ...value };
    });
}
