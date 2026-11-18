// M14 task 26: AirPods head motion end to end with the fake GymHeadMotion bridge
// (src/native/fakeHeadMotion.ts) at 390×844, fake speech and wake lock. Synthetic clips from
// fixtures/headmotion/synthetic are played into a running set (times moved to "now"):
// - a side-looks clip on Seated Dumbbell Press → "Keep your head still." spoken once; a still clip
//   on the next set says nothing; Set done stops the stream, later frames aren't delivered, the
//   saved set carries its head numbers;
// - a chin-drops clip on Push-ups → "Keep your neck long, eyes ahead." spoken once;
// - a clean calf-raise clip → 12 reps counted on screen and spoken "1"…"12", saved with the set;
// - AirPods off (the default) → never started; Practice → never started;
// - Settings → AirPods: the why page first, then the iOS prompt once (Continue), switches after;
// - AirPods disconnect mid-set → no error, the set still ends and saves.
// - AirPods start on the day's first set (a gap the first run found, fixed in app.ts).
// Every test: no off-device request, no console error.
import { HEAD_HINT_COPY } from '../src/core/headmotion/copy';
import type { FakeHeadMotionOptions } from '../src/native/fakeHeadMotion';
import {
  getRows,
  getSetting,
  guardNetwork,
  installMocks,
  noHorizontalOverflow,
  putSetting,
  record,
} from './app.helpers';
import { expect, test, type Page } from './fixtures';
import {
  START_TIME,
  emitClip,
  headState,
  loadHeadClip,
  skipTo,
  spoken,
  startDay,
  streaming,
  type SetRow,
  addFakeHeadMotion,
} from './wrist-ears.helpers';

const STILL = HEAD_HINT_COPY.drift;
const NECK = HEAD_HINT_COPY.neck;
const ALL_ON = { on: true, still: true, neck: true, count: true };

let guard: { offsite: string[]; errors: string[] } | null = null;
test.beforeEach(async ({ page }) => {
  const offsite = await guardNetwork(page);
  const { errors } = record(page);
  guard = { offsite, errors };
});
test.afterEach(async () => {
  expect(guard?.offsite ?? [], 'requests that left the device').toEqual([]);
  expect(guard?.errors ?? [], 'console errors').toEqual([]);
});

/** Fake speech + wake lock + the AirPods fake; the app opens on Today with `headMotion` stored. */
async function openApp(
  page: Page,
  settings: typeof ALL_ON | null,
  fake: FakeHeadMotionOptions = { authorization: 'granted' },
): Promise<void> {
  await installMocks(page);
  await addFakeHeadMotion(page, fake);
  await page.clock.install({ time: START_TIME });
  await page.goto('/');
  if (settings) {
    await putSetting(page, 'headMotion', settings);
    await page.reload();
  }
  await expect(page.locator('main[data-screen="today"]')).toBeVisible();
}

const setDone = (page: Page) => page.getByRole('button', { name: 'Set done' }).click();
const startNextSet = (page: Page) =>
  page
    .getByRole('button', { name: /Start (next )?set/ })
    .first()
    .click();
const restClock = (page: Page) => page.locator('[data-rest-clock]');
const sets = (page: Page) => getRows<SetRow>(page, 'sets');
const count = (lines: readonly string[], line: string) => lines.filter((l) => l === line).length;

test('Seated press: a side-looks clip → "Keep your head still." once; a still clip says nothing; Set done stops the stream and saves the head numbers', async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const drift = loadHeadClip('curl', 'side-looks-25hz__reps-10__drifts-3.json');
  const still = loadHeadClip('curl', 'still-25hz__reps-10__drifts-0.json');
  await openApp(page, ALL_ON);
  await startDay(page, 'Push A', 'Dumbbell Bench Press');
  // Bench press has no head rule: AirPods stay off.
  expect((await headState(page)).calls).not.toContain('start');
  await skipTo(page, 2, 'Seated Dumbbell Press');
  await streaming(page, true);

  expect(await emitClip(page, drift.frames)).toBe(drift.frames.length);
  await expect.poll(async () => count(await spoken(page), STILL)).toBe(1);
  // Once per set: three drifts, one hint (give the rest of the clip time to be said, if at all).
  await page.clock.runFor(30_000);
  expect(count(await spoken(page), STILL)).toBe(1);
  // Head hints are spoken only: nothing new on screen mid-set.
  await expect(page.getByText(STILL)).toHaveCount(0);
  await noHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('m14-e2e-head-still.png') });

  await setDone(page);
  await expect(restClock(page)).toBeVisible();
  await streaming(page, false);
  expect(await emitClip(page, drift.frames)).toBe(0); // nothing delivered after Set done
  await expect.poll(async () => (await sets(page)).length).toBe(1);
  const [first] = await sets(page);
  expect(first?.exerciseId).toBe('Seated_Dumbbell_Press');
  expect(first?.head?.hints).toBe(1);
  expect(first?.head?.stillPct).toBeGreaterThan(50);
  expect(first?.head?.stillPct).toBeLessThan(100);

  // Set 2: a still head → no hint, and the set's numbers say so.
  const before = (await spoken(page)).length;
  await startNextSet(page);
  await streaming(page, true);
  expect(await emitClip(page, still.frames)).toBe(still.frames.length);
  await page.clock.runFor(30_000);
  expect((await spoken(page)).slice(before)).not.toContain(STILL);
  await setDone(page);
  await streaming(page, false);
  await expect.poll(async () => (await sets(page)).length).toBe(2);
  const second = (await sets(page)).find((r) => r.setIndex === 1);
  expect(second?.head?.hints).toBe(0);
  expect(second?.head?.stillPct).toBe(100);
  // start / stop once per set, nothing else asked of the bridge mid-workout.
  const calls = (await headState(page)).calls.filter((c) => c === 'start' || c === 'stop');
  expect(calls).toEqual(['start', 'stop', 'start', 'stop']);
  expect((await headState(page)).prompts).toBe(0);
});

