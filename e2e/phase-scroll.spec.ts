// M14 polish (verifier, M14 task 31): a set ending (phone Set done or a watch Set done) swaps
// Exercise → Rest, and Start next set swaps Rest → Exercise. The page used to keep its scroll,
// so Rest once opened at scrollY 384 with the countdown off screen. Each switch now shows the
// screen's top (instant, no smooth scroll), and a scroll during the rest is left alone.
// 390×844, fake speech + wake lock, the page clock; the watch through the fake GymWatch bridge.
import { guardNetwork, installMocks, record } from './app.helpers';
import { expect, test, type Page } from './fixtures';
import {
  START_TIME,
  addFakeWatch,
  lastSnap,
  startDay,
  watchHello,
  watchState,
  watchTap,
} from './wrist-ears.helpers';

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

const restClock = (page: Page) => page.locator('[data-rest-clock]');
const exerciseTop = (page: Page) => page.locator('main[data-screen="exercise"] h1');
const setCounter = (page: Page) => page.locator('[data-set-counter]');
const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

/** Scrolls the page to its bottom; returns the new scrollY (> 0: the screen is taller). */
async function scrollToBottom(page: Page): Promise<number> {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const y = await scrollY(page);
  expect(y, 'the screen is taller than the viewport').toBeGreaterThan(0);
  return y;
}

async function openApp(page: Page, watch: boolean): Promise<void> {
  await installMocks(page);
  if (watch) await addFakeWatch(page, { status: 'reachable' });
  await page.clock.install({ time: START_TIME });
  await page.goto('/');
  await expect(page.locator('main[data-screen="today"]')).toBeVisible();
}

test('phone Set done from a scrolled Exercise opens Rest with the countdown in view; a scroll during the rest stays; Start next set shows Exercise from its top', async ({
  page,
}) => {
  await openApp(page, false);
  await startDay(page, 'Push A', 'Dumbbell Bench Press');
  await page.clock.runFor(20_000);

  await scrollToBottom(page);
  await page.getByRole('button', { name: 'Set done' }).click();
  await expect(restClock(page)).toBeVisible();
  await expect(restClock(page)).toBeInViewport();
  expect(await scrollY(page)).toBe(0);

  // He scrolls during the rest: the countdown ticking doesn't pull the page back.
  const y = await scrollToBottom(page);
  await page.clock.runFor(5_000);
  expect(await scrollY(page)).toBe(y);

  // Rest → Exercise: the exercise name and set counter are in view.
  await page
    .getByRole('button', { name: /Start (next )?set/ })
    .first()
    .click();
  await expect(exerciseTop(page)).toBeInViewport();
  await expect(setCounter(page)).toBeInViewport();
  expect(await scrollY(page)).toBe(0);
});

test('watch Set done on a scrolled Exercise opens Rest with the countdown in view', async ({
  page,
}) => {
  await openApp(page, true);
  await expect
    .poll(async () => (await watchState(page)).calls)
    .toEqual(expect.arrayContaining(['addListener:message', 'sendSnapshot']));
  await watchHello(page);
  await startDay(page, 'Push A', 'Dumbbell Bench Press');
  await expect.poll(async () => (await lastSnap(page)).phase).toBe('exercise');
  await page.clock.runFor(20_000);

  await scrollToBottom(page);
  await watchTap(page, 'w-done-scroll', 'SET_DONE', (await lastSnap(page)).rev);
  await expect(restClock(page)).toBeVisible();
  await expect(restClock(page)).toBeInViewport();
  expect(await scrollY(page)).toBe(0);

  // Watch Start set from a scrolled Rest: Exercise from its top.
  await scrollToBottom(page);
  await expect.poll(async () => (await lastSnap(page)).phase).toBe('rest');
  await watchTap(page, 'w-start-scroll', 'START_SET', (await lastSnap(page)).rev);
  await expect(exerciseTop(page)).toBeInViewport();
  await expect(setCounter(page)).toBeInViewport();
  expect(await scrollY(page)).toBe(0);
});
