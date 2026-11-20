// M14 task 26: the Apple Watch link end to end with the fake GymWatch bridge
// (src/native/fakeWatch.ts) at 390×844, fake speech and wake lock, the page clock (rest timing):
// - idle snapshot at launch, an exercise snapshot when a set starts; watch Set done → Rest + ack;
//   heart rate on Rest with the Watch chip; the recovery line (said with Say it on); the saved
//   set's `hr`; duplicate and stale watch events ignored (still acked);
// - offline: the chip says "Watch offline", queued taps replay in order once it's back; a phone +
//   watch double Set done logs one set;
// - Next arm from the watch on the one-arm row: one set with both sides, the switch spoken;
// - Settings → Apple Watch: Health access denied (from hello), Save to Health's explain step then
//   `saveToHealth` in the next snapshot (no permission call from the phone), the "Either way…"
//   line in both states, Ready hint / Say it hidden while heart rate is off;
// - Settings search finds Apple Watch / AirPods only in the iPhone app (native fakes);
// - the PWA calls neither bridge; Settings → Apple Watch / AirPods show only the iPhone-app line;
// - Start sends the exercise snapshot at once, the watch's Next arm speaks the switch, the watch
//   gets the Summary snapshot (three gaps the first run found, fixed in app.ts).
// Every test: no off-device request, no console error.
import { RECOVERY_LINE, HEALTH_ACCESS_COPY } from '../src/core/watch/copy';
import type { FakeWatchOptions } from '../src/native/fakeWatch';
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
import { endWorkout } from './workout.helpers';
import {
  START_TIME,
  ackedIds,
  headState,
  lastSnap,
  setWatchStatus,
  skipTo,
  spoken,
  startDay,
  watchHello,
  watchHr,
  watchState,
  watchTap,
  type SetRow,
  type Snap,
  addFakeHeadMotion,
  addFakeWatch,
} from './wrist-ears.helpers';

/** The watch calls the phone may make: never a permission or Health call. */
const ALLOWED_CALLS = new Set([
  'status',
  'sendSnapshot',
  'ack',
  'addListener:message',
  'addListener:status',
]);
const SWITCH = 'Left arm. Turn so your left arm faces the phone.';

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

type WatchSettingsRow = {
  hrInApp: boolean;
  recoveryHint: boolean;
  sayRecovery: boolean;
  saveToHealth: boolean;
};

/** Fake speech + wake lock + the watch fake (reachable); Today open, `watch` stored if given. */
async function openApp(
  page: Page,
  opts: { watch?: FakeWatchOptions; settings?: WatchSettingsRow } = {},
): Promise<void> {
  await installMocks(page);
  await addFakeWatch(page, opts.watch ?? { status: 'reachable' });
  await page.clock.install({ time: START_TIME });
  await page.goto('/');
  if (opts.settings) {
    await putSetting(page, 'watch', opts.settings);
    await page.reload();
  }
  await expect(page.locator('main[data-screen="today"]')).toBeVisible();
}

const sets = (page: Page) => getRows<SetRow>(page, 'sets');
const restClock = (page: Page) => page.locator('[data-rest-clock]');
const strip = (page: Page) => page.locator('[data-watch-strip]').first();

async function callsAllowed(page: Page): Promise<void> {
  const bad = (await watchState(page)).calls.filter((c) => !ALLOWED_CALLS.has(c));
  expect(bad, 'watch bridge calls other than the link').toEqual([]);
}

/**
 * Waits until the app listens to the watch and has sent the idle snapshot, then the watch says
 * hello (its clock = the page clock). Done before any workout so the order is the same each run.
 */
async function linkUp(page: Page, access: 'notAsked' | 'granted' | 'denied' = 'granted') {
  await expect
    .poll(async () => (await watchState(page)).calls)
    .toEqual(expect.arrayContaining(['addListener:message', 'sendSnapshot']));
  const idle = await lastSnap(page);
  expect(idle.phase).toBe('idle');
  expect(idle.sessionId).toBeUndefined(); // null isn't sent over the wire
  await watchHello(page, access);
}