test('Push-ups: a chin-drops clip → "Keep your neck long, eyes ahead." once', async ({ page }) => {
  test.setTimeout(90_000);
  const clip = loadHeadClip('push-up', 'chin-drops-25hz__reps-10__drifts-2.json');
  await openApp(page, ALL_ON);
  await startDay(page, 'Push A', 'Dumbbell Bench Press');
  await skipTo(page, 5, 'Pushups');
  await streaming(page, true);
  expect(await emitClip(page, clip.frames)).toBe(clip.frames.length);
  await expect.poll(async () => count(await spoken(page), NECK)).toBe(1);
  await page.clock.runFor(30_000);
  expect(count(await spoken(page), NECK)).toBe(1);
  expect(await spoken(page)).not.toContain(STILL); // push-ups have no head-still rule
  await setDone(page);
  await streaming(page, false);
  await expect.poll(async () => (await sets(page))[0]?.head?.hints).toBe(1);
});

test('Standing calf raises: a clean clip is counted to 12 on screen and spoken "1"…"12"; saved with the set', async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const clip = loadHeadClip('calf-raise', 'clean-25hz__reps-12__drifts-0.json');
  await openApp(page, ALL_ON);
  await startDay(page, 'Legs A', 'Goblet Squat');
  await skipTo(page, 4, 'Standing Calf Raises');
  await streaming(page, true);
  const before = (await spoken(page)).length;
  expect(await emitClip(page, clip.frames)).toBe(clip.frames.length);
  const reps = page.getByLabel('Reps', { exact: true });
  await expect(reps).toHaveText('12');
  const numbers = Array.from({ length: 12 }, (_, i) => String(i + 1));
  await expect
    .poll(async () => (await spoken(page)).slice(before).filter((l) => /^\d+$/.test(l)))
    .toEqual(numbers);
  await noHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('m14-e2e-head-calf.png') });
  await setDone(page);
  await streaming(page, false);
  await expect.poll(async () => (await sets(page)).length).toBe(1);
  const [row] = await sets(page);
  expect(row?.exerciseId).toBe('Standing_Calf_Raises');
  expect(row?.reps).toBe(12);
  expect(row?.head?.counted).toBe(12);
});

test('AirPods off (the default): a head-rule set never starts head motion', async ({ page }) => {
  await openApp(page, null);
  expect(await getSetting(page, 'headMotion')).toBeUndefined();
  await startDay(page, 'Push A', 'Dumbbell Bench Press');
  await skipTo(page, 2, 'Seated Dumbbell Press');
  await page.clock.runFor(2_000);
  const s = await headState(page);
  expect(s.calls).not.toContain('start');
  expect(s.calls).not.toContain('requestAccess');
  expect(s.streaming).toBe(false);
  expect(s.prompts).toBe(0);
});

test('Practice (no workout) never starts head motion, even with AirPods on', async ({ page }) => {
  test.setTimeout(60_000);
  await openApp(page, ALL_ON);
  await page
    .getByRole('button', { name: /Pull A/ })
    .first()
    .click();
  await expect(page.getByRole('button', { name: 'Start workout' })).toBeVisible();
  // The curl has a head-still rule; its Camera badge → the sheet → Practice.
  const id = 'Dumbbell_Bicep_Curl';
  await page.locator(`[data-badges="${id}"] [data-badge-open=camera]`).click();
  const sheet = page.locator(`[data-camera-sheet="${id}"]`);
  await sheet.locator('[data-camera-practice]').click();
  const cam = page.getByRole('dialog', { name: 'Camera' });
  await expect(cam).toBeVisible();
  await expect(cam.locator('.cam-title')).toHaveText('Practice: Dumbbell Bicep Curl');
  await page.clock.runFor(3_000);
  const s = await headState(page);
  expect(s.calls).not.toContain('start');
  expect(s.streaming).toBe(false);
  await cam.locator('.cam-top').getByRole('button', { name: 'Close', exact: true }).click();
  await expect(cam).toHaveCount(0);
});

