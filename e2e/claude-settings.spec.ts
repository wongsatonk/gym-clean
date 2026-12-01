import { expect, test, type Page } from './fixtures';
import { expectTapTargets, guardNetwork, noHorizontalOverflow, record } from './app.helpers';

/**
 * M12 slice 3 task 14: Settings → Claude coach (src/ui/screens/claudeSettings.ts), mounted from
 * the real module at 390×844 with made-up props (the harness plays app.ts's part until task 19
 * wires the route). Covers: the PWA line, Off with the What is sent card, the explainer before
 * Turn on, on with no key (the paste field), and key saved with use + the tip. A made-up
 * `sk-ant-test-…` key is pasted and must never show again; nothing is spoken and nothing leaves
 * the device (the screen itself makes no call; main does, through the native bridge).
 * CLAUDE_SHOTS=<dir> also saves the 390×844 screenshots there.
 */

type Mode = 'web' | 'off' | 'nokey' | 'saved';

declare global {
  interface Window {
    __spoken: string[];
    __log: string[];
    __mountClaude: (mode: Mode) => void;
  }
}

const FAKE_KEY = 'sk-ant-test-0000-made-up-key-for-e2e';
const screen = (page: Page) => page.locator('main[data-screen="claude-settings"]');

async function setup(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__spoken = [];
    window.__log = [];
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speaking: false,
        paused: false,
        speak: (u: { text: string }) => window.__spoken.push(u.text),
        cancel: () => undefined,
        resume: () => undefined,
        getVoices: () => [],
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
    });
  });
  await page.goto('/');
  await page.evaluate(async () => {
    const mod = await import('/src/ui/screens/claudeSettings.ts' as string);
    // Made-up prices (core models.ts / usage.ts provide the real ones in task 19).
    const models = [
      { id: 'claude-haiku-5-5', label: 'Fast and cheapest', per100Usd: 0.03 },
      { id: 'claude-sonnet-5-5', label: 'Natural, mid cost', per100Usd: 0.52 },
      { id: 'claude-opus-5-5', label: 'Best, most expensive', per100Usd: 1.04 },
    ];
    const base = {
      native: true,
      models,
      defaultModel: 'claude-sonnet-5-5',
      pricesCheckedOn: '2026-12-01',
      settings: { on: false, model: 'claude-sonnet-5-5', dailyCap: 30, order: 'claudeFirst' },
      key: { kind: 'none' },
    };
    window.__mountClaude = (mode) => {
      let props: Record<string, unknown> = { ...base };
      if (mode === 'web') props = { ...base, native: false };
      if (mode === 'nokey')
        props = { ...base, settings: { ...base.settings, on: true, explainerOkAt: 1 } };
      if (mode === 'saved')
        props = {
          ...base,
          settings: { ...base.settings, on: true, explainerOkAt: 1 },
          key: { kind: 'saved' },
          test: { kind: 'ok' },
          usage: {
            today: { questions: 12, costUsd: 0.04 },
            month: { questions: 148, costUsd: 0.71 },
          },
        };
      const log = (s: string) => window.__log.push(s);
      let view: { el: HTMLElement; update: (p: unknown) => void } | null = null;
      view = mod.createClaudeSettings(props, {
        onBack: () => log('back'),
        onTurnOn: () => {
          log('turnOn');
          props = { ...props, settings: { ...base.settings, on: true, explainerOkAt: 1 } };
          view?.update(props);
        },
        onTurnOff: () => log('turnOff'),
        // The harness keeps only that a save happened, never the text.
        onSaveKey: (k: string) => {
          log(`save:${k.length}`);
          props = { ...props, key: { kind: 'saved' } };
          view?.update(props);
        },
        onTestKey: () => log('test'),
        onRemoveKey: () => log('remove'),
        onModel: (id: string) => log(`model:${id}`),
        onDailyCap: (n: number) => log(`cap:${n}`),
        onOrder: (o: string) => log(`order:${o}`),
      });
      if (view) document.body.replaceChildren(view.el);
      window.scrollTo(0, 0);
    };
  });
}

async function shot(page: Page, name: string, outputPath: (n: string) => string) {
  await page.screenshot({ path: outputPath(`${name}.png`), fullPage: true });
  const dir = process.env['CLAUDE_SHOTS'];
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
}