const setDoneBtn = (page: Page) => page.getByRole('button', { name: 'Set done' });
const startNextSet = (page: Page) =>
  page
    .getByRole('button', { name: /Start (next )?set/ })
    .first()
    .click();

/**
 * Set 1 on the phone (Set done), then Start next set: set 2's snapshot, and the rev of the rest
 * snapshot before it (stale once the phone started set 2).
 */
async function phoneFirstSet(page: Page): Promise<Snap & { restRev: number }> {
  await page.clock.runFor(20_000);
  await setDoneBtn(page).click();
  await expect(restClock(page)).toBeVisible();
  await expect.poll(async () => (await lastSnap(page)).phase).toBe('rest');
  const restRev = (await lastSnap(page)).rev;
  await page.clock.runFor(30_000);
  await startNextSet(page);
  await expect.poll(async () => (await lastSnap(page)).phase).toBe('exercise');
  return { ...(await lastSnap(page)), restRev };
}

test('watch Set done → Rest + ack; heart rate + Watch chip on Rest; back-down line said once; saved hr; duplicate and stale taps ignored', async ({
  page,
}, testInfo) => {
  test.setTimeout(60_000);
  await openApp(page, {
    settings: { hrInApp: true, recoveryHint: true, sayRecovery: true, saveToHealth: false },
  });
  await linkUp(page);
  await startDay(page, 'Push A', 'Dumbbell Bench Press');
  const ex = await phoneFirstSet(page);
  expect(ex.sessionId).toBeTruthy();
  expect(ex.dayName).toBe('Push A');
  expect(ex.current).toMatchObject({ name: 'Dumbbell Bench Press', setNo: 2, setCount: 4 });
  expect(ex.next).toMatchObject({ name: 'Dumbbell Bench Press', setNo: 3 });
  expect(ex.settings).toEqual({ hrInApp: true, recoveryHint: true, saveToHealth: false });

  // Heart rate during the set (watch clock = page clock), then Set done on the watch.
  await page.clock.runFor(20_000);
  await watchHr(page, [130, 135, 140, 138, 132]);
  await watchTap(page, 'w-done-1', 'SET_DONE', ex.rev);
  await expect(restClock(page)).toBeVisible();
  await expect.poll(() => ackedIds(page)).toContain('w-done-1');
  await expect.poll(async () => (await lastSnap(page)).phase).toBe('rest');
  const rest = await lastSnap(page);
  expect(rest.current).toMatchObject({ name: 'Dumbbell Bench Press', setNo: 3 });
  expect(rest.rest?.targetSec).toBe(120);

  // The stored set has its heart-rate summary.
  await expect.poll(async () => (await sets(page)).length).toBe(2);
  const set2 = (await sets(page)).find((r) => r.setIndex === 1);
  expect(set2?.hr).toEqual({ avgBpm: 135, maxBpm: 140, samples: 5 });

  // A duplicate (same id) and a stale tap (Start set from set 1's rest, which the phone left by
  // its own Start next set) change nothing; both are acked so the watch's queue empties.
  await watchTap(page, 'w-done-1', 'SET_DONE', ex.rev);
  await watchTap(page, 'w-stale', 'START_SET', ex.restRev);
  await expect
    .poll(async () => (await ackedIds(page)).filter((i) => i === 'w-done-1'))
    .toHaveLength(2);
  await expect.poll(() => ackedIds(page)).toContain('w-stale');
  expect(await sets(page)).toHaveLength(2);
  await expect(restClock(page)).toBeVisible();

  // Rest: heart rate line + the Watch chip in words; no back-down line yet.
  await watchHr(page, [128]);
  await expect(strip(page).locator('[data-hr-bpm]')).toHaveText('128');
  await expect(strip(page).locator('[data-watch-chip="connected"]')).toHaveText('Watch');
  await expect(strip(page).locator('[data-hr-ready]')).toHaveText('');
  await noHorizontalOverflow(page);

  // 50 s into the rest, heart rate down (25 under the set's 140) → the line, said once.
  const before = (await spoken(page)).length;
  await page.clock.runFor(50_000);
  await watchHr(page, [112, 111, 110, 110, 110]);
  await expect(strip(page).locator('[data-hr-ready]')).toHaveText(RECOVERY_LINE);
  await expect(strip(page).locator('[data-hr-bpm]')).toHaveText('110');
  await expect.poll(async () => (await spoken(page)).slice(before)).toContain(RECOVERY_LINE);
  await watchHr(page, [108]);
  await page.clock.runFor(2_000);
  expect((await spoken(page)).filter((l) => l === RECOVERY_LINE)).toHaveLength(1);
  await noHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('m14-e2e-rest-watch.png') });
  await callsAllowed(page);
});

