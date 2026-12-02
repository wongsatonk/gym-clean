// M12 slice 3 task 20: the opt-in Claude coach in the iPhone app, end to end at 390×844 with a
// fake `GymClaude` (and a fake `GymBrain` for Apple) on `window.Capacitor.Plugins`
// (e2e/native-fakes.ts; made-up replies, made-up key). What it proves:
// - Off by default: `send` is never called; the explain card → Set up Claude coach → Settings →
//   Claude coach → Turn on → explainer → I understand → paste a key → Save → the field clears.
// - The key string is absent from IndexedDB, localStorage, the DOM, a Back up file, the Copy
//   report and the dev-log export (it only crossed the bridge in `setKey`).
// - Free text → Claude's reply with its badge; a `tool_use` → a proposal → Apply → Undo (nothing
//   changes before the tap); the recorded body (model, tool_choice auto, effort low, fallbacks for
//   Sonnet and not after picking Haiku, no temperature / thinking) never carries a `usedHealth`
//   turn or any seeded sentinel (Health, body fat, measurement, check-in, note, own-words goal,
//   watch heart rate, head motion, the "Lighter today?" reasons).
// - No `send` for: a facts question, a rule-read change, a red flag, offline, the daily limit.
// - 401 → phone answer + key note; 529 / timeout → fallback + note; refusal → guardrail note.
// - Ask Claude instead (order Apple first); the Self-check row; the web app: no Claude screen,
//   no card, the plugin never touched, 0 requests to api.anthropic.com.
// Every test asserts that nothing left the dev server (route-asserted) and that typed replies are
// shown, not spoken.
import { gunzipSync } from 'node:zlib';
import { expect, test, type Page } from './fixtures';
import {
  APP_RELEASE,
  at,
  coachTab,
  expectTapTargets,
  getRows,
  getSetting,
  guardNetwork,
  noHorizontalOverflow,
  openApp,
  putRows,
  putSetting,
  record,
} from './app.helpers';
import {
  DEFAULT_BRAIN_TEXT,
  DEFAULT_CLAUDE_TEXT,
  claudeError,
  claudeOk,
  claudeState,
  installGymBrain,
  installGymClaude,
  queueClaude,
  type FakeBrainAvailability,
} from './native-fakes';
import { endWorkout } from './workout.helpers';

/** Fri 13 Nov 2026, 18:00: a training day (Push A) on a fresh plan. */
const NOW = at(13, 18);
const TODAY = '2026-11-13';
/** Made up; shaped like a key so the app's shape check passes. */
const FAKE_KEY = 'sk-ant-api03-e2eFAKEkeyQx7Zr2Lm9Wd4Hs6Tp1Nb8Vc3Jy5-madeup';

declare global {
  interface Window {
    __shared: File[];
  }
}

const userBubbles = (page: Page) => coachTab(page).locator('.cs-msg-user');
const coachItems = (page: Page) => coachTab(page).locator('li.chat-item-coach');
const box = (page: Page) => coachTab(page).getByLabel('Ask the coach');
const claudeScreen = (page: Page) => page.locator('main[data-screen="claude-settings"]');
const sends = async (page: Page) => (await claudeState(page)).calls.filter((c) => c === 'send');

async function goCoach(page: Page) {
  // From a Settings sub-screen (no tab bar), Back until the tabs are there.
  for (let i = 0; i < 3 && !(await page.locator('[data-tab="coach"]').isVisible()); i++) {
    await page.locator('main [data-back]').first().click();
  }
  await page.locator('[data-tab="coach"]').click();
  await expect(coachTab(page)).toBeVisible();
}

/** Types `text`, sends it, and waits for the coach's answer; returns that message item. */
async function ask(page: Page, text: string) {
  const before = await coachItems(page).count();
  const mine = await userBubbles(page).count();
  // The chat re-renders just after it opens (mic / Claude checks), which can swap the text box
  // out between fill and Send: an empty Send sends nothing, so type again until it lands.
  await expect(async () => {
    if ((await userBubbles(page).count()) === mine) {
      await box(page).fill(text);
      await coachTab(page).getByRole('button', { name: 'Send' }).click();
    }
    await expect(userBubbles(page)).toHaveCount(mine + 1, { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await expect(userBubbles(page).last()).toContainText(text);
  await expect(coachItems(page)).toHaveCount(before + 1);
  await expect(coachTab(page).locator('[data-chat-typing]')).toHaveCount(0);
  return coachItems(page).last();
}

/** The notes' copy, read from src/data/brain/notes.ts through the dev server (one source). */
async function notes(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/data/brain/notes.ts';
    const m = (await import(/* @vite-ignore */ path)) as {
      errorNote: (code: string, failed: string, answered: string) => string;
      claudeNote: (reason: string, answered: string) => string;
    };
    return {
      auth: m.errorNote('auth', 'claude', 'apple'),
      busy: m.errorNote('busy', 'claude', 'apple'),
      timeout: m.errorNote('timeout', 'claude', 'apple'),
      guardrail: m.errorNote('guardrail', 'claude', 'apple'),
      offline: m.errorNote('offline', 'claude', 'apple'),
      cap: m.claudeNote('capReached', 'apple'),
    };
  });
}

/** Records shared files (the iPhone app saves a backup / dev log through the share sheet). */
async function shareSheet(page: Page) {
  await page.addInitScript(() => {
    window.__shared = [];
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: (d?: ShareData) => Boolean(d?.files?.length),
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (d: ShareData) => {
        window.__shared.push(...(d.files ?? []));
      },
    });
  });
}

