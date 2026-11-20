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
// - AirPods holes: two late reps landing on one frame are both spoken; a hole in the last rep
//   is counted at Set done and saved with the set.
// Every test: no off-device request, no console error.
import { HEAD_HINT_COPY } from '../src/core/headmotion/copy';
import type { FakeHeadFrame, FakeHeadMotionOptions } from '../src/native/fakeHeadMotion';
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
  const drift = loadHeadClip('curl', 'side-looks-50hz__reps-10__drifts-3.json');
  const still = loadHeadClip('curl', 'still-50hz__reps-10__drifts-0.json');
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
  const clip = loadHeadClip('push-up', 'chin-drops-50hz__reps-10__drifts-2.json');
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
  const clip = loadHeadClip('calf-raise', 'clean-50hz__reps-12__drifts-0.json');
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

test('AirPods on from a restored backup, motion never answered on this phone: no prompt mid-set, no start', async ({
  page,
}) => {
  // The 'headMotion' row is backed up; restored onto a phone where Motion was never asked.
  await openApp(page, ALL_ON, { authorization: 'prompt' });
  await startDay(page, 'Push A', 'Dumbbell Bench Press');
  await skipTo(page, 2, 'Seated Dumbbell Press');
  await page.clock.runFor(2_000);
  const s = await headState(page);
  expect(s.prompts).toBe(0);
  expect(s.calls).not.toContain('start');
  expect(s.calls).not.toContain('requestAccess');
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
  const clip = loadHeadClip('curl', 'still-50hz__reps-10__drifts-0.json');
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

// ---------- AirPods holes (frames missing for > 100 ms): late reps ----------
// The head counter holds the samples after a hole until the head is quiet (the top or the
// bottom of a rep), then replays them, so one frame can bring several reps at once
// (HeadCount.newReps > 1), and a hole in the last rep leaves that rep held until Set done.
// The clips below are the clean 50 Hz calf-raise clip, edited here. Rep n starts up at
// s = 2.4·(n − 1) + 2.0 s: up to s + 0.7, top pause to s + 1.2, down to s + 2.0 (counted ~60% of
// the way down), bottom pause to s + 2.4.

/** Time of `f` in the clip's own clock (ms from its first frame). */
const at0 = (fs: readonly FakeHeadFrame[], f: FakeHeadFrame) => f.t - (fs[0]?.t ?? 0);
/** The clip without the frames in [a, b) ms: an AirPods hole of b − a ms. */
const holeIn = (fs: readonly FakeHeadFrame[], a: number, b: number): FakeHeadFrame[] =>
  fs.filter((f) => at0(fs, f) < a || at0(fs, f) >= b);
/** The clip without [a, b) and with later frames moved back by b − a: a pause cut out, no hole. */
const cutOut = (fs: readonly FakeHeadFrame[], a: number, b: number): FakeHeadFrame[] =>
  holeIn(fs, a, b).map((f) => (at0(fs, f) >= b ? { ...f, t: f.t - (b - a) } : f));
/** The clip's frames before `ms`. */
const until = (fs: readonly FakeHeadFrame[], ms: number): FakeHeadFrame[] =>
  fs.filter((f) => at0(fs, f) < ms);

const countWords = (lines: readonly string[]) => lines.filter((l) => /^\d+$/.test(l));
const oneTo = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));

/**
 * From now on, every speechSynthesis.speak (its text) and cancel ("<cancel>") in order, in
 * `window.__speechLog`. The fake's cancel does nothing, so `spoken()` alone can't show a word
 * that a real phone would cut off before it is heard.
 */
async function logSpeech(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __speechLog: string[] };
    w.__speechLog = [];
    const s = window.speechSynthesis;
    const speak = s.speak.bind(s);
    const cancel = s.cancel.bind(s);
    s.speak = (u) => {
      w.__speechLog.push(u.text);
      speak(u);
    };
    s.cancel = () => {
      w.__speechLog.push('<cancel>');
      cancel();
    };
  });
}
const speechLog = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { __speechLog: string[] }).__speechLog);