test('offline: chip says "Watch offline"; queued Start set + Set done replay in order; phone + watch double Set done logs one set', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await openApp(page);
  await linkUp(page);
  await startDay(page, 'Push A', 'Dumbbell Bench Press');
  await page.clock.runFor(20_000);
  await setDoneBtn(page).click();
  await expect(restClock(page)).toBeVisible();
  await expect.poll(async () => (await lastSnap(page)).phase).toBe('rest');
  const restRev = (await lastSnap(page)).rev;

  // Out of reach: the chip says so in words.
  await setWatchStatus(page, 'notReachable');
  await expect(strip(page).locator('[data-watch-chip="offline"]')).toHaveText('Watch offline');

  // Back: the watch's queue (both taps based on the last rev it had) replays in order.
  await setWatchStatus(page, 'reachable');
  await expect(strip(page).locator('[data-watch-chip="connected"]')).toHaveText('Watch');
  await page.clock.runFor(30_000);
  await watchTap(page, 'q-start', 'START_SET', restRev);
  await page.clock.runFor(1_000);
  await watchTap(page, 'q-done', 'SET_DONE', restRev);
  await expect.poll(async () => (await sets(page)).length).toBe(2);
  await expect(restClock(page)).toBeVisible();
  await expect.poll(() => ackedIds(page)).toEqual(expect.arrayContaining(['q-start', 'q-done']));
  expect((await sets(page)).map((r) => r.setIndex).sort()).toEqual([0, 1]);

  // Set 3: the phone's Set done, then the watch's (based on the exercise snapshot) → one set.
  await startNextSet(page);
  await expect.poll(async () => (await lastSnap(page)).phase).toBe('exercise');
  const exRev = (await lastSnap(page)).rev;
  await page.clock.runFor(20_000);
  await setDoneBtn(page).click();
  await expect(restClock(page)).toBeVisible();
  await watchTap(page, 'w-late', 'SET_DONE', exRev);
  await expect.poll(() => ackedIds(page)).toContain('w-late');
  expect(await sets(page)).toHaveLength(3);
  await callsAllowed(page);
});

/** Pull A set 1 on the phone (Next arm, Set done), then set 2 starts: its snapshot. */
async function rowSet2(page: Page): Promise<Snap> {
  await startDay(page, 'Pull A', 'One-Arm Dumbbell Row');
  await page.clock.runFor(30_000);
  await page.getByRole('button', { name: 'Next arm' }).click();
  await page.clock.runFor(30_000);
  await setDoneBtn(page).click();
  await expect(restClock(page)).toBeVisible();
  await page.clock.runFor(30_000);
  await startNextSet(page);
  await expect.poll(async () => (await lastSnap(page)).current?.setNo).toBe(2);
  return lastSnap(page);
}