/** The last shared file's name and bytes (base64), read in the page. */
async function lastShared(page: Page): Promise<{ name: string; bytes: Buffer }> {
  const r = await page.evaluate(async () => {
    const f = window.__shared.at(-1);
    if (!f) return null;
    const buf = new Uint8Array(await f.arrayBuffer());
    let s = '';
    for (const b of buf) s += String.fromCharCode(b);
    return { name: f.name, b64: btoa(s) };
  });
  if (!r) throw new Error('nothing shared');
  return { name: r.name, bytes: Buffer.from(r.b64, 'base64') };
}

/** Every row of every IndexedDB store of the app, as one JSON string (blobs as their type). */
async function dumpIndexedDb(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const open = indexedDB.open('gym-clean');
        open.onerror = () => reject(new Error('open failed'));
        open.onsuccess = () => {
          const d = open.result;
          const names = [...d.objectStoreNames];
          const tx = d.transaction(names, 'readonly');
          const out: Record<string, unknown> = {};
          for (const n of names) {
            const req = tx.objectStore(n).getAll();
            req.onsuccess = () => {
              out[n] = req.result;
            };
          }
          tx.oncomplete = () => {
            d.close();
            resolve(
              JSON.stringify(out, (_k, v: unknown) => (v instanceof Blob ? `[blob ${v.type}]` : v)),
            );
          };
          tx.onerror = () => reject(new Error('read failed'));
        };
      }),
  );
}

/** Opens the iPhone app with Apple (fake) and Claude (fake) plugins. */
async function openNative(
  page: Page,
  opts: { keySaved?: boolean; apple?: FakeBrainAvailability } = {},
) {
  await installGymBrain(page, { availability: opts.apple ?? { available: true } });
  await installGymClaude(page, { keySaved: opts.keySaved ?? false });
  await openApp(page, NOW);
  // The app asks the Claude plugin for the key flag once its plugins have loaded.
  await expect.poll(async () => (await claudeState(page)).calls).toContain('hasKey');
}

/** Merges `claude` (and any other fields) into settings 'coach', then reloads so the app reads it. */
async function setCoach(page: Page, patch: Record<string, unknown>) {
  const prev = ((await getSetting(page, 'coach')) ?? {}) as Record<string, unknown>;
  await putSetting(page, 'coach', { ...prev, ...patch });
  await page.reload();
  await expect(page.locator('[data-cal]').first()).toBeVisible();
  await expect.poll(async () => (await claudeState(page)).calls).toContain('hasKey');
}

const CLAUDE_ON = { on: true, explainerOkAt: at(12, 9), model: 'claude-sonnet-5-5', dailyCap: 30 };

/** Claude on, key saved, Apple ready: the normal "Claude first" set-up. */
async function openClaudeOn(page: Page, claude: Record<string, unknown> = {}) {
  await openNative(page, { keySaved: true });
  await setCoach(page, { claude: { ...CLAUDE_ON, order: 'claudeFirst', ...claude } });
}

test('off by default → Apple answers, send never called; the privacy line says "on this phone"', async ({
  page,
}) => {
  const offsite = await guardNetwork(page);
  const { errors } = record(page);
  await openNative(page);
  await goCoach(page);

  const reply = await ask(page, 'Any thoughts on how today should go?');
  await expect(reply.locator('.cs-msg-coach')).toContainText(DEFAULT_BRAIN_TEXT);
  await expect(reply.locator('[data-chat-source="apple"]')).toBeVisible();
  // Claude off is quiet: no note, no Ask Claude instead.
  await expect(reply.locator('[data-chat-note]')).toHaveCount(0);
  await expect(coachTab(page).locator('[data-ask-claude]')).toHaveCount(0);
  await expect(coachTab(page).locator('[data-chat-privacy]')).toHaveAttribute(
    'data-chat-privacy',
    'phone',
  );

  const s = await claudeState(page);
  expect(s.calls.filter((c) => c !== 'hasKey')).toEqual([]);
  expect(s.bodies).toEqual([]);
  expect(await page.evaluate(() => window.__spoken)).toEqual([]);
  expect(offsite).toEqual([]);
  expect(errors).toEqual([]);
});