test('Settings → AirPods: the why page comes first, then the motion prompt once; switches after', async ({
  page,
}, testInfo) => {
  await openApp(page, null, { authorization: 'prompt' });
  await page.locator('[data-tab="settings"]').click();
  await page.locator('[data-airpods-open]').click();
  const screen = page.locator('main[data-screen="airpods-settings"]');
  await expect(screen).toBeVisible();
  await expect(screen.locator('[data-airpods-status="available"]')).toBeVisible();
  const master = screen.locator('[data-setting="airpods-on"]');
  await expect(master).toHaveAttribute('aria-checked', 'false');
  await expect(screen.locator('[data-setting="airpods-still"]')).toHaveCount(0);

  // Use AirPods → the why page; nothing asked yet.
  await master.click();
  const why = screen.locator('[data-airpods-why]');
  await expect(why).toBeVisible();
  let s = await headState(page);
  expect(s.prompts).toBe(0);
  expect(s.calls).not.toContain('requestAccess');
  expect(s.calls).not.toContain('start');
  await noHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('m14-e2e-airpods-why.png') });

  // Not now → back to the switches, still nothing asked.
  await why.locator('[data-airpods-why-not-now]').click();
  await expect(master).toHaveAttribute('aria-checked', 'false');
  expect((await headState(page)).prompts).toBe(0);

  // Again → Continue: iOS asks once; granted → AirPods on with the three uses.
  await master.click();
  await screen.locator('[data-airpods-why-continue]').click();
  await expect(master).toHaveAttribute('aria-checked', 'true');
  for (const k of ['still', 'neck', 'count'])
    await expect(screen.locator(`[data-setting="airpods-${k}"]`)).toHaveAttribute(
      'aria-checked',
      'true',
    );
  s = await headState(page);
  expect(s.prompts).toBe(1);
  expect(s.calls.filter((c) => c === 'requestAccess')).toHaveLength(1);
  await expect
    .poll(() => getSetting(page, 'headMotion'))
    .toMatchObject({ on: true, still: true, neck: true, count: true });

  // Off and on again: one tap each, never another prompt.
  await master.click();
  await expect(master).toHaveAttribute('aria-checked', 'false');
  await master.click();
  await expect(master).toHaveAttribute('aria-checked', 'true');
  await expect(screen.locator('[data-airpods-why]')).toHaveCount(0);
  expect((await headState(page)).prompts).toBe(1);
  await noHorizontalOverflow(page);
});

test('AirPods disconnect mid-set: no error, frames stop, the set still ends and saves', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const clip = loadHeadClip('curl', 'still-25hz__reps-10__drifts-0.json');
  await openApp(page, ALL_ON);
  await startDay(page, 'Push A', 'Dumbbell Bench Press');
  await skipTo(page, 2, 'Seated Dumbbell Press');
  await streaming(page, true);
  expect(await emitClip(page, clip.frames.slice(0, 100))).toBe(100);

  await page.evaluate(() => window.__gymCleanFakeHeadMotion.setConnected(false));
  expect(await emitClip(page, clip.frames)).toBe(0);
  await page.clock.runFor(3_000);
  // Still in the set, nothing shown or spoken about the AirPods.
  await expect(page.getByRole('button', { name: 'Set done' })).toBeVisible();
  expect((await spoken(page)).some((l) => /airpods/i.test(l))).toBe(false);

  // Back in: frames flow again for the same set.
  await page.evaluate(() => window.__gymCleanFakeHeadMotion.setConnected(true));
  expect(await emitClip(page, clip.frames.slice(0, 50))).toBe(50);
  await setDone(page);
  await expect(restClock(page)).toBeVisible();
  await streaming(page, false);
  await expect.poll(async () => (await sets(page)).length).toBe(1);
  expect((await sets(page))[0]?.exerciseId).toBe('Seated_Dumbbell_Press');
});

// Found by the first run (2026-11-18): startDay() did not tell headHost, so a day whose first
// exercise has a head rule (Legs A opens on Goblet Squat, neck) never started head motion.
test('AirPods start on the first set of the day (Legs A: Goblet Squat, neck rule)', async ({
  page,
}) => {
  await openApp(page, ALL_ON);
  await startDay(page, 'Legs A', 'Goblet Squat');
  await expect.poll(async () => (await headState(page)).streaming, { timeout: 3_000 }).toBe(true);
});