test('one-arm row: Next arm on the watch → left arm, watch Set done → one set with both sides', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await openApp(page);
  await linkUp(page);
  const right = await rowSet2(page);
  expect(right.phase).toBe('exercise');
  expect(right.current?.side).toEqual({
    now: 'right',
    label: 'Right arm',
    nextButton: 'Next arm',
    first: true,
  });
  // The watch's next step on the first side is the other arm, with no rest in between.
  expect(right.next).toMatchObject({ name: 'One-Arm Dumbbell Row', setNo: 2, restSec: 0 });

  const label = page.locator('[data-stepper="reps"] [data-side-label]');
  await expect(label).toHaveText('Right arm');
  await page.clock.runFor(30_000);
  await watchTap(page, 'w-next', 'NEXT_SIDE', right.rev);
  await expect(label).toHaveText('Left arm');
  await expect(setDoneBtn(page)).toBeVisible();
  await expect.poll(async () => (await lastSnap(page)).current?.side?.now).toBe('left');
  const left = await lastSnap(page);
  expect(left.current?.side).toEqual({
    now: 'left',
    label: 'Left arm',
    nextButton: 'Next arm',
    first: false,
  });
  expect(left.next).toMatchObject({ setNo: 3 });

  await page.clock.runFor(30_000);
  await watchTap(page, 'w-done', 'SET_DONE', left.rev);
  await expect(restClock(page)).toBeVisible();
  await expect.poll(async () => (await sets(page)).length).toBe(2);
  const row = (await sets(page)).find((r) => r.setIndex === 1);
  expect(row?.exerciseId).toBe('One-Arm_Dumbbell_Row');
  expect(Object.keys(row?.sides ?? {}).sort()).toEqual(['left', 'right']);
  expect(await ackedIds(page)).toEqual(expect.arrayContaining(['w-next', 'w-done']));
  // The same Next arm tap replayed later (stale) does nothing.
  await watchTap(page, 'w-next-2', 'NEXT_SIDE', right.rev);
  await expect.poll(() => ackedIds(page)).toContain('w-next-2');
  expect(await sets(page)).toHaveLength(2);
  await expect(restClock(page)).toBeVisible();
  await callsAllowed(page);
});

// ---------- Gaps the first run found (task 26, 2026-11-18), fixed in app.ts ----------

// startDay() in app.ts sets the session view without calling watchHost.sessionChanged(s), so the
// watch stays on the idle snapshot through set 1 (and the heart-rate buffer is cleared at the
// first Set done). Remove `test.fail` once Start sends the snapshot.
test('Start workout sends the exercise snapshot at once', async ({ page }) => {
  await openApp(page);
  await linkUp(page);
  // Let the launch's throttled snapshot go out first (it would otherwise carry the new set).
  await page.clock.runFor(2_000);
  const sent = (await watchState(page)).snapshots.length;
  await startDay(page, 'Push A', 'Dumbbell Bench Press');
  await expect
    .poll(async () => (await watchState(page)).snapshots.length, { timeout: 3_000 })
    .toBeGreaterThan(sent);
  await expect.poll(async () => (await lastSnap(page)).phase, { timeout: 3_000 }).toBe('exercise');
  expect((await lastSnap(page)).current).toMatchObject({ name: 'Dumbbell Bench Press', setNo: 1 });
});

// The switch line is spoken by the Exercise screen's Next arm button (src/ui/screens/exercise.ts),
// not by app.ts nextSide(), so a watch Next arm switches sides silently.
test('one-arm row: Next arm on the watch speaks the switch line once', async ({ page }) => {
  test.setTimeout(60_000);
  await openApp(page);
  await linkUp(page);
  const right = await rowSet2(page);
  await page.clock.runFor(30_000);
  const before = (await spoken(page)).length;
  await watchTap(page, 'w-next', 'NEXT_SIDE', right.rev);
  await expect(page.locator('[data-stepper="reps"] [data-side-label]')).toHaveText('Left arm');
  await expect
    .poll(async () => (await spoken(page)).slice(before), { timeout: 3_000 })
    .toContain(SWITCH);
});