test('the card → Set up Claude coach → Turn on → I understand → paste a key → Save → Claude answers; the key is nowhere', async ({
  page,
}, testInfo) => {
  const offsite = await guardNetwork(page);
  const { errors } = record(page);
  // Apple not available on this phone, so quick replies answer and the explain card can show.
  await openNative(page, { apple: { available: false, reason: 'deviceNotEligible' } });
  await goCoach(page);

  await ask(page, 'What is the capital of France?');
  const card = coachTab(page).locator('[data-claude-offer]');
  await expect(card).toBeVisible();
  await expect(card).toContainText("Your key isn't set up yet.");
  await card.locator('[data-claude-offer-setup]').click();

  // Settings → Claude coach, off: the What is sent card and Turn on.
  await expect(claudeScreen(page)).toHaveAttribute('data-claude-state', 'off');
  await expect(claudeScreen(page).locator('[data-claude-what]')).toContainText('What is sent');
  await claudeScreen(page).locator('[data-claude-turn-on]').click();
  await expect(claudeScreen(page)).toHaveAttribute('data-claude-state', 'explainer');
  // Nothing stored before I understand.
  expect(
    ((await getSetting(page, 'coach')) as { claude?: { on?: boolean } } | undefined)?.claude?.on,
  ).not.toBe(true);
  await claudeScreen(page).locator('[data-claude-understand]').click();
  await expect(claudeScreen(page)).toHaveAttribute('data-claude-state', 'on');
  await expect
    .poll(async () => ((await getSetting(page, 'coach')) as { claude?: unknown }).claude)
    .toEqual(expect.objectContaining({ on: true, explainerOkAt: expect.any(Number) }));

  // Paste the key → Save → the field clears at once, "Key saved".
  const input = claudeScreen(page).locator('[data-claude-key-input]');
  await expect(input).toHaveAttribute('type', 'password');
  await input.fill(FAKE_KEY);
  await claudeScreen(page).locator('[data-claude-key-save]').click();
  await expect(claudeScreen(page).locator('[data-claude-key-saved]')).toHaveText('Key saved');
  await expect(claudeScreen(page).locator('[data-claude-key-input]')).toHaveCount(0);
  expect(await page.evaluate((k) => window.__gymClaudeKeyIs(k), FAKE_KEY)).toBe(true);
  await expectTapTargets(page, 'main[data-screen="claude-settings"]');
  await noHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('m12s3-e2e-claude-saved.png') });
  // Saving the key sent nothing.
  expect(await sends(page)).toEqual([]);

  // Free text → Claude answers with its badge; the dock says questions can go to Anthropic.
  await goCoach(page);
  await expect(coachTab(page).locator('[data-chat-privacy]')).toHaveAttribute(
    'data-chat-privacy',
    'claude',
  );
  const reply = await ask(page, 'Any thoughts on how today should go?');
  await expect(reply.locator('.cs-msg-coach')).toContainText(DEFAULT_CLAUDE_TEXT);
  await expect(reply.locator('[data-chat-source="claude"]')).toHaveText('Answered by Claude');
  await expect(reply.locator('[data-chat-note]')).toHaveCount(0);
  await expect(coachTab(page).locator('[data-ask-claude]')).toHaveCount(0);
  await noHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('m12s3-e2e-claude-reply.png') });

  // The body Swift would post: Sonnet by default, tool_choice auto, effort low, the refusal
  // fallback asked for (Sonnet has one), no temperature / thinking, the new message last.
  const s = await claudeState(page);
  expect(s.bodies).toHaveLength(1);
  const body = s.bodies[0] ?? {};
  expect(body.model).toBe('claude-sonnet-5-5');
  expect(body.tool_choice).toEqual({ type: 'auto' });
  expect(body.output_config).toEqual({ effort: 'low' });
  expect(body).toHaveProperty('fallbacks');
  expect(s.sendOpts[0]?.refusalFallback).toBe(true);
  for (const banned of ['temperature', 'top_p', 'top_k', 'thinking']) {
    expect(body).not.toHaveProperty(banned);
  }
  const msgs = body.messages as { role: string; content: string }[];
  expect(msgs.at(-1)).toEqual({ role: 'user', content: 'Any thoughts on how today should go?' });
  // The key never goes into the body (Swift adds it as a header).
  expect(JSON.stringify(body)).not.toContain(FAKE_KEY);

  // The key string is nowhere the app keeps or shows things.
  expect(await dumpIndexedDb(page)).not.toContain(FAKE_KEY);
  expect(await dumpIndexedDb(page)).not.toContain('sk-ant');
  const ls = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(ls).not.toContain(FAKE_KEY);
  const dom = await page.evaluate(
    () =>
      document.documentElement.outerHTML +
      [...document.querySelectorAll('input, textarea')]
        .map((i) => (i as HTMLInputElement).value)
        .join('|'),
  );
  expect(dom).not.toContain(FAKE_KEY);
  expect(dom).not.toContain('sk-ant');

  expect(await page.evaluate(() => window.__spoken)).toEqual([]);
  expect(offsite).toEqual([]);
  expect(errors).toEqual([]);
});