test('AirPods hole: two reps that land on one frame are each spoken, "1"…"12" with no gap', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const clean = loadHeadClip('calf-raise', 'clean-50hz__reps-12__drifts-0.json').frames;
  // A 160 ms hole on the way down of rep 7 (before it is counted), and no quiet moment until
  // the bottom of rep 8 (rep 7's bottom pause and rep 8's top pause cut out): the held samples
  // replay at once and reps 7 and 8 both land on one frame (newReps = 2). Later cuts first, so
  // the earlier times stay put.
  const clip = cutOut(cutOut(holeIn(clean, 17_640, 17_800), 19_520, 20_000), 18_420, 18_800);
  await openApp(page, ALL_ON);
  await startDay(page, 'Legs A', 'Goblet Squat');
  await skipTo(page, 4, 'Standing Calf Raises');
  await streaming(page, true);
  await logSpeech(page);
  const before = (await spoken(page)).length;
  expect(await emitClip(page, clip)).toBe(clip.length);
  await expect(page.getByLabel('Reps', { exact: true })).toHaveText('12');
  // Without speaking each late rep, "7" is missing (only the newest count, "8", is said).
  await expect.poll(async () => countWords((await spoken(page)).slice(before))).toEqual(oneTo(12));
  // On a phone, a cancel between "7" and "8" (same tick) cuts "7" off before it is heard: the
  // late word after the first is queued, not said with cancel.
  const log = await speechLog(page);
  const seven = log.indexOf('7');
  const eight = log.indexOf('8');
  expect(seven).toBeGreaterThanOrEqual(0);
  expect(eight).toBeGreaterThan(seven);
  expect(log.slice(seven + 1, eight), 'between "7" and "8"').not.toContain('<cancel>');
  // An on-time count still cuts in (a count never lags): "7" itself comes with a cancel.
  expect(log[seven - 1]).toBe('<cancel>');
  await setDone(page);
  await streaming(page, false);
  await expect.poll(async () => (await sets(page)).length).toBe(1);
  expect((await sets(page))[0]?.reps).toBe(12);
});

test('AirPods hole in the last rep, then Set done: the held rep is saved (12, not 11)', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const clean = loadHeadClip('calf-raise', 'clean-50hz__reps-12__drifts-0.json').frames;
  // Rep 12 goes down from 29.6 s and is counted ~30.0 s. A 160 ms hole on its way down, the
  // rest of the way down, then nothing: the clip stops at 30.4 s, where the bottom pause would
  // begin, so the head is never quiet after the hole and the counter still holds rep 12.
  // (A hole mid-rise wouldn't do: those frames would end before the rep comes back down, so
  // there is no rep to count, held or not.)
  const clip = until(holeIn(clean, 29_640, 29_800), 30_400);
  await openApp(page, ALL_ON);
  await startDay(page, 'Legs A', 'Goblet Squat');
  await skipTo(page, 4, 'Standing Calf Raises');
  await streaming(page, true);
  const before = (await spoken(page)).length;
  expect(await emitClip(page, clip)).toBe(clip.length);
  const reps = page.getByLabel('Reps', { exact: true });
  await expect(reps).toHaveText('11');
  await page.clock.runFor(5_000); // no frames, no quiet moment: rep 12 stays held
  await expect(reps).toHaveText('11');
  expect(countWords((await spoken(page)).slice(before))).toEqual(oneTo(11));

  // Set done counts what the counter held before the set is saved.
  await setDone(page);
  await expect(restClock(page)).toBeVisible();
  await streaming(page, false);
  await expect.poll(async () => (await sets(page)).length).toBe(1);
  const [row] = await sets(page);
  expect(row?.exerciseId).toBe('Standing_Calf_Raises');
  expect(row?.reps, 'the held rep is lost without the flush at Set done').not.toBe(11);
  expect(row?.reps).toBe(12);
  expect(row?.head?.counted).toBe(12);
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

test.describe('owner mode on', () => {
  test.use({ owner: 'on' });

  test('Settings → AirPods: "Record head-motion clip" opens the recorder; Back returns to AirPods', async ({
    page,
  }) => {
    await openApp(page, null, { authorization: 'granted' });
    await page.locator('[data-tab="settings"]').click();
    await page.locator('[data-airpods-open]').click();
    const screen = page.locator('main[data-screen="airpods-settings"]');
    await expect(screen).toBeVisible();
    await screen.locator('[data-airpods-head-clip]').click();
    await expect(page.locator('main[data-screen="airpods-settings"]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Back' }).first().click();
    await expect(page.locator('main[data-screen="airpods-settings"]')).toBeVisible();
  });
});

test('Settings → AirPods: no head-clip button with owner mode off', async ({ page }) => {
  await openApp(page, null, { authorization: 'granted' });
  await page.locator('[data-tab="settings"]').click();
  await page.locator('[data-airpods-open]').click();
  await expect(page.locator('main[data-screen="airpods-settings"]')).toBeVisible();
  await expect(page.locator('[data-airpods-head-clip]')).toHaveCount(0);
});