// dispatch() in app.ts sends `sessionChanged(null)` on Summary, so the watch gets the idle
// snapshot instead of the Summary one (sets, minutes, average heart rate; SPEC M14 goal 1).
test('End workout → the watch gets the Summary snapshot with sets and the average heart rate', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await openApp(page);
  await linkUp(page);
  await startDay(page, 'Push A', 'Dumbbell Bench Press');
  const ex = await phoneFirstSet(page);
  await page.clock.runFor(20_000);
  await watchHr(page, [120, 125, 130]);
  await watchTap(page, 'w-1', 'SET_DONE', ex.rev);
  await expect(restClock(page)).toBeVisible();
  await endWorkout(page);
  await expect.poll(async () => (await lastSnap(page)).phase, { timeout: 3_000 }).toBe('summary');
  expect((await lastSnap(page)).summary).toMatchObject({ sets: 2, avgBpm: 125 });

  // Done → Today: the watch's idle screen names Today's next day, not the one just finished
  // (task 27 found the idle snapshot went out before Today reloaded "up next").
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.locator('[data-cal]').first()).toBeVisible();
  await expect
    .poll(
      async () => {
        const snap = await lastSnap(page);
        return snap.phase === 'idle' ? snap.dayName : 'not idle';
      },
      { timeout: 3_000 },
    )
    .not.toMatch(/^(Push A|not idle)$/);
  expect((await lastSnap(page)).dayName).toBeTruthy();
});

test('Settings → Apple Watch: denied Health access line; Save to Health explain → on in the next snapshot, off again; "Either way…" both ways; heart rate off hides Ready hint and Say it', async ({
  page,
}, testInfo) => {
  await openApp(page);
  await page.locator('[data-tab="settings"]').click();
  await page.locator('[data-watch-open]').click();
  const screen = page.locator('main[data-screen="watch-settings"]');
  await expect(screen).toBeVisible();
  await expect(screen.locator('[data-watch-status="reachable"]')).toBeVisible();
  await expect(screen.locator('[data-watch-health="notAsked"]')).toBeVisible();

  // The watch says hello with Health access denied → the line says so and how to allow it.
  await watchHello(page, 'denied');
  await expect(screen.locator('[data-watch-health="denied"]')).toHaveText(
    HEALTH_ACCESS_COPY.denied,
  );

  // Save to Apple Health: off → the explain step, nothing sent until "Turn on".
  const save = screen.locator('[data-setting="watch-save-health"]');
  await expect(save).toHaveAttribute('aria-checked', 'false');
  await expect(screen.locator('[data-watch-either-way]')).toBeVisible();
  const sentBefore = (await watchState(page)).snapshots.length;
  await save.click();
  await expect(screen.locator('[data-watch-save-explain]')).toBeVisible();
  expect((await watchState(page)).snapshots.length).toBe(sentBefore);
  expect((await lastSnap(page)).settings.saveToHealth).toBe(false);
  await noHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('m14-e2e-watch-save-explain.png') });
  await screen.locator('[data-watch-save-confirm]').click();
  await expect(save).toHaveAttribute('aria-checked', 'true');
  await expect.poll(async () => (await lastSnap(page)).settings.saveToHealth).toBe(true);
  await expect(screen.locator('[data-watch-either-way]')).toBeVisible();
  await expect.poll(() => getSetting(page, 'watch')).toMatchObject({ saveToHealth: true });

  // Off: one tap, `false` in the next snapshot, the line still there.
  await save.click();
  await expect(save).toHaveAttribute('aria-checked', 'false');
  await expect.poll(async () => (await lastSnap(page)).settings.saveToHealth).toBe(false);
  await expect(screen.locator('[data-watch-either-way]')).toBeVisible();

  // Heart rate in the app off → Ready hint and Say it go away; on → back.
  await expect(screen.locator('[data-setting="watch-ready-hint"]')).toBeVisible();
  await screen.locator('[data-setting="watch-hr"]').click();
  await expect(screen.locator('[data-setting="watch-hr"]')).toHaveAttribute(
    'aria-checked',
    'false',
  );
  await expect(screen.locator('[data-setting="watch-ready-hint"]')).toHaveCount(0);
  await expect(screen.locator('[data-setting="watch-say"]')).toHaveCount(0);
  await expect.poll(async () => (await lastSnap(page)).settings.hrInApp).toBe(false);
  await screen.locator('[data-setting="watch-hr"]').click();
  await expect(screen.locator('[data-setting="watch-ready-hint"]')).toBeVisible();
  await expect(screen.locator('[data-setting="watch-say"]')).toBeVisible();
  await noHorizontalOverflow(page);
  // The phone never asks for anything: only the link calls.
  await callsAllowed(page);
});