test.describe('owner tools', () => {
  test.use({ owner: 'on' });

  test('the saved key is absent from a Back up file, the Copy report and the dev-log export', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const offsite = await guardNetwork(page);
    const { errors } = record(page);
    await shareSheet(page);
    await openNative(page);
    await setCoach(page, { claude: CLAUDE_ON });

    // Save the key through the real screen (Settings → Coach → Claude coach).
    await page.locator('[data-tab="settings"]').click();
    await page.locator('[data-coach-settings-open]').click();
    await page.locator('[data-claude-open]').click();
    await expect(claudeScreen(page)).toHaveAttribute('data-claude-state', 'on');
    await claudeScreen(page).locator('[data-claude-key-input]').fill(FAKE_KEY);
    await claudeScreen(page).locator('[data-claude-key-input]').press('Enter');
    await expect(claudeScreen(page).locator('[data-claude-key-saved]')).toBeVisible();
    expect(await page.evaluate((k) => window.__gymClaudeKeyIs(k), FAKE_KEY)).toBe(true);

    // One Claude answer, so its usage and turn are in the data.
    await goCoach(page);
    await ask(page, 'Any thoughts on how today should go?');
    expect(await sends(page)).toHaveLength(1);

    // A short workout, so the dev log has a session to export.
    await page.locator('[data-tab="today"]').click();
    await page
      .getByRole('button', { name: /Push A/ })
      .first()
      .click();
    await page.getByRole('button', { name: 'Start workout' }).click();
    await page.getByRole('button', { name: 'Set done' }).click();
    await endWorkout(page);
    await expect(page.getByRole('heading', { name: 'Workout done' })).toBeVisible();
    await page.getByRole('button', { name: 'Done' }).click();

    // Back up → the share sheet gets the file; the key isn't in it.
    await page.locator('[data-tab="settings"]').click();
    await page.locator('[data-backup-export]').click();
    await expect.poll(() => page.evaluate(() => window.__shared.length)).toBe(1);
    const backup = await lastShared(page);
    expect(backup.name).toMatch(/backup/);
    const backupText = backup.bytes.toString('utf8');
    expect(backupText).toContain('claudeUsage');
    expect(backupText).not.toContain(FAKE_KEY);
    expect(backupText).not.toContain('sk-ant');

    // Dev log → Export all (gzip JSON): no key, no reply text.
    const panel = page.locator('[data-devlog=panel]');
    await panel.locator('[data-devlog=export-all]').scrollIntoViewIfNeeded();
    await expect(panel.locator('[data-devlog=export-all]')).toBeEnabled();
    await panel.locator('[data-devlog=export-all]').click();
    await expect.poll(() => page.evaluate(() => window.__shared.length)).toBe(2);
    const log = await lastShared(page);
    expect(log.name).toMatch(/devlog/);
    const logText = gunzipSync(log.bytes).toString('utf8');
    expect(logText.length).toBeGreaterThan(0);
    expect(logText).not.toContain(FAKE_KEY);
    expect(logText).not.toContain('sk-ant');
    expect(logText).not.toContain(DEFAULT_CLAUDE_TEXT);

    // Settings → To-dos → Copy report: the preview has no key.
    await page.locator('[data-todos-open]').scrollIntoViewIfNeeded();
    await page.locator('[data-todos-open]').click();
    await page.locator('main[data-screen="todos"] [data-copy-report]').click();
    const sheet = page.locator('[data-report-sheet]');
    await expect(sheet).toBeVisible();
    if (await sheet.locator('[data-report-empty]').count())
      await sheet.locator('[data-report-copy-all]').click();
    await expect(sheet.locator('[data-report-text]')).toContainText(`Version ${APP_RELEASE}`);
    const report = (await sheet.locator('[data-report-text]').textContent()) ?? '';
    expect(report).not.toContain(FAKE_KEY);
    expect(report).not.toContain('sk-ant');

    // And still nowhere in the app's storage or page.
    expect(await dumpIndexedDb(page)).not.toContain(FAKE_KEY);
    const ls = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
    expect(ls).not.toContain(FAKE_KEY);
    expect(await page.evaluate(() => document.documentElement.outerHTML)).not.toContain(FAKE_KEY);

    expect(offsite).toEqual([]);
    expect(errors).toEqual([]);
  });
});

