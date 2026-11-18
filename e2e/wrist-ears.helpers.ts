// M14 task 26: shared by e2e/watch.spec.ts and e2e/headmotion.spec.ts (not a spec itself).
// The fake GymWatch / GymHeadMotion bridges (src/native/fakeWatch.ts, fakeHeadMotion.ts) are
// installed as init scripts; these helpers drive them and the workout. All data is made up.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, type Page } from '@playwright/test';
import {
  installFakeHeadMotion,
  type FakeHeadFrame,
  type FakeHeadMotionOptions,
  type FakeHeadMotionState,
} from '../src/native/fakeHeadMotion';
import {
  installFakeWatch,
  type FakeWatchOptions,
  type FakeWatchState,
  type FakeWatchStatus,
} from '../src/native/fakeWatch';
import { skipExercise } from './workout.helpers';

declare global {
  interface Window {
    __gymCleanFakeWatch: FakeWatchState;
    __gymCleanFakeWatchDeliver: (m: unknown) => void;
    __gymCleanFakeWatchSetStatus: (s: FakeWatchStatus) => void;
    __gymCleanFakeHeadMotion: FakeHeadMotionState;
  }
}

/** The fake GymWatch bridge on `window.Capacitor` (native look unless `native: false`). */
export async function addFakeWatch(page: Page, opts: FakeWatchOptions = {}): Promise<void> {
  await page.addInitScript(installFakeWatch, opts);
}

/** The fake GymHeadMotion bridge on `window.Capacitor` (keeps an existing native flag). */
export async function addFakeHeadMotion(
  page: Page,
  opts: FakeHeadMotionOptions = {},
): Promise<void> {
  await page.addInitScript(installFakeHeadMotion, opts);
}

/** Fri 13 Nov 2026 18:00 local (the clock runs from here unless a spec pauses it). */
export const START_TIME = new Date(2026, 10, 13, 18, 0, 0);

/** Today → the day's card → Start workout; waits for the first exercise's heading. */
export async function startDay(page: Page, day: string, firstExercise: string): Promise<void> {
  await page
    .getByRole('button', { name: new RegExp(day) })
    .first()
    .click();
  await page.getByRole('button', { name: 'Start workout' }).click();
  await expect(page.getByRole('heading', { name: firstExercise })).toBeVisible();
}

/** Skips `n` exercises and waits for `name`'s heading. */
export async function skipTo(page: Page, n: number, name: string): Promise<void> {
  for (let i = 0; i < n; i++) await skipExercise(page);
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

export const spoken = (page: Page): Promise<string[]> => page.evaluate(() => window.__spoken);

export type SetRow = {
  exerciseId: string;
  setIndex: number;
  reps: number;
  startedAt: number;
  endedAt: number;
  sides?: Record<string, { reps: number; partials: number }>;
  hr?: { avgBpm: number; maxBpm: number; samples: number };
  head?: { stillPct?: number; hints: number; counted?: number };
};

// ---------- AirPods (GymHeadMotion fake) ----------

export type HeadClip = {
  meta: { exerciseId: string; reps: number; drifts: number };
  frames: FakeHeadFrame[];
};

/** A synthetic head-motion clip from fixtures/headmotion/synthetic/<exercise>/<file>. */
export function loadHeadClip(exercise: string, file: string): HeadClip {
  const p = resolve(process.cwd(), 'fixtures/headmotion/synthetic', exercise, file);
  return JSON.parse(readFileSync(p, 'utf8')) as HeadClip;
}

export const headState = (page: Page): Promise<FakeHeadMotionState> =>
  page.evaluate(() => {
    const s = window.__gymCleanFakeHeadMotion;
    return { ...s, calls: [...s.calls] };
  });

/**
 * Plays a clip into the app as one batch, its times moved to start now (a set ignores frames
 * from before it began). Returns how many frames the fake delivered (0 = not streaming).
 */
export function emitClip(page: Page, frames: readonly FakeHeadFrame[]): Promise<number> {
  return page.evaluate((fs) => {
    const t0 = Date.now() + 50;
    return window.__gymCleanFakeHeadMotion.emit(fs.map((f) => ({ ...f, t: t0 + f.t })));
  }, frames);
}

/** Waits until the fake streams (a set with a head rule started it). */
export async function streaming(page: Page, on: boolean): Promise<void> {
  await expect.poll(async () => (await headState(page)).streaming).toBe(on);
}

// ---------- Apple Watch (GymWatch fake) ----------

export const watchState = (page: Page): Promise<FakeWatchState> =>
  page.evaluate(() => JSON.parse(JSON.stringify(window.__gymCleanFakeWatch)) as FakeWatchState);

/** What the fake watch last received (a WatchSnapshot as sent over the wire). */
export type Snap = {
  rev: number;
  phase: string;
  /** Missing when idle (null is dropped on the wire). */
  sessionId?: string;
  paused: boolean;
  dayName?: string;
  settings: { hrInApp: boolean; recoveryHint: boolean; saveToHealth: boolean };
  current?: {
    name: string;
    setNo: number;
    setCount: number;
    side?: { now: string; label: string; first: boolean };
  };
  next?: { name: string; setNo: number; restSec: number };
  rest?: { endsAt: number; targetSec: number };
  summary?: { sets: number; minutes: number; avgBpm?: number };
};

export async function lastSnap(page: Page): Promise<Snap> {
  const s = await watchState(page);
  const snap = s.snapshots.at(-1) as Snap | undefined;
  if (!snap) throw new Error('no snapshot sent');
  return snap;
}

/** The watch says hello with its clock = the page clock (offset 0). */
export async function watchHello(
  page: Page,
  healthAccess: 'notAsked' | 'granted' | 'denied' = 'granted',
): Promise<void> {
  await page.evaluate(
    (access) =>
      window.__gymCleanFakeWatchDeliver({
        kind: 'hello',
        watchNow: Date.now(),
        appVersion: '1.17.0',
        healthAccess: access,
      }),
    healthAccess,
  );
}

/** A watch tap: `type` based on snapshot `rev`, tapped now (watch clock = page clock). */
export async function watchTap(page: Page, id: string, type: string, rev: number): Promise<void> {
  await page.evaluate(
    ([i, t, r]) =>
      window.__gymCleanFakeWatchDeliver({
        kind: 'event',
        event: { id: i, type: t, basedOnRev: r, watchT: Date.now() },
      }),
    [id, type, rev] as const,
  );
}

/** Heart-rate samples (bpm each) every `stepMs`, the last one now. */
export async function watchHr(page: Page, bpms: readonly number[], stepMs = 1000): Promise<void> {
  await page.evaluate(
    ([list, step]) => {
      const now = Date.now();
      const samples = list.map((bpm, i) => ({ t: now - (list.length - 1 - i) * step, bpm }));
      window.__gymCleanFakeWatchDeliver({ kind: 'hr', samples });
    },
    [bpms, stepMs] as const,
  );
}

export async function setWatchStatus(page: Page, status: FakeWatchStatus): Promise<void> {
  await page.evaluate((s) => window.__gymCleanFakeWatchSetStatus(s), status);
}

/** The ids of every ack the phone sent, flattened. */
export const ackedIds = async (page: Page): Promise<string[]> =>
  (await watchState(page)).acks.flat();