/** Today → Search → `q`; waits until the results for `q` are in (the food row always shows). */
async function search(page: Page, q: string): Promise<void> {
  const lib = page.locator('main[data-screen="library"]');
  if ((await lib.count()) === 0) {
    await page.locator('main[data-screen="today"] [data-search-open]').click();
    await expect(lib).toBeVisible();
  }
  await lib.locator('[data-library-search]').fill(q);
  await expect(lib.locator('[data-search-hit="food:food"]')).toContainText(q);
}

const hit = (page: Page, key: string) => page.locator(`[data-search-hit="${key}"]`);

test('Settings search finds Apple Watch and AirPods in the iPhone app', async ({ page }) => {
  await installMocks(page);
  await addFakeWatch(page, { status: 'reachable' });
  await addFakeHeadMotion(page, { authorization: 'granted' });
  await page.goto('/');
  await expect(page.locator('main[data-screen="today"]')).toBeVisible();
  await search(page, 'airpods');
  await expect(hit(page, 'setting:airpods')).toBeVisible();
  await search(page, 'apple watch');
  await expect(hit(page, 'setting:watch')).toBeVisible();
  await hit(page, 'setting:watch').click();
  await expect(page.locator('main[data-screen="settings"]')).toBeVisible();
  await expect(page.locator('#settings-watch')).toBeFocused();
  await expect(page.locator('[data-watch-open]')).toBeVisible();
  await expect(page.locator('[data-airpods-open]')).toBeVisible();
  await noHorizontalOverflow(page);
});

test('PWA (no iPhone app): neither bridge is called, Watch / AirPods show the iPhone-app line, search finds neither', async ({
  page,
}) => {
  await installMocks(page);
  // A Capacitor object that says "not native", with both fakes on it: they must stay unused.
  await addFakeWatch(page, { status: 'reachable', native: false });
  await addFakeHeadMotion(page, { authorization: 'granted' });
  await page.clock.install({ time: START_TIME });
  await page.goto('/');
  await putSetting(page, 'headMotion', { on: true, still: true, neck: true, count: true });
  await page.reload();
  await expect(page.locator('main[data-screen="today"]')).toBeVisible();

  // Search: a setting that is on the web shows; Apple Watch and AirPods don't.
  await search(page, 'voice');
  await expect(hit(page, 'setting:voice')).toBeVisible();
  await search(page, 'apple watch');
  await expect(hit(page, 'setting:watch')).toHaveCount(0);
  await search(page, 'airpods');
  await expect(hit(page, 'setting:airpods')).toHaveCount(0);
  await page.locator('[data-library-back]').click();

  // Settings: Apple Watch and AirPods open only the "works in the iPhone app" line (like Health).
  await page.locator('[data-tab="settings"]').click();
  await expect(page.locator('main[data-screen="settings"]')).toBeVisible();
  await page.locator('[data-watch-open]').click();
  await expect(page.locator('main[data-screen="watch-settings"] [data-watch-pwa]')).toHaveText(
    'Apple Watch and AirPods work in the iPhone app.',
  );
  await page.locator('main[data-screen="watch-settings"] [data-back]').click();
  await page.locator('[data-airpods-open]').click();
  await expect(page.locator('main[data-screen="airpods-settings"] [data-airpods-pwa]')).toHaveText(
    'Apple Watch and AirPods work in the iPhone app.',
  );
  await noHorizontalOverflow(page);
  await page.locator('main[data-screen="airpods-settings"] [data-back]').click();
  await page.locator('[data-tab="today"]').click();

  // A head-rule set runs without the bridges.
  await startDay(page, 'Push A', 'Dumbbell Bench Press');
  await skipTo(page, 2, 'Seated Dumbbell Press');
  await page.clock.runFor(20_000);
  await page.getByRole('button', { name: 'Set done' }).click();
  await expect(restClock(page)).toBeVisible();
  await expect(page.locator('[data-watch-strip]:visible')).toHaveCount(0);
  await endWorkout(page);

  expect((await watchState(page)).calls).toEqual([]);
  expect((await watchState(page)).snapshots).toEqual([]);
  expect((await headState(page)).calls).toEqual([]);
});