test('the body never carries a usedHealth turn or any seeded private data', async ({ page }) => {
  const offsite = await guardNetwork(page);
  const { errors } = record(page);
  await openNative(page, { keySaved: true });

  // Made-up sentinels, one per never-sent group.
  const S = {
    healthWeight: 83.71,
    bodyFat: 17.43,
    leanMass: 61.27,
    hrv: 58.91,
    restingHr: 47.3,
    sleepMin: 397,
    waist: 91.37,
    note: 'NOTESENTINELqx7',
    machine: 'SEATSENTINELqx8',
    sessionNote: 'SESSIONNOTESENTINELqx6',
    goal: 'GOALSENTINELqx9 look good at my cousin wedding',
    hrAvg: 151.37,
    hrMax: 188.61,
    still: 63.29,
    healthTurn: 'HEALTHTURNSENTINELqx5',
  };
  await putRows(page, 'weighIns', [{ date: '2026-11-12', kg: S.healthWeight, source: 'health' }]);
  await putRows(page, 'healthDays', [
    {
      date: TODAY,
      sleepMin: S.sleepMin,
      restingHr: S.restingHr,
      hrvMs: S.hrv,
      bodyFatPct: S.bodyFat,
      leanMassKg: S.leanMass,
    },
  ]);
  await putRows(page, 'measurements', [{ date: '2026-11-12', site: 'waist', cm: S.waist }]);
  await putRows(page, 'checkIns', [
    { weekStart: '2026-11-09', energy: 2, sleep: 1, soreness: 4, at: at(9, 8) },
  ]);
  await putRows(page, 'dayFeels', [{ date: TODAY, energy: 2, sore: ['chest'] }]);
  await putRows(page, 'exerciseNotes', [
    { exerciseId: 'Dumbbell_Bench_Press', machineSetting: S.machine, note: S.note, updatedAt: 1 },
  ]);
  await putRows(page, 'sessions', [
    {
      sessionId: 's-old',
      dayId: 'push-a',
      startedAt: at(10, 18),
      endedAt: at(10, 19),
      setsDone: 1,
      totalVolumeKg: 250,
      restOverruns: 0,
    },
  ]);
  await putRows(page, 'sets', [
    {
      sessionId: 's-old',
      exerciseId: 'Dumbbell_Bench_Press',
      setIndex: 0,
      reps: 10,
      weightKg: 25,
      restTakenSec: 90,
      startedAt: at(10, 18),
      endedAt: at(10, 18) + 40_000,
      hr: { avgBpm: S.hrAvg, maxBpm: S.hrMax, samples: 12 },
      head: { stillPct: S.still, hints: 2, counted: 9 },
    },
  ]);
  await putRows(page, 'sessionNotes', [
    { sessionId: 's-old', exerciseId: 'Dumbbell_Bench_Press', note: S.sessionNote, updatedAt: 1 },
  ]);
  await putRows(page, 'chatMessages', [
    {
      createdAt: at(13, 9),
      role: 'user',
      text: 'How am I doing today?',
      source: 'rules',
      phase: 'today',
    },
    {
      createdAt: at(13, 9) + 1000,
      role: 'coach',
      text: `${S.healthTurn} your sleep was short, so go lighter.`,
      source: 'apple',
      phase: 'today',
      usedHealth: true,
    },
  ]);
  await putSetting(page, 'intake', {
    goalKind: 'muscle',
    goalText: S.goal,
    days: 3,
    sessionMin: 60,
    experience: 'some',
    easyOn: [],
    at: at(1, 9),
  });
  await setCoach(page, { claude: { ...CLAUDE_ON, order: 'claudeFirst' } });
  await goCoach(page);

  const reply = await ask(page, 'Should I train hard today?');
  await expect(reply.locator('[data-chat-source="claude"]')).toBeVisible();
  const [body] = (await claudeState(page)).bodies;
  const text = JSON.stringify(body);
  // It did get the plan (so the absence below means something).
  expect(text).toContain('Push A');
  for (const v of Object.values(S)) expect(text).not.toContain(String(v));
  for (const phrase of [
    'Lighter today?',
    'energy is low',
    'rated energy',
    'Heart rate variability',
    'body fat',
    'bpm',
  ])
    expect(text.toLowerCase()).not.toContain(phrase.toLowerCase());
  // No usedHealth turn at all in the messages.
  const msgs = (body?.messages ?? []) as { content: string }[];
  expect(msgs.some((m) => m.content.includes('sleep was short'))).toBe(false);

  expect(offsite).toEqual([]);
  expect(errors).toEqual([]);
});