/** Text ≥ 20px, buttons ≥ 56px, no sideways scroll at 390. */
async function readable(page: Page) {
  const small = await screen(page)
    .locator('p, li, li span, h1, h2, h3, label, input, .icon-btn-label, .seg-btn span')
    .evaluateAll((els) =>
      els
        .filter((e) => e.getClientRects().length > 0 && (e.textContent ?? '').trim() !== '')
        .map((e) => [e.textContent?.trim().slice(0, 40), parseFloat(getComputedStyle(e).fontSize)])
        .filter(([, s]) => (s as number) < 20),
    );
  expect(small).toEqual([]);
  await expectTapTargets(page, 'main[data-screen="claude-settings"]');
  const input = screen(page).locator('[data-claude-key-input]');
  if (await input.count()) {
    expect((await input.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(56);
  }
  await noHorizontalOverflow(page);
}

test('web (PWA): one line, nothing else', async ({ page }, testInfo) => {
  await setup(page);
  await page.evaluate(() => window.__mountClaude('web'));
  await expect(screen(page)).toHaveAttribute('data-claude-state', 'web');
  await expect(screen(page).locator('[data-claude-pwa]')).toHaveText(
    'Claude coach is in the iPhone app.',
  );
  await expect(screen(page).locator('p')).toHaveCount(1);
  await expect(screen(page).locator('input')).toHaveCount(0);
  await readable(page);
  await shot(page, 'm12s3-claude-pwa', (n) => testInfo.outputPath(n));
});

test('off: What is sent card, Turn on → explainer → I understand → on, no key', async ({
  page,
}, testInfo) => {
  const offsite = await guardNetwork(page);
  const { errors } = record(page);
  await setup(page);
  await page.evaluate(() => window.__mountClaude('off'));
  await expect(screen(page)).toHaveAttribute('data-claude-state', 'off');
  const card = screen(page).locator('[data-claude-what]');
  await expect(card).toContainText('What is sent');
  await expect(card.locator('[data-claude-send]')).toHaveCount(8);
  await expect(card.locator('[data-claude-never-item]')).toHaveCount(13);
  await expect(screen(page).locator('[data-claude-key-input]')).toHaveCount(0);
  await readable(page);
  await shot(page, 'm12s3-claude-off', (n) => testInfo.outputPath(n));

  await screen(page).locator('[data-claude-turn-on]').click();
  await expect(screen(page)).toHaveAttribute('data-claude-state', 'explainer');
  await expect(screen(page).locator('.claude-explainer-head')).toBeFocused();
  await expect(screen(page).locator('[data-claude-explainer]')).toContainText(
    'Before you turn it on',
  );
  expect(await page.evaluate(() => window.__log)).toEqual([]);
  await readable(page);
  await shot(page, 'm12s3-claude-explainer', (n) => testInfo.outputPath(n));

  await screen(page).locator('[data-claude-understand]').click();
  await expect(screen(page)).toHaveAttribute('data-claude-state', 'on');
  await expect(screen(page).locator('[data-setting="claude"]')).toBeFocused();
  await expect(screen(page).locator('[data-claude-status]')).toHaveAttribute(
    'data-claude-status',
    'noKey',
  );
  await readable(page);
  await shot(page, 'm12s3-claude-nokey', (n) => testInfo.outputPath(n));

  expect(await page.evaluate(() => window.__log)).toEqual(['turnOn']);
  expect(await page.evaluate(() => window.__spoken)).toEqual([]);
  expect(offsite).toEqual([]);
  expect(errors).toEqual([]);
});

test('paste a key, Return saves it: the field clears, the key never shows again', async ({
  page,
}) => {
  await setup(page);
  await page.evaluate(() => window.__mountClaude('nokey'));
  const input = screen(page).locator('[data-claude-key-input]');
  await expect(input).toHaveAttribute('type', 'password');
  await expect(input).toHaveAttribute('autocomplete', 'off');
  await expect(input).toHaveAttribute('autocapitalize', 'off');
  await expect(input).toHaveAttribute('spellcheck', 'false');
  await expect(page.getByLabel('Your Anthropic key')).toHaveCount(1);
  await input.fill(FAKE_KEY);
  await input.press('Enter');
  await expect(screen(page).locator('[data-claude-key]')).toHaveAttribute(
    'data-key-state',
    'saved',
  );
  expect(await page.evaluate(() => window.__log)).toEqual([`save:${FAKE_KEY.length}`]);
  const html = await page.evaluate(() => document.documentElement.outerHTML);
  expect(html).not.toContain('sk-ant-test');
  const values = await page.evaluate(() =>
    [...document.querySelectorAll('input')].map((i) => i.value),
  );
  expect(values.join('')).not.toContain('sk-ant');
});

test('key saved: Test key, use today and this month, the tip; Remove key takes two taps', async ({
  page,
}, testInfo) => {
  await setup(page);
  await page.evaluate(() => window.__mountClaude('saved'));
  await expect(screen(page).locator('[data-claude-key-saved]')).toHaveText('Key saved');
  await expect(screen(page).locator('[data-claude-key-test-result]')).toHaveText('Your key works.');
  await expect(screen(page).locator('[data-claude-usage="today"]')).toContainText(
    '12 questions · about US$0.04',
  );
  await expect(screen(page).locator('[data-claude-usage="month"]')).toContainText(
    '148 questions · about US$0.71',
  );
  await expect(screen(page).locator('[data-claude-model="claude-sonnet-5-5"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(screen(page).locator('[data-claude-tip]')).toHaveText(
    'You can also set a monthly spend limit in your Anthropic account.',
  );
  await readable(page);
  await shot(page, 'm12s3-claude-saved', (n) => testInfo.outputPath(n));

  const remove = screen(page).locator('[data-claude-key-remove]');
  await remove.click();
  await expect(remove).toHaveText('Tap again to remove');
  expect(await page.evaluate(() => window.__log)).toEqual([]);
  await remove.click();
  expect(await page.evaluate(() => window.__log)).toEqual(['remove']);
});