test('a tool_use → a proposal card → Apply → Undo; nothing changes before the tap', async ({
  page,
}, testInfo) => {
  const offsite = await guardNetwork(page);
  const { errors } = record(page);
  await openClaudeOn(page);
  await expect(page.locator('[data-hero="push-a"]')).toBeVisible();
  await goCoach(page);

  await queueClaude(
    page,
    claudeOk('A lighter day makes sense after that week.', { tool: { name: 'lighterToday' } }),
  );
  const reply = await ask(page, 'What do you think, should I hold back a bit today?');
  await expect(reply.locator('.cs-msg-coach')).toContainText('A lighter day makes sense');
  await expect(reply.locator('[data-chat-source="claude"]')).toBeVisible();
  const card = reply.locator('[data-proposal]');
  await expect(card).toBeVisible();
  await expectTapTargets(page, '[data-screen="coach"]');
  await noHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('m12s3-e2e-claude-proposal.png') });
  expect(await getRows(page, 'planChanges')).toEqual([]);

  await card.getByRole('button', { name: 'Apply' }).click();
  await expect(card.locator('[data-card-status="applied"]')).toContainText('Applied.');
  expect((await getRows(page, 'planChanges')).length).toBeGreaterThan(0);
  await card.getByRole('button', { name: 'Undo' }).click();
  await expect(card.locator('[data-card-status="undone"]')).toBeVisible();
  expect(await sends(page)).toHaveLength(1);

  expect(await page.evaluate(() => window.__spoken)).toEqual([]);
  expect(offsite).toEqual([]);
  expect(errors).toEqual([]);
});

test('Haiku: picked in Settings → the body asks for Haiku with no fallbacks', async ({ page }) => {
  const offsite = await guardNetwork(page);
  const { errors } = record(page);
  await openClaudeOn(page);

  await page.locator('[data-tab="settings"]').click();
  await page.locator('[data-coach-settings-open]').click();
  await page.locator('[data-claude-open]').click();
  const haiku = claudeScreen(page).locator('[data-claude-model="claude-haiku-5-5"]');
  await haiku.click();
  await expect(haiku).toHaveAttribute('aria-pressed', 'true');
  await expect
    .poll(
      async () =>
        ((await getSetting(page, 'coach')) as { claude?: { model?: string } }).claude?.model,
    )
    .toBe('claude-haiku-5-5');

  await goCoach(page);
  await queueClaude(page, claudeOk('Short answer from Haiku.', { model: 'claude-haiku-5-5' }));
  const reply = await ask(page, 'Any thoughts on how today should go?');
  await expect(reply.locator('[data-chat-source="claude"]')).toBeVisible();
  const s = await claudeState(page);
  expect(s.bodies.at(-1)?.model).toBe('claude-haiku-5-5');
  expect(s.bodies.at(-1)).not.toHaveProperty('fallbacks');
  expect(s.sendOpts.at(-1)?.refusalFallback).toBe(false);

  expect(offsite).toEqual([]);
  expect(errors).toEqual([]);
});

test('answered on the phone with no send: a facts question, a rule-read change, a red flag', async ({
  page,
}) => {
  const offsite = await guardNetwork(page);
  const { errors } = record(page);
  await openClaudeOn(page);
  await expect(page.locator('[data-hero="push-a"]')).toBeVisible();
  await goCoach(page);

  const facts = await ask(page, 'What am I training today?');
  await expect(facts.locator('[data-chat-source="rules"]')).toBeVisible();
  await expect(facts.locator('.cs-msg-coach')).toContainText('Push A');
  await expect(facts.locator('[data-chat-note]')).toHaveCount(0);

  const change = await ask(page, 'Make today lighter');
  await expect(change.locator('[data-chat-source="rules"]')).toBeVisible();
  await expect(change.locator('[data-proposal]')).toBeVisible();
  // Answer the card so the text box comes back.
  await change.locator('[data-proposal]').getByRole('button', { name: 'Apply' }).click();
  await expect(change.locator('[data-card-status="applied"]')).toBeVisible();

  await box(page).fill('I have chest pain');
  await coachTab(page).getByRole('button', { name: 'Send' }).click();
  await expect(coachTab(page).locator('[data-redflag]')).toBeVisible();
  // No Ask Claude instead under a red flag.
  await expect(coachTab(page).locator('[data-ask-claude]')).toHaveCount(0);

  expect(await sends(page)).toEqual([]);
  expect(offsite).toEqual([]);
  expect(errors).toEqual([]);
});

test('401 → Apple answers + the key note; 529 and timeout → fallback + note; refusal → guardrail note', async ({
  page,
}, testInfo) => {
  const offsite = await guardNetwork(page);
  const { errors } = record(page);
  await openClaudeOn(page);
  const copy = await notes(page);
  await goCoach(page);

  await queueClaude(
    page,
    claudeError(401, 'authentication_error'),
    claudeError(529, 'overloaded_error'),
    { reject: 'timeout' },
    claudeOk('', { stop: 'refusal' }),
  );
  for (const [text, note] of [
    ['Plan my week please', copy.auth],
    ['Plan my week again', copy.busy],
    ['Any tips on sleep?', copy.timeout],
    ['Something odd to ask', copy.guardrail],
  ] as const) {
    const reply = await ask(page, text);
    await expect(reply.locator('[data-chat-source="apple"]')).toBeVisible();
    await expect(reply.locator('.cs-msg-coach')).toContainText(DEFAULT_BRAIN_TEXT);
    await expect(reply.locator('[data-chat-note]')).toHaveText(note);
    if (note === copy.auth) {
      await noHorizontalOverflow(page);
      await page.screenshot({ path: testInfo.outputPath('m12s3-e2e-claude-fallback.png') });
    }
  }
  expect(await sends(page)).toHaveLength(4);
  // Back to normal: Claude answers, no note.
  const ok = await ask(page, 'Thanks, anything else?');
  await expect(ok.locator('[data-chat-source="claude"]')).toBeVisible();
  await expect(ok.locator('[data-chat-note]')).toHaveCount(0);

  expect(await page.evaluate(() => window.__spoken)).toEqual([]);
  expect(offsite).toEqual([]);
  expect(errors).toEqual([]);
});

test('offline (Airplane Mode) → no send; Apple answers with the note, every time', async ({
  page,
  context,
}) => {
  const offsite = await guardNetwork(page);
  const { errors } = record(page);
  await openClaudeOn(page);
  const copy = await notes(page);
  await goCoach(page);
  // Warm the chat (modules loaded) before the network goes away.
  const first = await ask(page, 'Any thoughts on how today should go?');
  await expect(first.locator('[data-chat-source="claude"]')).toBeVisible();

  await context.setOffline(true);
  for (const text of ['Any tips on sleep?', 'And on stretching?']) {
    const reply = await ask(page, text);
    await expect(reply.locator('[data-chat-source="apple"]')).toBeVisible();
    await expect(reply.locator('[data-chat-note]')).toHaveText(copy.offline);
  }
  expect(await sends(page)).toHaveLength(1);
  await context.setOffline(false);

  expect(offsite).toEqual([]);
  expect(errors.filter((e) => !/ERR_INTERNET_DISCONNECTED/.test(e))).toEqual([]);
});

test('daily limit reached → the note once that day, no send; the next day Claude answers again', async ({
  page,
}) => {
  const offsite = await guardNetwork(page);
  const { errors } = record(page);
  await openNative(page, { keySaved: true });
  await putSetting(page, 'claudeUsage', {
    days: {
      [TODAY]: {
        requests: 10,
        inputTokens: 24_000,
        outputTokens: 600,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
    },
  });
  await setCoach(page, { claude: { ...CLAUDE_ON, dailyCap: 10 } });
  const copy = await notes(page);
  await goCoach(page);

  const first = await ask(page, 'Any tips on sleep?');
  await expect(first.locator('[data-chat-source="apple"]')).toBeVisible();
  await expect(first.locator('[data-chat-note]')).toHaveText(copy.cap);
  const second = await ask(page, 'And on stretching?');
  await expect(second.locator('[data-chat-source="apple"]')).toBeVisible();
  await expect(second.locator('[data-chat-note]')).toHaveCount(0);
  // Remembered: after a reload, still no second note today.
  await page.reload();
  await expect(page.locator('[data-cal]').first()).toBeVisible();
  await goCoach(page);
  const third = await ask(page, 'And on warming up?');
  await expect(third.locator('[data-chat-note]')).toHaveCount(0);
  expect(await sends(page)).toEqual([]);

  // The next day: under the limit again.
  await page.clock.setSystemTime(at(14, 18));
  await page.reload();
  await expect(page.locator('[data-cal]').first()).toBeVisible();
  await goCoach(page);
  const next = await ask(page, 'Any tips on sleep?');
  await expect(next.locator('[data-chat-source="claude"]')).toBeVisible();
  expect(await sends(page)).toHaveLength(1);

  expect(offsite).toEqual([]);
  expect(errors).toEqual([]);
});

test('order Apple first → Apple answers; Ask Claude instead → Claude answers the same words', async ({
  page,
}, testInfo) => {
  const offsite = await guardNetwork(page);
  const { errors } = record(page);
  await openClaudeOn(page, { order: 'appleFirst' });
  await goCoach(page);

  const text = 'Any thoughts on how today should go?';
  const reply = await ask(page, text);
  await expect(reply.locator('[data-chat-source="apple"]')).toBeVisible();
  expect(await sends(page)).toEqual([]);
  const askClaude = coachTab(page).locator('[data-ask-claude]');
  await expect(askClaude).toBeVisible();
  await expect(askClaude).toContainText('Ask Claude instead');
  await expectTapTargets(page, '[data-screen="coach"]');
  await noHorizontalOverflow(page);
  await page.screenshot({ path: testInfo.outputPath('m12s3-e2e-ask-claude.png') });

  const before = await coachItems(page).count();
  await askClaude.click();
  await expect(coachItems(page)).toHaveCount(before + 1);
  const claudeReply = coachItems(page).last();
  await expect(claudeReply.locator('[data-chat-source="claude"]')).toBeVisible();
  await expect(claudeReply.locator('.cs-msg-coach')).toContainText(DEFAULT_CLAUDE_TEXT);
  const s = await claudeState(page);
  expect(s.bodies).toHaveLength(1);
  const msgs = s.bodies[0]?.messages as { role: string; content: string }[];
  expect(msgs.at(-1)).toEqual({ role: 'user', content: text });
  // Claude's own answer gets no Ask Claude instead.
  await expect(coachTab(page).locator('[data-ask-claude]')).toHaveCount(0);

  expect(await page.evaluate(() => window.__spoken)).toEqual([]);
  expect(offsite).toEqual([]);
  expect(errors).toEqual([]);
});

test('Self-check: the Claude coach row reads the key flag only (no test, no send)', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const offsite = await guardNetwork(page);
  const { errors } = record(page);
  await openClaudeOn(page);
  const callsBefore = (await claudeState(page)).calls.length;

  await page.locator('[data-tab="settings"]').click();
  await page.locator('[data-selfcheck-open]').scrollIntoViewIfNeeded();
  await page.locator('[data-selfcheck-open]').click();
  const row = page.locator('main[data-screen="selfcheck"] [data-check="claude"]');
  await expect(row).toHaveAttribute('data-state', 'ok', { timeout: 30_000 });
  await expect(row.locator('.selfcheck-detail')).toHaveText('On, key saved');
  const later = (await claudeState(page)).calls.slice(callsBefore);
  expect(later.filter((c) => c !== 'hasKey')).toEqual([]);
  expect(later).toContain('hasKey');

  expect(offsite).toEqual([]);
  expect(errors.filter((e) => !e.includes('odml.pa.googleapis.com'))).toEqual([]);
});

test('web app (PWA): no Claude row, screen or card; the plugin is never touched; 0 requests to Anthropic', async ({
  page,
  baseURL,
}) => {
  const anthropic: string[] = [];
  await page.context().route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.hostname.includes('anthropic')) {
      anthropic.push(url.href);
      return route.abort();
    }
    if (url.hostname === 'localhost') return route.continue();
    return route.abort();
  });
  const { requests, errors } = record(page);
  // A GymClaude on a Capacitor that says "not native" must never be called.
  await installGymClaude(page, { native: false, keySaved: true });
  await openApp(page, NOW);
  // Even with a stored "on" (a restored iPhone backup), the web app stays off.
  await putSetting(page, 'coach', { claude: CLAUDE_ON });
  await page.reload();
  await expect(page.locator('[data-cal]').first()).toBeVisible();

  await page.locator('[data-tab="settings"]').click();
  await page.locator('[data-coach-settings-open]').click();
  await expect(page.locator('main[data-screen="coach-settings"]')).toBeVisible();
  await expect(page.locator('[data-claude-row], [data-claude-open]')).toHaveCount(0);

  await goCoach(page);
  await expect(coachTab(page).locator('[data-chat-privacy]')).toHaveAttribute(
    'data-chat-privacy',
    'phone',
  );
  const reply = await ask(page, 'What is the capital of France?');
  await expect(reply.locator('.cs-msg-coach')).toContainText('I can help with:');
  await expect(coachTab(page).locator('[data-claude-offer]')).toHaveCount(0);
  await expect(coachTab(page).locator('[data-ask-claude]')).toHaveCount(0);

  expect((await claudeState(page)).calls).toEqual([]);
  expect(anthropic).toEqual([]);
  expect(
    requests.filter(
      (u) =>
        !u.startsWith('data:') &&
        new URL(u).origin !== new URL(baseURL ?? 'https://localhost').origin,
    ),
  ).toEqual([]);
  expect(errors).toEqual([]);
});
