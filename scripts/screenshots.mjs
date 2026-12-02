// Verifier-owned phone-size screenshots (390x844 CSS px, DPR 2).
// The Playwright MCP browser rejects the self-signed dev cert, so this script drives Chromium
// directly with ignoreHTTPSErrors. It starts its own Vite dev server on SHOT_PORT (default 5197).
//
//   node scripts/screenshots.mjs m4          # M4 screens
//   node scripts/screenshots.mjs m4c         # M4c + M4b Push A slice screens
//   node scripts/screenshots.mjs m4c-flow    # Push A click-through (JSON report, export saved
//                                            #   under test-results/), no docs screenshots
//   node scripts/screenshots.mjs m5           # M5 focus cues (fixture landmarker): live cue, stalled,
//                                            #   out of frame, Rest Fix, Summary Focus / not scored,
//                                            #   Coach T1, Settings coach voice; dev-log export saved
//                                            #   to test-results/verify-m5/
//   node scripts/screenshots.mjs m5b [coach|s2|m4d|silent]
//                                            # m4d-next round: M5b coach click-through, S2 gauge,
//                                            #   M4d demos + Pull A badges, silent hint (iOS UA)
//   node scripts/screenshots.mjs m4e [orange|volt|yellow]
//                                            # M4e redesign: every screen per accent
//   node scripts/screenshots.mjs m4f        # M4f wave 1 learning rules: badges, camera chip +
//                                            #   setup line, Rest/Summary/hands-free Fix note, export
//   node scripts/screenshots.mjs m4f-setup  # M4f set-up card at 390x844 + 375x667 (triceps,
//                                            #   hammer, tuned curl): card/Got it/count geometry
//   node scripts/screenshots.mjs m7         # M7 Fuel click-through (clock mocked, OFF routed):
//                                            #   docs/screenshots/m7-verify-*.png
//   node scripts/screenshots.mjs cam-verify  # Undo toast over Fuel sheets: Thai, barcode, photo
//                                            #   main buttons clear of the toast (2026-11-16)
//   node scripts/screenshots.mjs m5c-hold    # M5c breaks inside a set: body-line hold, Continue →
//                                            #   one set; last-set hold (Save set); dev-log export
//                                            #   to test-results/verify-m5c-hold/
//   node scripts/screenshots.mjs m12         # M12 slices 1 + 1c in the wired app (clock mocked):
//                                            #   Today to-do + missed cards, Coach, focus block,
//                                            #   Pause chat, Calendar, Share month, tour, to-dos,
//                                            #   report, About; reduced-motion animation counts
//   node scripts/screenshots.mjs m12b        # M12 slice 1b trainer kit (clock mocked, made-up
//                                            #   data): warm-up, effort, learn cards, short on
//                                            #   time, feel today, intake, Goal card, e1RM,
//                                            #   measurements, photo compare, cardio, 1.13.0 tour
//   node scripts/screenshots.mjs --store     # M13 store set: restores the made-up demo backup (owner
//                                            #   mode off) at 390x844 @3x, 6 screens plain + captioned
//                                            #   on the brand background: docs/screenshots/store/*.png
//   node scripts/screenshots.mjs m13         # M13 verify: fresh install welcome → intake → camera
//                                            #   page → Today; Settings, Self-check, tour, About owner
//                                            #   off; 7-tap unlock → owner on: m13-verify-*.png
//   node scripts/screenshots.mjs m13b [manual|camera|tour]
//                                            # M13b verify: manual one-arm row (Right → Next arm →
//                                            #   Left → Rest Fix per side → Summary / Calendar day /
//                                            #   History), camera row (fixture player: right count,
//                                            #   top strip, left), 1.15.1 tour + K2 to-do:
//                                            #   m13b-verify-*.png
//   node scripts/screenshots.mjs m13c [main|personal|coach|intake|reduced]
//                                            # M13c verify: Today glow + pause wiring, Library
//                                            #   groupings, search abs/voice, detail, 3D demo,
//                                            #   voice row, Background, preview badges, Camera
//                                            #   sheet, learning card, Exercise flat / Rest black;
//                                            #   personal search + jumps; Also add abs, Claude
//                                            #   card, Practice, Fuel photo buttons; intake abs;
//                                            #   reduced motion: m13c-verify-*.png
//   node scripts/screenshots.mjs m1152 [coach|tour]
//                                            # 1.15.2 Coach acts: 'Make today lighter' on the
//                                            #   rules route (fake GymBrain, model not asked),
//                                            #   Apply/Undo; the 1.15.2 What's New page:
//                                            #   m1152-verify-*.png
//   node scripts/screenshots.mjs m13d [native|reduced]
//                                            # M13d verify: iPhone-app first run (Units, Health,
//                                            #   intake, Set up Fuel in flow + unit switch), Today,
//                                            #   Settings Units/Display, Fuel, weigh-in, Exercise,
//                                            #   Rest, Text size Larger, pressed / reduced motion:
//                                            #   m13d-verify-*.png
//   node scripts/screenshots.mjs m12s3 [setup|on|ask|eval|pwa]
//                                            # M12 slice 3 Claude coach (fake GymBrain + GymClaude,
//                                            #   made-up key): offer card, settings off / What is
//                                            #   sent / explainer / key saved + usage, Claude reply,
//                                            #   fallback note, Ask Claude instead, Self-check row,
//                                            #   About exceptions, eval confirm, PWA line:
//                                            #   m12s3-*.png
//
// For each screen it records document.documentElement.scrollWidth, console errors/warnings and
// page errors, and prints a JSON summary. The fake camera plays the synthetic curl clip
// (test-results/fake-camera/person.mjpeg, made by e2e/fake-camera.setup.ts).
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const PORT = Number(process.env.SHOT_PORT ?? 5197);
const BASE = `https://localhost:${PORT}`;
const OUT = 'docs/screenshots';
const FAKE = 'test-results/fake-camera/person.mjpeg';
const SOURCE = 'fixtures/synthetic/curl/synthetic-01__reps-3__partials-1.webm';
const USAGE_LOG = 'odml.pa.googleapis.com';

function ensureFakeCamera() {
  if (existsSync(FAKE)) return;
  mkdirSync('test-results/fake-camera', { recursive: true });
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', SOURCE, '-vf', 'scale=480:640',
    '-q:v', '5', '-r', '30', FAKE]);
}

async function waitForServer(url, ms = 30_000) {
  const t0 = Date.now();
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  while (Date.now() - t0 < ms) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`dev server not up at ${url}`);
}

async function newPhone(browser) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    ignoreHTTPSErrors: true,
    permissions: ['camera'],
  });
  const page = await ctx.newPage();
  const log = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') log.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => log.push(`pageerror: ${e.message}`));
  return { ctx, page, log };
}

const results = [];
async function shot(page, log, name, extra = {}) {
  const file = `${OUT}/${name}.png`;
  await page.screenshot({ path: file });
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  const unexpected = log.filter((l) => !l.includes(USAGE_LOG));
  results.push({ file, scrollWidth, console: [...log], unexpected, ...extra });
}

async function openCurlCamera(page) {
  await page.getByRole('button', { name: /Pull A/ }).click();
  await page.getByRole('button', { name: 'Start workout' }).click();
  await page.getByRole('heading', { name: 'One-Arm Dumbbell Row' }).waitFor();
  await page.getByRole('button', { name: 'Exercise list' }).click();
  const list = page.getByRole('dialog', { name: 'Exercise list' });
  await list.locator('[data-ex-index="3"]').click();
  await page.getByRole('heading', { name: 'Dumbbell Bicep Curl' }).waitFor();
  await page.getByRole('button', { name: 'Camera', exact: true }).click();
  const cam = page.getByRole('dialog', { name: 'Camera' });
  await cam.locator('.rep-panel').waitFor();
  return cam;
}

/** Geometry of the camera sheet: is the rep number and Set done inside the 844px viewport? */
async function cameraGeometry(page) {
  return page.evaluate(() => {
    const cam = document.querySelector('[role="dialog"][aria-label="Camera"]');
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height),
        left: Math.round(r.left), right: Math.round(r.right) };
    };
    const reps = cam?.querySelector('[data-reps]');
    const done = [...(cam?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent?.trim() === 'Set done',
    );
    const scroller = cam;
    return {
      sheet: rect(cam),
      sheetScrollHeight: cam?.scrollHeight ?? null,
      sheetClientHeight: cam?.clientHeight ?? null,
      sheetScrollTop: scroller?.scrollTop ?? null,
      reps: rect(reps),
      repsFontPx: reps ? parseFloat(getComputedStyle(reps).fontSize) : null,
      repsText: reps?.textContent ?? null,
      partials: cam?.querySelector('[data-partials]')?.getAttribute('data-partials') ?? null,
      side: cam?.querySelector('[data-side]')?.textContent ?? null,
      hint: cam?.querySelector('.rep-hint')?.textContent ?? null,
      setDone: rect(done),
      fps: cam?.getAttribute('data-fps') ?? null,
      bodyScrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
    };
  });
}

async function m4(browser) {
  // 1. Settings with the spoken-count toggle.
  {
    const { ctx, page, log } = await newPhone(browser);
    await page.goto(BASE);
    await page.getByRole('button', { name: 'Settings' }).click();
    const sw = page.getByRole('switch', { name: /Count reps out loud/ });
    await sw.waitFor();
    await sw.scrollIntoViewIfNeeded();
    const box = await sw.boundingBox();
    await shot(page, log, 'm4-settings-spoken-count', {
      switch: { checked: await sw.getAttribute('aria-checked'), box },
    });
    await ctx.close();
  }
  // 2. Camera sheet counting live, then 3. Rest after Set done.
  {
    const { ctx, page, log } = await newPhone(browser);
    await page.goto(BASE);
    const cam = await openCurlCamera(page);
    const reps = cam.locator('[data-reps]');
    const t0 = Date.now();
    while (Date.now() - t0 < 60_000) {
      if (Number(await reps.getAttribute('data-reps')) >= 3) break;
      await page.waitForTimeout(250);
    }
    const geom = await cameraGeometry(page);
    await shot(page, log, 'm4-camera-counting', { geom });
    const doneCount = { reps: geom.repsText, partials: geom.partials };
    await cam.getByRole('button', { name: 'Set done' }).click();
    await page.locator('[data-screen="rest"]').waitFor();
    await page.waitForTimeout(400);
    const restText = await page.locator('[data-screen="rest"]').innerText();
    await shot(page, log, 'm4-rest-after-counted-set', { doneCount, restText });
    await ctx.close();
  }
}

// ---------------------------------------------------------------- M4c + M4b (Push A slice)

/** Records spoken text (with kind order) instead of speaking; wake lock stubbed. */
async function installSpeechSpy(page) {
  await page.addInitScript(() => {
    window.__spoken = [];
    class FakeUtterance extends EventTarget {
      constructor(text) {
        super();
        this.text = text;
        this.lang = '';
        this.rate = 1;
        this.volume = 1;
      }
    }
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: FakeUtterance, configurable: true });
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak: (u) => {
          window.__spoken.push(u.text);
          setTimeout(() => u.dispatchEvent(new Event('end')), 300);
        },
        cancel: () => undefined,
        getVoices: () => [],
        speaking: false,
        pending: false,
      },
    });
  });
}

async function pollUntil(fn, ms, step = 250) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, step));
  }
  return null;
}

async function textSizes(page, root) {
  // Smallest visible text font-size and smallest visible button height under root.
  return page.evaluate((sel) => {
    const r = document.querySelector(sel) ?? document.body;
    let minFont = 999;
    let minFontText = '';
    for (const el of r.querySelectorAll('*')) {
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (!own) continue;
      const b = el.getBoundingClientRect();
      if (!b.width || !b.height) continue;
      const f = parseFloat(getComputedStyle(el).fontSize);
      if (f < minFont) {
        minFont = f;
        minFontText = el.textContent.trim().slice(0, 40);
      }
    }
    let minBtn = 999;
    let minBtnText = '';
    for (const b of r.querySelectorAll('button')) {
      const rc = b.getBoundingClientRect();
      if (!rc.width || !rc.height) continue;
      if (rc.height < minBtn) {
        minBtn = rc.height;
        minBtnText = (b.textContent || b.getAttribute('aria-label') || '').trim().slice(0, 30);
      }
    }
    return { minFont, minFontText, minBtn: Math.round(minBtn), minBtnText };
  }, root);
}

async function openFromList(page, name) {
  await page.getByRole('button', { name: 'Exercise list' }).click();
  const list = page.getByRole('dialog', { name: 'Exercise list' });
  await list.locator('.ex-row-btn', { hasText: name }).first().click();
  await page.getByRole('heading', { name }).waitFor();
}

async function m4c(browser) {
  // 1. Push A preview with badges.
  {
    const { ctx, page, log } = await newPhone(browser);
    await page.goto(BASE);
    await page.getByRole('button', { name: /Push A/ }).click();
    await page.locator('.ex-row').first().waitFor();
    const rows = await page.locator('.ex-row').evaluateAll((els) =>
      els.map((e) => ({
        text: e.querySelector('.ex-name, h3, strong')?.textContent?.trim() ?? e.textContent.trim().slice(0, 40),
        badges: [...e.querySelectorAll('[data-badge]')].map((b) => ({
          t: b.textContent,
          font: parseFloat(getComputedStyle(b).fontSize),
        })),
      })),
    );
    await shot(page, log, 'm4c-preview-badges', { rows, sizes: await textSizes(page, 'main') });
    await ctx.close();
  }
  // 2. How-to sheet: Pushups (3D demo), then an Info exercise (Hammer Curls, Pull A).
  for (const [day, name, file] of [
    [/Push A/, 'Pushups', 'm4c-howto-pushups'],
    [/Pull A/, 'Hammer Curls', 'm4c-howto-info'],
  ]) {
    const { ctx, page, log } = await newPhone(browser);
    await page.goto(BASE);
    await page.getByRole('button', { name: day }).click();
    await page.getByRole('button', { name: 'Start workout' }).click();
    await page.locator('[data-howto-open]').waitFor();
    await openFromList(page, name);
    const headBadges = await page.locator('.exercise-head-text [data-badge]').allTextContents();
    const howBtn = await page.locator('[data-howto-open]').boundingBox();
    await page.locator('[data-howto-open]').click();
    const sheet = page.locator('[data-howto=sheet]');
    await sheet.waitFor();
    const stage = sheet.locator('[data-howto=stage]');
    if (name === 'Pushups') {
      await pollUntil(async () => (await stage.getAttribute('data-mode')) === '3d', 15_000);
      await page.waitForTimeout(1600); // mid-rep
    } else {
      await page.waitForTimeout(800);
    }
    const info = {
      headBadges,
      howBtnHeight: howBtn?.height,
      mode: await stage.getAttribute('data-mode'),
      playing: await sheet.locator('[data-demo-playing]').first().getAttribute('data-demo-playing').catch(() => null),
      tempo: await sheet.locator('[data-howto=tempo]').textContent().catch(() => null),
      lines: await sheet.locator('[data-howto=lines] li').allTextContents(),
      focus: await sheet.locator('[data-howto=focus]').textContent().catch(() => null),
      sheetScroll: await sheet.evaluate((e) => ({ sh: e.scrollHeight, ch: e.clientHeight })),
      sizes: await textSizes(page, '[data-howto=sheet]'),
    };
    await shot(page, log, file, info);
    await ctx.close();
  }
  // 2b. The other five Push A demos mid-rep (SPEC M4b: screenshots of all 6 demos).
  {
    const { ctx, page, log } = await newPhone(browser);
    await page.goto(BASE);
    await page.getByRole('button', { name: /Push A/ }).click();
    await page.getByRole('button', { name: 'Start workout' }).click();
    await page.locator('[data-howto-open]').waitFor();
    for (const [name, slug] of [
      ['Dumbbell Bench Press', 'bench-press'],
      ['Incline Dumbbell Press', 'incline-press'],
      ['Seated Dumbbell Press', 'seated-press'],
      ['Side Lateral Raise', 'lateral-raise'],
      ['Standing Dumbbell Triceps Extension', 'triceps-extension'],
    ]) {
      if (name !== 'Dumbbell Bench Press') await openFromList(page, name);
      await page.locator('[data-howto-open]').click();
      const sheet = page.locator('[data-howto=sheet]');
      const stage = sheet.locator('[data-howto=stage]');
      await pollUntil(async () => (await stage.getAttribute('data-mode')) === '3d', 15_000);
      await page.waitForTimeout(1600);
      await shot(page, log, `m4b-demo-${slug}`, {
        mode: await stage.getAttribute('data-mode'),
        headBadges: await page.locator('.exercise-head-text [data-badge]').allTextContents(),
      });
      await sheet.locator('[data-howto=close]').click();
      await sheet.waitFor({ state: 'detached' });
    }
    await ctx.close();
  }
  // 3. Camera (curl clip on Pull A curl): set-up card, counting, hint; then Rest, Summary, Settings.
  {
    const { ctx, page, log } = await newPhone(browser);
    await installSpeechSpy(page);
    await page.goto(BASE);
    await page.getByRole('button', { name: /Pull A/ }).click();
    await page.getByRole('button', { name: 'Start workout' }).click();
    await page.getByRole('heading', { name: 'One-Arm Dumbbell Row' }).waitFor();
    await openFromList(page, 'Dumbbell Bicep Curl');
    await page.getByRole('button', { name: 'Camera', exact: true }).click();
    const cam = page.getByRole('dialog', { name: 'Camera' });
    await cam.locator('.rep-panel').waitFor();
    const card = cam.locator('[data-setup]');
    await card.waitFor();
    await page.waitForTimeout(900); // video frames up
    await shot(page, log, 'm4c-camera-setup-card', {
      setup: await card.getAttribute('data-setup'),
      cardText: await card.innerText(),
      spoken: await page.evaluate(() => window.__spoken.slice()),
      geom: await cameraGeometry(page),
    });
    const reps = cam.locator('[data-reps]');
    await pollUntil(async () => Number(await reps.getAttribute('data-reps')) >= 2, 60_000);
    const stageBox = await cam.locator('.cam-stage').boundingBox();
    await shot(page, log, 'm4c-camera-counting', {
      geom: await cameraGeometry(page),
      stageHeight: stageBox?.height,
      target: await cam.locator('[data-target]').textContent(),
      setLine: await cam.locator('[data-set]').textContent(),
      repsColor: await reps.evaluate((e) => getComputedStyle(e).color),
      targetFont: await cam.locator('[data-target]').evaluate((e) => parseFloat(getComputedStyle(e).fontSize)),
      setFont: await cam.locator('[data-set]').evaluate((e) => parseFloat(getComputedStyle(e).fontSize)),
      setup: await card.getAttribute('data-setup'),
      sizes: await textSizes(page, '[role="dialog"][aria-label="Camera"]'),
    });
    const coach = cam.locator('.rep-coach');
    const hinted = await pollUntil(async () => ((await coach.textContent()) ?? '').trim().length > 0, 60_000, 100);
    await shot(page, log, 'm4c-camera-hint', {
      hinted: Boolean(hinted),
      hint: await coach.textContent(),
      reason: await coach.getAttribute('data-hint-reason'),
      hintFont: await coach.evaluate((e) => parseFloat(getComputedStyle(e).fontSize)),
      spoken: await page.evaluate(() => window.__spoken.slice()),
      geom: await cameraGeometry(page),
    });
    await cam.getByRole('button', { name: 'Set done' }).click();
    await page.locator('[data-rest-clock]').waitFor();
    const fix = page.locator('[data-lsc=panel]');
    await fix.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await shot(page, log, 'm4c-rest-fix-last-set', {
      summary: await fix.locator('[data-lsc=summary]').textContent(),
      fixBtn: await fix.locator('[data-lsc=fix]').boundingBox(),
    });
    await fix.locator('[data-lsc=fix]').click();
    await fix.locator('[data-lsc=reps-plus]').click();
    await fix.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    const stepBtns = await fix.locator('button').evaluateAll((bs) =>
      bs.filter((b) => b.offsetParent).map((b) => [b.textContent.trim() || b.getAttribute('aria-label'), Math.round(b.getBoundingClientRect().height), Math.round(b.getBoundingClientRect().width)]),
    );
    const valueFont = await fix.locator('[data-lsc=reps-value]').evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
    await shot(page, log, 'm4c-rest-fix-last-set-open', { stepBtns, valueFont });
    await fix.locator('[data-lsc=save]').click();
    await page.getByRole('button', { name: 'End workout' }).click();
    await page.getByRole('button', { name: 'Tap again to end' }).click();
    await page.getByRole('heading', { name: 'Workout done' }).waitFor();
    const sfix = page.locator('[data-lsc=panel]');
    await sfix.locator('[data-lsc=fix]').click();
    await sfix.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await shot(page, log, 'm4c-summary-fix', {
      summary: await sfix.locator('[data-lsc=summary]').textContent(),
    });
    await sfix.locator('[data-lsc=save]').click();
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Settings' }).click();
    const panel = page.locator('[data-devlog=panel]');
    await panel.waitFor();
    await panel.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await shot(page, log, 'm4c-settings-devlog', {
      summary: await panel.locator('[data-devlog=summary]').textContent(),
      sessions: await panel.getAttribute('data-sessions'),
      sizes: await textSizes(page, '[data-devlog=panel]'),
    });
    await ctx.close();
  }
}

/** Push A click-through: placement cards + sentences, Set done, Rest Fix, Summary Fix, export. */
async function m4cFlow(browser) {
  const { ctx, page, log } = await newPhone(browser);
  await installSpeechSpy(page);
  const offsite = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!['localhost', '127.0.0.1'].includes(u.hostname) && !/^(data|blob):/.test(r.url())) offsite.push(r.url());
  });
  const out = {};
  await page.goto(BASE);
  await page.getByRole('button', { name: /Push A/ }).click();
  await page.getByRole('button', { name: 'Start workout' }).click();
  await page.getByRole('heading', { name: 'Dumbbell Bench Press' }).waitFor();
  // A note with a sentinel, which must not reach the export.
  await page.getByRole('button', { name: 'Notes and machine setting' }).click();
  await page.locator('textarea').last().fill('SENTINEL-free-text-xyz');
  await page.locator('input[placeholder="e.g. Seat 4, pad 2"]').fill('SENTINEL-machine-xyz');
  await page.getByRole('button', { name: 'Save' }).click();
  out.cams = [];
  for (const name of ['Seated Dumbbell Press', 'Side Lateral Raise', 'Pushups']) {
    await openFromList(page, name);
    const before = await page.evaluate(() => window.__spoken.length);
    await page.getByRole('button', { name: 'Camera', exact: true }).click();
    const cam = page.getByRole('dialog', { name: 'Camera' });
    const card = cam.locator('[data-setup]');
    await card.waitFor({ timeout: 15_000 });
    await page.waitForTimeout(4000);
    const spokenNew = await page.evaluate((n) => window.__spoken.slice(n), before);
    const entry = {
      name,
      cardText: (await card.innerText()).replace(/\n+/g, ' | '),
      setupState: await card.getAttribute('data-setup'),
      target: await cam.locator('[data-target]').textContent().catch(() => null),
      setLine: await cam.locator('[data-set]').textContent().catch(() => null),
      reps: await cam.locator('[data-reps]').getAttribute('data-reps'),
      fps: await cam.getAttribute('data-fps'),
      spokenNew,
    };
    out.cams.push(entry);
    if (name !== 'Pushups') await cam.getByRole('button', { name: 'Close' }).click();
    else {
      await page.screenshot({ path: 'test-results/m4c-flow-pushups-camera.png' });
      await cam.getByRole('button', { name: 'Set done' }).click();
    }
  }
  await page.locator('[data-rest-clock]').waitFor();
  const fix = page.locator('[data-lsc=panel]');
  out.restSummaryBefore = await fix.locator('[data-lsc=summary]').textContent();
  await fix.locator('[data-lsc=fix]').click();
  await fix.locator('[data-lsc=reps-plus]').click();
  await fix.locator('[data-lsc=reps-plus]').click();
  await fix.locator('[data-lsc=save]').click();
  out.restSummaryAfter = await fix.locator('[data-lsc=summary]').textContent();
  // Second Pushups set: Start set → camera → spoken placement only once per exercise?
  await page.getByRole('button', { name: 'Start set' }).click();
  const before2 = await page.evaluate(() => window.__spoken.length);
  await page.getByRole('button', { name: 'Camera', exact: true }).click();
  const cam2 = page.getByRole('dialog', { name: 'Camera' });
  await cam2.locator('.rep-panel').waitFor();
  await page.waitForTimeout(3000);
  out.secondOpenSpoken = await page.evaluate((n) => window.__spoken.slice(n), before2);
  out.secondTarget = [await cam2.locator('[data-target]').textContent(), await cam2.locator('[data-set]').textContent()];
  await cam2.getByRole('button', { name: 'Set done' }).click();
  // Pushups was the last set planned? Either Rest or Summary follows; end explicitly if needed.
  if (!(await page.getByRole('heading', { name: 'Workout done' }).isVisible().catch(() => false))) {
    await page.getByRole('button', { name: 'End workout' }).click();
    await page.getByRole('button', { name: 'Tap again to end' }).click();
  }
  await page.getByRole('heading', { name: 'Workout done' }).waitFor();
  const sfix = page.locator('[data-lsc=panel]');
  out.summaryFixBefore = await sfix.locator('[data-lsc=summary]').textContent();
  await sfix.locator('[data-lsc=fix]').click();
  await sfix.locator('[data-lsc=partials-plus]').click();
  await sfix.locator('[data-lsc=save]').click();
  out.summaryFixAfter = await sfix.locator('[data-lsc=summary]').textContent();
  out.summaryText = (await page.locator('main').innerText()).slice(0, 600);
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  const panel = page.locator('[data-devlog=panel]');
  out.devlogSummary = await panel.locator('[data-devlog=summary]').textContent();
  // Real export path (no share mock): headless Chromium has no file share → download.
  const dl = page.waitForEvent('download', { timeout: 15_000 }).catch(() => null);
  await panel.locator('[data-devlog=export-last]').click();
  const d = await dl;
  out.exportStatus = await panel.locator('[data-devlog=status]').textContent();
  if (d) {
    const path = `test-results/m4c-export-${Date.now()}.json.gz`;
    await d.saveAs(path);
    out.exportFile = { name: d.suggestedFilename(), path };
  }
  out.offsite = offsite;
  out.console = log;
  out.allSpoken = await page.evaluate(() => window.__spoken.slice());
  await ctx.close();
  console.log(JSON.stringify(out, null, 2));
}

// ------------------------------------- m4d-next round: S2 gauge, M4d demos, silent hint, M5b coach

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/** Records every request that leaves the dev server (http(s) to a non-local host). */
function watchOffsite(page) {
  const offsite = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.protocol.startsWith('http') && !['localhost', '127.0.0.1'].includes(u.hostname))
      offsite.push(r.url());
  });
  return offsite;
}

/** Speech spy that records text + volume, with resume() (voice.ts calls it before speak). */
async function installSpeechSpy2(page) {
  await page.addInitScript(() => {
    window.__spoken = [];
    class FakeUtterance extends EventTarget {
      constructor(text) {
        super();
        this.text = text;
        this.lang = '';
        this.rate = 1;
        this.volume = 1;
      }
    }
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: FakeUtterance, configurable: true });
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak: (u) => {
          if (u.text && u.volume !== 0) window.__spoken.push(u.text);
          setTimeout(() => u.dispatchEvent(new Event('end')), 300);
        },
        cancel: () => undefined,
        resume: () => undefined,
        getVoices: () => [],
        speaking: false,
        pending: false,
      },
    });
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: async () => ({ addEventListener: () => undefined, release: async () => undefined }) },
    });
  });
}

async function m4d(browser) {
  // Pull A preview badges.
  {
    const { ctx, page, log } = await newPhone(browser);
    const offsite = watchOffsite(page);
    await page.goto(BASE);
    await page.getByRole('button', { name: /Pull A/ }).click();
    await page.locator('.ex-row').first().waitFor();
    const rows = await page.locator('.ex-row').evaluateAll((els) =>
      els.map((e) => ({
        text: e.textContent.trim().slice(0, 60),
        badges: [...e.querySelectorAll('[data-badge]')].map((b) => ({
          t: b.textContent,
          font: parseFloat(getComputedStyle(b).fontSize),
        })),
      })),
    );
    await shot(page, log, 'm4d-pull-a-badges', { rows, sizes: await textSizes(page, 'main'), offsite });
    await ctx.close();
  }
  // How-to sheets for the six new demos, mid-rep.
  for (const [day, name, id] of [
    [/Pull A/, 'Dumbbell Bicep Curl', 'Dumbbell_Bicep_Curl'],
    [/Pull A/, 'One-Arm Dumbbell Row', 'One-Arm_Dumbbell_Row'],
    [/Legs A/, 'Goblet Squat', 'Goblet_Squat'],
    [/Pull A/, 'Hammer Curls', 'Hammer_Curls'],
    [/Pull A/, 'Reverse Flyes', 'Reverse_Flyes'],
    [/Pull A/, 'Wide-Grip Lat Pulldown', 'Wide-Grip_Lat_Pulldown'],
  ]) {
    const { ctx, page, log } = await newPhone(browser);
    const offsite = watchOffsite(page);
    await page.goto(BASE);
    await page.getByRole('button', { name: day }).click();
    await page.getByRole('button', { name: 'Start workout' }).click();
    await page.locator('[data-howto-open]').waitFor();
    const heading = await page.locator('h1, h2').first().textContent();
    if (!heading?.includes(name)) await openFromList(page, name);
    const headBadges = await page.locator('.exercise-head-text [data-badge]').allTextContents();
    const howBtn = await page.locator('[data-howto-open]').boundingBox();
    await page.locator('[data-howto-open]').click();
    const sheet = page.locator('[data-howto=sheet]');
    await sheet.waitFor();
    const stage = sheet.locator('[data-howto=stage]');
    await pollUntil(async () => (await stage.getAttribute('data-mode')) === '3d', 15_000);
    await page.waitForTimeout(1600); // mid-rep
    const info = {
      id,
      headBadges,
      howBtnHeight: howBtn?.height,
      mode: await stage.getAttribute('data-mode'),
      playing: await sheet.locator('[data-demo-playing]').first().getAttribute('data-demo-playing').catch(() => null),
      phase: await sheet.locator('[data-howto=phase]').textContent().catch(() => null),
      tempo: await sheet.locator('[data-howto=tempo]').textContent().catch(() => null),
      lines: await sheet.locator('[data-howto=lines] li').allTextContents(),
      focus: await sheet.locator('[data-howto=focus]').textContent().catch(() => null),
      sheetScroll: await sheet.evaluate((e) => ({ sh: e.scrollHeight, ch: e.clientHeight })),
      sizes: await textSizes(page, '[data-howto=sheet]'),
      offsite,
    };
    await shot(page, log, `m4d-howto-${id.toLowerCase().replace(/_/g, '-')}`, info);
    await ctx.close();
  }
}

async function s2(browser) {
  const { ctx, page, log } = await newPhone(browser);
  await installSpeechSpy2(page);
  const offsite = watchOffsite(page);
  await page.goto(BASE);
  const cam = await openCurlCamera(page);
  const gauge = cam.locator('[data-gauge]');
  // Mid-rep: gauge visible and the zone is "moving" (between the start and target lines).
  const ok = await pollUntil(async () => {
    const vis = await gauge.isVisible().catch(() => false);
    const zone = await gauge.getAttribute('data-gauge-zone').catch(() => null);
    return vis && zone === 'moving';
  }, 60_000, 50);
  const g = await gauge.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const px = (s) => {
      const e = el.querySelector(s);
      return e ? parseFloat(getComputedStyle(e).fontSize) : null;
    };
    return {
      box: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      angle: el.dataset.angle,
      zone: el.dataset.gaugeZone,
      reached: el.dataset.gaugeReached,
      missed: el.dataset.gaugeMissed,
      angleText: el.querySelector('.gauge-angle')?.textContent,
      labels: [...el.querySelectorAll('.gauge-label')].map((l) => l.textContent),
      labelFont: px('.gauge-label'),
      angleFont: px('.gauge-angle'),
    };
  });
  await shot(page, log, 's2-camera-gauge', { midRep: Boolean(ok), gauge: g, geom: await cameraGeometry(page), offsite });
  await ctx.close();
}

async function silentHintShot(browser) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    ignoreHTTPSErrors: true,
    userAgent: IPHONE_UA,
  });
  const page = await ctx.newPage();
  const log = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') log.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => log.push(`pageerror: ${e.message}`));
  const offsite = watchOffsite(page);
  await page.goto(BASE);
  await page.getByRole('button', { name: /Push A/ }).click();
  const hint = page.locator('[data-screen="preview"] [data-silent-hint]');
  await hint.waitFor();
  const start = page.getByRole('button', { name: 'Start workout' });
  const info = {
    text: await hint.innerText(),
    hintBox: await hint.boundingBox(),
    startBox: await start.boundingBox(),
    gotIt: await hint.getByRole('button', { name: 'Got it' }).boundingBox(),
    textFont: await hint.locator('.silent-hint-text').evaluate((e) => parseFloat(getComputedStyle(e).fontSize)),
    colors: await hint.evaluate((e) => {
      const t = e.querySelector('.silent-hint-text');
      return { fg: getComputedStyle(t).color, bg: getComputedStyle(e).backgroundColor };
    }),
    offsite,
  };
  await shot(page, log, 'silent-hint-preview', info);
  await ctx.close();
  // Non-iOS UA (the default phone context): no hint.
  const p2 = await newPhone(browser);
  await p2.page.goto(BASE);
  await p2.page.getByRole('button', { name: /Push A/ }).click();
  await p2.page.getByRole('button', { name: 'Start workout' }).waitFor();
  results.push({ check: 'silent hint on non-iOS UA', count: await p2.page.locator('[data-silent-hint]').count() });
  await p2.ctx.close();
}

/** M5b click-through: Push A in lb → Bench 2 clean sets → A3 tip spoken once → Apply 40 lb → ... */
async function m5b(browser) {
  const { ctx, page, log } = await newPhone(browser);
  await installSpeechSpy2(page);
  const offsite = watchOffsite(page);
  const out = { steps: [] };
  const step = (k, v) => out.steps.push({ [k]: v });
  const spoken = () => page.evaluate(() => window.__spoken.slice());
  await page.goto(BASE);
  // lb mode.
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'lb', exact: true }).click();
  await page.getByRole('button', { name: '‹ Back' }).click();
  await page.getByRole('button', { name: /Push A/ }).click();
  await page.getByRole('button', { name: 'Start workout' }).click();
  await page.getByRole('heading', { name: 'Dumbbell Bench Press' }).waitFor();
  step('startWeight', await page.getByLabel('lb', { exact: true }).textContent());
  // Set 1 at the top (8 reps default).
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Set done' }).click();
  await page.locator('[data-rest-clock]').waitFor();
  await page.waitForTimeout(3500);
  step('set1TipCount', await page.locator('[data-coach-tip]').count());
  await page.getByRole('button', { name: 'Start set' }).click();
  await page.waitForTimeout(500);
  // Set 2 at the top → A3.
  await page.getByRole('button', { name: 'Set done' }).click();
  const tRest = Date.now();
  const tip = page.locator('[data-coach-tip]');
  await tip.waitFor();
  const spokenAt1s = await spoken();
  await page.waitForTimeout(3500);
  const say = 'Strong set. Try plus 5 pounds next set.';
  const countSay = (l) => l.filter((t) => t === say).length;
  const s3 = await spoken();
  const apply = tip.getByRole('button', { name: /Apply/ });
  await tip.scrollIntoViewIfNeeded();
  await shot(page, log, 'm5b-rest-coach-tip', {
    rule: await tip.getAttribute('data-advice-rule'),
    text: await tip.locator('[data-coach="text"]').textContent(),
    why: await tip.locator('[data-coach="why"]').textContent(),
    applyText: await apply.textContent(),
    applyBox: await apply.boundingBox(),
    sizes: await textSizes(page, '[data-coach-tip]'),
    fonts: await tip.evaluate((e) => ({
      text: parseFloat(getComputedStyle(e.querySelector('[data-coach="text"]')).fontSize),
      why: parseFloat(getComputedStyle(e.querySelector('[data-coach="why"]')).fontSize),
    })),
    msSinceRest: Date.now() - tRest,
    spokenBefore2s: spokenAt1s.includes(say),
    spokenCountAt3_5s: countSay(s3),
  });
  await page.waitForTimeout(6000);
  step('spokenCountAt9_5s', countSay(await spoken()));
  await apply.click();
  await tip.locator('[data-coach="applied"]').waitFor();
  await page.waitForTimeout(300);
  await tip.scrollIntoViewIfNeeded();
  await shot(page, log, 'm5b-rest-coach-applied', {
    applied: await tip.locator('[data-coach="applied"]').textContent(),
    buttonsInTip: await tip.getByRole('button').count(),
    nextUp: await page.locator('.next-up').textContent(),
  });
  await page.getByRole('button', { name: 'Start set' }).click();
  step('set3Counter', await page.locator('[data-set-counter]').textContent());
  step('set3Weight', await page.getByLabel('lb', { exact: true }).textContent());
  await page.waitForTimeout(500);
  await page.getByRole('button', { name: 'Set done' }).click();
  await page.locator('[data-rest-clock]').waitFor();
  await page.waitForTimeout(3000);
  step('afterSet3Tip', await tip.count() ? await tip.locator('[data-coach="text"]').textContent() : null);
  await page.getByRole('button', { name: 'End workout' }).click();
  await page.getByRole('button', { name: 'Tap again to end' }).click();
  await page.getByRole('heading', { name: 'Workout done' }).waitFor();
  const summary = page.locator('[data-coach-summary]');
  await summary.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await shot(page, log, 'm5b-summary-coach', {
    text: await summary.innerText(),
    items: await summary.locator('[data-coach-exercise]').evaluateAll((els) =>
      els.map((e) => ({ id: e.getAttribute('data-coach-exercise'), rule: e.getAttribute('data-advice-rule') })),
    ),
    sizes: await textSizes(page, '[data-coach-summary]'),
  });
  step('allSpokenWorkout1', await spoken());
  await page.getByRole('button', { name: 'Done' }).click();
  // Dev-log export.
  await page.getByRole('button', { name: 'Settings' }).click();
  const panel = page.locator('[data-devlog=panel]');
  await panel.waitFor();
  const dl = page.waitForEvent('download', { timeout: 15_000 }).catch(() => null);
  await panel.locator('[data-devlog=export-last]').click();
  const d = await dl;
  if (d) {
    const path = `test-results/m5b-export-${Date.now()}.json.gz`;
    await d.saveAs(path);
    out.exportFile = path;
  }
  // Coach tips switch.
  const sw = page.locator('[data-setting="coach-tips"]');
  await sw.scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  await shot(page, log, 'm5b-settings-coach-switch', {
    checked: await sw.getAttribute('aria-checked'),
    label: await sw.innerText(),
    box: await sw.boundingBox(),
    sizes: await textSizes(page, 'main'),
  });
  await sw.click();
  step('switchAfterTap', await sw.getAttribute('aria-checked'));
  await page.waitForTimeout(500);
  await page.reload();
  await page.getByRole('button', { name: 'Settings' }).click();
  step('switchAfterReload', await page.locator('[data-setting="coach-tips"]').getAttribute('aria-checked'));
  await page.getByRole('button', { name: '‹ Back' }).click();
  const before = (await spoken()).length;
  await page.getByRole('button', { name: /Push A/ }).click();
  await page.getByRole('button', { name: 'Start workout' }).click();
  await page.getByRole('heading', { name: 'Dumbbell Bench Press' }).waitFor();
  await page.getByRole('button', { name: 'Reps minus' }).click();
  await page.getByRole('button', { name: 'Reps minus' }).click(); // 6 < 8 → would be A2
  await page.getByRole('button', { name: 'Set done' }).click();
  await page.locator('[data-rest-clock]').waitFor();
  await page.waitForTimeout(5000);
  step('tipsOffTipCount', await page.locator('[data-coach-tip]').count());
  step('tipsOffSpoken', (await spoken()).slice(before));
  out.offsite = offsite;
  out.console = log;
  await ctx.close();
  results.push({ m5bFlow: out });
}

// ------------------------------------- M5c hands-free sets (fixture landmarker, like e2e/hands-free)

const HF_CURL = '/fixtures/landmarks/curl/synthetic-02__reps-3__partials-2.json';
const HF_PRESS = '/fixtures/landmarks/shoulder-press/synthetic-01__reps-4__partials-0.json';

/** Speech spy + wake lock + share-less export, and the fixture player in place of the model. */
async function installHandsFreeMocks(page, fixture) {
  await page.addInitScript(() => {
    window.__said = [];
    window.__freezeAt = 0;
    window.__noPerson = false;
    window.__play = () => {
      window.__playedAt = Date.now();
      window.__freezeAt = null;
    };
    window.__freezeWhenReps = (n) => {
      const check = () => {
        const el = document.querySelector('[role=dialog] .rep-num[data-reps]');
        if (el && Number(el.dataset.reps) >= n) {
          window.__freezeAt = 0;
          obs.disconnect();
        }
      };
      const obs = new MutationObserver(check);
      obs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-reps'] });
      check();
    };
    class FakeUtterance extends EventTarget {
      constructor(text) {
        super();
        this.text = text;
        this.lang = '';
        this.rate = 1;
        this.volume = 1;
      }
    }
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: FakeUtterance, configurable: true });
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak: (u) => {
          if (u.volume === 0) return;
          window.__said.push({ text: u.text, at: Date.now() });
          setTimeout(() => u.dispatchEvent(new Event('end')), 300);
        },
        cancel: () => window.__said.push({ text: '<cancel>', at: Date.now() }),
        resume: () => undefined,
        getVoices: () => [],
        speaking: false,
        pending: false,
      },
    });
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: async () => ({ addEventListener: () => undefined, release: async () => undefined }) },
    });
  });
  await page.route(/\/src\/pose\/landmarker\.ts/, (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `
        export async function createPoseTracker() {
          const frames = await (await fetch(${JSON.stringify(fixture)})).json();
          let base = null;
          return {
            delegate: 'CPU',
            detect(_video, t) {
              if (window.__noPerson) { base = null; return null; }
              if (window.__freezeAt != null) { base = null; return { ...frames[window.__freezeAt], t }; }
              base ??= t;
              const i = Math.floor((t - base) / 33.333) % frames.length;
              return { ...frames[i], t };
            },
            close() {},
          };
        }`,
    }),
  );
}

/** Font sizes / tap heights of the hands-free parts that must be readable at 2 m. */
async function handsFreeSizes(page) {
  return page.evaluate(() => {
    const px = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        font: parseFloat(getComputedStyle(el).fontSize),
        h: Math.round(r.height),
        w: Math.round(r.width),
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        text: (el.textContent ?? '').trim().slice(0, 60),
        color: getComputedStyle(el).color,
        bg: getComputedStyle(el).backgroundColor,
      };
    };
    return {
      bannerReps: px('[data-auto-stop="reps"]'),
      undo: px('[data-auto-stop="undo"]'),
      restClock: px('[data-cam-rest-clock]'),
      restNext: px('[data-cam-rest="next"]'),
      restStart: px('[data-cam-rest="start"]'),
      restClose: px('[data-cam-rest="close"]'),
      repNum: px('[role=dialog] .rep-num[data-reps]'),
      setDone: px('[role=dialog][aria-label="Camera"] button.set-done, [role=dialog][aria-label="Camera"] [data-set-done]'),
      bodyBg: getComputedStyle(document.body).backgroundColor,
    };
  });
}

async function m5c(browser) {
  // A. Pull A curl: settings, pending Undo, camera rest mode, auto-started set; dev-log export.
  {
    const { ctx, page, log } = await newPhone(browser);
    const offsite = watchOffsite(page);
    await installHandsFreeMocks(page, HF_CURL);
    const out = {};
    await page.goto(BASE);
    await page.getByRole('button', { name: 'Settings' }).click();
    const sw = page.locator('[data-setting="hands-free"]');
    await sw.waitFor();
    await sw.scrollIntoViewIfNeeded();
    await shot(page, log, 'm5c-settings-hands-free', {
      switch: { checked: await sw.getAttribute('aria-checked'), box: await sw.boundingBox() },
      sizes: await textSizes(page, 'main'),
    });
    await page.getByRole('button', { name: '‹ Back' }).click();

    await page.getByRole('button', { name: /Pull A/ }).click();
    await page.getByRole('button', { name: 'Start workout' }).click();
    await openFromList(page, 'Dumbbell Bicep Curl');
    await page.getByRole('button', { name: 'Camera', exact: true }).click();
    const cam = page.getByRole('dialog', { name: 'Camera' });
    await cam.and(page.locator('[data-person="true"]')).waitFor({ timeout: 15_000 });
    await page.waitForTimeout(1500);
    // Set 1: two reps, then hold still → stop pending (Undo window).
    await page.evaluate(() => window.__freezeWhenReps(2));
    await page.evaluate(() => window.__play());
    const banner = cam.locator('[data-auto-stop="pending"]');
    await banner.waitFor({ timeout: 20_000 });
    await page.waitForTimeout(400);
    await shot(page, log, 'm5c-pending-undo', {
      reason: await banner.getAttribute('data-reason'),
      hf: await handsFreeSizes(page),
      sizes: await textSizes(page, '[role=dialog][aria-label="Camera"]'),
    });
    // Window over → saved → rest mode with clock + tip + Fix.
    await cam.and(page.locator('[data-cam-mode="rest"]')).waitFor({ timeout: 10_000 });
    await page.waitForTimeout(1500);
    out.restSlots = {
      coach: await cam.locator('[data-cam-rest="coach"]').isVisible(),
      fix: await cam.locator('[data-cam-rest="fix"]').isVisible(),
    };
    await shot(page, log, 'm5c-camera-rest', {
      hf: await handsFreeSizes(page),
      sizes: await textSizes(page, '[role=dialog][aria-label="Camera"]'),
      slots: out.restSlots,
    });
    // Rest is already ~12 s in (armed): play → 2 reps → auto start of set 2.
    await page.evaluate(() => window.__play());
    await cam.and(page.locator('[data-cam-mode="set"]')).waitFor({ timeout: 15_000 });
    await page.evaluate(() => (window.__freezeAt = 0));
    await page.waitForTimeout(600);
    await shot(page, log, 'm5c-auto-started', {
      set: await cam.locator('[data-set]').getAttribute('data-set'),
      reps: await cam.locator('.rep-num[data-reps]').getAttribute('data-reps'),
      hf: await handsFreeSizes(page),
      sizes: await textSizes(page, '[role=dialog][aria-label="Camera"]'),
    });
    // Let set 2 auto-stop and save (still → window → commit), then end the workout.
    await cam.and(page.locator('[data-cam-mode="rest"]')).waitFor({ timeout: 20_000 });
    out.spoken = await page.evaluate(() => window.__said.map((s) => s.text));
    await cam.locator('[data-cam-rest="close"]').click();
    await page.getByRole('button', { name: 'End workout' }).click();
    await page.getByRole('button', { name: 'Tap again to end' }).click();
    await page.getByRole('heading', { name: 'Workout done' }).waitFor();
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Settings' }).click();
    const panel = page.locator('[data-devlog=panel]');
    out.devlogSessions = await panel.getAttribute('data-sessions');
    const dl = page.waitForEvent('download', { timeout: 15_000 }).catch(() => null);
    await panel.locator('[data-devlog=export-last]').click();
    const d = await dl;
    out.exportStatus = await panel.locator('[data-devlog=status]').textContent();
    if (d) {
      const path = `test-results/m5c-export-${Date.now()}.json.gz`;
      await d.saveAs(path);
      out.exportFile = path;
    }
    out.offsite = offsite;
    out.console = log;
    await ctx.close();
    results.push({ m5cFlowA: out });
  }
  // B. Push A press: last set hands-free → camera closes → Rest shows Camera for the lateral raise.
  {
    const { ctx, page, log } = await newPhone(browser);
    const offsite = watchOffsite(page);
    await installHandsFreeMocks(page, HF_PRESS);
    await page.goto(BASE);
    await page.getByRole('button', { name: /Push A/ }).click();
    await page.getByRole('button', { name: 'Start workout' }).click();
    await openFromList(page, 'Seated Dumbbell Press');
    await page.getByRole('button', { name: 'Camera', exact: true }).click();
    const cam = page.getByRole('dialog', { name: 'Camera' });
    await cam.locator('.rep-panel').waitFor({ timeout: 15_000 });
    await page.waitForTimeout(1500);
    for (const n of [1, 2]) {
      await cam.locator(`[data-set="${n}/3"]`).waitFor();
      await cam.getByRole('button', { name: 'Set done' }).click();
      await cam.and(page.locator('[data-cam-mode="rest"]')).waitFor();
      await cam.locator('[data-cam-rest="start"]').click();
      await cam.and(page.locator('[data-cam-mode="set"]')).waitFor();
    }
    await cam.locator('[data-set="3/3"]').waitFor();
    await page.evaluate(() => window.__freezeWhenReps(2));
    await page.evaluate(() => window.__play());
    await cam.locator('[data-auto-stop="pending"]').waitFor({ timeout: 20_000 });
    await page.getByRole('dialog', { name: 'Camera' }).waitFor({ state: 'detached', timeout: 10_000 });
    await page.locator('[data-rest-clock]').waitFor();
    await page.waitForTimeout(1500);
    const camBtn = page.getByRole('button', { name: 'Camera', exact: true });
    await shot(page, log, 'm5c-rest-camera-button', {
      cameraButton: await camBtn.boundingBox(),
      sizes: await textSizes(page, 'main'),
      offsite,
    });
    await camBtn.click();
    const next = page.getByRole('dialog', { name: 'Camera' });
    await next.locator('[data-cam-rest-clock]').waitFor();
    results.push({
      m5cFlowB: {
        nextMode: await next.getAttribute('data-cam-mode'),
        nextLine: await next.locator('[data-cam-rest="next"]').textContent(),
        spoken: await page.evaluate(() => window.__said.map((s) => s.text)),
        console: log,
      },
    });
    await ctx.close();
  }
}

// ---------------------------------------------------------------- M5 (live focus & form cues)

const M5_RUSHED = '/fixtures/landmarks/curl/synthetic-03-rushed-lowering__reps-8__partials-0.json';
const M5_CURL = '/fixtures/landmarks/curl/synthetic-02__reps-3__partials-2.json';
const M5_DEVLOG = 'test-results/verify-m5/m5-devlog-export.json';

/** Fixture player (like e2e/focus-cues.spec.ts) + speech spy + wake lock + share-sheet capture. */
async function installM5Mocks(page, fixture) {
  await page.addInitScript(() => {
    window.__said = [];
    window.__freezeAt = 0;
    window.__from = 0;
    window.__noPerson = false;
    window.__hideWrists = false;
    window.__slowMs = 0;
    window.__play = () => {
      window.__freezeAt = null;
    };
    window.__holdWhenReps = (n, frame) => {
      const check = () => {
        const el = document.querySelector('[role=dialog] .rep-num[data-reps]');
        if (el && Number(el.dataset.reps) >= n) {
          window.__freezeAt = frame;
          obs.disconnect();
        }
      };
      const obs = new MutationObserver(check);
      obs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-reps'] });
      check();
    };
    class FakeUtterance extends EventTarget {
      constructor(text) {
        super();
        this.text = text;
        this.lang = '';
        this.rate = 1;
        this.pitch = 1;
        this.volume = 1;
        this.voice = null;
      }
    }
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: FakeUtterance, configurable: true });
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak: (u) => {
          if (u.volume === 0) return;
          window.__said.push({ text: u.text, at: Date.now() });
          setTimeout(() => u.dispatchEvent(new Event('end')), 300);
        },
        cancel: () => window.__said.push({ text: '<cancel>', at: Date.now() }),
        resume: () => undefined,
        getVoices: () => [],
        addEventListener: () => undefined,
        speaking: false,
        pending: false,
      },
    });
    window.__shared = [];
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: (d) => Boolean(d?.files?.length),
    });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (d) => {
        window.__shared.push(...(d.files ?? []));
      },
    });
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: async () => ({ addEventListener: () => undefined, release: async () => undefined }) },
    });
  });
  await page.route(/\/src\/pose\/landmarker\.ts/, (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `
        const HIDE = new Set([13, 14, 15, 16]);
        const hide = (pts) => pts && pts.map((p, i) => (HIDE.has(i) ? { ...p, visibility: 0 } : p));
        export async function createPoseTracker() {
          const frames = await (await fetch(${JSON.stringify(fixture)})).json();
          let base = null;
          return {
            delegate: 'CPU',
            detect(_video, t) {
              if (window.__slowMs > 0) {
                const until = performance.now() + window.__slowMs;
                while (performance.now() < until) {}
              }
              if (window.__noPerson) { base = null; return null; }
              let f;
              if (window.__freezeAt != null) { base = null; f = frames[window.__freezeAt]; }
              else {
                base ??= t;
                f = frames[(window.__from + Math.floor((t - base) / 33.333)) % frames.length];
              }
              if (window.__hideWrists) f = { ...f, landmarks: hide(f.landmarks), world: hide(f.world) };
              return { ...f, t };
            },
            close() {},
          };
        }`,
    }),
  );
}

async function m5SeedHandsFreeOff(page) {
  const ok = await pollUntil(
    () =>
      page.evaluate(
        () =>
          new Promise((resolve) => {
            void indexedDB.databases().then((dbs) => {
              if (!dbs.some((d) => d.name === 'gym-clean')) return resolve(false);
              const open = indexedDB.open('gym-clean');
              open.onerror = () => resolve(false);
              open.onsuccess = () => {
                const d = open.result;
                if (!d.objectStoreNames.contains('settings')) {
                  d.close();
                  return resolve(false);
                }
                const tx = d.transaction('settings', 'readwrite');
                tx.objectStore('settings').put({ key: 'handsFree', value: false });
                tx.oncomplete = () => {
                  d.close();
                  resolve(true);
                };
                tx.onerror = () => resolve(false);
              };
            });
          }),
      ),
    10_000,
  );
  if (!ok) throw new Error('could not seed handsFree=false');
  await page.reload();
}

async function m5SetRows(page) {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('gym-clean');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const req = open.result.transaction('sets').objectStore('sets').getAll();
          req.onsuccess = () => {
            open.result.close();
            resolve(req.result.map((r) => ({
              exerciseId: r.exerciseId, setIndex: r.setIndex, reps: r.reps,
              partials: r.partials, cues: r.cues, focusScore: r.focusScore,
            })));
          };
          req.onerror = () => reject(req.error);
        };
      }),
  );
}

async function m5Said(page) {
  return page.evaluate(() => window.__said.map((s) => s.text).filter((t) => t !== '<cancel>'));
}

async function m5GoToCurl(page) {
  await page.getByRole('button', { name: /Pull A/ }).click();
  await page.getByRole('button', { name: 'Start workout' }).click();
  await page.getByRole('heading', { name: 'One-Arm Dumbbell Row' }).waitFor();
  await page.getByRole('button', { name: 'Exercise list' }).click();
  const list = page.getByRole('dialog', { name: 'Exercise list' });
  await list.locator('.ex-row-btn', { hasText: 'Dumbbell Bicep Curl' }).click();
  const startSet = page.getByRole('button', { name: 'Start set' });
  if (await startSet.isVisible()) await startSet.click();
  await page.getByRole('heading', { name: 'Dumbbell Bicep Curl' }).waitFor();
}

async function m5OpenCam(page) {
  await page.evaluate(() => (window.__freezeAt = 0));
  await page.getByRole('button', { name: 'Camera', exact: true }).click();
  const cam = page.getByRole('dialog', { name: 'Camera' });
  await cam.and(page.locator('[data-person="true"]')).waitFor({ timeout: 15_000 });
  return cam;
}

async function m5RepsThenFreeze(page, cam, n, frame = 0) {
  await page.evaluate(([n, f]) => window.__holdWhenReps(n, f), [n, frame]);
  await page.evaluate(() => window.__play());
  await cam.locator(`.rep-num[data-reps="${n}"]`).waitFor({ timeout: 45_000 });
}

async function m5FixLastSet(page, r, p, shotName, log) {
  const fix = page.locator('[data-lsc=panel]');
  await fix.locator('[data-lsc=fix]').click();
  const repsValue = fix.locator('[data-lsc=reps-value]');
  const partialsValue = fix.locator('[data-lsc=partials-value]');
  for (let i = 0; i < 40 && Number(await repsValue.textContent()) !== r; i++) {
    const n = Number(await repsValue.textContent());
    await fix.locator(n > r ? '[data-lsc=reps-minus]' : '[data-lsc=reps-plus]').click();
  }
  for (let i = 0; i < 40 && Number(await partialsValue.textContent()) !== p; i++) {
    const n = Number(await partialsValue.textContent());
    await fix.locator(n > p ? '[data-lsc=partials-minus]' : '[data-lsc=partials-plus]').click();
  }
  if (shotName) {
    await fix.scrollIntoViewIfNeeded();
    await shot(page, log, shotName, { sizes: await textSizes(page, 'main') });
  }
  await fix.locator('[data-lsc=save]').click();
}

async function m5CueStyle(cam) {
  const coach = cam.locator('.rep-coach[data-cue]');
  if (!(await coach.count())) return null;
  return coach.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { id: el.dataset.cue, text: el.textContent, font: parseFloat(cs.fontSize),
      color: cs.color, bg: cs.backgroundColor };
  });
}

async function m5EndWorkout(page) {
  await page.getByRole('button', { name: 'End workout' }).click();
  await page.getByRole('button', { name: 'Tap again to end' }).click();
  await page.getByRole('heading', { name: 'Workout done' }).waitFor();
}

async function m5FocusSizes(page) {
  return page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('[data-focus-summary] *')) {
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (!own) continue;
      out.push({ cls: el.className, text: el.textContent.trim().slice(0, 50),
        font: parseFloat(getComputedStyle(el).fontSize), color: getComputedStyle(el).color });
    }
    return out;
  });
}

async function m5(browser) {
  // A. Rushed curl (hands-free off): live cue, Rest Fix, set 2, Summary Focus + Coach T1, export.
  {
    const { ctx, page, log } = await newPhone(browser);
    const offsite = watchOffsite(page);
    await installM5Mocks(page, M5_RUSHED);
    await page.goto(BASE);
    await m5SeedHandsFreeOff(page);
    await m5GoToCurl(page);
    let cam = await m5OpenCam(page);
    await m5RepsThenFreeze(page, cam, 8);
    await cam.locator('.rep-coach[data-cue="rushedLowering"]').waitFor({ timeout: 10_000 });
    await page.waitForTimeout(300);
    await shot(page, log, 'm5-camera-cue', {
      cue: await m5CueStyle(cam),
      hf: await handsFreeSizes(page),
      sizes: await textSizes(page, '[role=dialog][aria-label="Camera"]'),
      said: await m5Said(page),
    });
    await cam.getByRole('button', { name: 'Set done' }).click();
    await cam.waitFor({ state: 'detached' });
    await page.locator('[data-rest-clock]').waitFor();
    await page.waitForTimeout(800);
    await m5FixLastSet(page, 8, 1, 'm5-rest-fix-score', log);
    await page.waitForTimeout(500);
    const afterFix = await m5SetRows(page);
    // Set 2: same clip.
    await page.getByRole('button', { name: 'Start set' }).click();
    cam = await m5OpenCam(page);
    await m5RepsThenFreeze(page, cam, 8);
    await cam.locator('.rep-coach[data-cue="rushedLowering"]').waitFor({ timeout: 10_000 });
    await cam.getByRole('button', { name: 'Set done' }).click();
    await cam.waitFor({ state: 'detached' });
    await m5EndWorkout(page);
    const focus = page.locator('[data-focus-summary]');
    await focus.waitFor();
    await focus.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(300);
    await shot(page, log, 'm5-summary-focus', {
      rows: await m5SetRows(page),
      afterFix,
      focusText: (await focus.innerText()).split('\n'),
      focusSizes: await m5FocusSizes(page),
      sizes: await textSizes(page, '[data-focus-summary]'),
    });
    const coachRow = page.locator('[data-coach-exercise="Dumbbell_Bicep_Curl"]');
    await coachRow.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(300);
    await shot(page, log, 'm5-coach-tempo', {
      rule: await coachRow.getAttribute('data-advice-rule'),
      text: await coachRow.innerText(),
      sizes: await textSizes(page, 'main'),
    });
    // Dev-log export (mocked share sheet).
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Settings' }).click();
    const panel = page.locator('[data-devlog=panel]');
    await panel.locator('[data-devlog=export-last]').click();
    await panel.locator('[data-devlog=status]', { hasText: 'Shared.' }).waitFor({ timeout: 15_000 });
    const text = await page.evaluate(async () => {
      const file = window.__shared.at(-1);
      if (!file) return '';
      const stream = file.name.endsWith('.gz')
        ? file.stream().pipeThrough(new DecompressionStream('gzip'))
        : file.stream();
      return new Response(stream).text();
    });
    mkdirSync('test-results/verify-m5', { recursive: true });
    writeFileSync(M5_DEVLOG, text);
    const ev = JSON.parse(text).sessions[0].events;
    results.push({
      m5Export: {
        file: M5_DEVLOG,
        focusCue: ev.filter((e) => e.type === 'focusCue').map((e) => e.data),
        focusScore: ev.filter((e) => e.type === 'focusScore').map((e) => e.data),
      },
      offsiteA: offsite,
      saidA: await m5Said(page),
      consoleA: log,
    });
    await ctx.close();
  }
  // B. M4 curl clip (hands-free off): stalled cue, out of frame, low fps, Summary "(not scored)".
  {
    const { ctx, page, log } = await newPhone(browser);
    const offsite = watchOffsite(page);
    await installM5Mocks(page, M5_CURL);
    await page.goto(BASE);
    await m5SeedHandsFreeOff(page);
    await m5GoToCurl(page);
    const cam = await m5OpenCam(page);
    await m5RepsThenFreeze(page, cam, 3);
    await cam.locator('.rep-coach[data-cue="stalled"]').waitFor({ timeout: 14_000 });
    await page.waitForTimeout(300);
    await shot(page, log, 'm5-camera-stalled', {
      cue: await m5CueStyle(cam),
      hf: await handsFreeSizes(page),
      sizes: await textSizes(page, '[role=dialog][aria-label="Camera"]'),
    });
    await page.waitForTimeout(6_500);
    await page.evaluate(() => (window.__hideWrists = true));
    await cam.locator('.rep-coach[data-cue="outOfFrame"]').waitFor({ timeout: 8_000 });
    await page.waitForTimeout(300);
    await shot(page, log, 'm5-camera-out-of-frame', { cue: await m5CueStyle(cam) });
    await page.evaluate(() => (window.__hideWrists = false));
    await page.waitForTimeout(6_500);
    await page.evaluate(() => (window.__slowMs = 90));
    await pollUntil(async () => (await m5Said(page)).includes('Move closer to the light.'), 14_000);
    await page.evaluate(() => (window.__slowMs = 0));
    await cam.getByRole('button', { name: 'Set done' }).click();
    await cam.waitFor({ state: 'detached' });
    await m5EndWorkout(page);
    const focus = page.locator('[data-focus-summary]');
    await focus.waitFor();
    await focus.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(300);
    await shot(page, log, 'm5-summary-not-scored', {
      rows: await m5SetRows(page),
      focusText: (await focus.innerText()).split('\n'),
      focusSizes: await m5FocusSizes(page),
    });
    results.push({ offsiteB: offsite, saidB: await m5Said(page), consoleB: log });
    await ctx.close();
  }
  // C. Settings → Coach voice.
  {
    const { ctx, page, log } = await newPhone(browser);
    await installM5Mocks(page, M5_CURL);
    await page.goto(BASE);
    await page.getByRole('button', { name: 'Settings' }).click();
    const cv = page.locator('[data-coach-voice]');
    await cv.waitFor();
    await cv.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(300);
    await shot(page, log, 'm5-settings-coach-voice', {
      sizes: await textSizes(page, '[data-coach-voice]'),
      text: (await cv.innerText()).split('\n'),
    });
    await cv.getByRole('button', { name: 'Drill sergeant' }).click();
    await page.waitForTimeout(300);
    await cv.evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await shot(page, log, 'm5-settings-coach-voice-drill', {
      sizes: await textSizes(page, '[data-coach-voice]'),
      text: (await cv.innerText()).split('\n'),
    });
    await ctx.close();
  }
}

// ------------------------------- M5c follow-up: breaks inside a set ("tap to continue", B10)

const M5C_HOLD_DEVLOG = 'test-results/verify-m5c-hold/m5c-hold-devlog.json';

/**
 * Like e2e/hands-free-break.spec.ts: a head-on push-up clip built from the core test kit, with
 * __sit (hips at 45°: the body-line gate fails, person in frame) and __noPerson hooks. Speech spy,
 * wake lock and a share-sheet capture for the dev-log export.
 */
async function installHoldMocks(page) {
  await page.addInitScript(() => {
    window.__said = [];
    window.__freezeAt = 0;
    window.__noPerson = false;
    window.__sit = false;
    window.__play = () => {
      window.__freezeAt = null;
    };
    window.__freezeWhenReps = (n) => {
      const check = () => {
        const el = document.querySelector('[role=dialog] .rep-num[data-reps]');
        if (el && Number(el.dataset.reps) >= n) {
          window.__freezeAt = 0;
          obs.disconnect();
        }
      };
      const obs = new MutationObserver(check);
      obs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-reps'] });
      check();
    };
    class FakeUtterance extends EventTarget {
      constructor(text) {
        super();
        this.text = text;
        this.lang = '';
        this.rate = 1;
        this.pitch = 1;
        this.volume = 1;
        this.voice = null;
      }
    }
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: FakeUtterance, configurable: true });
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak: (u) => {
          if (u.volume === 0) return;
          window.__said.push({ text: u.text, at: Date.now() });
          setTimeout(() => u.dispatchEvent(new Event('end')), 300);
        },
        cancel: () => window.__said.push({ text: '<cancel>', at: Date.now() }),
        resume: () => undefined,
        getVoices: () => [],
        addEventListener: () => undefined,
        speaking: false,
        pending: false,
      },
    });
    window.__shared = [];
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: (d) => Boolean(d?.files?.length) });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (d) => {
        window.__shared.push(...(d.files ?? []));
      },
    });
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: async () => ({ addEventListener: () => undefined, release: async () => undefined }) },
    });
  });
  await page.route(/\/src\/pose\/landmarker\.ts/, (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `
        import { curve, sample, withHip } from '/src/core/testkit/frames.ts';
        import { ruleFor } from '/src/core/exercises/index.ts';
        export async function createPoseTracker() {
          const rule = ruleFor('Pushups');
          const TOP = 165, BOTTOM = 110;
          const segs = [[600, TOP]];
          for (let i = 0; i < 6; i++) segs.push([700, BOTTOM], [200, BOTTOM], [700, TOP], [1500, TOP]);
          const frames = sample(rule, curve(TOP, segs));
          let base = null;
          const pose = (f, t) => ({ ...withHip(f, window.__sit ? 45 : 175), t });
          return {
            delegate: 'CPU',
            detect(_video, t) {
              if (window.__noPerson) { base = null; return null; }
              if (window.__freezeAt != null) { base = null; return pose(frames[window.__freezeAt], t); }
              base ??= t;
              const i = Math.floor((t - base) / 33.333) % frames.length;
              return pose(frames[i], t);
            },
            close() {},
          };
        }`,
    }),
  );
}

async function holdSizes(page) {
  return page.evaluate(() => {
    const px = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        text: (el.textContent ?? '').trim().slice(0, 40),
        font: parseFloat(cs.fontSize),
        h: Math.round(r.height),
        w: Math.round(r.width),
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        left: Math.round(r.left),
        right: Math.round(r.right),
        color: cs.color,
        bg: cs.backgroundColor,
      };
    };
    const panel = document.querySelector('[data-hold]');
    const card = panel?.querySelector('.hold-card');
    return {
      reason: panel?.getAttribute('data-reason'),
      lastSet: panel?.getAttribute('data-last-set'),
      panel: px(panel),
      card: px(card),
      title: px(panel?.querySelector('[data-hold-title]')),
      clock: px(panel?.querySelector('[data-hold-clock]')),
      label: px(panel?.querySelector('.hold-label')),
      buttons: [...(panel?.querySelectorAll('button') ?? [])].map(px),
      shownReps: document.querySelector('[role=dialog] .rep-num[data-reps]')?.getAttribute('data-reps'),
      bodyBg: getComputedStyle(document.body).backgroundColor,
    };
  });
}

async function holdOpenPushups(page) {
  await page.goto(BASE);
  await page.getByRole('button', { name: /Push A/ }).click();
  await page.getByRole('button', { name: 'Start workout' }).click();
  await openFromList(page, 'Pushups');
  await page.getByRole('button', { name: 'Camera', exact: true }).click();
  const cam = page.getByRole('dialog', { name: 'Camera' });
  await cam.and(page.locator('[data-person="true"]')).waitFor({ timeout: 15_000 });
  return cam;
}

async function holdRepsThenFreeze(page, cam, n) {
  await page.evaluate((k) => {
    window.__freezeWhenReps(k);
    window.__play();
  }, n);
  await cam.locator(`.rep-num[data-reps="${n}"]`).waitFor({ timeout: 25_000 });
}

const holdSaidFrom = (page, from) => page.evaluate((f) => window.__said.slice(f).map((s) => s.text), from);
const holdSaidLen = (page) => page.evaluate(() => window.__said.length);
async function holdWaitSaid(page, text, from, ms) {
  const ok = await pollUntil(async () => (await holdSaidFrom(page, from)).includes(text), ms);
  if (!ok) throw new Error(`not said within ${ms} ms: ${text}`);
}

async function m5cHold(browser) {
  // A. Push-ups set 1: 2 reps → sit down (body-line gate) → hold → screenshot → Continue → 2 more
  //    reps → still stop → one saved set of 4. End workout, dev-log export.
  {
    const { ctx, page, log } = await newPhone(browser);
    const offsite = watchOffsite(page);
    await installHoldMocks(page);
    const out = {};
    const cam = await holdOpenPushups(page);
    await holdRepsThenFreeze(page, cam, 2);
    let from = await holdSaidLen(page);
    await page.evaluate(() => (window.__sit = true));
    await holdWaitSaid(page, 'Set on hold. Tap to continue.', from, 10_000);
    await cam.locator('[data-hold]').waitFor();
    await page.waitForTimeout(7_000); // clock past 0:10
    await shot(page, log, 'm5c-hold', {
      hold: await holdSizes(page),
      sizes: await textSizes(page, '[data-hold]'),
      camSizes: await textSizes(page, '[role=dialog][aria-label="Camera"]'),
    });
    out.saidToHold = await holdSaidFrom(page, from);
    // Continue.
    await page.evaluate(() => (window.__sit = false));
    from = await holdSaidLen(page);
    await cam.locator('[data-hold]').getByRole('button', { name: 'Continue set' }).click();
    await cam.locator('[data-hold]').waitFor({ state: 'detached', timeout: 5_000 });
    out.repsAfterContinue = await cam.locator('.rep-num[data-reps]').getAttribute('data-reps');
    await holdRepsThenFreeze(page, cam, 4);
    await holdWaitSaid(page, 'Set done. 4 reps.', from, 15_000);
    await cam.and(page.locator('[data-cam-mode="rest"]')).waitFor({ timeout: 15_000 });
    out.saidAfterContinue = await holdSaidFrom(page, from);
    await page.waitForTimeout(800);
    await shot(page, log, 'm5c-hold-continued-rest', {
      sizes: await textSizes(page, '[role=dialog][aria-label="Camera"]'),
    });
    await cam.locator('[data-cam-rest="close"]').click();
    await page.getByRole('button', { name: 'End workout' }).click();
    await page.getByRole('button', { name: 'Tap again to end' }).click();
    await page.getByRole('heading', { name: 'Workout done' }).waitFor();
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Settings' }).click();
    const panel = page.locator('[data-devlog=panel]');
    await panel.locator('[data-devlog=export-last]').click();
    await panel.locator('[data-devlog=status]', { hasText: 'Shared.' }).waitFor({ timeout: 15_000 });
    const text = await page.evaluate(async () => {
      const file = window.__shared.at(-1);
      if (!file) return '';
      const stream = file.name.endsWith('.gz')
        ? file.stream().pipeThrough(new DecompressionStream('gzip'))
        : file.stream();
      return new Response(stream).text();
    });
    mkdirSync('test-results/verify-m5c-hold', { recursive: true });
    writeFileSync(M5C_HOLD_DEVLOG, text);
    const sessions = JSON.parse(text).sessions ?? [];
    const ev = sessions.flatMap((s) => s.events ?? []);
    out.export = {
      file: M5C_HOLD_DEVLOG,
      autoSet: ev.filter((e) => e.type === 'autoSet').map((e) => e.data),
      setDone: ev.filter((e) => /set/i.test(e.type) && e.type !== 'autoSet').map((e) => ({ type: e.type, data: e.data })),
    };
    out.offsite = offsite;
    out.console = log;
    results.push({ m5cHoldA: out });
    await ctx.close();
  }
  // B. Sets 1–2 via hold → Start next set; set 3 (the last): walk away → hold → Save set.
  {
    const { ctx, page, log } = await newPhone(browser);
    const offsite = watchOffsite(page);
    await installHoldMocks(page);
    const out = { sets: [] };
    const cam = await holdOpenPushups(page);
    for (const set of ['1/3', '2/3']) {
      await cam.locator(`[data-set="${set}"]`).waitFor();
      await page.evaluate(() => (window.__noPerson = false));
      await cam.and(page.locator('[data-person="true"]')).waitFor({ timeout: 10_000 });
      await holdRepsThenFreeze(page, cam, 2);
      const from = await holdSaidLen(page);
      await page.evaluate(() => (window.__noPerson = true));
      await holdWaitSaid(page, 'Set on hold. Tap to continue.', from, 10_000);
      await cam.locator('[data-hold]').getByRole('button', { name: 'Start next set' }).click();
      out.sets.push(set);
    }
    await cam.locator('[data-set="3/3"]').waitFor();
    await page.evaluate(() => (window.__noPerson = false));
    await cam.and(page.locator('[data-person="true"]')).waitFor({ timeout: 10_000 });
    await holdRepsThenFreeze(page, cam, 2);
    const from = await holdSaidLen(page);
    await page.evaluate(() => (window.__noPerson = true));
    await holdWaitSaid(page, 'Set on hold. Tap to continue.', from, 10_000);
    await cam.locator('[data-hold]').waitFor();
    await page.waitForTimeout(4_000);
    await shot(page, log, 'm5c-hold-last-set', {
      hold: await holdSizes(page),
      sizes: await textSizes(page, '[data-hold]'),
      camSizes: await textSizes(page, '[role=dialog][aria-label="Camera"]'),
    });
    await cam.locator('[data-hold]').getByRole('button', { name: 'Save set' }).click();
    await page.getByRole('dialog', { name: 'Camera' }).waitFor({ state: 'detached', timeout: 10_000 });
    out.said = await page.evaluate(() => window.__said.map((s) => s.text));
    out.offsite = offsite;
    out.console = log;
    results.push({ m5cHoldB: out });
    await ctx.close();
  }
}

// ---------------------------------------------------------------- M4e (visual redesign)

const M4E_ACCENTS = ['orange', 'volt', 'yellow'];

/** Picks the accent in Settings, waits for the localStorage copy, then returns to Today. */
async function m4eSetAccent(page, accent) {
  await page.locator('[data-tab="settings"]').click();
  await page.locator('main.settings').waitFor();
  await page.locator(`[data-accent-option="${accent}"]`).click();
  await pollUntil(async () => (await page.evaluate(() => localStorage.getItem('gc-accent'))) === accent, 5_000);
  await page.waitForTimeout(400); // IndexedDB write
}

async function m4eTheme(page) {
  return page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return {
      accentAttr: document.documentElement.getAttribute('data-accent'),
      cta: cs.getPropertyValue('--cta').trim(),
      success: cs.getPropertyValue('--success').trim(),
      mood: document.querySelector('.mood-energy') ? 'energy' : document.querySelector('.mood-track') ? 'track' : document.querySelector('.mood-pro') ? 'pro' : null,
      moods: [...document.querySelectorAll('.mood-energy,.mood-pro,.mood-track')].map((e) => e.className.match(/mood-\w+/)[0]),
    };
  });
}

async function m4eShot(page, log, screen, accent, root = 'body') {
  await page.waitForTimeout(500);
  await shot(page, log, `m4e-${screen}-${accent}`, {
    theme: await m4eTheme(page),
    sizes: await textSizes(page, root),
  });
  log.length = 0; // console per screen
}

async function m4eCloseDialog(page, name) {
  const d = page.getByRole('dialog', { name });
  await d.getByRole('button', { name: /^(Close|Cancel)$/ }).first().click();
  await d.waitFor({ state: 'detached' });
}

async function m4e(browser, only) {
  const accents = only ? [only] : M4E_ACCENTS;
  for (const accent of accents) {
    // A. Today (empty), Settings, preview, Exercise and its overlays, Pause.
    {
      const { ctx, page, log } = await newPhone(browser);
      const offsite = watchOffsite(page);
      await installSpeechSpy(page);
      await page.goto(BASE);
      await page.locator('.day-btn').first().waitFor();
      await m4eSetAccent(page, accent);
      await page.evaluate(() => window.scrollTo(0, 0));
      await m4eShot(page, log, 'settings', accent, 'main');
      await page.locator('[data-tab="today"]').click();
      await page.locator('.day-btn').first().waitFor();
      await m4eShot(page, log, 'today-empty', accent, 'main');
      await page.getByRole('button', { name: /Push A/ }).click();
      await page.getByRole('button', { name: 'Start workout' }).waitFor();
      await m4eShot(page, log, 'preview', accent, 'main');
      await page.getByRole('button', { name: 'Start workout' }).click();
      await page.getByRole('heading', { name: 'Dumbbell Bench Press' }).waitFor();
      await m4eShot(page, log, 'exercise', accent, 'main');
      // Body sheet
      await page.getByRole('button', { name: 'Show target muscles in 3D' }).first().click();
      await page.getByRole('dialog', { name: 'Target muscles' }).waitFor();
      await page.waitForTimeout(1500);
      await m4eShot(page, log, 'body-sheet', accent, '[role=dialog][aria-label="Target muscles"]');
      await m4eCloseDialog(page, 'Target muscles');
      // How-to
      await page.locator('[data-howto-open]').click();
      const how = page.locator('[data-howto=sheet]');
      await how.waitFor();
      await pollUntil(async () => (await how.locator('[data-howto=stage]').getAttribute('data-mode')) === '3d', 15_000);
      await page.waitForTimeout(1200);
      await m4eShot(page, log, 'howto', accent, '[data-howto=sheet]');
      await how.locator('[data-howto=close]').click();
      await how.waitFor({ state: 'detached' });
      // Notes
      await page.getByRole('button', { name: 'Notes and machine setting' }).click();
      await page.getByRole('dialog', { name: 'Notes' }).waitFor();
      await m4eShot(page, log, 'notes', accent, '[role=dialog][aria-label="Notes"]');
      await m4eCloseDialog(page, 'Notes');
      // Exercise list
      await page.getByRole('button', { name: 'Exercise list' }).click();
      await page.getByRole('dialog', { name: 'Exercise list' }).waitFor();
      await m4eShot(page, log, 'exercise-list', accent, '[role=dialog][aria-label="Exercise list"]');
      await m4eCloseDialog(page, 'Exercise list');
      // Pause
      await page.getByRole('button', { name: 'Pause', exact: true }).click();
      await page.getByRole('dialog', { name: 'Paused' }).waitFor();
      await m4eShot(page, log, 'pause', accent, '[role=dialog][aria-label="Paused"]');
      results.push({ m4eA: accent, offsite });
      await ctx.close();
    }
    // B. Fake clock: Rest, Rest +30 s, over rest; two sessions → Summary with "vs last"; Today tiles.
    {
      const { ctx, page, log } = await newPhone(browser);
      const offsite = watchOffsite(page);
      await installSpeechSpy(page);
      await page.clock.install({ time: new Date('2026-11-13T18:00:00Z') });
      await page.goto(BASE);
      await page.clock.pauseAt(new Date('2026-11-13T18:00:05Z'));
      await page.locator('.day-btn').first().waitFor();
      await m4eSetAccent(page, accent);
      await page.locator('[data-tab="today"]').click();
      const oneSession = async (sets) => {
        await page.getByRole('button', { name: /Push A/ }).click();
        await page.getByRole('button', { name: 'Start workout' }).click();
        await page.getByRole('heading', { name: 'Dumbbell Bench Press' }).waitFor();
        for (let i = 0; i < sets; i++) {
          await page.clock.runFor(30_000);
          await page.getByRole('button', { name: 'Set done' }).click();
          await page.locator('[data-rest-clock]').waitFor();
          if (i < sets - 1) {
            await page.clock.runFor(10_000);
            await page.getByRole('button', { name: 'Start set' }).click();
          }
        }
      };
      await oneSession(1);
      await page.clock.runFor(10_000);
      await page.getByRole('button', { name: 'Pause', exact: true }).click();
      const sheet = page.getByRole('dialog', { name: 'Paused' });
      await sheet.getByRole('button', { name: 'End workout' }).click();
      await sheet.getByRole('button', { name: 'Tap again to end' }).click();
      await page.getByRole('heading', { name: 'Workout done' }).waitFor();
      await page.getByRole('button', { name: 'Done' }).click();
      await page.clock.runFor(3600_000);
      // Session 2: two sets, shots of Rest along the way.
      await oneSession(2);
      await page.clock.runFor(5_000);
      await m4eShot(page, log, 'rest', accent, 'main');
      await page.getByRole('button', { name: '+30 s, add 30 seconds of rest', exact: true }).click();
      await m4eShot(page, log, 'rest-plus30', accent, 'main');
      await page.clock.runFor(160_000);
      await page.locator('[data-rest-timer][data-state="over"]').waitFor();
      await m4eShot(page, log, 'rest-over', accent, 'main');
      await page.getByRole('button', { name: 'Pause', exact: true }).click();
      await sheet.getByRole('button', { name: 'End workout' }).click();
      await sheet.getByRole('button', { name: 'Tap again to end' }).click();
      await page.getByRole('heading', { name: 'Workout done' }).waitFor();
      await m4eShot(page, log, 'summary', accent, 'main');
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await m4eShot(page, log, 'summary-bottom', accent, 'main');
      await page.getByRole('button', { name: 'Done' }).click();
      await page.locator('.day-btn').first().waitFor();
      await m4eShot(page, log, 'today', accent, 'main');
      results.push({ m4eB: accent, offsite });
      await ctx.close();
    }
    // C. Camera (hands-free curl fixture): set mode, pending Undo, rest mode.
    {
      const { ctx, page, log } = await newPhone(browser);
      const offsite = watchOffsite(page);
      await installHandsFreeMocks(page, HF_CURL);
      await page.goto(BASE);
      await page.locator('.day-btn').first().waitFor();
      await m4eSetAccent(page, accent);
      await page.locator('[data-tab="today"]').click();
      await page.getByRole('button', { name: /Pull A/ }).click();
      await page.getByRole('button', { name: 'Start workout' }).click();
      await openFromList(page, 'Dumbbell Bicep Curl');
      await page.getByRole('button', { name: 'Camera', exact: true }).click();
      const cam = page.getByRole('dialog', { name: 'Camera' });
      await cam.and(page.locator('[data-person="true"]')).waitFor({ timeout: 15_000 });
      await page.waitForTimeout(1000);
      await page.evaluate(() => window.__freezeWhenReps(2));
      await page.evaluate(() => window.__play());
      await cam.locator('.rep-num[data-reps="1"]').waitFor({ timeout: 20_000 });
      await m4eShot(page, log, 'camera-set', accent, '[role=dialog][aria-label="Camera"]');
      await cam.locator('[data-auto-stop="pending"]').waitFor({ timeout: 20_000 });
      await page.waitForTimeout(200);
      await shot(page, log, `m4e-camera-undo-${accent}`, { theme: await m4eTheme(page), hf: await handsFreeSizes(page) });
      log.length = 0;
      await cam.and(page.locator('[data-cam-mode="rest"]')).waitFor({ timeout: 10_000 });
      await m4eShot(page, log, 'camera-rest', accent, '[role=dialog][aria-label="Camera"]');
      results.push({ m4eC: accent, offsite });
      await ctx.close();
    }
    // D. Camera hold (push-ups, body-line gate).
    {
      const { ctx, page, log } = await newPhone(browser);
      const offsite = watchOffsite(page);
      await installHoldMocks(page);
      await page.goto(BASE);
      await page.locator('.day-btn').first().waitFor();
      await m4eSetAccent(page, accent);
      const cam = await holdOpenPushups(page);
      await holdRepsThenFreeze(page, cam, 2);
      const from = await holdSaidLen(page);
      await page.evaluate(() => (window.__sit = true));
      await holdWaitSaid(page, 'Set on hold. Tap to continue.', from, 10_000);
      await cam.locator('[data-hold]').waitFor();
      await page.waitForTimeout(1500);
      await shot(page, log, `m4e-camera-hold-${accent}`, { theme: await m4eTheme(page), hold: await holdSizes(page) });
      results.push({ m4eD: accent, offsite });
      await ctx.close();
    }
  }
}

// ------------------------------- M4f wave 1: learning rules (Hammer Curls etc.)

const M4F_HAMMER = '/fixtures/landmarks/hammer-curl/synthetic-01__reps-4__partials-0.json';
const M4F_TRICEPS = '/fixtures/landmarks/triceps-extension/synthetic-01__reps-4__partials-0.json';
const M4F_DEVLOG = 'test-results/verify-m4f/m4f-devlog-export.json';

async function m4fBadges(scope, sel) {
  return scope.locator(sel).evaluateAll((rows) =>
    rows.map((r) => ({
      name: (r.querySelector('.ex-name, h3, strong')?.textContent ?? r.textContent ?? '').trim().slice(0, 40),
      badges: [...r.querySelectorAll('[data-badge]')].map((b) => b.textContent.trim()),
    })),
  );
}

async function m4fLearningSizes(page) {
  return page.evaluate(() => {
    const px = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return { text: el.textContent.trim(), font: parseFloat(cs.fontSize), h: Math.round(r.height),
        w: Math.round(r.width), left: Math.round(r.left), right: Math.round(r.right),
        top: Math.round(r.top), color: cs.color, bg: cs.backgroundColor,
        aria: el.getAttribute('aria-label'), role: el.getAttribute('role') };
    };
    return {
      chip: px('[role=dialog] [data-learning]'),
      title: px('[role=dialog] .cam-top h2, [role=dialog] .cam-top .cam-title'),
      close: px('[role=dialog] .cam-close'),
      setupLearning: px('[role=dialog] .setup-learning'),
      setupLines: [...document.querySelectorAll('[role=dialog] .cam-setup .setup-line')].map((e) => e.textContent.trim()),
      lscLearning: px('[data-lsc=learning]'),
      badgeLearning: px('[data-badge="learning"]'),
      badgeCamera: px('[data-badge="camera"]'),
    };
  });
}

async function m4f(browser) {
  // A. Hands-free off. Pull A: preview, list sheet, Hammer header, curl camera (tuned) + Rest,
  //    Hammer camera (learning, fixture 4 reps) + Rest, Summary, dev-log export.
  {
    const { ctx, page, log } = await newPhone(browser);
    const offsite = watchOffsite(page);
    const out = {};
    await installM5Mocks(page, M4F_HAMMER);
    await page.goto(BASE);
    await m5SeedHandsFreeOff(page);
    await page.getByRole('button', { name: /Pull A/ }).click();
    await page.locator('.ex-row').first().waitFor();
    out.previewBadges = await m4fBadges(page, '.ex-row');
    await shot(page, log, 'm4f-badges-pull-a', { badges: out.previewBadges, sizes: await m4fLearningSizes(page) });
    await page.getByRole('button', { name: 'Start workout' }).click();
    await page.getByRole('heading', { name: 'One-Arm Dumbbell Row' }).waitFor();
    await page.getByRole('button', { name: 'Exercise list' }).click();
    const list = page.getByRole('dialog', { name: 'Exercise list' });
    await list.locator('.ex-row-btn').first().waitFor();
    out.listBadges = await m4fBadges(list, '.ex-row-btn');
    await page.waitForTimeout(400);
    await shot(page, log, 'm4f-list-pull-a', { badges: out.listBadges });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    if (await list.isVisible()) await list.getByRole('button', { name: /Close/ }).first().click().catch(() => {});

    // Tuned curl first (so the last set is the learning one for Summary).
    await openFromList(page, 'Dumbbell Bicep Curl');
    out.curlHeaderBadges = await page.locator('main [data-badge]').evaluateAll((b) => b.map((e) => e.textContent.trim()));
    await page.evaluate(() => (window.__noPerson = true));
    await page.getByRole('button', { name: 'Camera', exact: true }).click();
    let cam = page.getByRole('dialog', { name: 'Camera' });
    await cam.locator('.cam-setup').waitFor({ timeout: 15_000 });
    await page.waitForTimeout(800);
    out.curlCam = await m4fLearningSizes(page);
    await shot(page, log, 'm4f-camera-tuned-curl', { sizes: out.curlCam });
    await cam.getByRole('button', { name: 'Set done' }).click();
    await cam.waitFor({ state: 'detached' });
    await page.locator('[data-rest-clock]').waitFor();
    await page.locator('[data-lsc=panel]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    out.curlRest = await m4fLearningSizes(page);
    await shot(page, log, 'm4f-rest-tuned-curl', { sizes: out.curlRest });

    // Hammer Curls (learning): leave Rest via Start set, then pick it from the list.
    await page.getByRole('button', { name: 'Start set' }).click();
    await page.getByRole('heading', { name: 'Dumbbell Bicep Curl' }).waitFor();
    await openFromList(page, 'Hammer Curls');
    out.hammerHeaderBadges = await page.locator('main [data-badge]').evaluateAll((b) => b.map((e) => e.textContent.trim()));
    await page.waitForTimeout(400);
    await shot(page, log, 'm4f-exercise-hammer', { badges: out.hammerHeaderBadges, sizes: await textSizes(page, 'main') });
    await page.evaluate(() => { window.__noPerson = true; window.__freezeAt = 0; });
    await page.getByRole('button', { name: 'Camera', exact: true }).click();
    cam = page.getByRole('dialog', { name: 'Camera' });
    await cam.locator('.cam-setup').waitFor({ timeout: 15_000 });
    await page.waitForTimeout(800);
    out.hammerCam = await m4fLearningSizes(page);
    await shot(page, log, 'm4f-camera-learning-hammer', { sizes: out.hammerCam,
      text: await textSizes(page, '[role=dialog][aria-label="Camera"]') });
    // Person in → play the 4-rep fixture.
    await page.evaluate(() => (window.__noPerson = false));
    await cam.and(page.locator('[data-person="true"]')).waitFor({ timeout: 15_000 });
    await page.waitForTimeout(1000);
    const t0 = Date.now();
    await page.evaluate(() => window.__holdWhenReps(4, 0));
    await page.evaluate(() => window.__play());
    await cam.locator('.rep-num[data-reps="4"]').waitFor({ timeout: 45_000 }).catch(() => {});
    await page.waitForTimeout(2500);
    out.hammerCount = await cameraGeometry(page);
    out.hammerCount.ms = Date.now() - t0;
    out.hammerCount.gauge = await cam.locator('[data-gauge], .rep-gauge, .gauge').count();
    out.hammerCount.chipStill = await cam.locator('[data-learning]').count();
    await shot(page, log, 'm4f-camera-hammer-counted', { count: out.hammerCount });
    await cam.getByRole('button', { name: 'Set done' }).click();
    await cam.waitFor({ state: 'detached' });
    await page.locator('[data-rest-clock]').waitFor();
    await page.locator('[data-lsc=panel]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(600);
    out.hammerRest = await m4fLearningSizes(page);
    out.hammerRestPanel = await page.locator('[data-lsc=panel]').innerText();
    await shot(page, log, 'm4f-rest-learning-fix', { sizes: out.hammerRest, panel: out.hammerRestPanel,
      text: await textSizes(page, 'main') });
    out.rowsAfterHammer = await m5SetRows(page);

    await page.getByRole('button', { name: 'Pause' }).click();
    const paused = page.getByRole('dialog', { name: 'Paused' });
    await paused.getByRole('button', { name: 'End workout' }).click();
    await paused.getByRole('button', { name: 'Tap again to end' }).click();
    await page.getByRole('heading', { name: 'Workout done' }).waitFor();
    const lsc = page.locator('[data-lsc=learning]');
    out.summaryHasLearning = await lsc.count();
    if (out.summaryHasLearning) await lsc.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(400);
    await shot(page, log, 'm4f-summary-learning-fix', { sizes: await m4fLearningSizes(page) });

    // Dev-log export (mocked share sheet).
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Settings' }).click();
    const panel = page.locator('[data-devlog=panel]');
    await panel.locator('[data-devlog=export-last]').click();
    await panel.locator('[data-devlog=status]', { hasText: 'Shared.' }).waitFor({ timeout: 15_000 });
    const text = await page.evaluate(async () => {
      const file = window.__shared.at(-1);
      if (!file) return '';
      const stream = file.name.endsWith('.gz')
        ? file.stream().pipeThrough(new DecompressionStream('gzip'))
        : file.stream();
      return new Response(stream).text();
    });
    mkdirSync('test-results/verify-m4f', { recursive: true });
    writeFileSync(M4F_DEVLOG, text);
    const sets = JSON.parse(text).sessions[0].sets ?? [];
    out.exportSets = sets.map((s) => ({ exerciseId: s.exerciseId, camera: s.camera ? { ruleStatus: s.camera.ruleStatus, frames: (s.camera.frames ?? []).length } : null, logged: s.logged, counted: s.counted }));
    out.said = await m5Said(page);
    out.offsite = offsite;
    out.console = log;
    results.push({ m4fA: out });
    await ctx.close();
  }
  // B. Push A triceps extension (learning): setup card with placement + learning line.
  {
    const { ctx, page, log } = await newPhone(browser);
    const offsite = watchOffsite(page);
    await installM5Mocks(page, M4F_TRICEPS);
    await page.goto(BASE);
    await m5SeedHandsFreeOff(page);
    await page.getByRole('button', { name: /Push A/ }).click();
    await page.getByRole('button', { name: 'Start workout' }).click();
    await openFromList(page, 'Standing Dumbbell Triceps Extension');
    await page.evaluate(() => (window.__noPerson = true));
    await page.getByRole('button', { name: 'Camera', exact: true }).click();
    const cam = page.getByRole('dialog', { name: 'Camera' });
    await cam.locator('.cam-setup').waitFor({ timeout: 15_000 });
    await page.waitForTimeout(800);
    const setupBox = await cam.locator('.cam-setup').evaluate((el) => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const got = [...el.querySelectorAll('button')].map((b) => {
        const br = b.getBoundingClientRect();
        return { text: b.textContent.trim(), top: Math.round(br.top), bottom: Math.round(br.bottom) };
      });
      const line = el.querySelector('.setup-learning')?.getBoundingClientRect();
      return { overflowY: cs.overflowY, maxHeight: cs.maxHeight, clientH: el.clientHeight, scrollH: el.scrollHeight,
        top: Math.round(r.top), bottom: Math.round(r.bottom), buttons: got,
        learningLine: line ? { top: Math.round(line.top), bottom: Math.round(line.bottom) } : null };
    });
    await shot(page, log, 'm4f-camera-setup-triceps', { setupBox, sizes: await m4fLearningSizes(page),
      text: await textSizes(page, '[role=dialog][aria-label="Camera"]') });
    results.push({ m4fB: { offsite, said: await m5Said(page), console: log } });
    await ctx.close();
  }
  // C. Hands-free on (default): Hammer Curls → auto stop → camera rest mode with the learning line.
  {
    const { ctx, page, log } = await newPhone(browser);
    const offsite = watchOffsite(page);
    await installHandsFreeMocks(page, M4F_HAMMER);
    await page.goto(BASE);
    await page.getByRole('button', { name: /Pull A/ }).click();
    await page.getByRole('button', { name: 'Start workout' }).click();
    await page.getByRole('heading', { name: 'One-Arm Dumbbell Row' }).waitFor();
    await page.getByRole('button', { name: 'Exercise list' }).click();
    await page.getByRole('dialog', { name: 'Exercise list' }).locator('.ex-row-btn', { hasText: 'Hammer Curls' }).click();
    const ss = page.getByRole('button', { name: 'Start set' });
    if (await ss.isVisible().catch(() => false)) await ss.click();
    await page.getByRole('heading', { name: 'Hammer Curls' }).waitFor().catch(async () => {
      await page.screenshot({ path: 'test-results/verify-m4f/c-fail.png' });
      throw new Error('C: no Hammer heading; body=' + (await page.locator('main').innerText()).slice(0, 300));
    });
    await page.getByRole('button', { name: 'Camera', exact: true }).click();
    const cam = page.getByRole('dialog', { name: 'Camera' });
    await cam.and(page.locator('[data-person="true"]')).waitFor({ timeout: 15_000 });
    await page.waitForTimeout(1500);
    await page.evaluate(() => window.__freezeWhenReps(4));
    await page.evaluate(() => window.__play());
    let mode;
    try {
      await cam.and(page.locator('[data-cam-mode="rest"]')).waitFor({ timeout: 40_000 });
      mode = 'rest';
    } catch { mode = await cam.getAttribute('data-cam-mode'); }
    await page.waitForTimeout(1500);
    const lscIn = cam.locator('[data-lsc=learning]');
    if (await lscIn.count()) await lscIn.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await shot(page, log, 'm4f-handsfree-rest-learning', { mode, sizes: await m4fLearningSizes(page),
      hf: await handsFreeSizes(page), learningInCam: await lscIn.count(),
      repsData: await page.evaluate(() => [...document.querySelectorAll('[data-lsc=panel]')].map((e) => e.getAttribute('data-reps'))) });
    results.push({ m4fC: { offsite, said: await page.evaluate(() => window.__said.map((s) => s.text)), console: log } });
    await ctx.close();
  }
}

// M4f re-verify: the camera set-up card at 390×844 and 375×667 for two learning rules and the
// tuned curl. Whole card in view, "Got it" ≥ 56px and in view, rep number never covered.
async function m4fSetup(browser) {
  const cases = [
    ['Push A', 'Standing Dumbbell Triceps Extension', 'triceps', M4F_TRICEPS],
    ['Pull A', 'Hammer Curls', 'hammer', M4F_HAMMER],
    ['Pull A', 'Dumbbell Bicep Curl', 'tuned-curl', M4F_HAMMER],
  ];
  for (const [w, h] of [[390, 844], [375, 667]]) {
    for (const [day, name, slug, fixture] of cases) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2,
        isMobile: true, hasTouch: true, ignoreHTTPSErrors: true, permissions: ['camera'] });
      const page = await ctx.newPage();
      const log = [];
      page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') log.push(`${m.type()}: ${m.text()}`); });
      page.on('pageerror', (e) => log.push(`pageerror: ${e.message}`));
      const offsite = watchOffsite(page);
      await installM5Mocks(page, fixture);
      await page.goto(BASE);
      await m5SeedHandsFreeOff(page);
      await page.getByRole('button', { name: new RegExp(day) }).click();
      await page.getByRole('button', { name: 'Start workout' }).click();
      await openFromList(page, name);
      await page.evaluate(() => (window.__noPerson = true));
      await page.getByRole('button', { name: 'Camera', exact: true }).click();
      const cam = page.getByRole('dialog', { name: 'Camera' });
      await cam.locator('.cam-setup').waitFor({ timeout: 15_000 });
      await page.waitForTimeout(1200);
      const m = await page.evaluate(() => {
        const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect();
          return { top: Math.round(b.top), bottom: Math.round(b.bottom), h: Math.round(b.height), w: Math.round(b.width) }; };
        const card = document.querySelector('.cam-setup');
        const got = [...(card?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Got it');
        const num = document.querySelector('[role=dialog] .rep-num') ?? document.querySelector('[role=dialog] .rep-count');
        const cs = card ? getComputedStyle(card) : null;
        return { vh: innerHeight, scrollWidth: document.documentElement.scrollWidth,
          card: r(card), cardScrollH: card?.scrollHeight, cardClientH: card?.clientHeight, overflowY: cs?.overflowY,
          got: r(got), repCount: r(document.querySelector('[role=dialog] .rep-count')), repNum: r(num),
          repNumFont: num ? parseFloat(getComputedStyle(num).fontSize) : null,
          stage: r(document.querySelector('.cam-stage')),
          learningLine: r(document.querySelector('.cam-setup .setup-learning')),
          learningText: document.querySelector('.cam-setup .setup-learning')?.textContent?.trim() ?? null,
          chip: document.querySelector('[role=dialog] [data-learning]')?.getAttribute('aria-label') ?? null,
          placement: [...document.querySelectorAll('.cam-setup .setup-line')].map((e) => e.textContent.trim()) };
      });
      const fileName = w === 390 && slug === 'triceps' ? 'm4f-camera-setup-triceps'
        : w === 390 && slug === 'hammer' ? 'm4f-camera-learning-hammer'
        : `m4f-camera-setup-${slug}-${w}x${h}`;
      const ok = m.card && m.got && m.repCount && m.card.top >= 0 && m.card.bottom <= m.vh
        && m.got.h >= 56 && m.got.top >= m.card.top && m.got.bottom <= m.card.bottom && m.got.bottom <= m.vh
        && m.card.top >= m.repCount.bottom && m.scrollWidth === w
        && (!m.learningLine || m.learningLine.bottom <= m.card.bottom);
      await shot(page, log, fileName, { setupCheck: true });
      // Click Got it, card should hide.
      await cam.locator('.cam-setup').getByRole('button', { name: 'Got it' }).click();
      const hidden = await cam.locator('.cam-setup').isHidden();
      // Re-shoot before the click is not possible; take the shot of the card first via reopen is costly,
      // so take a shot before clicking:
      results.push({ viewport: `${w}x${h}`, name, ok, hiddenAfterGotIt: hidden, m, offsite, console: log });
      await ctx.close();
      void fileName;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// M7 Fuel (task 25): click-through at 390x844 with a mocked clock. Open Food Facts is routed to a
// made-up product / a 404; no real request leaves the machine.
const M7_OFF = 'https://world.openfoodfacts.org';
const m7At = (day, hour, min = 0) => new Date(2026, 10, day, hour, min).getTime();

async function m7Phone(browser, time, { noDetector = false } = {}) {
  const p = await newPhone(browser);
  await p.page.addInitScript((nd) => {
    window.__spoken = [];
    const fake = { speak: (u) => window.__spoken.push(u.text), cancel() {}, pause() {}, resume() {},
      getVoices: () => [], addEventListener() {}, speaking: false, pending: false, paused: false };
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: fake });
    if (nd) Object.defineProperty(window, 'BarcodeDetector', { value: undefined, configurable: true });
  }, noDetector);
  p.offsite = watchOffsite(p.page);
  p.off = [];
  await p.ctx.route(`${M7_OFF}/**`, async (route) => {
    const url = route.request().url();
    p.off.push(url);
    const cors = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
    if (!url.includes('4006381333931')) return route.fulfill({ status: 404, headers: cors, body: '{"status":0}' });
    return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ code: '4006381333931', status: 1,
      product: { product_name: 'Made-up oat drink', brands: 'Test brand',
        nutriments: { 'energy-kcal_100g': 46, proteins_100g: 1.1, carbohydrates_100g: 6.6, fat_100g: 1.5 } } }) });
  });
  await p.page.clock.install({ time });
  await p.page.goto(BASE);
  await p.page.locator('[data-screen="today"]').waitFor();
  return p;
}

/** Gym-rule measures on the visible screen: big numbers, smallest body text, smallest button. */
async function m7Sizes(page) {
  return page.evaluate(() => {
    const vis = (e) => e.getClientRects().length > 0;
    const lefts = [...document.querySelectorAll('[data-left]')].filter(vis)
      .map((e) => parseFloat(getComputedStyle(e).fontSize));
    const btns = [...document.querySelectorAll('button, [role=switch], a[href]')].filter(vis)
      .filter((e) => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; })
      .map((e) => [e.textContent.trim().slice(0, 30) || e.getAttribute('aria-label'), Math.round(e.getBoundingClientRect().height)]);
    const small = btns.filter(([, h]) => h < 56);
    const texts = [...document.querySelectorAll('p, li, label, span, h1, h2, h3, button, input')].filter(vis)
      .filter((e) => e.textContent.trim() || e.tagName === 'INPUT')
      .filter((e) => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; })
      .map((e) => [e.textContent.trim().slice(0, 30), parseFloat(getComputedStyle(e).fontSize)]);
    const minText = texts.reduce((m, t) => (t[1] < m[1] ? t : m), ['', 999]);
    const under20 = texts.filter(([, s]) => s < 20).slice(0, 8);
    return { bigNumberPx: lefts, buttonsUnder56: small, minText, under20 };
  });
}

async function m7Shot(p, name, extra = {}) {
  await p.page.waitForTimeout(250);
  await shot(p.page, p.log, `m7-verify-${name}`, { sizes: await m7Sizes(p.page), ...extra });
}

async function m7SetUp(page, weight = '70.0') {
  await page.locator('main[data-screen="fuel"] [data-setup]').click();
  const setup = page.locator('main[data-screen="fuel-setup"]');
  await setup.waitFor();
  await setup.locator('[data-field="sex"] [data-choice="male"]').click();
  await setup.locator('[data-field="activity"] [data-choice="moderate"]').click();
  const w = setup.locator('[data-field="weight"] .nf-value');
  await w.fill(weight);
  await w.dispatchEvent('change');
  return setup;
}

async function m7GoFuel(page) {
  const fuel = page.locator('main[data-screen="fuel"]');
  if (await fuel.isVisible()) await page.locator('[data-tab="today"]').click();
  await page.locator('[data-tab="fuel"]').click();
  await fuel.waitFor();
}

async function m7(browser) {
  // A: setup → favorite, recipe, Thai Large, quick estimate → rings → Full → coach → barcode.
  const p = await m7Phone(browser, m7At(11, 12), { noDetector: true });
  const { page } = p;
  const sheet = page.locator('[data-log-sheet]');
  const steps = {};
  await m7GoFuel(page);
  await m7Shot(p, 'fuel-empty');
  const setup = await m7SetUp(page);
  await m7Shot(p, 'setup');
  await setup.locator('[data-setup-save]').click();
  await page.locator('main[data-screen="fuel"] [data-ring="kcal"]').waitFor();
  await m7Shot(p, 'fuel-start');

  await page.locator('[data-log-open]').click();
  await sheet.waitFor();
  await m7Shot(p, 'log-favorites');
  const shake = sheet.locator('[data-log-item]', { hasText: 'Protein shake' });
  await shake.click();
  await sheet.locator('[data-edit-item]').click();
  const ed = page.locator('[data-my-food-editor]');
  await ed.waitFor();
  await ed.locator('#food-kcal').fill('130');
  await ed.locator('#food-protein').fill('25');
  await m7Shot(p, 'shake-label');
  await ed.locator('[data-food-save]').click();
  await shake.click();
  steps.shakePreview = await sheet.locator('[data-preview]').textContent();
  await sheet.locator('[data-log-confirm]').click();
  await sheet.waitFor({ state: 'detached' });

  await page.locator('[data-log-open]').click();
  await sheet.locator('[data-log-section="recipes"]').click();
  await sheet.locator('[data-new-recipe]').click();
  const rx = page.locator('[data-recipe-editor]');
  await rx.locator('#recipe-name').fill('Chicken rice bowl');
  for (const q of ['chicken breast', 'rice']) {
    await rx.locator('#recipe-search').fill(q);
    const first = rx.locator('[data-search-results] [data-log-item]').first();
    await first.waitFor({ timeout: 15_000 });
    await first.click();
  }
  await rx.locator('[data-stepper="servings"] [data-step="up"]').click();
  await m7Shot(p, 'recipe-editor');
  await rx.locator('[data-recipe-save]').click();
  await sheet.locator('[data-log-item^="recipe:"]', { hasText: 'Chicken rice bowl' }).click();
  steps.recipePreview = await sheet.locator('[data-preview]').textContent();
  await sheet.locator('[data-log-confirm]').click();
  await sheet.waitFor({ state: 'detached' });

  await page.locator('[data-log-open]').click();
  await sheet.locator('[data-log-section="thai"]').click();
  await m7Shot(p, 'log-thai');
  await sheet.locator('[data-log-item="thai:thai:pad-kra-pao-moo-rice-egg"]').click();
  await sheet.locator('[data-portion="Large"]').click();
  steps.thaiLarge = await sheet.locator('[data-preview]').textContent();
  await m7Shot(p, 'thai-large');
  await sheet.locator('[data-log-confirm]').click();
  await sheet.waitFor({ state: 'detached' });

  await page.locator('[data-log-open]').click();
  await sheet.locator('[data-log-section="quick"]').click();
  await sheet.locator('#quick-name').fill('Noodle shop near work');
  await sheet.locator('#quick-kcal').fill('650');
  await sheet.locator('#quick-protein').fill('30');
  await m7Shot(p, 'quick-estimate');
  await sheet.locator('[data-quick-log]').click();
  await sheet.waitFor({ state: 'detached' });
  await page.waitForTimeout(5500); // let the Logged toast go
  await m7Shot(p, 'fuel-quick-rings');
  await page.locator('main[data-screen="fuel"] [data-entry]').first().scrollIntoViewIfNeeded();
  await m7Shot(p, 'fuel-entries');
  steps.quickRings = await page.locator('main[data-screen="fuel"] [data-ring]').allTextContents();
  steps.entryCountQuick = await page.locator('main[data-screen="fuel"] [data-entry]').count();

  await page.locator('[data-tab="settings"]').click();
  const nut = page.locator('[data-nutrition]');
  await nut.scrollIntoViewIfNeeded();
  await nut.locator('[data-mode="full"]').click();
  await page.waitForTimeout(200);
  await nut.scrollIntoViewIfNeeded();
  await m7Shot(p, 'settings-nutrition-full');
  await m7GoFuel(page);
  await m7Shot(p, 'fuel-full-rings');
  steps.fullRings = await page.locator('main[data-screen="fuel"] [data-ring]').allTextContents();
  steps.entryCountFull = await page.locator('main[data-screen="fuel"] [data-entry]').count();

  await page.locator('[data-tab="today"]').click();
  await page.locator('[data-coach-open]').click();
  const coach = page.getByRole('dialog', { name: 'Coach' });
  await coach.locator('[data-coach-chip="food"]').click();
  await coach.locator('[data-food-card]').waitFor();
  await m7Shot(p, 'coach-food');
  steps.coachRow0 = (await coach.locator('[data-food-row="0"]').textContent())?.trim();
  await coach.locator('[data-food-log="0"]').click();
  await coach.locator('[data-food-logged="0"]').waitFor();
  await m7Shot(p, 'coach-food-logged');
  await coach.getByRole('button', { name: 'Close' }).click();
  await m7GoFuel(page);
  steps.entryCountAfterCoach = await page.locator('main[data-screen="fuel"] [data-entry]').count();

  // Barcode: off by default → explainer → on → typed digits (found, then not found → Add).
  await page.locator('[data-tab="settings"]').click();
  const sw = page.locator('[data-setting="barcode-lookup"]');
  await sw.scrollIntoViewIfNeeded();
  steps.barcodeDefault = await sw.getAttribute('aria-checked');
  steps.offRequestsWhileOff = p.off.length;
  await sw.click();
  await page.locator('[data-barcode-confirm]').waitFor();
  await m7Shot(p, 'barcode-explainer');
  await page.locator('[data-barcode-on]').click();
  await page.locator('[data-tab="fuel"]').click();
  await page.locator('[data-log-open]').click();
  await sheet.locator('[data-log-section="search"]').click();
  await sheet.locator('[data-scan-open]').click();
  const scan = page.locator('[data-scan-sheet]');
  await scan.waitFor();
  await page.waitForTimeout(2500);
  steps.scanCamera = await scan.locator('[data-scan-camera]').getAttribute('data-scan-camera');
  await m7Shot(p, 'scan-sheet');
  await scan.locator('#scan-digits').fill('4006381333931');
  await scan.locator('[data-scan-lookup]').click();
  await sheet.locator('[data-log-detail="food:off:4006381333931"]').waitFor();
  await m7Shot(p, 'scan-found');
  await sheet.locator('[data-close]').click().catch(() => {});
  await page.keyboard.press('Escape').catch(() => {});
  await sheet.waitFor({ state: 'detached' }).catch(() => {});
  await page.locator('[data-log-open]').click();
  await sheet.locator('[data-log-section="myFoods"]').click();
  await sheet.locator('[data-scan-open]').click();
  await scan.waitFor();
  await scan.locator('#scan-digits').fill('5901234123457');
  await scan.locator('[data-scan-lookup]').click();
  await scan.locator('[data-scan-result="missing"]').waitFor();
  await m7Shot(p, 'scan-missing');
  await scan.locator('[data-scan-add="5901234123457"]').click();
  const ed2 = page.locator('[data-my-food-editor]');
  await ed2.waitFor();
  await ed2.locator('#food-name').fill('Made-up crackers');
  await ed2.locator('[data-basis="per100g"]').click();
  await ed2.locator('#food-kcal').fill('420');
  await ed2.locator('#food-protein').fill('9');
  await m7Shot(p, 'scan-add-myfood');
  await ed2.locator('[data-food-save]').click();
  await sheet.locator('[data-log-detail]').waitFor();
  await sheet.locator('[data-log-back]').click();
  await sheet.locator('[data-section-panel="myFoods"]').waitFor();
  await m7Shot(p, 'myfoods-after-add');
  steps.myFoods = await sheet.locator('[data-section-panel="myFoods"] [data-log-item]').allTextContents();
  steps.offRequests = p.off;
  steps.spoken = await page.evaluate(() => window.__spoken);
  results.push({ flow: 'A', steps, offsite: p.offsite, console: p.log });
  await p.ctx.close();

  // B: two fake weeks of weigh-ins → weekly card → Accept → new target.
  const q = await m7Phone(browser, m7At(2, 7));
  const pg = q.page;
  const stepsB = {};
  await m7GoFuel(pg);
  const s2 = await m7SetUp(pg, '70.0');
  await s2.locator('[data-setup-save]').click();
  await pg.locator('main[data-screen="fuel"] [data-ring="kcal"]').waitFor();
  const wi = pg.locator('main[data-screen="weigh-in"]');
  const weigh = async (day, kg) => {
    await pg.clock.setSystemTime(m7At(day, 7));
    if (await wi.isVisible()) await wi.getByRole('button', { name: 'Back' }).click();
    await m7GoFuel(pg);
    await pg.locator('main[data-screen="fuel"] [data-weigh-in]').click();
    await wi.waitFor();
    const f = wi.locator('[data-field="weigh-in"] .nf-value');
    await f.fill(kg);
    await f.dispatchEvent('change');
    await wi.locator('[data-weigh-save]').click();
    await wi.locator('[data-weigh-today="saved"]').waitFor();
  };
  for (const d of [3, 4, 5]) await weigh(d, '70.0');
  for (const d of [9, 10, 11, 12]) await weigh(d, '70.1');
  await wi.getByRole('button', { name: 'Back' }).click();
  await pg.clock.setSystemTime(m7At(16, 7));
  await m7GoFuel(pg);
  stepsB.before = await pg.locator('[data-ring="kcal"]').textContent();
  await pg.locator('main[data-screen="fuel"] [data-weigh-in]').click();
  await wi.waitFor();
  const card = wi.locator('[data-weekly-card]');
  await card.waitFor();
  stepsB.cardKind = await card.getAttribute('data-kind');
  stepsB.cardTitle = await card.locator('#wi-card-title').textContent();
  await m7Shot(q, 'weigh-in-top');
  await card.scrollIntoViewIfNeeded();
  await m7Shot(q, 'weekly-card');
  await card.locator('[data-weekly-accept]').click();
  await card.waitFor({ state: 'detached' });
  await pg.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await m7Shot(q, 'weigh-in-history');
  await wi.getByRole('button', { name: 'Back' }).click();
  await pg.waitForTimeout(300);
  stepsB.after = await pg.locator('[data-ring="kcal"]').textContent();
  await m7Shot(q, 'fuel-after-accept');
  results.push({ flow: 'B', steps: stepsB, offsite: q.offsite, console: q.log });
  await q.ctx.close();
}

// ---- M10e + M9 backup verify (2026-11-15) ----
async function m10eSeed(page, sessions) {
  for (let i = 0; i < 50; i++) {
    const ok = await page.evaluate((sessions) => new Promise((resolve) => {
      void indexedDB.databases().then((dbs) => {
        if (!dbs.some((d) => d.name === 'gym-clean')) return resolve(false);
        const open = indexedDB.open('gym-clean');
        open.onerror = () => resolve(false);
        open.onsuccess = () => {
          const d = open.result;
          if (!d.objectStoreNames.contains('sessions')) { d.close(); return resolve(false); }
          const tx = d.transaction(['sessions'], 'readwrite');
          for (const s of sessions)
            tx.objectStore('sessions').put({ ...s, setsDone: 0, totalVolumeKg: 0, restOverruns: 0 });
          tx.oncomplete = () => { d.close(); resolve(true); };
          tx.onerror = () => resolve(false);
        };
      });
    }), sessions);
    if (ok) break;
    await page.waitForTimeout(200);
  }
  await page.reload();
}

async function m10eShot(p, name, extra = {}) {
  await p.page.waitForTimeout(300);
  await shot(p.page, p.log, `m10e-verify-${name}`, { sizes: await m7Sizes(p.page), ...extra });
}

async function m10e(browser) {
  const p = await m7Phone(browser, m7At(13, 18));
  const { page } = p;
  const steps = {};
  const days = ['push-a', 'pull-a', 'legs-a', 'push-b', 'pull-b'];
  await m10eSeed(page, days.map((dayId, i) => ({ sessionId: `s-${dayId}`, dayId,
    startedAt: m7At(8 + i, 18), endedAt: m7At(8 + i, 18) + 50 * 60_000 })));
  await page.locator('[data-hero="legs-b"]').waitFor();
  const prompt = page.locator('[data-gym-prompt="Leg_Press"]');
  await prompt.waitFor();
  steps.promptText = (await prompt.textContent())?.trim();
  await m10eShot(p, 'prompt-today');
  const preview = page.locator('[data-screen="preview"]');
  await page.locator('[data-hero="legs-b"] [data-start]').click();
  await preview.locator('li.ex-row').first().waitFor();
  steps.previewHasLegPressBeforeTap = await preview.locator('[data-ex="Leg_Press"]').count();
  await m10eShot(p, 'prompt-preview');
  await preview.getByRole('button', { name: '‹ Back' }).click();
  await prompt.locator('[data-gym-swap]').click();
  const coach = page.getByRole('dialog', { name: 'Coach' });
  const card = coach.locator('[data-proposal]');
  await card.waitFor();
  steps.proposal = (await card.textContent())?.replace(/\s+/g, ' ').trim();
  steps.coachChips = await coach.locator('button').allTextContents();
  await m10eShot(p, 'proposal');
  await card.getByRole('button', { name: 'Apply' }).click();
  await page.locator('[data-undo-toast]').waitFor();
  steps.promptAfterApply = await prompt.count();
  await m10eShot(p, 'applied-today');
  await page.locator('[data-hero="legs-b"] [data-start]').click();
  const smith = preview.locator('[data-ex="Smith_Machine_Squat"]');
  await smith.waitFor();
  steps.smithInfoBadge = await smith.locator('[data-badge="info"]').count();
  steps.legPressAfterApply = await preview.locator('[data-ex="Leg_Press"]').count();
  await m10eShot(p, 'applied-preview');
  // Reload keeps the swap.
  await page.reload();
  await page.locator('[data-hero="legs-b"]').waitFor();
  await page.waitForTimeout(500);
  steps.promptAfterApplyReload = await prompt.count();
  await page.locator('[data-hero="legs-b"] [data-start]').click();
  await smith.waitFor();
  steps.smithAfterReload = await smith.count();
  steps.smithInfoAfterReload = await smith.locator('[data-badge="info"]').count();
  steps.legPressAfterReload = await preview.locator('[data-ex="Leg_Press"]').count();
  await m10eShot(p, 'applied-preview-reloaded');
  await preview.getByRole('button', { name: '‹ Back' }).click();
  await page.locator('[data-tab="settings"]').click();
  await page.locator('[data-plan-changes-open]').click();
  const changes = page.locator('[data-screen="plan-changes"]');
  await changes.locator('li.plan-change').first().waitFor();
  await m10eShot(p, 'plan-changes');
  await changes.locator('[data-undo-change]').first().click();
  await changes.locator('li.plan-change[data-undone]').first().waitFor();
  await m10eShot(p, 'plan-changes-undone');
  await changes.getByRole('button', { name: '‹ Back' }).click();
  await page.locator('[data-tab="today"]').click();
  await prompt.waitFor();
  steps.promptBackAfterUndo = await prompt.count();
  await page.locator('[data-hero="legs-b"] [data-start]').click();
  await preview.locator('li.ex-row').first().waitFor();
  steps.legPressAfterUndo = await preview.locator('[data-ex="Leg_Press"]').count();
  await preview.getByRole('button', { name: '‹ Back' }).click();

  // Keep it: hides the prompt, survives a reload, Leg Press stays.
  await prompt.locator('[data-gym-keep]').click();
  await page.waitForTimeout(300);
  steps.promptAfterKeep = await prompt.count();
  await m10eShot(p, 'kept-today');
  await page.reload();
  await page.locator('[data-hero="legs-b"]').waitFor();
  await page.waitForTimeout(500);
  steps.promptAfterKeepReload = await prompt.count();
  await page.locator('[data-hero="legs-b"] [data-start]').click();
  await preview.locator('li.ex-row').first().waitFor();
  steps.legPressAfterKeep = await preview.locator('[data-ex="Leg_Press"]').count();
  steps.previewPromptAfterKeep = await preview.locator('[data-gym-prompt]').count();
  await preview.getByRole('button', { name: '‹ Back' }).click();

  // My gym ticks.
  await page.locator('[data-tab="settings"]').click();
  await m10eShot(p, 'settings');
  await page.locator('[data-my-gym-open]').click();
  const gym = page.locator('[data-screen="my-gym"]');
  await gym.waitFor();
  await m10eShot(p, 'my-gym');
  const legPress = gym.locator('[data-gym-item="leg-press"]');
  const smithItem = gym.locator('[data-gym-item="smith-machine"]');
  steps.myGymLegPressBefore = await legPress.getAttribute('aria-checked');
  steps.myGymSmithBefore = await smithItem.getAttribute('aria-checked');
  await legPress.click();
  await page.waitForTimeout(300);
  steps.myGymLegPressAfter = await legPress.getAttribute('aria-checked');
  await legPress.scrollIntoViewIfNeeded();
  await m10eShot(p, 'my-gym-ticked');
  await page.reload();
  await page.locator('[data-screen="today"]').waitFor();
  await page.locator('[data-hero="legs-b"]').waitFor();
  await page.waitForTimeout(500);
  steps.promptAfterLegPressTicked = await prompt.count();
  await page.locator('[data-tab="settings"]').click();
  await page.locator('[data-my-gym-open]').click();
  await gym.waitFor();
  steps.myGymLegPressAfterReload = await legPress.getAttribute('aria-checked');
  await legPress.click();
  await page.waitForTimeout(300);
  await page.reload();
  await page.locator('[data-hero="legs-b"]').waitFor();
  await prompt.waitFor({ timeout: 5000 }).catch(() => {});
  steps.promptAfterUntick = await prompt.count();

  // Backup → Restore (two taps) → Undo.
  await page.locator('[data-tab="settings"]').click();
  const backup = page.locator('[data-backup]');
  await backup.scrollIntoViewIfNeeded();
  await m10eShot(p, 'backup');
  const [dl] = await Promise.all([page.waitForEvent('download'),
    page.locator('[data-backup-export]').click()]);
  mkdirSync('test-results/verify-m10e', { recursive: true });
  const file = `test-results/verify-m10e/${dl.suggestedFilename()}`;
  await dl.saveAs(file);
  steps.backupFile = dl.suggestedFilename();
  await page.locator('[data-unit="lb"]').click();
  await page.locator('[data-backup-file]').setInputFiles(file);
  await page.locator('[data-backup-confirm]').waitFor();
  steps.confirmText = (await backup.textContent())?.replace(/\s+/g, ' ').trim();
  await backup.scrollIntoViewIfNeeded();
  await m10eShot(p, 'restore-confirm');
  const replace = page.locator('[data-backup-replace]');
  await replace.click();
  steps.replaceAfterOneTap = (await replace.textContent())?.trim();
  await m10eShot(p, 'restore-tap-again');
  await replace.click();
  await page.locator('[data-backup-status="ok"]').waitFor();
  steps.unitAfterRestore = await page.locator('[data-unit="kg"]').getAttribute('aria-pressed');
  await m10eShot(p, 'restored');
  await page.locator('[data-undo-toast]').getByRole('button', { name: 'Undo' }).click();
  await page.waitForTimeout(500);
  steps.statusAfterUndo = (await page.locator('[data-backup-status]').textContent())?.trim();
  steps.unitLbAfterUndo = await page.locator('[data-unit="lb"]').getAttribute('aria-pressed');
  await backup.scrollIntoViewIfNeeded();
  await m10eShot(p, 'restore-undone');

  // M7 Fuel: coach "what should I eat" with whole grams.
  await page.locator('[data-tab="fuel"]').click();
  await page.locator('main[data-screen="fuel"]').waitFor();
  const setup = await m7SetUp(page);
  await setup.locator('[data-setup-save]').click();
  await page.locator('main[data-screen="fuel"] [data-ring="kcal"]').waitFor();
  await page.locator('[data-tab="today"]').click();
  await page.locator('[data-coach-open]').click();
  await coach.getByLabel('Ask the coach').fill('what should I eat');
  await coach.getByRole('button', { name: 'Send' }).click();
  await coach.locator('[data-food-card]').waitFor();
  steps.foodRows = await coach.locator('[data-food-row]').allTextContents();
  steps.foodCard = (await coach.locator('[data-food-card]').first().textContent())?.replace(/\s+/g, ' ').trim();
  steps.decimalGrams = (steps.foodCard.match(/\d+\.\d+\s*g\b/g) ?? []);
  await m10eShot(p, 'coach-food');
  results.push({ flow: 'm10e', steps, offsite: p.offsite, off: p.off, console: p.log });
  await p.ctx.close();
}

// ---- Camera e2e stability + toast placement over Fuel sheets (2026-11-16) ----
/** Where `loc` sits relative to the toast, as it is now (no scroll): the gym-rule checks. */
async function clearOfToast(page, loc) {
  return loc.evaluate((el) => {
    const t = document.querySelector('.undo-toast');
    const tr = t?.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return {
      toastUp: !!t, toastText: t?.textContent?.trim().slice(0, 40) ?? null,
      btnTop: Math.round(r.top), btnBottom: Math.round(r.bottom), btnHeight: Math.round(r.height),
      toastTop: tr ? Math.round(tr.top) : null,
      onScreen: r.top >= 0 && r.bottom <= innerHeight, aboveToast: !!tr && r.bottom <= tr.top,
      tall: r.height >= 56, hitsButton: hit !== null && el.contains(hit),
    };
  });
}

async function tapWhereItIs(page, loc) {
  const b = await loc.boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
}

async function camVerify(browser) {
  const p = await m7Phone(browser, m7At(18, 12, 10), { noDetector: true });
  const { page } = p;
  await page.addInitScript(() => {
    window.__fakeFoodResult = [{ categoryName: 'pad_thai', score: 0.82 },
      { categoryName: 'som_tum', score: 0.09 }, { categoryName: 'tom_yum_goong', score: 0.05 }];
    window.__gymCleanFakeFoodClassifier = { classify: () => window.__fakeFoodResult };
  });
  await page.reload();
  await page.locator('[data-screen="today"]').waitFor();
  const steps = {};
  const sheet = page.locator('[data-log-sheet]');
  const cs = async (name, extra = {}) => {
    await page.waitForTimeout(200);
    await shot(page, p.log, `cam-verify-${name}`, { sizes: await m7Sizes(page), ...extra });
  };
  // Settings: food model (fake) + barcode lookup on.
  await page.locator('[data-tab="settings"]').click();
  const fp = page.locator('[data-food-photos]');
  await fp.scrollIntoViewIfNeeded();
  await fp.locator('input[data-food-model-file]').setInputFiles({ name: 'made-up-food.tflite',
    mimeType: 'application/octet-stream', buffer: Buffer.from([1, 2, 3, 4]) });
  await fp.locator('[data-food-model][data-state="ready"]').waitFor();
  const sw = page.locator('[data-setting="barcode-lookup"]');
  await sw.scrollIntoViewIfNeeded();
  await sw.click();
  await page.locator('[data-barcode-on]').click();
  // Fuel targets.
  await m7GoFuel(page);
  const setup = await m7SetUp(page);
  await setup.locator('[data-setup-save]').click();
  await page.locator('main[data-screen="fuel"] [data-ring="kcal"]').waitFor();

  // 1. Thai dish → Logged toast.
  const openThai = async () => {
    await page.locator('[data-log-open]').click();
    await sheet.locator('[data-log-section="thai"]').click();
    await sheet.locator('[data-log-item="thai:thai:pad-kra-pao-moo-rice-egg"]').click();
  };
  await openThai();
  await sheet.locator('[data-log-confirm]').click();
  await sheet.waitFor({ state: 'detached' });
  await page.locator('[data-undo-toast]').waitFor();
  await cs('fuel-toast');
  // 2. Thai dish again while the toast is up.
  await openThai();
  const thaiLog = sheet.locator('[data-log-confirm]');
  await page.waitForTimeout(300);
  steps.thaiLog = await clearOfToast(page, thaiLog);
  await cs('thai-detail-toast', { clear: steps.thaiLog });
  await tapWhereItIs(page, thaiLog);
  await sheet.waitFor({ state: 'detached' });
  steps.thaiToastAfter = (await page.locator('[data-undo-toast]').textContent())?.trim();
  // 3. Barcode while the toast is up: scan sheet Look up, then the found item's Log.
  await page.locator('[data-log-open]').click();
  await sheet.locator('[data-log-section="search"]').click();
  await sheet.locator('[data-scan-open]').click();
  const scan = page.locator('[data-scan-sheet]');
  await scan.waitFor();
  await scan.locator('#scan-digits').fill('4006381333931');
  await scan.locator('#scan-digits').blur();
  const lookUp = scan.locator('[data-scan-lookup]');
  await page.waitForTimeout(300);
  steps.toastUpAtScan = await page.locator('.undo-toast').count();
  steps.scanLookUp = await clearOfToast(page, lookUp);
  steps.scanDigits = await clearOfToast(page, scan.locator('#scan-digits'));
  await cs('scan-toast', { clear: steps.scanLookUp });
  await tapWhereItIs(page, lookUp);
  await sheet.locator('[data-log-detail="food:off:4006381333931"]').waitFor();
  const bcLog = sheet.locator('[data-log-confirm]');
  await page.waitForTimeout(300);
  steps.barcodeLog = await clearOfToast(page, bcLog);
  await cs('barcode-detail-toast', { clear: steps.barcodeLog });
  await tapWhereItIs(page, bcLog);
  await sheet.waitFor({ state: 'detached' });
  steps.barcodeToastAfter = (await page.locator('[data-undo-toast]').textContent())?.trim();
  // 4. Photo while the "Logged" toast is up.
  await page.locator('[data-log-open]').click();
  await sheet.waitFor();
  const png = Buffer.from(await page.evaluate(() => {
    const cv = document.createElement('canvas'); cv.width = 640; cv.height = 480;
    const c = cv.getContext('2d'); c.fillStyle = '#c2410c'; c.fillRect(0, 0, 640, 480);
    return cv.toDataURL('image/png').split(',')[1];
  }), 'base64');
  await sheet.locator('[data-photo-input]').setInputFiles({ name: 'made-up.png', mimeType: 'image/png', buffer: png });
  const ph = page.locator('[data-photo-sheet]');
  await ph.waitFor();
  await ph.locator('[data-photo-state="confident"]').waitFor();
  const phLog = ph.locator('[data-photo-log]');
  await page.waitForTimeout(300);
  steps.toastUpAtPhoto = await page.locator('.undo-toast').count();
  steps.photoLog = await clearOfToast(page, phLog);
  await cs('photo-toast', { clear: steps.photoLog });
  // Scrolled to the end: the plate-size chips come clear of the toast and of the sticky Log.
  await ph.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await page.waitForTimeout(300);
  steps.photoLargeChipScrolled = await clearOfToast(page, ph.locator('[data-portion="Large"]'));
  steps.photoLogScrolled = await clearOfToast(page, phLog);
  await cs('photo-toast-scrolled', { clear: steps.photoLargeChipScrolled });
  await tapWhereItIs(page, phLog);
  await ph.waitFor({ state: 'detached' });
  steps.photoToastAfter = (await page.locator('[data-undo-toast]').textContent())?.trim();
  await page.waitForTimeout(300);
  steps.entries = await page.locator('main[data-screen="fuel"] [data-entry]').count();
  steps.toastSpaceAfterSheetsClosed = await page.evaluate(() =>
    document.documentElement.style.getPropertyValue('--toast-space'));
  steps.toastBottom = await page.locator('.undo-toast').evaluate((t) => {
    const tb = document.querySelector('[data-tabbar]')?.getBoundingClientRect();
    return { toastBottom: Math.round(t.getBoundingClientRect().bottom), tabbarTop: tb ? Math.round(tb.top) : null };
  });
  await cs('fuel-after');
  steps.spoken = await page.evaluate(() => window.__spoken);
  results.push({ flow: 'cam-verify', steps, offsite: p.offsite, off: p.off, console: p.log });
  await p.ctx.close();
}

// ---- M11 Apple Health (2026-11-16): fake GymHealth bridge with MADE-UP data, same shape as
// e2e/health.spec.ts. Fri 13 Nov 2026 08:00 local: short night + higher resting HR today.
async function m11Phone(browser, native) {
  const p = await newPhone(browser);
  await p.page.addInitScript((isNative) => {
    window.__spoken = [];
    const fake = { speak: (u) => window.__spoken.push(u.text), cancel() {}, pause() {}, resume() {},
      getVoices: () => [], addEventListener() {}, speaking: false, pending: false, paused: false };
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: fake });
    if (isNative === null) return;
    window.__health = { isAvailable: 0, requestRead: [], read: [] };
    const at = (day, h, m = 0) => new Date(2026, 10, day, h, m).getTime();
    const ymd = (t) => { const d = new Date(t); const q = (n) => String(n).padStart(2, '0');
      return `${d.getFullYear()}-${q(d.getMonth() + 1)}-${q(d.getDate())}`; };
    const sleep = [], restingHr = [], hrv = [], activeEnergy = [];
    for (let k = 0; k <= 28; k++) {
      const day = 13 - k; const today = k === 0; const wake = at(day, 6, 30);
      sleep.push({ start: wake - 8 * 3_600_000, end: wake, asleepMin: today ? 340 : 450, source: 'Band' });
      restingHr.push({ start: at(day, 7), bpm: today ? 62 : 55, source: 'Band' });
      hrv.push({ start: at(day, 6, 45), ms: 60, source: 'Band' });
      if (!today) activeEnergy.push({ date: ymd(at(day, 0)), start: at(day, 0), kcal: 400 });
    }
    const data = { sleep, restingHr, hrv, activeEnergy,
      bodyMass: [{ start: at(13, 7), kg: 70.4, source: 'Scale' }],
      workouts: [{ start: at(11, 18), minutes: 40, kind: 'running', source: 'Band' }] };
    const plugin = {
      isAvailable: async () => { window.__health.isAvailable++; return { available: true }; },
      requestRead: async ({ types }) => { window.__health.requestRead.push([...types]); return { requested: true }; },
      read: async ({ types, since, until }) => {
        window.__health.read.push([...types]);
        const out = {};
        for (const t of types) out[t] = (data[t] ?? []).filter((r) => r.start >= since && (!until || r.start < until));
        return out;
      },
    };
    window.Capacitor = { isNativePlatform: () => isNative, getPlatform: () => (isNative ? 'ios' : 'web'),
      Plugins: { GymHealth: plugin } };
  }, native);
  p.offsite = watchOffsite(p.page);
  await p.page.clock.install({ time: new Date(2026, 10, 13, 8, 0).getTime() });
  await p.page.goto(BASE);
  await p.page.locator('[data-cal]').first().waitFor();
  return p;
}

async function m11Shot(p, name, extra = {}) {
  await p.page.waitForTimeout(300);
  await shot(p.page, p.log, `m11-verify-${name}`, { sizes: await m7Sizes(p.page), ...extra });
}

async function m11(browser) {
  // Native (fake bridge): Settings → Health before and after Connect, Today card, Fuel weigh-in.
  const p = await m11Phone(browser, true);
  const { page } = p;
  const hs = page.locator('main[data-screen="health-settings"]');
  await page.locator('[data-tab="settings"]').click();
  await page.locator('[data-health-open]').click();
  await hs.waitFor();
  await m11Shot(p, 'health-settings-connect');
  await hs.locator('[data-health-connect]').click();
  await hs.locator('[data-health-last-read]').filter({ hasText: 'Last read: today 08:00' }).waitFor();
  await m11Shot(p, 'health-settings', {
    switches: await hs.locator('[data-health-type]').evaluateAll((els) =>
      els.map((e) => [e.getAttribute('data-health-type'), e.getAttribute('aria-checked'),
        Math.round(e.getBoundingClientRect().height)])),
    requestRead: await page.evaluate(() => window.__health.requestRead),
  });
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await m11Shot(p, 'health-settings-bottom');
  // Turn-off confirm for one type (cancel nothing; just show the confirm row).
  await page.evaluate(() => window.scrollTo(0, 0));
  await hs.locator('[data-health-type="sleep"]').click();
  await hs.locator('[data-health-delete="sleep"]').waitFor();
  await hs.locator('[data-health-delete="sleep"]').scrollIntoViewIfNeeded();
  await m11Shot(p, 'health-settings-confirm');
  await hs.getByRole('button', { name: '‹ Back' }).click();
  await page.locator('[data-tab="today"]').click();
  await page.locator('[data-cal]').first().waitFor();
  // The confirm was left open (not confirmed): sleep must still be on and the card still there.
  const card = page.locator('[data-readiness]');
  await card.waitFor();
  await card.scrollIntoViewIfNeeded();
  await m11Shot(p, 'today-card', {
    offer: await card.getAttribute('data-readiness'),
    reasons: await card.locator('[data-readiness-reason]').allTextContents(),
    weekLoad: await page.locator('[data-week-load]').textContent(),
    cardButtons: await card.locator('button').evaluateAll((els) =>
      els.map((e) => [e.textContent.trim(), Math.round(e.getBoundingClientRect().height)])),
  });
  await page.locator('[data-tab="fuel"]').click();
  await page.locator('main[data-screen="fuel"]').waitFor();
  const weigh = page.locator('[data-weigh-in]');
  await weigh.filter({ hasText: '70.4' }).waitFor();
  await weigh.scrollIntoViewIfNeeded();
  await m11Shot(p, 'fuel-weigh-in', { weighIn: (await weigh.textContent())?.replace(/\s+/g, ' ').trim(),
    tag: await weigh.locator('[data-from-health]').textContent() });
  const spoken = await page.evaluate(() => window.__spoken);
  results.push({ flow: 'm11-native', spoken, offsite: p.offsite });
  await p.ctx.close();

  // PWA (no Capacitor): Settings → Health line.
  const w = await m11Phone(browser, null);
  await w.page.locator('[data-tab="settings"]').click();
  await w.page.locator('[data-health-open]').click();
  await w.page.locator('main[data-screen="health-settings"] [data-health-pwa]').waitFor();
  await m11Shot(w, 'health-pwa', { line: await w.page.locator('[data-health-pwa]').textContent() });
  results.push({ flow: 'm11-pwa', offsite: w.offsite });
  await w.ctx.close();
}

// ---------------------------------------------------------------------------------------------
// M12 slices 1 + 1c (verifier, 2026-11-17): the wired app at 390×844 with the clock installed on
// Fri 13 Nov 2026 18:00 (made-up sessions seeded into IndexedDB, as e2e/calendar.spec.ts):
// Today (to-do card + missed-day card), Coach (empty, proposal, applied), focus-block card
// (collapsed, expanded), Pause-sheet chat, Calendar (month, scores, day), Share month PNG, What's
// New tour (page 1 + last), To-do list, guide steps, report preview, Settings → About; and a
// reduced-motion pass that counts running animations. Every request off localhost is aborted and
// recorded. Writes docs/screenshots/m12-verify-*.png.
const M12_MIN = 60_000;
const m12At = (day, hour) => new Date(2026, 10, day, hour, 0).getTime();

async function m12Phone(browser, { time = m12At(13, 18), reducedMotion = 'no-preference', share = false } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    ignoreHTTPSErrors: true,
    reducedMotion,
    acceptDownloads: true,
  });
  const offsite = [];
  await ctx.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === 'localhost') return route.continue();
    offsite.push(url.href);
    return route.abort();
  });
  const page = await ctx.newPage();
  const log = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') log.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => log.push(`pageerror: ${e.message}`));
  await page.addInitScript((share) => {
    window.__spoken = [];
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak: (u) => window.__spoken.push(u.text), cancel: () => {}, pause: () => {},
        resume: () => {}, getVoices: () => [], addEventListener: () => {},
        speaking: false, pending: false, paused: false,
      },
    });
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: async () => ({ addEventListener: () => {}, release: async () => {} }) },
    });
    if (!share)
      for (const k of ['share', 'canShare'])
        Object.defineProperty(navigator, k, { configurable: true, value: undefined });
  }, share);
  await page.clock.install({ time });
  await page.goto(BASE + '/');
  await page.locator('[data-cal]').first().waitFor();
  return { ctx, page, log, offsite };
}

async function m12Settle(page) {
  await page.waitForFunction(() =>
    document.getAnimations().every(
      (a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity,
    ),
  );
}

/** Smallest visible text font size and smallest visible button height on screen. */
async function m12Metrics(page, scope = 'body') {
  return page.evaluate((scope) => {
    const root = document.querySelector(scope) ?? document.body;
    let minFont = Infinity;
    let minFontText = '';
    for (const el of root.querySelectorAll('*')) {
      if (el.closest('svg')) continue;
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (!own || el.getClientRects().length === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < minFont) { minFont = fs; minFontText = el.textContent.trim().slice(0, 40); }
    }
    const btns = [...root.querySelectorAll('button')]
      .filter((b) => b.getClientRects().length > 0)
      .map((b) => ({ t: b.textContent.trim().slice(0, 30), h: Math.round(b.getBoundingClientRect().height * 10) / 10 }));
    const minBtn = btns.reduce((m, b) => (b.h < m.h ? b : m), { t: '', h: Infinity });
    return { minFont, minFontText, minButton: minBtn, buttons: btns.length };
  }, scope);
}

async function m12Shot(p, name, extra = {}, opts = {}) {
  if (!opts.noSettle) await m12Settle(p.page);
  const metrics = await m12Metrics(p.page, opts.scope);
  await shot(p.page, p.log, `m12-verify-${name}`, { metrics, ...extra });
  if (opts.fullPage) await p.page.screenshot({ path: `${OUT}/m12-verify-${name}-full.png`, fullPage: true });
}

async function m12Seed(page, sessions, sets, seen) {
  for (let i = 0; i < 60; i++) {
    const ok = await page.evaluate(({ sessions, sets, seen }) => new Promise((resolve) => {
      const open = indexedDB.open('gym-clean');
      open.onerror = () => resolve(false);
      open.onsuccess = () => {
        const d = open.result;
        if (!d.objectStoreNames.contains('sessions')) { d.close(); return resolve(false); }
        const tx = d.transaction(['sessions', 'sets', 'settings'], 'readwrite');
        const st = tx.objectStore('settings');
        const get = st.get('whatsNew');
        get.onsuccess = () => st.put({ key: 'whatsNew', value: { ...(get.result?.value ?? {}), seenRelease: seen } });
        for (const s of sessions)
          tx.objectStore('sessions').put({ ...s, setsDone: sets.filter((l) => l.sessionId === s.sessionId).length,
            totalVolumeKg: 0, restOverruns: 0 });
        for (const l of sets) tx.objectStore('sets').put({ ...l, restTakenSec: 90, endedAt: l.startedAt + 40_000 });
        tx.oncomplete = () => { d.close(); resolve(true); };
        tx.onerror = () => resolve(false);
      };
    }), { sessions, sets, seen });
    if (ok) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  await page.reload();
  await page.locator('[data-cal]').first().waitFor();
}

function m12Program() {
  return JSON.parse(execFileSync('cat', ['src/data/program.json'], { encoding: 'utf8' }));
}

function m12AllSets(sessionId, day, start) {
  let t = start;
  return day.exercises.flatMap((e) => Array.from({ length: e.sets }, (_, setIndex) => {
    t += 2 * M12_MIN;
    return { sessionId, exerciseId: e.exerciseId, setIndex, reps: 10, weightKg: 20, startedAt: t };
  }));
}

/** Last week one session; this week Push A in full Mon, Pull A partly Tue, nothing Wed/Thu. */
async function m12SeedWeek(page, release) {
  const prog = m12Program();
  const push = prog.days.find((d) => d.id === 'push-a');
  const pull = prog.days.find((d) => d.id === 'pull-a');
  await m12Seed(page, [
    { sessionId: 'w-prev', dayId: 'push-a', startedAt: m12At(2, 18), endedAt: m12At(2, 18) + 40 * M12_MIN },
    { sessionId: 'w-mon', dayId: 'push-a', startedAt: m12At(9, 18), endedAt: m12At(9, 18) + 70 * M12_MIN },
    { sessionId: 'w-tue', dayId: 'pull-a', startedAt: m12At(10, 18), endedAt: m12At(10, 18) + 20 * M12_MIN },
  ], [
    { sessionId: 'w-prev', exerciseId: 'Dumbbell_Bench_Press', setIndex: 0, reps: 10, weightKg: 20, startedAt: m12At(2, 18) + M12_MIN },
    ...m12AllSets('w-mon', push, m12At(9, 18)),
    { sessionId: 'w-tue', exerciseId: pull.exercises[0].exerciseId, setIndex: 0, reps: 9, weightKg: 22.5, startedAt: m12At(10, 18) + M12_MIN },
  ], release);
}

async function m12Animations(page) {
  return page.evaluate(() => document.getAnimations()
    .filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity)
    .map((a) => `${a.effect?.target?.className || a.effect?.target?.tagName || '?'}:${a.animationName ?? a.transitionProperty ?? 'web'}`));
}

async function m12(browser) {
  const release = JSON.parse(execFileSync('cat', ['package.json'], { encoding: 'utf8' })).version;
  const tab = (p, t) => p.page.locator(`[data-tab="${t}"]`).click();
  const coach = (p) => p.page.locator('[data-screen="coach"]');

  // 1. Today: to-do card + missed-day card; Calendar month / scores / day; Share month.
  {
    const p = await m12Phone(browser);
    await m12SeedWeek(p.page, release);
    await p.page.locator('[data-missed-day]').waitFor();
    await p.page.locator('[data-todo-card]').waitFor();
    const missed = (await p.page.locator('[data-missed-day] .missed-text').textContent())?.trim();
    const todo = (await p.page.locator('[data-todo-card]').textContent())?.replace(/\s+/g, ' ').trim();
    const startY = (await p.page.locator('[data-start]').first().boundingBox())?.y;
    const cardY = (await p.page.locator('[data-todo-card]').boundingBox())?.y;
    await m12Shot(p, 'today', { missed, todo, startY, cardY }, { fullPage: true });

    await tab(p, 'calendar');
    const month = p.page.locator('main[data-screen="calendar"]');
    await month.waitFor();
    await p.page.locator('[data-cal-day="2026-11-09"]').waitFor();
    const cells = await p.page.locator('[data-cal-day]').evaluateAll((els) => {
      const r = els[0].getBoundingClientRect();
      return { n: els.length, w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10,
        statuses: Object.fromEntries(els.filter((e) => /2026-11-(0[2-9]|1[0-3])/.test(e.getAttribute('data-cal-day')))
          .map((e) => [e.getAttribute('data-cal-day'), `${e.getAttribute('data-status')} | ${e.getAttribute('aria-label')}`])) };
    });
    await m12Shot(p, 'calendar-month', { cells });
    // The score numbers count up (JS, not WAAPI): wait until the big number equals the line's %.
    await p.page.waitForFunction(() => {
      const s = document.querySelector('[data-score="week"]');
      const pct = /(\d+)%/.exec(s?.querySelector('[data-score-line]')?.textContent ?? '')?.[1];
      return pct !== undefined && s?.querySelector('.cal-score-num')?.textContent === `${pct}%`;
    });
    await p.page.waitForTimeout(600);
    const week = (await p.page.locator('[data-score="week"]').textContent())?.replace(/\s+/g, ' ').trim();
    const monthScore = (await p.page.locator('[data-score="month"]').textContent().catch(() => null))?.replace(/\s+/g, ' ').trim();
    await p.page.locator('[data-score="week"]').scrollIntoViewIfNeeded();
    await m12Shot(p, 'calendar-scores', { week, monthScore });

    // Share month (download fallback: no Web Share in this context).
    const before = [];
    p.page.on('request', (r) => before.push(r.url()));
    const [dl] = await Promise.all([p.page.waitForEvent('download'), p.page.locator('[data-share-month]').click()]);
    await dl.saveAs(`${OUT}/m12-verify-share-month.png`);
    const notice = await p.page.locator('[data-notice]').textContent();
    results.push({ file: `${OUT}/m12-verify-share-month.png`, flow: 'share-month', filename: dl.suggestedFilename(),
      notice, requestsAfterTap: before.filter((u) => !/^(blob|data):/.test(u)) });

    await p.page.locator('[data-cal-day="2026-11-10"]').click();
    const day = p.page.locator('main[data-screen="calendar-day"]');
    await day.waitFor();
    const rows = await day.locator('[data-cal-ex]').evaluateAll((els) =>
      els.map((e) => `${e.getAttribute('data-cal-ex')}=${e.getAttribute('data-row-status') ?? e.querySelector('[data-row-status]')?.getAttribute('data-row-status')}`));
    await m12Shot(p, 'calendar-day', { sub: await day.locator('[data-day-sub]').textContent(), rows }, { fullPage: true });
    results.push({ flow: 'm12-today-calendar', offsite: p.offsite, spoken: await p.page.evaluate(() => window.__spoken) });
    await p.ctx.close();
  }

  // 2. Coach tab: empty with starters → Not today proposal → Apply (Undo on the card).
  {
    const p = await m12Phone(browser);
    await tab(p, 'coach');
    await coach(p).waitFor();
    const tabs = await p.page.locator('[data-tab]').evaluateAll((els) => els.map((e) => {
      const r = e.getBoundingClientRect();
      return `${e.getAttribute('data-tab')} ${Math.round(r.width)}x${Math.round(r.height)} "${e.textContent.trim()}"`;
    }));
    await m12Shot(p, 'coach-empty', { tabs });
    await coach(p).locator('[data-coach-chip="notToday"]').click();
    await coach(p).locator('[data-proposal]').waitFor();
    await m12Shot(p, 'coach-proposal');
    await coach(p).locator('[data-proposal]').getByRole('button', { name: 'Apply' }).click();
    await coach(p).locator('[data-card-status="applied"]').waitFor();
    await m12Shot(p, 'coach-applied', { undo: await coach(p).getByRole('button', { name: 'Undo' }).count() });
    results.push({ flow: 'm12-coach', offsite: p.offsite, spoken: await p.page.evaluate(() => window.__spoken) });
    await p.ctx.close();
  }

  // 3. Focus block: "This month I want to build my chest" → 5 days → card collapsed → expanded.
  {
    const p = await m12Phone(browser);
    await tab(p, 'coach');
    await coach(p).getByLabel('Ask the coach').fill('This month I want to build my chest');
    await coach(p).getByRole('button', { name: 'Send' }).click();
    await coach(p).locator('[data-coach-followup]').filter({ hasText: '5 days' }).click();
    const card = coach(p).locator('[data-focus-block-card]').last();
    await card.waitFor();
    await card.scrollIntoViewIfNeeded();
    await m12Shot(p, 'focus-collapsed', { weeks: await card.locator('[data-fb-week]').allTextContents() });
    await card.locator('[data-fb-week]').first().click();
    await card.locator('[data-fb-day]').first().click();
    await card.locator('[data-fb-ex]').first().waitFor();
    await card.locator('[data-fb-week]').first().scrollIntoViewIfNeeded();
    await m12Shot(p, 'focus-expanded', {}, { fullPage: true });
    results.push({ flow: 'm12-focus', offsite: p.offsite });
    await p.ctx.close();
  }

  // 4. Pause-sheet compact chat.
  {
    const p = await m12Phone(browser);
    await p.page.locator('[data-hero="push-a"] [data-start]').click();
    await p.page.getByRole('button', { name: 'Start workout' }).click();
    await p.page.locator('[data-screen="exercise"]').waitFor();
    const duringSet = {
      inputs: await p.page.locator('input, textarea').count(),
      todoCard: await p.page.locator('[data-todo-card]').count(),
      tour: await p.page.locator('[data-tour="whats-new"]').count(),
      tabbar: await p.page.locator('[data-tabbar]').count(),
    };
    await p.page.getByRole('button', { name: 'Pause', exact: true }).click();
    await p.page.locator('[data-pause="coach"]').click();
    await p.page.locator('[data-coach-sheet]').waitFor();
    await m12Shot(p, 'pause-chat', { duringSet });
    await p.ctx.close();
  }

  // 5. What's New tour: an update from 1.11.0 → page 1 (version) … last page.
  {
    const p = await m12Phone(browser, { time: m12At(16, 18) });
    await m12Seed(p.page, [{ sessionId: 's1', dayId: 'push-a', startedAt: m12At(13, 18), endedAt: m12At(13, 18) + 40 * M12_MIN }],
      [{ sessionId: 's1', exerciseId: 'Dumbbell_Bench_Press', setIndex: 0, reps: 10, weightKg: 20, startedAt: m12At(13, 18) + M12_MIN }], '1.11.0');
    const tour = p.page.locator('[data-tour="whats-new"]');
    await tour.waitFor();
    const wn = (part) => tour.locator(`[data-wn="${part}"]`);
    await m12Shot(p, 'tour-first', { count: await wn('count').textContent(), title: await wn('title').textContent(),
      version: await wn('version').textContent() }, { scope: '[data-tour="whats-new"]' });
    const titles = [await wn('title').textContent()];
    for (let i = 0; i < 12 && (await wn('next').getAttribute('data-last')) !== 'true'; i++) {
      await wn('next').click();
      titles.push(await wn('title').textContent());
    }
    await m12Shot(p, 'tour-last', { count: await wn('count').textContent(), titles,
      topics: await wn('topics').textContent() }, { scope: '[data-tour="whats-new"]' });
    results.push({ flow: 'm12-tour', offsite: p.offsite, spoken: await p.page.evaluate(() => window.__spoken) });
    await p.ctx.close();
  }

  // 6. To-dos: list, auto step, ask with note, decision, report preview; Settings → About.
  {
    const p = await m12Phone(browser, { time: m12At(16, 18) });
    await p.ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
    const list = p.page.locator('main[data-screen="todos"]');
    const guide = p.page.locator('main[data-screen="todo-guide"]');
    const open = async (id) => { await list.locator(`li[data-todo-topic="${id}"] button`).click(); await guide.waitFor(); };
    await p.page.locator('[data-todo-card]').click();
    await list.waitFor();
    await m12Shot(p, 'todo-list', { summary: await list.locator('[data-todo-summary]').textContent() }, { fullPage: true });
    await open('coach-calendar');
    await m12Shot(p, 'guide-auto', { step: await guide.locator('[data-step-count]').textContent(),
      auto: await guide.locator('[data-auto-state]').getAttribute('data-auto-state') });
    for (let i = 0; i < 3; i++) await guide.locator('[data-guide-next]').click();
    await guide.locator('[data-option="something"]').click();
    await guide.locator('[data-note]').fill('The ring felt slow on rest days');
    await m12Shot(p, 'guide-ask-note', { step: await guide.locator('[data-step-count]').textContent() });
    await guide.locator('[data-guide-next]').click();
    await guide.getByRole('button', { name: '‹ To-dos' }).click();
    await open('apple-card');
    await guide.locator('[data-option="yes"]').click();
    await guide.locator('[data-decision]').waitFor();
    await m12Shot(p, 'guide-decision', { decision: await guide.locator('[data-decision]').textContent() });
    await guide.getByRole('button', { name: '‹ To-dos' }).click();
    await list.locator('[data-copy-report]').click();
    const sheet = p.page.locator('[data-report-sheet]');
    await sheet.locator('[data-report-text]').waitFor();
    const reportText = await sheet.locator('[data-report-text]').textContent();
    await m12Shot(p, 'report-preview', { hasName: /Wongsaton|Kampusan/.test(reportText ?? ''),
      header: reportText?.split('\n').slice(0, 3) }, { scope: '[data-report-sheet]' });
    await sheet.locator('[data-report-close]').click();
    const listBack = await list.locator('button').evaluateAll((els) => els.slice(0, 3).map((e) => e.textContent.trim()));
    results.push({ flow: 'm12-todo-list-top-buttons', listBack, tabbarOnList: await p.page.locator('[data-tabbar]').count() });

    await p.page.reload();
    await p.page.locator('[data-cal]').first().waitFor();
    await tab(p, 'settings');
    const about = p.page.locator('[data-about="version"]');
    await about.scrollIntoViewIfNeeded();
    await p.page.locator('[data-about="credit"]').scrollIntoViewIfNeeded();
    await m12Shot(p, 'settings-about', { version: await about.textContent(),
      credit: await p.page.locator('[data-about="credit"]').textContent() });
    results.push({ flow: 'm12-todos', offsite: p.offsite, spoken: await p.page.evaluate(() => window.__spoken) });
    await p.ctx.close();
  }

  // 7. Reduced motion: running finite animations after each change (expect none).
  {
    const p = await m12Phone(browser, { reducedMotion: 'reduce' });
    const rm = {};
    rm.matches = await p.page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
    rm.todayLoad = await m12Animations(p.page);
    await tab(p, 'calendar');
    rm.calendar = await m12Animations(p.page);
    await tab(p, 'coach');
    await coach(p).locator('[data-coach-starter="week"]').click();
    rm.coachStarter = await m12Animations(p.page);
    await coach(p).locator('.cs-msg-coach').first().waitFor();
    rm.coachReply = await m12Animations(p.page);
    await p.ctx.close();
    const q = await m12Phone(browser, { time: m12At(16, 18), reducedMotion: 'reduce' });
    await m12Seed(q.page, [{ sessionId: 's1', dayId: 'push-a', startedAt: m12At(13, 18), endedAt: m12At(13, 18) + 40 * M12_MIN }],
      [{ sessionId: 's1', exerciseId: 'Dumbbell_Bench_Press', setIndex: 0, reps: 10, weightKg: 20, startedAt: m12At(13, 18) + M12_MIN }], '1.11.0');
    await q.page.locator('[data-tour="whats-new"]').waitFor();
    rm.tourOpen = await m12Animations(q.page);
    await q.page.locator('[data-wn="next"]').click();
    rm.tourNext = await m12Animations(q.page);
    results.push({ flow: 'm12-reduced-motion', rm, console: [...p.log, ...q.log], offsite: [...p.offsite, ...q.offsite] });
    await q.ctx.close();
  }
}

// ---------------------------------------------------------------------------------------------
// M12 slice 1b "Trainer kit" (verifier, 2026-11-17): the wired app at 390×844, clock on Fri 13 Nov
// 2026 18:00, MADE-UP data only (sessions, a canvas-drawn image, a fake GymHealth bridge). Same
// flows and selectors as e2e/{trainer-kit,intake,body}.spec.ts. Screens: warm-up set, effort row,
// a learn card (effort Why? + one from a coach reply), short-on-time proposal, feel-today, intake
// (question 1 + summary), Goal card, measurements, e1RM chart, progress photo compare, cardio line
// (Today + Calendar week score, native fake), and the 1.13.0 What's New tour page 1. Every request
// off localhost is aborted and recorded. Writes docs/screenshots/m12b-verify-*.png.
async function m12bPhone(browser, { time = m12At(13, 18), skipIntake = true, warmupsOff = true,
  native = false, waitFor = '[data-cal]' } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    ignoreHTTPSErrors: true, acceptDownloads: true,
  });
  const offsite = [];
  await ctx.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === 'localhost') return route.continue();
    offsite.push(url.href);
    return route.abort();
  });
  // e2e/fixtures.ts freshDbDefaults: a FRESH database gets intakeSkipped / trainerKit rows.
  await ctx.addInitScript((o) => {
    if (!o.skipIntake && !o.warmupsOff) return;
    const proto = IDBFactory.prototype;
    const open = proto.open;
    let fresh = false;
    proto.open = function (name, version) {
      const req = version === undefined ? open.call(this, name) : open.call(this, name, version);
      if (name !== 'gym-clean') return req;
      req.addEventListener('upgradeneeded', (e) => { if (e.oldVersion === 0) fresh = true; });
      req.addEventListener('success', () => {
        if (!fresh) return;
        const d = req.result;
        if (!d.objectStoreNames.contains('settings')) return;
        fresh = false;
        const st = d.transaction('settings', 'readwrite').objectStore('settings');
        if (o.skipIntake) st.put({ key: 'intakeSkipped', value: Date.now() });
        if (o.warmupsOff) st.put({ key: 'trainerKit', value: { warmups: 'off' } });
      });
      return req;
    };
  }, { skipIntake, warmupsOff });
  const page = await ctx.newPage();
  const log = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') log.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => log.push(`pageerror: ${e.message}`));
  await page.addInitScript((isNative) => {
    window.__spoken = [];
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak: (u) => { if (u.text && u.volume !== 0) window.__spoken.push(u.text); },
        cancel: () => {}, pause: () => {}, resume: () => {}, getVoices: () => [],
        addEventListener: () => {}, speaking: false, pending: false, paused: false,
      },
    });
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: async () => ({ addEventListener: () => {}, release: async () => {} }) },
    });
    if (!isNative) return;
    // Fake GymHealth (made-up): a 40 min run Wed 11 + a 55 min ride Thu 12 + a 30 min walk Mon 2.
    const at = (day, h, m = 0) => new Date(2026, 10, day, h, m).getTime();
    const data = {
      sleep: [], restingHr: [], hrv: [], activeEnergy: [], bodyMass: [],
      workouts: [
        { start: at(11, 7), minutes: 40, kind: 'running', source: 'Band' },
        { start: at(12, 7), minutes: 55, kind: 'cycling', source: 'Band' },
        { start: at(2, 7), minutes: 30, kind: 'walking', source: 'Band' },
      ],
    };
    const plugin = {
      isAvailable: async () => ({ available: true }),
      requestRead: async () => ({ requested: true }),
      read: async ({ types, since, until }) => {
        const out = {};
        for (const t of types) out[t] = (data[t] ?? []).filter((r) => r.start >= since && (!until || r.start < until));
        return out;
      },
    };
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: { GymHealth: plugin } };
  }, native);
  await page.clock.install({ time });
  await page.goto(BASE + '/');
  await page.locator(waitFor).first().waitFor();
  return { ctx, page, log, offsite };
}

async function m12bShot(p, name, extra = {}, opts = {}) {
  if (!opts.noSettle) await m12Settle(p.page);
  const metrics = await m12Metrics(p.page, opts.scope);
  await shot(p.page, p.log, `m12b-verify-${name}`, { metrics, ...extra });
  if (opts.fullPage) await p.page.screenshot({ path: `${OUT}/m12b-verify-${name}-full.png`, fullPage: true });
}

function m12bBench() {
  const days = [2, 6, 11];
  return {
    sessions: days.map((d) => ({ sessionId: `s${d}`, dayId: 'push-a', startedAt: m12At(d, 18), endedAt: m12At(d, 18) + 45 * M12_MIN })),
    sets: days.flatMap((d, i) => [0, 1, 2].map((k) => ({ sessionId: `s${d}`, exerciseId: 'Dumbbell_Bench_Press',
      setIndex: k, reps: 8, weightKg: 15 + 2.5 * i, startedAt: m12At(d, 18) + (k + 1) * 3 * M12_MIN }))),
  };
}

async function m12bAnswer(page, a) {
  const intake = page.locator('main[data-screen="intake"]');
  for (const [id, value] of [['goal', a.goal], ['days', a.days], ['length', a.length], ['experience', a.experience], ['easyOn', '']]) {
    await page.locator(`main[data-screen="intake"][data-step="${id}"]`).waitFor();
    if (value) await intake.locator(`[data-option="${value}"]`).click();
    await intake.locator('[data-intake-next]').click();
  }
  await page.locator('main[data-screen="intake"][data-step="summary"]').waitFor();
}

async function m12bFinish(p, flow, extra = {}) {
  results.push({ flow, offsite: p.offsite, spoken: await p.page.evaluate(() => window.__spoken), console: p.log, ...extra });
  await p.ctx.close();
}

/** Scrolls into view, retrying while the screen re-renders (async Health/Dexie reads). */
async function m12bScroll(loc) {
  for (let i = 0; i < 20; i++) {
    try { await loc.evaluate((el) => el.scrollIntoView({ block: 'center' }), undefined, { timeout: 2000 }); return; }
    catch { await new Promise((r) => setTimeout(r, 250)); }
  }
  throw new Error('m12bScroll: element never settled');
}

// Feel today → the "Lighter today?" card (SPEC M12 item 9: low energy + a sore area are two
// signals, "so both together work without Health"). Native fake with Health connected but no
// sleep/HRV/resting-HR data, native not connected, and the PWA.
async function m12bFeelCard(browser) {
  const out = {};
  for (const mode of ['native-connected', 'native-unconnected', 'pwa']) {
    const p = await m12bPhone(browser, { native: mode !== 'pwa' });
    const { page } = p;
    if (mode === 'native-connected') {
      await page.locator('[data-tab="settings"]').click();
      await page.locator('[data-health-open]').click();
      const hs = page.locator('main[data-screen="health-settings"]');
      await hs.locator('[data-health-connect]').click();
      await hs.locator('[data-health-last-read]').waitFor();
      await hs.getByRole('button', { name: '‹ Back' }).click();
      await page.locator('[data-tab="today"]').click();
      await page.locator('[data-cal]').first().waitFor();
    }
    const feel = page.locator('[data-feel-today]');
    await feel.locator('[data-feel-open]').click();
    await feel.locator('[data-feel-energy="2"]').click();
    await feel.locator('[data-feel-sore="chest"]').click();
    await feel.locator('[data-feel-save]').click();
    await page.locator('[data-easy-on="chest"]').first().waitFor();
    await m12Settle(page);
    await page.waitForTimeout(1500);
    const card = page.locator('[data-readiness]');
    out[mode] = {
      readinessCards: await card.count(),
      offer: await card.count() ? await card.first().getAttribute('data-readiness') : null,
      reasons: await page.locator('[data-readiness-reason]').allTextContents(),
      lighterText: await page.getByText('Lighter today', { exact: false }).count(),
    };
    if (await card.count()) {
      await m12bScroll(card.first());
      await m12bShot(p, `feel-card-${mode}`, out[mode]);
    }
    await m12bFinish(p, `m12b-feel-card-${mode}`, out[mode]);
  }
  return out;
}

async function m12b(browser, only) {
  if (only === 'feel-card') return m12bFeelCard(browser);
  const release = JSON.parse(execFileSync('cat', ['package.json'], { encoding: 'utf8' })).version;

  // 1. Workout with warm-ups on (trainer-kit default): warm-up set, effort row, effort learn card.
  {
    const p = await m12bPhone(browser, { warmupsOff: false });
    const { page } = p;
    await page.clock.pauseAt(m12At(13, 18) + 5_000);
    await page.getByRole('button', { name: /Push A/ }).first().click();
    await page.getByRole('button', { name: 'Start workout' }).click();
    await page.getByRole('heading', { name: 'Dumbbell Bench Press' }).waitFor();
    await page.clock.runFor(500);
    await page.locator('[data-warmup-label]').waitFor();
    const during = {};
    for (const sel of ['[data-effort]', '[data-feel-today]', '[data-goal-card]', '[data-learn-open]', '[data-readiness]', 'input', 'textarea'])
      during[sel] = await page.locator(`[data-screen="exercise"] ${sel}, body > ${sel}`).count();
    await m12bShot(p, 'warmup-set', { counter: await page.locator('[data-set-counter]').textContent(),
      label: await page.locator('[data-warmup-label]').textContent(), duringSet: during });
    const setDone = async () => {
      await page.clock.runFor(30_000);
      await page.getByRole('button', { name: 'Set done' }).click();
      await page.locator('[data-screen="rest"]').waitFor();
      await page.clock.runFor(500);
    };
    const startSet = async () => {
      await page.clock.runFor(5_000);
      await page.getByRole('button', { name: 'Start set' }).click();
      await page.locator('[data-screen="exercise"]').waitFor();
    };
    await setDone();
    await m12bShot(p, 'warmup-rest', { warmup: await page.locator('[data-warmup]').textContent() });
    await startSet(); await setDone(); await startSet(); await setDone();
    const effort = page.locator('[data-effort]');
    await effort.waitFor();
    await m12bScroll(effort);
    await m12bShot(p, 'effort-row', { text: (await effort.textContent()).replace(/\s+/g, ' ').trim() });
    await effort.locator('[data-effort-opt="good"]').click();
    await effort.locator('[data-effort-why]').click();
    await page.locator('[data-learn-sheet="effort"]').waitFor();
    await m12bShot(p, 'learn-effort', {}, { scope: '[data-learn-sheet="effort"]' });
    await m12bFinish(p, 'm12b-workout');
  }

  // 2. Coach → Short on time → 30 min → proposal.
  {
    const p = await m12bPhone(browser);
    const { page } = p;
    const coach = page.locator('[data-screen="coach"]');
    await page.locator('[data-tab="coach"]').click();
    await coach.locator('[data-coach-chip="shortOnTime"]').click();
    await coach.locator('[data-coach-followup]', { hasText: '30 min' }).click();
    const card = coach.locator('[data-proposal]').last();
    await card.waitFor();
    await m12bScroll(card);
    await m12bShot(p, 'short-on-time', { card: (await card.textContent()).replace(/\s+/g, ' ').trim() }, { fullPage: true });
    await m12bFinish(p, 'm12b-short-on-time');
  }

  // 3. Feel today (energy 2 + chest) → "Go easy on chest today?"; a learn card from a coach reply.
  {
    const p = await m12bPhone(browser);
    const { page } = p;
    const feel = page.locator('[data-feel-today]');
    await feel.locator('[data-feel-open]').click();
    await feel.locator('[data-feel-energy="2"]').click();
    await feel.locator('[data-feel-sore="chest"]').click();
    await m12bScroll(feel);
    await m12bShot(p, 'feel-today', {}, { fullPage: true });
    await feel.locator('[data-feel-save]').click();
    const offer = page.locator('[data-easy-on="chest"]').first();
    await offer.waitFor();
    await m12Settle(page);
    await page.waitForTimeout(500); // Today re-renders after the save
    await offer.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await m12bShot(p, 'feel-today-saved', { offer: (await offer.textContent()).trim() });
    await offer.click();
    const coach = page.locator('[data-screen="coach"]');
    await coach.locator('[data-proposal]').last().getByRole('button', { name: 'Not now' }).click();
    await coach.getByLabel('Ask the coach').fill("How's my week?");
    await coach.getByRole('button', { name: 'Send' }).click();
    const why = coach.locator('[data-learn-open]').last();
    await why.waitFor();
    const id = await why.getAttribute('data-learn-open');
    await why.click();
    await page.locator(`[data-learn-sheet="${id}"]`).waitFor();
    await m12bShot(p, 'learn-card', { id }, { scope: `[data-learn-sheet="${id}"]` });
    await m12bFinish(p, 'm12b-feel-learn');
  }

  // 4. Fresh install → intake question 1 → summary ("What your answers change").
  {
    const p = await m12bPhone(browser, { skipIntake: false, waitFor: 'main[data-screen="intake"]' });
    const { page } = p;
    await m12bShot(p, 'intake', { count: await page.locator('[data-intake-count]').textContent() });
    await m12bAnswer(page, { goal: 'muscle', days: '3', length: '45', experience: 'new' });
    await m12bShot(p, 'intake-summary', {}, { fullPage: true });
    await m12bFinish(p, 'm12b-intake');
  }

  // 5. Existing install → Set your goal → intake → Goal card.
  {
    const p = await m12bPhone(browser);
    const { page } = p;
    const h = m12bBench();
    await m12Seed(page, h.sessions, h.sets, release);
    const card = page.locator('[data-goal-card]');
    await card.locator('[data-goal-set]').click();
    await m12bAnswer(page, { goal: 'strength', days: '4', length: '60', experience: 'some' });
    await page.locator('main[data-screen="intake"] [data-intake-done]').click();
    await page.locator('[data-goal-card="goals"]').waitFor();
    await m12bScroll(card);
    await m12bShot(p, 'goal-card', { text: (await card.textContent()).replace(/\s+/g, ' ').trim() });
    // 6. e1RM chart on the same seeded history.
    await page.locator('[data-tab="calendar"]').click();
    await page.locator('[data-cal-day="2026-11-11"]').click();
    await page.locator('main[data-screen="calendar-day"] [data-cal-history="Dumbbell_Bench_Press"]').click();
    const e1 = page.locator('[data-e1rm]');
    await e1.locator('.e1-dot').nth(2).waitFor();
    await m12bScroll(e1);
    await m12bShot(p, 'e1rm-chart', { state: await e1.getAttribute('data-state'), dots: await e1.locator('.e1-dot').count(),
      summary: await e1.locator('[data-e1rm-summary]').textContent() });
    await m12bFinish(p, 'm12b-goal-e1rm');
  }

  // 7. Fuel → Measurements (waist 81.5).
  {
    const p = await m12bPhone(browser);
    const { page } = p;
    await page.locator('[data-tab="fuel"]').click();
    await page.locator('[data-measurements-open]').click();
    const m = page.locator('main[data-screen="measurements"]');
    await m.locator('[data-site-toggle="waist"]').click();
    const v = m.locator('[data-field="site-waist"] .nf-value');
    await v.fill('81.5');
    await v.dispatchEvent('change');
    await m12bShot(p, 'measurements', {}, { fullPage: true });
    await m12bFinish(p, 'm12b-measurements');
  }

  // 8. Progress photos: on → two made-up canvas images → compare.
  {
    const p = await m12bPhone(browser);
    const { page } = p;
    await page.locator('[data-tab="settings"]').click();
    const section = page.locator('[data-section="progress-photos"]');
    await m12bScroll(section);
    const offByDefault = await section.locator('[data-setting="progress-photos"]').getAttribute('aria-checked');
    await section.locator('[data-setting="progress-photos"]').click();
    await section.locator('[data-progress-photos-open]').click();
    const ph = page.locator('main[data-screen="progress-photos"]');
    const png = async (c) => Buffer.from((await page.evaluate((c) => {
      const cv = document.createElement('canvas'); cv.width = 120; cv.height = 160;
      const g = cv.getContext('2d'); g.fillStyle = c; g.fillRect(0, 0, 120, 160);
      g.fillStyle = '#ffffff'; g.fillRect(40, 20, 40, 120);
      return cv.toDataURL('image/png');
    }, c)).split(',')[1], 'base64');
    for (const [pose, c, n] of [['front', '#3a6ea5', 'made-up-front.png'], ['side', '#a55a3a', 'made-up-side.png']]) {
      await ph.locator(`[data-pose="${pose}"]`).click();
      const before = await ph.locator('[data-photo]').count();
      await ph.locator('[data-photo-input="pick"]').setInputFiles({ name: n, mimeType: 'image/png', buffer: await png(c) });
      await ph.locator('[data-photo]').nth(before).waitFor();
    }
    const tiles = ph.locator('[data-photo]');
    await tiles.nth(1).waitFor();
    await tiles.nth(0).click();
    await tiles.nth(1).click();
    const cmp = ph.locator('[data-compare="pair"]');
    await cmp.waitFor();
    await m12bScroll(cmp);
    await m12bShot(p, 'photo-compare', { offByDefault, sides: await cmp.locator('[data-compare-side]').count() }, { fullPage: true });
    await m12bFinish(p, 'm12b-photos');
  }

  // 9. Cardio line (iPhone app, fake Health with made-up workouts): Today + Calendar week score.
  {
    const p = await m12bPhone(browser, { native: true });
    const { page } = p;
    await page.locator('[data-tab="settings"]').click();
    await page.locator('[data-health-open]').click();
    const hs = page.locator('main[data-screen="health-settings"]');
    await hs.locator('[data-health-connect]').click();
    await hs.locator('[data-health-last-read]').waitFor();
    await hs.getByRole('button', { name: '‹ Back' }).click();
    await page.locator('[data-tab="today"]').click();
    const line = page.locator('[data-cardio]').first();
    await line.waitFor();
    await m12bScroll(line);
    await m12bShot(p, 'cardio-today', { line: await line.textContent() });
    await page.locator('[data-tab="calendar"]').click();
    const cl = page.locator('[data-cardio]').first();
    await cl.waitFor();
    await m12bScroll(cl);
    await m12bShot(p, 'cardio-calendar', { line: await cl.textContent() });
    await m12bFinish(p, 'm12b-cardio');
  }
  // PWA: no Health → no cardio line.
  {
    const p = await m12bPhone(browser);
    await m12Settle(p.page);
    await m12bFinish(p, 'm12b-cardio-pwa', { cardioLines: await p.page.locator('[data-cardio]').count() });
  }

  // 10. What's New tour for this release: an update from 1.12.0 → page 1.
  {
    const p = await m12bPhone(browser, { time: m12At(16, 18) });
    await m12Seed(p.page, [{ sessionId: 's1', dayId: 'push-a', startedAt: m12At(13, 18), endedAt: m12At(13, 18) + 40 * M12_MIN }],
      [{ sessionId: 's1', exerciseId: 'Dumbbell_Bench_Press', setIndex: 0, reps: 10, weightKg: 20, startedAt: m12At(13, 18) + M12_MIN }], '1.12.0');
    const tour = p.page.locator('[data-tour="whats-new"]');
    await tour.waitFor();
    const wn = (part) => tour.locator(`[data-wn="${part}"]`);
    await m12bShot(p, 'tour-first', { release, count: await wn('count').textContent(), title: await wn('title').textContent(),
      version: await wn('version').textContent() }, { scope: '[data-tour="whats-new"]' });
    const titles = [await wn('title').textContent()];
    for (let i = 0; i < 15 && (await wn('next').getAttribute('data-last')) !== 'true'; i++) {
      await wn('next').click();
      titles.push(await wn('title').textContent());
    }
    await m12bFinish(p, 'm12b-tour', { titles });
  }
}

// ---------- M13 task 35: store-style screenshot set (`--store`) ----------
// A made-up person only: the page builds `buildDemoBackup(now, { release })` (src/data/demo) and
// restores it with the app's own `importAll` on a blank same-origin page before the app boots
// (owner mode off, first launch done, tour seen). Then Today, a set, Rest, Coach (two chips),
// Calendar and Fuel at 390x844 @3x, each plain and captioned on the brand background. Every
// request off localhost is aborted and recorded. Writes docs/screenshots/store/*.png.
const STORE_OUT = `${OUT}/store`;
const STORE_BG = '#0d0f12';
// A Wednesday evening: a training day with no session yet, breakfast-to-snack logged in Fuel.
const STORE_AT = Number(process.env.STORE_AT ?? new Date(2026, 10, 18, 17, 30).getTime());

function storeBrand() {
  const src = execFileSync('cat', ['src/core/brand.ts'], { encoding: 'utf8' });
  const pick = (k) => new RegExp(`export const ${k} = '([^']*)'`).exec(src)?.[1];
  return { name: pick('APP_NAME'), tagline: pick('APP_TAGLINE') };
}

async function storePhone(browser, release) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    ignoreHTTPSErrors: true,
    reducedMotion: 'reduce',
  });
  const offsite = [];
  await ctx.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === 'localhost') return route.continue();
    offsite.push(url.href);
    return route.abort();
  });
  await ctx.route(`${BASE}/__store-blank`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>restore</title>' }));
  const page = await ctx.newPage();
  const log = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') log.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => log.push(`pageerror: ${e.message}`));
  await page.addInitScript(() => {
    window.__spoken = [];
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak: (u) => window.__spoken.push(u.text), cancel: () => {}, pause: () => {},
        resume: () => {}, getVoices: () => [], addEventListener: () => {},
        speaking: false, pending: false, paused: false,
      },
    });
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: async () => ({ addEventListener: () => {}, release: async () => {} }) },
    });
    for (const k of ['share', 'canShare'])
      Object.defineProperty(navigator, k, { configurable: true, value: undefined });
  });
  await page.clock.install({ time: STORE_AT });
  // Restore the demo backup through the app's restore function, before the app opens.
  await page.goto(`${BASE}/__store-blank`);
  const restored = await page.evaluate(async ({ now, release }) => {
    await import('/@vite/env'); // the dev server's define globals (__APP_RELEASE__ …)
    const { buildDemoBackup } = await import('/src/data/demo/demoBackup.ts');
    const { importAll } = await import('/src/data/backup.ts');
    const { GymDb } = await import('/src/data/db.ts');
    const file = buildDemoBackup(now, { release });
    const db = new GymDb();
    await db.open();
    const r = await importAll(db, file, { appVersion: release, now });
    const owner = (await db.settings.get('ownerMode'))?.value;
    const trainer = (await db.trainer.get('current'))?.state;
    db.close();
    return { counts: r.counts, owner, restWeekdays: trainer?.schedule?.restWeekdays,
      rotation: trainer?.schedule?.rotation };
  }, { now: STORE_AT, release });
  await page.goto(BASE + '/');
  return { ctx, page, log, offsite, restored };
}

/** Text that must never be in a store shot: to-dos, the dev log, a build hash. */
async function storeLeaks(page) {
  return page.evaluate(() => {
    const vis = (el) => el.getClientRects().length > 0;
    const text = document.body.innerText;
    return {
      todoCard: [...document.querySelectorAll('[data-todo-card]')].filter(vis).length,
      devlog: [...document.querySelectorAll('[data-devlog]')].filter(vis).length,
      todoWord: /to-?do/i.test(text),
      devLogWord: /developer log|dev log/i.test(text),
      hashLike: (text.match(/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/g) ?? []),
      buildWord: /\bbuild\b(?! a focus block)/i.test(text),
    };
  });
}

const storeResults = [];
async function storeShot(p, name, caption) {
  await p.page.waitForTimeout(400);
  const file = `${STORE_OUT}/${name}.png`;
  await p.page.screenshot({ path: file });
  const scrollWidth = await p.page.evaluate(() => document.documentElement.scrollWidth);
  const leaks = await storeLeaks(p.page);
  storeResults.push({ name, file, caption, scrollWidth, leaks, console: [...p.log] });
}

async function storeCaptioned(browser, brand) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
  const offsite = [];
  await ctx.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('data:')) return route.continue();
    offsite.push(u);
    return route.abort();
  });
  const page = await ctx.newPage();
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  for (const r of storeResults) {
    const png = execFileSync('base64', ['-i', r.file], { encoding: 'utf8', maxBuffer: 64 << 20 }).replace(/\s/g, '');
    await page.setContent(`<!doctype html><html><head><style>
      html,body{margin:0;width:390px;height:844px;background:${STORE_BG};color:#f4f6f8;overflow:hidden;
        font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
      .cap{position:absolute;top:40px;left:24px;right:24px;text-align:center}
      h1{margin:0;font-size:30px;line-height:1.15;font-weight:800;letter-spacing:-.01em}
      .shot{position:absolute;top:150px;left:50%;transform:translateX(-50%);width:288px;height:623px;
        border-radius:34px;overflow:hidden;box-shadow:0 0 0 6px #23272e,0 18px 40px rgba(0,0,0,.6)}
      .shot img{width:100%;height:100%;display:block}
      .brand{position:absolute;bottom:22px;left:0;right:0;text-align:center;font-size:15px;color:#a9b0bb}
      .brand b{color:#f4f6f8;font-weight:700}
    </style></head><body>
      <div class="cap"><h1>${esc(r.caption)}</h1></div>
      <div class="shot"><img src="data:image/png;base64,${png}" alt=""></div>
      <div class="brand"><b>${esc(brand.name)}</b> · ${esc(brand.tagline)}</div>
    </body></html>`);
    await page.locator('img').evaluate((img) => img.decode());
    const file = `${STORE_OUT}/${r.name}-captioned.png`;
    await page.screenshot({ path: file });
    r.captioned = file;
  }
  await ctx.close();
  return offsite;
}

async function store(browser) {
  mkdirSync(STORE_OUT, { recursive: true });
  const release = JSON.parse(execFileSync('cat', ['package.json'], { encoding: 'utf8' })).version;
  const brand = storeBrand();
  const p = await storePhone(browser, release);
  const flow = { restored: p.restored, release, at: new Date(STORE_AT).toString() };
  const tab = (t) => p.page.locator(`[data-tab="${t}"]`).click();

  await p.page.locator('[data-tab="today"]').waitFor();
  if (process.env.STORE_PROBE) {
    await p.page.waitForTimeout(4000);
    console.log(JSON.stringify(flow, null, 2));
    console.log(await p.page.locator('body').innerText());
    await p.page.screenshot({ path: 'test-results/store-probe.png' });
    await p.ctx.close();
    return;
  }
  // The demo plan is an edited one, so Today offers the newer default; answer it as a person would.
  await p.page.locator('[data-start]').first().waitFor();
  const keep = p.page.getByRole('button', { name: 'Keep mine' });
  flow.newDefaultNotice = await keep.waitFor({ timeout: 5000 }).then(() => true, () => false);
  if (flow.newDefaultNotice) {
    await keep.click();
    await keep.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
  }
  await storeShot(p, '1-today', "Today's workout, ready to start");

  await tab('calendar');
  await p.page.locator('main[data-screen="calendar"]').waitFor();
  await storeShot(p, '5-calendar', 'Your training month at a glance');

  await tab('fuel');
  await p.page.locator('main[data-screen="fuel"]').waitFor();
  await storeShot(p, '6-fuel', 'Log meals against your daily targets');

  await tab('coach');
  const coach = p.page.locator('[data-screen="coach"]');
  await coach.waitFor();
  flow.chips = await coach.locator('[data-coach-chip]').evaluateAll((els) =>
    els.map((e) => `${e.getAttribute('data-coach-chip')}: ${e.textContent.trim()}`));
  // A short made-up exchange (chat is not in backups): two chip taps, no typing.
  const chipTaps = (process.env.STORE_CHIPS ?? 'Build a focus block|Back').split('|');
  flow.coachTaps = [];
  for (const label of chipTaps) {
    const btn = coach.locator('[data-coach-chip], [data-coach-followup]').filter({ hasText: label }).last();
    await btn.click();
    await p.page.waitForTimeout(900);
    flow.coachTaps.push({ label, next: await coach.locator('[data-coach-chip], [data-coach-followup]')
      .evaluateAll((els) => els.filter((e) => e.getClientRects().length).map((e) => e.textContent.trim())) });
  }
  await storeShot(p, '4-coach', 'Ask the coach about your plan');

  await tab('today');
  await p.page.locator('[data-start]').first().click();
  await p.page.getByRole('button', { name: 'Start workout' }).click();
  await p.page.locator('[data-screen="exercise"]').waitFor();
  await storeShot(p, '2-set', 'One set at a time, in big numbers');

  await p.page.getByRole('button', { name: 'Set done' }).click();
  await p.page.locator('[data-screen="rest"]').waitFor();
  await p.page.waitForTimeout(1500);
  // Is anything drawn over the sticky Start set button (e.g. the next-set 3D figure)?
  flow.restOverlap = await p.page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => /Start set/.test(b.textContent));
    if (!btn) return null;
    const r = btn.getBoundingClientRect();
    return [0.1, 0.2, 0.5, 0.9].map((fx) => {
      const el = document.elementFromPoint(r.left + r.width * fx, r.top + r.height / 2);
      return { fx, hitsButton: !!el && (el === btn || btn.contains(el)),
        el: el ? `${el.tagName.toLowerCase()}.${el.className?.baseVal ?? el.className}` : null };
    });
  });
  await storeShot(p, '3-rest', 'A rest timer with the next set lined up');

  flow.offsite = p.offsite;
  flow.spoken = await p.page.evaluate(() => window.__spoken);
  await p.ctx.close();
  storeResults.sort((a, b) => a.name.localeCompare(b.name));
  flow.captionOffsite = await storeCaptioned(browser, brand);
  results.push(flow, ...storeResults);
}

// ------------------------------------------------- M13 verify (task 39): fresh install, owner off
// A fresh profile (no seed rows): welcome pages → intake (Skip for now) → camera page (Allow) →
// Today; Settings, Self-check, About and the What's New tour with owner mode off; then the 7-tap
// unlock → Owner tools on → About + Settings again. docs/screenshots/m13-verify-*.png.
async function m13Visible(page, sel) {
  return page.locator(sel).evaluateAll((els) => els.filter((e) => e.getClientRects().length > 0).length);
}

async function m13Leaks(page) {
  return page.evaluate(() => {
    const text = document.body.innerText;
    return {
      hashLike: text.match(/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/g) ?? [],
      buildWord: /\(build /i.test(text),
      todoWord: /to-?dos?\b/i.test(text),
      devLogWord: /developer log/i.test(text),
    };
  });
}

async function m13Shot(p, name, extra = {}, opts = {}) {
  await p.page.waitForTimeout(350);
  const metrics = await m12Metrics(p.page, opts.scope);
  const leaks = await m13Leaks(p.page);
  await shot(p.page, p.log, `m13-verify-${name}`, { metrics, leaks, ...extra });
  if (opts.fullPage)
    await p.page.screenshot({ path: `${OUT}/m13-verify-${name}-full.png`, fullPage: true });
}

async function m13(browser) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    ignoreHTTPSErrors: true,
    permissions: ['camera'],
    reducedMotion: 'reduce',
  });
  const offsite = [];
  await ctx.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === 'localhost') return route.continue();
    offsite.push(url.href);
    return route.abort();
  });
  const page = await ctx.newPage();
  const log = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') log.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => log.push(`pageerror: ${e.message}`));
  await page.addInitScript(() => {
    window.__spoken = [];
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak: (u) => window.__spoken.push(u.text), cancel: () => {}, pause: () => {},
        resume: () => {}, getVoices: () => [], addEventListener: () => {},
        speaking: false, pending: false, paused: false,
      },
    });
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: async () => ({ addEventListener: () => {}, release: async () => {} }) },
    });
  });
  await page.clock.install({ time: m12At(18, 18) });
  const p = { ctx, page, log };
  const flow = { flow: 'm13', steps: [] };
  const step = (s) => flow.steps.push(s);
  const welcome = page.locator('[data-screen="welcome"]');
  const count = page.locator('[data-ob="count"]');
  const primary = page.locator('[data-ob="primary"]');

  await page.goto(BASE + '/');
  await welcome.waitFor();
  step({ welcomeShown: true, tabbar: await page.locator('[data-tabbar]').count() });
  // Welcome pages until the intake appears.
  for (let i = 1; i <= 6; i++) {
    if (await page.locator('main[data-screen="intake"]').count()) break;
    const c = (await count.textContent())?.trim();
    await m13Shot(p, `welcome-${i}`, { count: c, primary: (await primary.textContent())?.trim() },
      { scope: '[data-screen="welcome"]' });
    await primary.click();
  }
  await page.locator('main[data-screen="intake"]').waitFor();
  await m13Shot(p, 'welcome-intake', {}, { scope: 'main[data-screen="intake"]' });
  await page.locator('main[data-screen="intake"] [data-intake-skip]').click();
  await page.locator('[data-permission="camera"]').waitFor();
  await m13Shot(p, 'welcome-perm-camera', { count: (await count.textContent())?.trim(),
    notNow: await page.locator('[data-ob="not-now"]').count() }, { scope: '[data-screen="welcome"]' });
  await primary.click();
  await page.locator('[data-ob="granted"]').waitFor();
  await m13Shot(p, 'welcome-perm-camera-allowed', { primary: (await primary.textContent())?.trim() },
    { scope: '[data-screen="welcome"]' });
  await primary.click();
  await page.locator('[data-cal]').first().waitFor();
  await m13Shot(p, 'today-fresh', {
    todoCard: await m13Visible(page, '[data-todo-card]'),
    filledPrimary: await page.evaluate(() =>
      [...document.querySelectorAll('main button')].filter((b) => {
        if (b.getClientRects().length === 0) return false;
        const bg = getComputedStyle(b).backgroundColor;
        const m = /rgba?\((\d+), (\d+), (\d+)/.exec(bg);
        return m && +m[1] > 200 && +m[2] > 80 && +m[2] < 160 && +m[3] < 80;
      }).map((b) => b.textContent.trim().slice(0, 30))),
  });
  await page.reload();
  await page.locator('[data-cal]').first().waitFor();
  step({ afterReloadWelcome: await welcome.count() });

  // Settings, owner off.
  await page.locator('[data-tab="settings"]').click();
  await page.locator('main[data-screen="settings"]').waitFor();
  const settingsHooks = {};
  for (const h of ['data-todos-open', 'data-devlog', 'data-about-open', 'data-selfcheck-open',
    'data-whats-new-open'])
    settingsHooks[h] = await page.locator(`main[data-screen="settings"] [${h}]`).count();
  await m13Shot(p, 'settings-owner-off', { hooks: settingsHooks }, { fullPage: true });

  // Self-check, owner off.
  await page.locator('[data-selfcheck-open]').scrollIntoViewIfNeeded();
  await page.locator('[data-selfcheck-open]').click();
  await page.locator('main[data-screen="selfcheck"]').waitFor();
  let summaryText = '';
  for (let i = 0; i < 150; i++) {
    summaryText = (await page.locator('[data-selfcheck-summary]').textContent())?.trim() ?? '';
    if (/^All \d+ ready$|need/.test(summaryText)) break;
    await page.clock.runFor(500);
    await page.waitForTimeout(200);
  }
  const rows = await page.locator('[data-check]').evaluateAll((els) =>
    els.map((e) => ({ id: e.getAttribute('data-check'), state: e.getAttribute('data-state'),
      text: e.textContent.trim().replace(/\s+/g, ' ').slice(0, 120) })));
  await m13Shot(p, 'selfcheck-owner-off', { summary: summaryText, rows }, { fullPage: true });
  await page.locator('main[data-screen="selfcheck"] .back-btn').first().click();
  await page.locator('main[data-screen="settings"]').waitFor();

  // What's New tour replay, owner off.
  await page.locator('[data-whats-new-open]').scrollIntoViewIfNeeded();
  await page.locator('[data-whats-new-open]').click();
  const tour = page.locator('[data-tour="whats-new"]');
  await tour.waitFor();
  const tourPages = [];
  for (let i = 1; i <= 10; i++) {
    const c = (await tour.locator('[data-wn="count"]').textContent())?.trim();
    const title = (await tour.locator('[data-wn="title"]').first().textContent().catch(() => ''))?.trim();
    tourPages.push({ c, title });
    if (i === 1) await m13Shot(p, 'tour-1', { count: c, version: (await tour.locator('[data-wn="version"]').textContent().catch(() => null))?.trim() });
    const next = tour.locator('[data-wn="next"]');
    if (!(await next.count())) break;
    const label = (await next.textContent())?.trim();
    if (/done/i.test(label ?? '')) {
      await m13Shot(p, 'tour-last', { count: c, title });
      await next.click();
      break;
    }
    await next.click();
  }
  step({ tourPages });

  // About, owner off.
  await page.locator('main[data-screen="settings"]').waitFor();
  await page.locator('[data-about-open]').scrollIntoViewIfNeeded();
  await page.locator('[data-about-open]').click();
  const about = page.locator('main[data-screen="about"]');
  await about.waitFor();
  const version = about.locator('[data-about-version]');
  await m13Shot(p, 'about-owner-off', { version: (await version.textContent())?.trim(),
    text: (await about.innerText()).replace(/\s+/g, ' ').slice(0, 600) }, { fullPage: true });

  // 7 taps → Owner tools → on.
  for (let i = 0; i < 7; i++) await version.click();
  const sw = page.locator('[data-setting="owner-tools"]');
  await sw.waitFor();
  await sw.click();
  await page.waitForTimeout(300);
  await m13Shot(p, 'about-owner-on', { version: (await version.textContent())?.trim(),
    checked: await sw.getAttribute('aria-checked') });
  await about.locator('.back-btn').click();
  await page.locator('main[data-screen="settings"]').waitFor();
  const onHooks = {};
  for (const h of ['data-todos-open', 'data-devlog', 'data-about-open', 'data-selfcheck-open'])
    onHooks[h] = await page.locator(`main[data-screen="settings"] [${h}]`).count();
  await m13Shot(p, 'settings-owner-on', { hooks: onHooks }, { fullPage: true });

  flow.offsite = offsite;
  flow.spoken = await page.evaluate(() => window.__spoken);
  flow.console = [...log];
  results.push(flow);
  await ctx.close();
}

// ---------------------------------------------------------------------------------------------
// M13b verify (task 20): one-arm sets in the wired app at 390×844. Manual row (Right → Next arm →
// Left → Set done → Rest Fix per side → Summary / Calendar day / History), the camera view with the
// row fixture player (right clip counts, "Step into frame" strip, Next arm → left), the 1.15.1
// What's New pages + the K2 to-do guide. Writes docs/screenshots/m13b-verify-*.png.
const M13B_ROW_CLIPS = {
  right: '/fixtures/landmarks/row/synthetic-01__reps-4__partials-0.json',
  left: '/fixtures/landmarks/row/synthetic-03-left__reps-4__partials-0.json',
};

async function m13bPhone(browser, { owner = false, handsFree = true, rowPlayer = false } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    ignoreHTTPSErrors: true,
    permissions: ['camera'],
    reducedMotion: 'reduce',
  });
  const offsite = [];
  await ctx.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === 'localhost' || url.protocol === 'data:' || url.protocol === 'blob:')
      return route.continue();
    offsite.push(url.href);
    return route.abort();
  });
  // Fresh-DB defaults as e2e/fixtures.ts: intake skipped, no warm-ups, owner as asked, hands-free.
  await ctx.addInitScript((o) => {
    const proto = IDBFactory.prototype;
    const open = proto.open;
    let fresh = false;
    proto.open = function (name, version) {
      const req = version === undefined ? open.call(this, name) : open.call(this, name, version);
      if (name !== 'gym-clean') return req;
      req.addEventListener('upgradeneeded', (e) => { if (e.oldVersion === 0) fresh = true; });
      req.addEventListener('success', () => {
        if (!fresh) return;
        const db = req.result;
        if (!db.objectStoreNames.contains('settings')) return;
        fresh = false;
        const s = db.transaction('settings', 'readwrite').objectStore('settings');
        s.put({ key: 'intakeSkipped', value: Date.now() });
        s.put({ key: 'permissionCatchUp', value: '1.15.1' });
        s.put({ key: 'trainerKit', value: { warmups: 'off' } });
        if (o.owner) s.put({ key: 'ownerMode', value: { on: true, setAt: Date.now(), by: 'existing' } });
        if (!o.handsFree) s.put({ key: 'handsFree', value: false });
      });
      return req;
    };
  }, { owner, handsFree });
  await ctx.addInitScript(() => {
    window.__spoken = [];
    window.__clip = 'right';
    window.__noPerson = false;
    window.__playing = false;
    window.__clipDone = 0;
    class FakeUtterance extends EventTarget {
      constructor(text) { super(); this.text = text; this.lang = ''; this.rate = 1; this.volume = 1; this.voice = null; this.pitch = 1; }
    }
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: FakeUtterance, configurable: true });
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak: (u) => {
          if (u.text && u.volume !== 0) window.__spoken.push(u.text);
          setTimeout(() => u.dispatchEvent(new Event('end')), 300);
        },
        cancel: () => {}, pause: () => {}, resume: () => {}, getVoices: () => [],
        addEventListener: () => {}, speaking: false, pending: false, paused: false,
      },
    });
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: async () => ({ addEventListener: () => {}, release: async () => {} }) },
    });
  });
  if (rowPlayer)
    await ctx.route(/\/src\/pose\/landmarker\.ts/, (route) =>
      route.fulfill({
        contentType: 'application/javascript',
        body: `
          export async function createPoseTracker() {
            const clips = {
              right: await (await fetch(${JSON.stringify(M13B_ROW_CLIPS.right)})).json(),
              left: await (await fetch(${JSON.stringify(M13B_ROW_CLIPS.left)})).json(),
            };
            let idx = 0;
            return {
              delegate: 'CPU',
              detect(_v, t) {
                if (window.__noPerson) return null;
                const frames = clips[window.__clip];
                if (!window.__playing) { idx = 0; return { ...frames[0], t }; }
                const f = frames[idx++];
                if (idx >= frames.length) { window.__playing = false; window.__clipDone++; idx = 0; }
                return { ...f, t };
              },
              close() {},
            };
          }`,
      }),
    );
  const page = await ctx.newPage();
  const log = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') log.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => log.push(`pageerror: ${e.message}`));
  return { ctx, page, log, offsite };
}

/** Sizes that matter at 2 m: side label, count, buttons; plus small text and small targets. */
async function m13bSizes(page, scope = 'body') {
  return page.evaluate((scope) => {
    const root = document.querySelector(scope) ?? document.body;
    const vis = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
    const px = (e) => parseFloat(getComputedStyle(e).fontSize);
    const pick = (sel) => [...root.querySelectorAll(sel)].filter(vis).map((e) => ({
      text: e.textContent.trim().replace(/\s+/g, ' ').slice(0, 40), fontPx: px(e),
      h: Math.round(e.getBoundingClientRect().height), w: Math.round(e.getBoundingClientRect().width),
    }));
    const smallText = [];
    for (const el of root.querySelectorAll('*')) {
      if (!vis(el)) continue;
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (own && px(el) < 20) smallText.push(`${el.tagName.toLowerCase()}.${el.className}: "${el.textContent.trim().slice(0, 30)}" ${px(el)}px`);
    }
    const smallTargets = [...root.querySelectorAll('button, [role=button], a, input, select')]
      .filter(vis).filter((e) => { const r = e.getBoundingClientRect(); return r.height < 56 || r.width < 56; })
      .map((e) => `${(e.getAttribute('aria-label') ?? e.textContent).trim().slice(0, 30)} ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`);
    return {
      sideLabel: pick('[data-side-label]'), sideDone: pick('[data-side-done]'),
      reps: pick('[data-stepper="reps"] [aria-label="Reps"], .rep-num[data-reps]'),
      nextArm: pick('button'), smallText: smallText.slice(0, 25), smallTargets: smallTargets.slice(0, 25),
    };
  }, scope);
}

async function m13bShot(p, name, extra = {}, opts = {}) {
  await p.page.waitForTimeout(350);
  const sizes = await m13bSizes(p.page, opts.scope);
  sizes.nextArm = sizes.nextArm.filter((b) => /Next arm|Set done|Next leg/.test(b.text));
  await shot(p.page, p.log, `m13b-verify-${name}`, { sizes, ...extra });
  if (opts.fullPage)
    await p.page.screenshot({ path: `${OUT}/m13b-verify-${name}-full.png`, fullPage: true });
}

async function m13bSetReps(page, n) {
  const val = page.getByLabel('Reps', { exact: true });
  const now = Number(await val.innerText());
  const btn = page.getByRole('button', { name: n > now ? 'Reps plus' : 'Reps minus' });
  for (let i = 0; i < Math.abs(n - now); i++) await btn.click();
}

async function m13bManual(browser) {
  const p = await m13bPhone(browser);
  const { page } = p;
  const flow = { flow: 'm13b-manual', steps: [] };
  const step = (s) => flow.steps.push(s);
  await page.clock.install({ time: new Date(2026, 10, 17, 18, 0, 0) });
  await page.goto(BASE + '/');
  await page.clock.pauseAt(new Date(2026, 10, 17, 18, 0, 5));
  await page.getByRole('button', { name: /Pull A/ }).first().waitFor();
  await m13bShot(p, 'today', {}, { fullPage: true });
  await page.getByRole('button', { name: /Pull A/ }).first().click();
  await page.getByRole('button', { name: 'Start workout' }).click();
  await page.getByRole('heading', { name: 'One-Arm Dumbbell Row' }).waitFor();
  await page.clock.runFor(1500);
  await m13bShot(p, 'right-manual', {
    setDoneCount: await page.getByRole('button', { name: 'Set done' }).count(),
    spoken: await page.evaluate(() => [...window.__spoken]),
  });
  await m13bSetReps(page, 12);
  await page.clock.runFor(40_000);
  await page.getByRole('button', { name: 'Next arm' }).click();
  await page.clock.runFor(1000);
  await m13bShot(p, 'left-manual', {
    sideDone: (await page.locator('[data-side-done]').textContent())?.trim(),
    nextArmCount: await page.getByRole('button', { name: 'Next arm' }).count(),
  });
  await m13bSetReps(page, 11);
  await page.clock.runFor(35_000);
  await page.getByRole('button', { name: 'Set done' }).click();
  await page.locator('[data-rest-clock]').waitFor();
  await page.clock.runFor(1000);
  const restInfo = async () => ({
    today: (await page.locator('[data-today]').allTextContents()).map((t) => t.trim()),
    lastSet: (await page.locator('[data-lsc="panel"]').textContent())?.trim().replace(/\s+/g, ' '),
  });
  await m13bShot(p, 'rest', await restInfo(), { fullPage: true });
  const fix = page.locator('[data-lsc="panel"]');
  await fix.locator('[data-lsc="fix"]').click();
  await fix.locator('[data-lsc="side-left"]').click();
  await m13bShot(p, 'rest-fix-left', {
    sideButtons: await fix.locator('[data-lsc^="side-"]').evaluateAll((els) => els.map((e) => ({
      id: e.getAttribute('data-lsc'), pressed: e.getAttribute('aria-pressed'),
      h: Math.round(e.getBoundingClientRect().height), w: Math.round(e.getBoundingClientRect().width) }))),
  });
  await fix.locator('[data-lsc="reps-minus"]').click();
  await fix.locator('[data-lsc="save"]').click();
  await page.waitForTimeout(300);
  await m13bShot(p, 'rest-fixed', await restInfo());
  step({ setsAfterFix: await page.evaluate(() => new Promise((res) => {
    const o = indexedDB.open('gym-clean');
    o.onsuccess = () => { const r = o.result.transaction('sets').objectStore('sets').getAll(); r.onsuccess = () => res(r.result.map((s) => ({ ex: s.exerciseId, reps: s.reps, sides: s.sides }))); };
  })) });
  // End workout → Summary.
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Paused' });
  await sheet.getByRole('button', { name: 'End workout' }).click();
  await sheet.getByRole('button', { name: 'Tap again to end' }).click();
  await page.getByRole('heading', { name: 'Workout done' }).waitFor();
  await m13bShot(p, 'summary', {
    rowLine: (await page.locator('main').innerText()).split('\n').filter((l) => /R \d+ · L \d+/.test(l)),
  }, { fullPage: true });
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.locator('[data-tab="calendar"]').click();
  await page.locator('[data-cal-day="2026-11-17"]').click();
  const day = page.locator('main[data-screen="calendar-day"]');
  await day.waitFor();
  const rowEx = day.locator('[data-cal-ex="One-Arm_Dumbbell_Row"]');
  await m13bShot(p, 'calendar-day', { rowText: (await rowEx.innerText()).replace(/\s+/g, ' ') }, { fullPage: true });
  await rowEx.locator('[data-cal-history]').click();
  await page.locator('main[data-screen="history"][data-view="detail"]').waitFor();
  await m13bShot(p, 'history', {
    first: (await page.locator('[data-history-session]').first().innerText()).replace(/\s+/g, ' ').slice(0, 200),
  }, { fullPage: true });
  flow.spoken = await page.evaluate(() => window.__spoken);
  flow.offsite = p.offsite;
  flow.console = [...p.log];
  results.push(flow);
  await p.ctx.close();
}

async function m13bCamera(browser) {
  const p = await m13bPhone(browser, { handsFree: false, rowPlayer: true });
  const { page } = p;
  const flow = { flow: 'm13b-camera', steps: [] };
  await page.goto(BASE + '/');
  await page.getByRole('button', { name: /Pull A/ }).first().click();
  await page.getByRole('button', { name: 'Start workout' }).click();
  await page.getByRole('heading', { name: 'One-Arm Dumbbell Row' }).waitFor();
  await page.getByRole('button', { name: 'Camera', exact: true }).click();
  const cam = page.getByRole('dialog', { name: 'Camera' });
  await cam.locator('.rep-panel').waitFor();
  await page.waitForFunction(() => document.querySelector('[role=dialog][data-person="true"]'), null, { timeout: 30_000 });
  const camInfo = async () => ({
    side: (await cam.locator('.rep-panel [data-side-label]').textContent())?.trim(),
    reps: await cam.locator('.rep-num[data-reps]').getAttribute('data-reps'),
    strip: await cam.locator('[data-frame-strip]').getAttribute('data-frame-strip'),
    cardVisible: await cam.locator('.cam-setup').isVisible(),
  });
  await m13bShot(p, 'camera-right-start', await camInfo(), { scope: '[role=dialog]' });
  await page.evaluate(() => { window.__clip = 'right'; window.__playing = true; });
  await page.waitForFunction(() => window.__clipDone >= 1, null, { timeout: 90_000 });
  await page.waitForTimeout(500);
  await m13bShot(p, 'camera-right', await camInfo(), { scope: '[role=dialog]' });
  await page.evaluate(() => { window.__noPerson = true; });
  await page.waitForFunction(() => document.querySelector('[data-frame-strip="shown"]'), null, { timeout: 10_000 });
  await page.waitForTimeout(3000);
  const sb = await cam.locator('[data-frame-strip]').boundingBox();
  const st = await cam.locator('.cam-stage').boundingBox();
  await m13bShot(p, 'camera-strip', { ...(await camInfo()), stripBox: sb, stageBox: st,
    stripFontPx: await cam.locator('[data-frame-strip]').evaluate((e) => parseFloat(getComputedStyle(e).fontSize)),
    stripText: (await cam.locator('[data-frame-strip]').textContent())?.trim() }, { scope: '[role=dialog]' });
  await page.evaluate(() => { window.__noPerson = false; });
  await page.waitForFunction(() => document.querySelector('[data-frame-strip="hidden"]'), null, { timeout: 10_000 });
  await cam.getByRole('button', { name: 'Next arm' }).click();
  await page.waitForTimeout(900);
  await page.evaluate(() => { window.__clip = 'left'; window.__playing = true; });
  await page.waitForFunction(() => window.__clipDone >= 2, null, { timeout: 90_000 });
  await page.waitForTimeout(500);
  await m13bShot(p, 'camera-left', await camInfo(), { scope: '[role=dialog]' });
  flow.spoken = await page.evaluate(() => window.__spoken);
  flow.offsite = p.offsite;
  flow.console = [...p.log];
  results.push(flow);
  await p.ctx.close();
}

async function m13bTour(browser) {
  const p = await m13bPhone(browser, { owner: true });
  const { page } = p;
  const flow = { flow: 'm13b-tour', pages: [] };
  await page.clock.install({ time: new Date(2026, 10, 17, 18, 0, 0) });
  await page.goto(BASE + '/');
  await page.locator('[data-cal]').first().waitFor();
  // An update from 1.15.0: one finished session, the 1.15.0 tour seen.
  const t0 = new Date(2026, 10, 13, 18, 0, 0).getTime();
  await page.evaluate(({ t0 }) => new Promise((res, rej) => {
    const o = indexedDB.open('gym-clean');
    o.onerror = () => rej(o.error);
    o.onsuccess = () => {
      const tx = o.result.transaction(['sessions', 'sets', 'settings'], 'readwrite');
      tx.objectStore('settings').put({ key: 'whatsNew', value: { seenRelease: '1.15.0' } });
      tx.objectStore('sessions').put({ sessionId: 's1', dayId: 'push-a', startedAt: t0, endedAt: t0 + 2_400_000, setsDone: 1, totalVolumeKg: 0, restOverruns: 0 });
      tx.objectStore('sets').put({ sessionId: 's1', exerciseId: 'Dumbbell_Bench_Press', setIndex: 0, reps: 10, weightKg: 20, startedAt: t0 + 60_000, endedAt: t0 + 90_000 });
      tx.oncomplete = () => { o.result.close(); res(true); };
      tx.onerror = () => rej(tx.error);
    };
  }), { t0 });
  await page.reload();
  const tour = page.locator('[data-tour="whats-new"]');
  await tour.waitFor({ timeout: 15_000 });
  for (let i = 1; i <= 8; i++) {
    const c = (await tour.locator('[data-wn="count"]').textContent())?.trim();
    const title = (await tour.locator('[data-wn="title"]').first().textContent().catch(() => ''))?.trim();
    const version = (await tour.locator('[data-wn="version"]').textContent().catch(() => null))?.trim();
    flow.pages.push({ c, title, version });
    await m13bShot(p, `tour-${i}`, { count: c, title, version }, { scope: '[data-tour="whats-new"]' });
    const next = tour.locator('[data-wn="next"]');
    if (!(await next.count())) break;
    const label = (await next.textContent())?.trim() ?? '';
    await next.click();
    if (/done/i.test(label)) break;
    await page.waitForTimeout(250);
  }
  // Settings → To-dos → the K2 guide.
  await page.locator('[data-tab="settings"]').click();
  await page.locator('main[data-screen="settings"]').waitFor();
  const todosOpen = page.locator('main[data-screen="settings"] [data-todos-open]').first();
  await todosOpen.scrollIntoViewIfNeeded();
  await todosOpen.click();
  await page.waitForTimeout(500);
  const topic = page.locator('[data-todo-topic="one-arm-sets"]');
  flow.k2Topic = await topic.count();
  if (flow.k2Topic) {
    await topic.first().scrollIntoViewIfNeeded();
    await m13bShot(p, 'todos', { text: (await topic.first().innerText()).replace(/\s+/g, ' ').slice(0, 200) });
    await topic.first().click();
    await page.waitForTimeout(400);
    await m13bShot(p, 'todo-k2', { text: (await page.locator('main').innerText()).replace(/\s+/g, ' ').slice(0, 400) }, { fullPage: true });
  }
  flow.offsite = p.offsite;
  flow.console = [...p.log];
  results.push(flow);
  await p.ctx.close();
}

async function m13b(browser, only) {
  if (!only || only === 'manual') await m13bManual(browser);
  if (!only || only === 'camera') await m13bCamera(browser);
  if (!only || only === 'tour') await m13bTour(browser);
}

// ------------------------------------- 1.15.2 "Coach acts": rules-routed change + tour page
async function m1152Phone(browser) {
  const p = await m13bPhone(browser);
  // Fake GymBrain as e2e/native-fakes.ts (made-up replies); records every respond request.
  await p.page.addInitScript(() => {
    const state = { requests: [], availabilityCalls: 0 };
    window.__gymBrain = state;
    const plugin = {
      availability: () => { state.availabilityCalls++; return Promise.resolve({ available: true }); },
      respond: (req) => {
        state.requests.push(JSON.parse(JSON.stringify(req)));
        return Promise.resolve({ text: 'Made-up model reply.', toolCalls: [], latencyMs: 420 });
      },
      prewarm: () => Promise.resolve({}),
      measure: () => Promise.resolve({ instructions: 1180, tools: 1420, prompt: 950, contextSize: 8192 }),
    };
    const cap = window.Capacitor ?? {};
    cap.isNativePlatform = () => true;
    cap.getPlatform = () => 'ios';
    cap.Plugins = { ...(cap.Plugins ?? {}), GymBrain: plugin };
    window.Capacitor = cap;
  });
  return p;
}

async function m1152Seed(page, seenRelease) {
  const t0 = new Date(2026, 10, 11, 18, 0, 0).getTime();
  await page.evaluate(({ t0, seenRelease }) => new Promise((res, rej) => {
    const o = indexedDB.open('gym-clean');
    o.onerror = () => rej(o.error);
    o.onsuccess = () => {
      const tx = o.result.transaction(['sessions', 'sets', 'settings'], 'readwrite');
      tx.objectStore('settings').put({ key: 'whatsNew', value: { seenRelease } });
      tx.objectStore('settings').put({ key: 'permissionCatchUp', value: '1.16.1' });
      tx.objectStore('sessions').put({ sessionId: 's1', dayId: 'push-a', startedAt: t0, endedAt: t0 + 2_400_000, setsDone: 1, totalVolumeKg: 0, restOverruns: 0 });
      tx.objectStore('sets').put({ sessionId: 's1', exerciseId: 'Dumbbell_Bench_Press', setIndex: 0, reps: 10, weightKg: 20, startedAt: t0 + 60_000, endedAt: t0 + 90_000 });
      tx.oncomplete = () => { o.result.close(); res(true); };
      tx.onerror = () => rej(tx.error);
    };
  }), { t0, seenRelease });
  await page.reload();
}

async function m1152Coach(browser) {
  const p = await m1152Phone(browser);
  const { page } = p;
  const flow = { flow: 'm1152-coach' };
  await page.clock.install({ time: new Date(2026, 10, 13, 18, 0, 0) });
  await page.goto(BASE + '/');
  // Native first open shows the permission catch-up (seeded as the current release); let the DB exist, then seed.
  await page.locator('main').first().waitFor();
  await page.waitForTimeout(1500);
  await m1152Seed(page, '1.16.1');
  await page.locator('[data-cal]').first().waitFor();
  flow.tourOpen = await page.locator('[data-tour="whats-new"]').count();
  await page.locator('[data-tab="coach"]').click();
  const coach = page.locator('[data-screen="coach"]');
  await coach.waitFor();
  await page.waitForFunction(() => (window.__gymBrain?.availabilityCalls ?? 0) > 0, null, { timeout: 15_000 });
  const items = coach.locator('li.chat-item-coach');
  const before = await items.count();
  const users = coach.locator('.cs-msg-user');
  const mine = await users.count();
  for (let i = 0; i < 10 && (await users.count()) === mine; i++) {
    await coach.getByLabel('Ask the coach').fill('Make today lighter');
    await coach.getByRole('button', { name: 'Send' }).click();
    await page.waitForTimeout(600);
  }
  await page.waitForFunction(({ n }) => document.querySelectorAll('[data-screen="coach"] li.chat-item-coach').length > n, { n: before }, { timeout: 10_000 });
  await page.waitForTimeout(500);
  const reply = items.last();
  const card = reply.locator('[data-proposal]');
  await card.scrollIntoViewIfNeeded();
  flow.badge = (await reply.locator('[data-chat-source]').textContent().catch(() => null))?.trim();
  flow.badgeSource = await reply.locator('[data-chat-source]').getAttribute('data-chat-source').catch(() => null);
  flow.replyText = (await reply.innerText()).replace(/\s+/g, ' ').slice(0, 300);
  flow.cardVisible = await card.isVisible();
  flow.applyBtn = await card.getByRole('button', { name: 'Apply' }).boundingBox();
  flow.modelRequests = await page.evaluate(() => window.__gymBrain.requests.length);
  // The card is taller than one screen: one shot with the bubble + badge, one with Apply.
  await coach.locator('.cs-msg-user').last().evaluate((e) => e.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(350);
  await shot(page, p.log, 'm1152-verify-coach-rules-badge', {
    sizes: await m13bSizes(page, '[data-screen="coach"]'), badge: flow.badge, modelRequests: flow.modelRequests,
  });
  const apply = card.getByRole('button', { name: 'Apply' });
  await apply.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(350);
  flow.applyOnScreen = await apply.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height), w: Math.round(r.width), hitIsButton: el === hit || el.contains(hit) };
  });
  await shot(page, p.log, 'm1152-verify-coach-rules-apply', {
    sizes: await m13bSizes(page, '[data-screen="coach"]'), applyOnScreen: flow.applyOnScreen,
  });
  await card.getByRole('button', { name: 'Apply' }).click();
  await card.locator('[data-card-status="applied"]').waitFor();
  flow.applied = (await card.locator('[data-card-status="applied"]').textContent())?.trim();
  await shot(page, p.log, 'm1152-verify-coach-rules-applied', { applied: flow.applied });
  await card.getByRole('button', { name: 'Undo' }).click();
  await card.locator('[data-card-status="undone"]').waitFor();
  flow.undone = (await card.locator('[data-card-status="undone"]').textContent())?.trim();
  flow.modelRequestsAfter = await page.evaluate(() => window.__gymBrain.requests.length);
  flow.spoken = await page.evaluate(() => window.__spoken);
  flow.offsite = p.offsite;
  flow.console = [...p.log];
  results.push(flow);
  await p.ctx.close();
}

async function m1152Tour(browser) {
  const p = await m1152Phone(browser);
  const { page } = p;
  const flow = { flow: 'm1152-tour', pages: [] };
  await page.clock.install({ time: new Date(2026, 10, 13, 18, 0, 0) });
  await page.goto(BASE + '/');
  await page.locator('main').first().waitFor();
  await page.waitForTimeout(1500);
  await m1152Seed(page, '1.15.1');
  const tour = page.locator('[data-tour="whats-new"]');
  await tour.waitFor({ timeout: 15_000 });
  for (let i = 1; i <= 4; i++) {
    const c = (await tour.locator('[data-wn="count"]').textContent().catch(() => null))?.trim();
    const title = (await tour.locator('[data-wn="title"]').first().textContent().catch(() => ''))?.trim();
    const version = (await tour.locator('[data-wn="version"]').textContent().catch(() => null))?.trim();
    const text = (await tour.innerText()).replace(/\s+/g, ' ').slice(0, 400);
    flow.pages.push({ c, title, version, text });
    await page.waitForTimeout(350);
    await shot(page, p.log, `m1152-verify-whats-new-${i}`, {
      count: c, title, version, sizes: await m13bSizes(page, '[data-tour="whats-new"]'),
    });
    const next = tour.locator('[data-wn="next"]');
    if (!(await next.count())) break;
    const label = (await next.textContent())?.trim() ?? '';
    flow.nextLabel = label;
    if (/done|try/i.test(label)) break;
    await next.click();
    await page.waitForTimeout(250);
  }
  flow.offsite = p.offsite;
  flow.console = [...p.log];
  results.push(flow);
  await p.ctx.close();
}

async function m1152(browser, only) {
  if (!only || only === 'coach') await m1152Coach(browser);
  if (!only || only === 'tour') await m1152Tour(browser);
}

// ------------------------------------------------- M13c verify (task 21): Library, abs, glow
// The wired app at 390×844 (DPR 2), clock on Wed 18 Nov 2026 18:00, fresh DB with the e2e
// defaults (intake skipped, no warm-ups), speech mocked with three English voices, pose model
// replaced by the synthetic curl fixture player (Practice), a fake food classifier (Fuel photo).
// Every request off localhost is aborted and recorded. docs/screenshots/m13c-verify-*.png.
const M13C_AT = new Date(2026, 10, 18, 18, 0).getTime();
const M13C_CURL = '/fixtures/landmarks/curl/synthetic-01__reps-3__partials-1.json';
const M13C_VOICES = [
  { name: 'Samantha', lang: 'en-US', default: true, localService: true },
  { name: 'Daniel', lang: 'en-GB', default: false, localService: true },
  { name: 'Fred', lang: 'en-US', default: false, localService: true },
];

async function m13cPhone(browser, { fresh = false, reducedMotion = 'no-preference', owner = false } = {}) {
  const release = JSON.parse(execFileSync('cat', ['package.json'], { encoding: 'utf8' })).version;
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    ignoreHTTPSErrors: true,
    permissions: ['camera'],
    reducedMotion,
  });
  const offsite = [];
  await ctx.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === 'localhost' || url.protocol === 'data:' || url.protocol === 'blob:')
      return route.continue();
    offsite.push(url.href);
    return route.abort();
  });
  if (!fresh)
    await ctx.addInitScript((o) => {
      const proto = IDBFactory.prototype;
      const open = proto.open;
      let isNew = false;
      proto.open = function (name, version) {
        const req = version === undefined ? open.call(this, name) : open.call(this, name, version);
        if (name !== 'gym-clean') return req;
        req.addEventListener('upgradeneeded', (e) => { if (e.oldVersion === 0) isNew = true; });
        req.addEventListener('success', () => {
          if (!isNew) return;
          const db = req.result;
          if (!db.objectStoreNames.contains('settings')) return;
          isNew = false;
          const s = db.transaction('settings', 'readwrite').objectStore('settings');
          s.put({ key: 'intakeSkipped', value: Date.now() });
          s.put({ key: 'permissionCatchUp', value: o.release });
          s.put({ key: 'trainerKit', value: { warmups: 'off' } });
          if (o.owner) s.put({ key: 'ownerMode', value: { on: true, setAt: Date.now(), by: 'existing' } });
        });
        return req;
      };
    }, { release, owner });
  await ctx.addInitScript((voices) => {
    window.__spoken = [];
    window.__fakeFoodResult = [];
    window.__gymCleanFakeFoodClassifier = { classify: () => window.__fakeFoodResult };
    class FakeUtterance extends EventTarget {
      constructor(text) { super(); this.text = text; this.lang = ''; this.rate = 1; this.volume = 1; this.voice = null; this.pitch = 1; }
    }
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: FakeUtterance, configurable: true });
    const synth = new EventTarget();
    Object.assign(synth, {
      speak: (u) => {
        if (u.text && u.volume !== 0) window.__spoken.push(u.text);
        setTimeout(() => u.dispatchEvent(new Event('end')), 300);
      },
      cancel: () => {}, pause: () => {}, resume: () => {}, getVoices: () => voices,
      speaking: false, pending: false, paused: false,
    });
    Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: synth });
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: async () => ({ addEventListener: () => {}, release: async () => {} }) },
    });
    for (const k of ['share', 'canShare'])
      Object.defineProperty(navigator, k, { configurable: true, value: undefined });
  }, M13C_VOICES);
  // Practice: the synthetic curl fixture (3 reps, 1 partial) played once when __playing is set.
  await ctx.route(/\/src\/pose\/landmarker\.ts/, (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `
        export async function createPoseTracker() {
          const frames = await (await fetch(${JSON.stringify(M13C_CURL)})).json();
          let idx = 0;
          window.__clipDone = 0;
          return {
            delegate: 'CPU',
            detect(_v, t) {
              if (!window.__playing) { idx = 0; return { ...frames[0], t }; }
              const f = frames[idx++];
              if (idx >= frames.length) { window.__playing = false; window.__clipDone++; idx = 0; }
              return { ...f, t };
            },
            close() {},
          };
        }`,
    }),
  );
  const page = await ctx.newPage();
  const log = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') log.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => log.push(`pageerror: ${e.message}`));
  m13cPage = page;
  await page.clock.install({ time: M13C_AT });
  await page.goto(BASE + '/');
  if (!fresh) await page.locator('[data-cal]').first().waitFor();
  return { ctx, page, log, offsite };
}

/** Smallest text, buttons/inputs under 56px tall, text under 20px (visible, in the viewport). */
async function m13cSizes(page, scope = 'body') {
  return page.evaluate((scope) => {
    const root = document.querySelector(scope) ?? document.body;
    const vis = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
    const inView = (e) => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
    let minFont = Infinity;
    let minFontText = '';
    const smallText = [];
    for (const el of root.querySelectorAll('*')) {
      if (el.closest('svg') || !vis(el) || !inView(el)) continue;
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (!own) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      if (fs < minFont) { minFont = fs; minFontText = el.textContent.trim().slice(0, 40); }
      if (fs < 20) smallText.push(`"${el.textContent.trim().replace(/\s+/g, ' ').slice(0, 30)}" ${fs}px`);
    }
    const smallTargets = [...root.querySelectorAll('button, [role=button], a[href], input:not([type=file]), select, [role=switch]')]
      .filter((e) => vis(e) && inView(e))
      .filter((e) => e.getBoundingClientRect().height < 56)
      .map((e) => `${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 30)} ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height * 10) / 10}`);
    return { minFont, minFontText, smallText: smallText.slice(0, 12), smallTargets: smallTargets.slice(0, 12) };
  }, scope);
}

async function m13cShot(p, name, extra = {}, opts = {}) {
  await p.page.waitForTimeout(opts.wait ?? 450);
  const sizes = await m13cSizes(p.page, opts.scope);
  await shot(p.page, p.log, `m13c-verify-${name}`, { sizes, ...extra });
}

/** The ::before glow of a screen root and every 'ambient-drift' animation's play state. */
async function m13cGlow(page, sel) {
  return page.evaluate((sel) => {
    const root = document.querySelector(sel);
    if (!root) return null;
    const cs = getComputedStyle(root, '::before');
    return {
      content: cs.content, animationName: cs.animationName, playState: cs.animationPlayState,
      transform: cs.transform, rootBg: getComputedStyle(root).backgroundColor,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      anims: document.getAnimations().filter((a) => a.animationName === 'ambient-drift').map((a) => a.playState),
      ambient: document.documentElement.getAttribute('data-ambient'),
      background: document.documentElement.getAttribute('data-background'),
    };
  }, sel);
}

async function m13cPutRows(page, store, rows) {
  for (let i = 0; i < 60; i++) {
    const ok = await page.evaluate(({ store, rows }) => new Promise((resolve) => {
      const open = indexedDB.open('gym-clean');
      open.onerror = () => resolve(false);
      open.onsuccess = () => {
        const d = open.result;
        if (!d.objectStoreNames.contains(store)) { d.close(); return resolve(false); }
        const tx = d.transaction(store, 'readwrite');
        for (const r of rows) tx.objectStore(store).put(r);
        tx.oncomplete = () => { d.close(); resolve(true); };
        tx.onerror = () => resolve(false);
      };
    }), { store, rows });
    if (ok) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`could not put rows into ${store}`);
}

async function m13cCount(page, store) {
  return page.evaluate((store) => new Promise((resolve) => {
    const open = indexedDB.open('gym-clean');
    open.onsuccess = () => {
      const d = open.result;
      if (!d.objectStoreNames.contains(store)) { d.close(); return resolve(-1); }
      const rq = d.transaction(store).objectStore(store).count();
      rq.onsuccess = () => { d.close(); resolve(rq.result); };
      rq.onerror = () => resolve(-2);
    };
    open.onerror = () => resolve(-3);
  }), store);
}

let m13cPage = null;
async function m13cStep(flow, name, fn) {
  try {
    const r = await fn();
    flow.steps.push({ step: name, ok: true, ...(r ?? {}) });
  } catch (e) {
    const failShot = `test-results/m13c-verify-fail-${name}.png`;
    mkdirSync('test-results', { recursive: true });
    await m13cPage?.screenshot({ path: failShot }).catch(() => {});
    flow.steps.push({ step: name, ok: false, error: String(e?.message ?? e).split('\n').slice(0, 4).join(' / '), failShot });
  }
}

async function m13cMain(browser) {
  const p = await m13cPhone(browser);
  const { page } = p;
  const flow = { flow: 'm13c-main', steps: [] };
  const lib = page.locator('main[data-screen="library"]');
  const field = lib.locator('[data-library-search]');
  const openLib = async (from = 'today') => {
    await page.locator(`main[data-screen="${from}"] [data-search-open]`).click();
    await lib.waitFor();
  };

  // Today with the glow (moving): the transform changes over 2 s; Start in the first viewport.
  await m13cStep(flow, 'today-glow', async () => {
    const today = 'main[data-screen="today"]';
    const g1 = await m13cGlow(page, today);
    await page.waitForTimeout(2000);
    const g2 = await m13cGlow(page, today);
    const start = await page.locator('[data-hero] [data-start]').first().boundingBox();
    const search = await page.locator(`${today} [data-search-open]`).boundingBox();
    await m13cShot(p, 'today-glow', { glow: g1, transformLater: g2?.transform, startBottom: start && start.y + start.height, searchButton: search });
    return { moved: g1?.transform !== g2?.transform, playState: g1?.playState, anims: g1?.anims };
  });

  // Real-app pause wiring (app.ts watchAmbient, not a test harness): hidden page, a sheet.
  await m13cStep(flow, 'pause-hidden', async () => {
    const set = (h) => page.evaluate((h) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
      document.dispatchEvent(new Event('visibilitychange'));
    }, h);
    await set(true);
    const hidden = await m13cGlow(page, 'main[data-screen="today"]');
    await set(false);
    const back = await m13cGlow(page, 'main[data-screen="today"]');
    return { hidden: { anims: hidden.anims, ambient: hidden.ambient }, visible: { anims: back.anims, ambient: back.ambient } };
  });

  // Library: Muscle (default) and the other groupings.
  await m13cStep(flow, 'library-groupings', async () => {
    await openLib();
    const focused = await field.evaluate((e) => e === document.activeElement);
    await m13cShot(p, 'library-muscle', { focused });
    const counts = {};
    for (const by of ['equipment', 'day', 'movement', 'az']) {
      await lib.locator(`[data-group-by="${by}"]`).click();
      await page.waitForTimeout(300);
      counts[by] = await lib.locator('[data-library-ex]').count();
      await m13cShot(p, `library-${by}`);
    }
    await lib.locator('[data-group-by="muscle"]').click();
    counts.muscle = await lib.locator('[data-library-ex]').count();
    counts.total = await lib.locator('[data-library-count]').textContent();
    return { focused, counts };
  });

  // Search "abs": the abs exercises first.
  await m13cStep(flow, 'search-abs', async () => {
    await field.fill('abs');
    const hits = lib.locator('[data-search-section="exercise"] [data-library-ex]');
    await hits.first().waitFor();
    const ids = await hits.evaluateAll((els) => els.map((e) => e.getAttribute('data-library-ex')));
    const sections = await lib.locator('[data-search-section]').evaluateAll((els) => els.map((e) => e.getAttribute('data-search-section')));
    await m13cShot(p, 'search-abs', { ids, sections });
    return { ids, sections };
  });

  // Exercise detail (no history: an abs move) → Watch 3D demo → Close → Back.
  await m13cStep(flow, 'detail-abs', async () => {
    const id = await lib.locator('[data-search-section="exercise"] [data-library-ex]').first().getAttribute('data-library-ex');
    await lib.locator(`[data-ex-open="${id}"]`).first().click();
    const detail = page.locator(`main[data-screen="exercise-detail"][data-exercise="${id}"]`);
    await detail.waitFor();
    await m13cShot(p, 'detail-new', { id });
    await page.screenshot({ path: `${OUT}/m13c-verify-detail-new-full.png`, fullPage: true });
    await detail.locator('[data-detail-howto]').click();
    const sheet = page.locator(`[data-howto="sheet"][data-exercise="${id}"]`);
    await sheet.waitFor();
    const mode = await sheet.locator('[data-howto="stage"]').getAttribute('data-mode', { timeout: 15_000 });
    await page.waitForTimeout(2500);
    const g = await m13cGlow(page, 'main[data-screen="exercise-detail"]');
    await m13cShot(p, 'howto-3d-demo', { id, mode, glowUnderSheet: g && { anims: g.anims, ambient: g.ambient } });
    await sheet.locator('[data-howto="close"]').click();
    await detail.locator('[data-detail-back]').click();
    await lib.waitFor();
    return { id, mode, keptQuery: await field.inputValue(), glowUnderSheet: g && { anims: g.anims, ambient: g.ambient } };
  });

  // "voice" → Settings scrolled to Voice.
  await m13cStep(flow, 'search-voice', async () => {
    await field.fill('voice');
    const hit = lib.locator('[data-search-section="setting"] [data-search-hit]').first();
    await hit.waitFor();
    await m13cShot(p, 'search-voice');
    await hit.click();
    const voice = page.locator('#settings-voice');
    await voice.waitFor();
    await page.waitForTimeout(500);
    const focused = await voice.evaluate((e) => e === document.activeElement);
    const top = (await voice.boundingBox())?.y;
    await m13cShot(p, 'settings-voice-section', { focused, top });
    return { focused, top };
  });

  // Settings: voice row collapsed / open (Drill sergeant shows the picker), Background row.
  await m13cStep(flow, 'settings-voice-row', async () => {
    const cv = page.locator('[data-coach-voice]');
    await cv.getByRole('button', { name: 'Drill sergeant' }).click();
    const toggle = page.locator('[data-coach-voice] [data-voice-toggle]');
    await toggle.waitFor();
    await toggle.scrollIntoViewIfNeeded();
    const collapsed = { expanded: await toggle.getAttribute('aria-expanded'), summary: await page.locator('[data-voice-summary]').textContent(), h: (await toggle.boundingBox())?.height };
    await m13cShot(p, 'voice-collapsed', { collapsed });
    await toggle.click();
    await page.waitForTimeout(400);
    await toggle.evaluate((e) => e.scrollIntoView({ block: 'start' }));
    await page.evaluate(() => window.scrollBy(0, -24));
    const open = { expanded: await toggle.getAttribute('aria-expanded'), names: await page.locator('[data-coach-voice] [data-voice-name]').allTextContents() };
    await m13cShot(p, 'voice-open', { open });
    await page.locator('[data-coach-voice] [data-voice-name="Fred"]').click();
    const afterPick = { expanded: await toggle.getAttribute('aria-expanded'), summary: await page.locator('[data-voice-summary]').textContent() };
    return { collapsed, open, afterPick };
  });

  await m13cStep(flow, 'settings-background', async () => {
    const row = page.locator('[data-section="accent"] [data-background-picker]');
    await row.scrollIntoViewIfNeeded();
    await row.evaluate((e) => e.scrollIntoView({ block: 'center' }));
    const before = await m13cGlow(page, 'main[data-screen="settings"]');
    await m13cShot(p, 'settings-background', { glow: before });
    await row.getByRole('button', { name: 'Plain' }).click();
    await page.waitForTimeout(300);
    const plain = await m13cGlow(page, 'main[data-screen="settings"]');
    const stored = await page.evaluate(() => localStorage.getItem('gc-background'));
    await m13cShot(p, 'settings-background-plain', { glow: plain, stored });
    await page.locator('[data-tab="today"]').click();
    await page.locator('main[data-screen="today"]').waitFor();
    const todayPlain = await m13cGlow(page, 'main[data-screen="today"]');
    await m13cShot(p, 'today-plain', { glow: todayPlain });
    // Survives a reload (pre-paint mirror + settings row).
    await page.reload();
    await page.locator('[data-cal]').first().waitFor();
    const afterReload = await m13cGlow(page, 'main[data-screen="today"]');
    await page.locator('[data-tab="settings"]').click();
    await page.locator('[data-section="accent"] [data-background-picker]').getByRole('button', { name: 'Moving glow' }).click();
    await page.locator('[data-tab="today"]').click();
    const glowAgain = await m13cGlow(page, 'main[data-screen="today"]');
    return { plain: { content: plain.content, anims: plain.anims, background: plain.background }, todayPlain: { content: todayPlain.content, anims: todayPlain.anims, rootBg: todayPlain.rootBg }, afterReload: { background: afterReload.background, content: afterReload.content }, glowAgain: { content: glowAgain.content, anims: glowAgain.anims } };
  });

  // Fuel and Calendar with the glow (+ their Search buttons).
  await m13cStep(flow, 'tabs-glow', async () => {
    const out = {};
    for (const tab of ['fuel', 'calendar', 'coach']) {
      await page.locator(`[data-tab="${tab}"]`).click();
      await page.locator(`main[data-screen="${tab}"], [data-screen="${tab}"]`).first().waitFor();
      const g = await m13cGlow(page, `[data-screen="${tab}"]`);
      out[tab] = { anims: g?.anims, content: g?.content && g.content !== 'none', search: await page.locator(`[data-screen="${tab}"] [data-search-open]`).count() };
      await m13cShot(p, `${tab}-glow`, { glow: g });
    }
    return out;
  });

  // Day preview (Push A): tappable badges; 3D demo / Camera / Learning sheets; nothing starts.
  await m13cStep(flow, 'preview-badges', async () => {
    await page.locator('[data-tab="today"]').click();
    await page.getByRole('button', { name: /Push A/ }).first().click();
    const prev = page.locator('main[data-screen="preview"]');
    await prev.locator('.ex-row').first().waitFor();
    const badges = await prev.locator('[data-badge-open]').evaluateAll((els) => els.map((e) => ({ kind: e.getAttribute('data-badge-open'), label: e.getAttribute('aria-label'), tag: e.tagName, h: Math.round(e.getBoundingClientRect().height) })));
    await m13cShot(p, 'preview-badges', { badges: badges.slice(0, 8), badgeCount: badges.length, minBadgeH: Math.min(...badges.map((b) => b.h)) });
    return { badgeCount: badges.length, kinds: [...new Set(badges.map((b) => b.kind))], minBadgeH: Math.min(...badges.map((b) => b.h)) };
  });

  await m13cStep(flow, 'camera-sheet', async () => {
    const prev = page.locator('main[data-screen="preview"]');
    const row = prev.locator('li.ex-row').filter({ has: page.locator('[data-badge-open="camera"]') }).first();
    const id = await row.getAttribute('data-ex');
    await row.locator('[data-badge-open="camera"]').click();
    const sheet = page.locator(`[data-camera-sheet="${id}"]`);
    await sheet.waitFor();
    const g = await m13cGlow(page, 'main[data-screen="preview"]');
    const counts = await sheet.locator('[data-camera-counts]').textContent();
    await m13cShot(p, 'camera-sheet', { id, counts, glowUnderSheet: { anims: g.anims, ambient: g.ambient } });
    await sheet.locator('[data-camera-close]').click();
    return { id, counts, glowUnderSheet: { anims: g.anims, ambient: g.ambient } };
  });

  await m13cStep(flow, 'learning-card', async () => {
    const prev = page.locator('main[data-screen="preview"]');
    const btn = prev.locator('[data-badge-open="learning"]').first();
    if (!(await btn.count())) return { skipped: 'no learning badge on Push A' };
    await btn.click();
    const card = page.locator('[data-learn-sheet="cameraLearning"]');
    await card.waitFor();
    await m13cShot(p, 'learning-card', { title: await card.locator('[data-learn-title]').textContent() });
    await card.locator('[data-learn-close]').click();
    return {};
  });

  await m13cStep(flow, 'preview-nothing-started', async () => ({
    sessions: await m13cCount(page, 'sessions'), sets: await m13cCount(page, 'sets'),
    onPreview: await page.locator('main[data-screen="preview"]').count(),
    spoken: await page.evaluate(() => window.__spoken),
  }));

  // Exercise screen: flat (no glow), badges static, glow paused; Rest is pure black.
  await m13cStep(flow, 'exercise-flat', async () => {
    await page.getByRole('button', { name: 'Start workout' }).click();
    const ex = page.locator('main[data-screen="exercise"]');
    await ex.waitFor();
    await page.waitForTimeout(500);
    const g = await m13cGlow(page, 'main[data-screen="exercise"]');
    const badgeButtons = await page.locator('[data-badge-open]').count();
    await m13cShot(p, 'exercise-flat', { glow: g, badgeButtons });
    await page.getByRole('button', { name: 'Set done' }).click();
    const rest = page.locator('main[data-screen="rest"]');
    await rest.waitFor();
    await page.waitForTimeout(600);
    const r = await m13cGlow(page, 'main[data-screen="rest"]');
    await m13cShot(p, 'rest-black', { glow: r });
    return { exercise: { content: g.content, anims: g.anims, ambient: g.ambient, rootBg: g.rootBg }, badgeButtons, rest: { content: r.content, rootBg: r.rootBg, ambient: r.ambient } };
  });

  flow.offsite = p.offsite;
  flow.console = p.log;
  results.push(flow);
  await p.ctx.close();
}

/** Seeded history: "yesterday", "bench", "rice", a chat word; exercise detail with history. */
async function m13cPersonal(browser) {
  const p = await m13cPhone(browser);
  const { page } = p;
  const flow = { flow: 'm13c-personal', steps: [] };
  const lib = page.locator('main[data-screen="library"]');
  const field = lib.locator('[data-library-search]');
  const at = (d, h) => new Date(2026, 10, d, h, 0).getTime();
  const BENCH = 'Dumbbell_Bench_Press';
  const sess = (day, dayId, ex) => {
    const sessionId = `s-${dayId}-${day}`;
    const start = at(day, 18);
    return { s: { sessionId, dayId, startedAt: start, endedAt: start + 45 * 60_000 },
      sets: [0, 1, 2].map((k) => ({ sessionId, exerciseId: ex, setIndex: k, reps: 8 + k, weightKg: 20 + 2.5 * k, startedAt: start + (k + 1) * 180_000 })) };
  };
  const all = [sess(17, 'push-a', BENCH), sess(13, 'pull-a', 'Dumbbell_Bicep_Curl'), sess(10, 'push-a', BENCH)];
  await m13cPutRows(page, 'chatMessages', [
    { id: 701, createdAt: at(16, 9), role: 'user', text: 'I ran a half marathon on Sunday, should I rest my legs?', source: 'rules', phase: 'today' },
    { id: 702, createdAt: at(16, 9) + 2000, role: 'coach', text: 'Take it easy on legs today.', source: 'rules', phase: 'today' },
  ]);
  const food = (id, date, hour, label) => ({ id, date, time: new Date(`${date}T${String(hour).padStart(2, '0')}:00:00`).getTime(), slot: 'lunch', label, amount: { servings: 1 }, estimate: true, kcal: 400, proteinG: 20, carbsG: 60, fatG: 8 });
  await m13cPutRows(page, 'foodEntries', [food('f17', '2026-11-17', 12, 'Jasmine rice'), food('f13', '2026-11-13', 12, 'Chicken salad')]);
  await m12Seed(page, all.map((x) => x.s), all.flatMap((x) => x.sets), JSON.parse(execFileSync('cat', ['package.json'], { encoding: 'utf8' })).version);

  for (const [q, name] of [['yesterday', 'search-yesterday'], ['bench', 'search-bench'], ['rice', 'search-rice'], ['marathon', 'search-chat']]) {
    await m13cStep(flow, name, async () => {
      if (!(await lib.count())) await page.locator('main[data-screen="today"] [data-search-open]').click();
      await field.fill(q);
      await page.waitForTimeout(700);
      await lib.locator('[data-search-loading]').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
      const hits = await lib.locator('[data-search-hit]').evaluateAll((els) => els.map((e) => e.getAttribute('data-search-hit')));
      await m13cShot(p, name, { hits });
      return { hits };
    });
  }
  // A workout hit → Calendar day; meal → Fuel day; chat → Coach message.
  await m13cStep(flow, 'jump-workout', async () => {
    await field.fill('yesterday');
    const w = lib.locator('[data-search-section="workout"] [data-search-hit]').first();
    await w.waitFor();
    await w.click();
    const day = page.locator('main[data-screen="calendar-day"]');
    await day.waitFor();
    await m13cShot(p, 'jump-calendar-day', { date: await day.getAttribute('data-date') });
    return { date: await day.getAttribute('data-date') };
  });
  await m13cStep(flow, 'jump-meal', async () => {
    await page.locator('[data-tab="today"]').click();
    await page.locator('main[data-screen="today"] [data-search-open]').click();
    await field.fill('rice');
    const m = lib.locator('[data-search-section="meal"] [data-search-hit]').first();
    await m.waitFor();
    await m.click();
    const fuelDay = page.locator('main[data-screen="fuel"] [data-fuel-day]');
    await fuelDay.first().waitFor();
    await m13cShot(p, 'jump-fuel-day', { day: await fuelDay.first().getAttribute('data-fuel-day') });
    return { day: await fuelDay.first().getAttribute('data-fuel-day') };
  });
  await m13cStep(flow, 'jump-chat', async () => {
    await page.locator('[data-tab="today"]').click();
    await page.locator('main[data-screen="today"] [data-search-open]').click();
    await field.fill('marathon');
    const c = lib.locator('[data-search-section="chat"] [data-search-hit]').first();
    await c.waitFor();
    await c.click();
    const msg = page.locator('[data-screen="coach"] [data-msg-id="701"]');
    await msg.waitFor();
    await page.waitForTimeout(500);
    const focused = await msg.evaluate((e) => e === document.activeElement);
    await m13cShot(p, 'jump-coach-message', { focused });
    return { focused };
  });
  // Exercise detail with history (bench).
  await m13cStep(flow, 'detail-history', async () => {
    await page.locator('[data-tab="today"]').click();
    await page.locator('main[data-screen="today"] [data-search-open]').click();
    await field.fill('bench');
    await lib.locator(`[data-ex-open="${BENCH}"]`).first().click();
    const detail = page.locator(`main[data-screen="exercise-detail"][data-exercise="${BENCH}"]`);
    await detail.waitFor();
    await m13cShot(p, 'detail-history');
    await page.screenshot({ path: `${OUT}/m13c-verify-detail-history-full.png`, fullPage: true });
    const best = await detail.evaluate((el) => {
      const big = [...el.querySelectorAll('*')].filter((e) => parseFloat(getComputedStyle(e).fontSize) >= 64 && e.textContent.trim());
      return big.map((e) => `${e.textContent.trim().slice(0, 20)} ${getComputedStyle(e).fontSize}`);
    });
    return { best, plan: await detail.locator('[data-detail-plan-row]').allTextContents() };
  });
  flow.offsite = p.offsite;
  flow.console = p.log;
  results.push(flow);
  await p.ctx.close();
}

/** Coach: Chest + "Also add abs?" → proposal; the Claude card; Practice; Fuel photo buttons. */
async function m13cCoachAndMore(browser) {
  const p = await m13cPhone(browser, { owner: true });
  const { page } = p;
  const flow = { flow: 'm13c-coach', steps: [] };
  const coach = page.locator('[data-screen="coach"]');
  const ask = async (t) => {
    await coach.getByLabel('Ask the coach').fill(t);
    await coach.getByRole('button', { name: 'Send' }).click();
  };
  await m13cStep(flow, 'also-add-abs', async () => {
    await page.locator('[data-tab="coach"]').click();
    await coach.waitFor();
    await ask('This month I want to build my chest');
    await coach.locator('[data-coach-followup]').filter({ hasText: '5 days' }).click();
    await coach.getByText('Also add abs?').first().waitFor();
    await m13cShot(p, 'also-add-abs');
    await coach.locator('[data-coach-followup]').filter({ hasText: /^Yes$/ }).click();
    const card = coach.locator('[data-focus-block-card]').last();
    await card.waitFor();
    await card.scrollIntoViewIfNeeded();
    await m13cShot(p, 'abs-proposal', { withAbs: /with abs/.test(await coach.innerText()) });
    return { withAbs: /with abs/.test(await coach.innerText()) };
  });
  await m13cStep(flow, 'claude-card', async () => {
    await ask('What is the capital of France?');
    const card = coach.locator('[data-claude-offer]');
    await card.waitFor();
    await card.scrollIntoViewIfNeeded();
    const buttons = await card.getByRole('button').allTextContents();
    await m13cShot(p, 'claude-card', { buttons });
    await page.screenshot({ path: `${OUT}/m13c-verify-claude-card-full.png`, fullPage: true });
    return { buttons, sends: await card.locator('[data-claude-send]').count(), never: await card.locator('[data-claude-never-item]').count() };
  });

  // Practice (fixture player, owner on so a dev-log session would show if anything were saved).
  await m13cStep(flow, 'practice', async () => {
    await page.locator('[data-tab="today"]').click();
    await page.getByRole('button', { name: /Pull A/ }).first().click();
    const before = {};
    for (const s of ['sessions', 'sets', 'devlogSessions', 'devlogSets']) before[s] = await m13cCount(page, s);
    await page.locator('[data-badges="Dumbbell_Bicep_Curl"] [data-badge-open=camera]').click();
    const sheet = page.locator('[data-camera-sheet="Dumbbell_Bicep_Curl"]');
    await sheet.waitFor();
    await sheet.locator('[data-camera-practice]').click();
    const cam = page.getByRole('dialog', { name: 'Camera' });
    await cam.waitFor();
    await page.waitForFunction(() => document.querySelector('[role="dialog"][aria-label="Camera"]')?.getAttribute('data-person') === 'true', null, { timeout: 30_000 }).catch(() => {});
    await page.waitForTimeout(800);
    await page.evaluate(() => { window.__playing = true; });
    await page.waitForFunction(() => (window.__clipDone ?? 0) >= 1, null, { timeout: 30_000 }).catch(() => {});
    await page.waitForTimeout(1200);
    const reps = await cam.locator('[data-reps]').first().getAttribute('data-reps').catch(() => null);
    const note = await cam.locator('[data-cam-note]').textContent().catch(() => null);
    const setDone = await cam.getByRole('button', { name: /Set done/ }).count();
    await m13cShot(p, 'practice-camera', { reps, note, setDone });
    await cam.locator('.cam-top').getByRole('button', { name: 'Close', exact: true }).click();
    await page.waitForTimeout(600);
    const after = {};
    for (const s of ['sessions', 'sets', 'devlogSessions', 'devlogSets']) after[s] = await m13cCount(page, s);
    return { reps, note, setDone, spoken: await page.evaluate(() => window.__spoken), before, after };
  });

  // Fuel → Log food: Take photo + Choose from library (a made-up model imported in Settings).
  await m13cStep(flow, 'fuel-photo', async () => {
    // Practice's Close left us on the Pull A preview (where we were): Back to Today first.
    await page.getByRole('button', { name: 'Back', exact: true }).click();
    await page.locator('[data-tab="settings"]').click();
    const fp = page.locator('[data-food-photos]');
    await fp.scrollIntoViewIfNeeded();
    await fp.locator('input[data-food-model-file]').setInputFiles({ name: 'made-up-food.tflite', mimeType: 'application/octet-stream', buffer: Buffer.from([1, 2, 3, 4]) });
    await page.waitForFunction(() => document.querySelector('[data-food-model]')?.getAttribute('data-state') === 'ready', null, { timeout: 10_000 });
    await page.locator('[data-tab="fuel"]').click();
    await page.locator('main[data-screen="fuel"] [data-log-open]').click();
    const sheet = page.locator('[data-log-sheet]');
    await sheet.waitFor();
    const row = sheet.locator('[data-log-photo]');
    await row.scrollIntoViewIfNeeded();
    const info = {
      take: await row.locator('[data-photo-open]').textContent(),
      library: await row.locator('[data-photo-library]').textContent(),
      takeCapture: await row.locator('[data-photo-input]').getAttribute('capture'),
      libraryHasCapture: await row.locator('[data-photo-library-input]').evaluate((e) => e.hasAttribute('capture')),
      heights: await row.locator('button').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height))),
    };
    await m13cShot(p, 'fuel-photo-buttons', info);
    await page.evaluate(() => { window.__fakeFoodResult = [{ categoryName: 'pad_thai', score: 0.82 }, { categoryName: 'som_tum', score: 0.09 }, { categoryName: 'tom_yum_goong', score: 0.05 }]; });
    const png = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 640; c.height = 480; const x = c.getContext('2d'); x.fillStyle = '#c2410c'; x.fillRect(0, 0, 640, 480); return c.toDataURL('image/png').split(',')[1]; });
    await row.locator('[data-photo-library-input]').setInputFiles({ name: 'from-library.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    const ps = page.locator('[data-photo-sheet]');
    await ps.waitFor();
    await page.waitForTimeout(600);
    info.state = await ps.locator('[data-photo-state]').getAttribute('data-photo-state');
    await m13cShot(p, 'fuel-photo-library-result', { state: info.state });
    return info;
  });
  flow.offsite = p.offsite;
  flow.console = p.log;
  results.push(flow);
  await p.ctx.close();
}

/** Chest block with abs applied → which day previews (Today hero, Calendar days) list abs rows. */
async function m13cAbsPreview(browser) {
  const p = await m13cPhone(browser);
  const { page } = p;
  const flow = { flow: 'm13c-abs-preview', steps: [] };
  const coach = page.locator('[data-screen="coach"]');
  const ABS = ['Air_Bike', 'Cable_Crunch', 'Crunches', 'Dead_Bug', 'Dumbbell_Side_Bend', 'Flat_Bench_Lying_Leg_Raise', 'Hanging_Leg_Raise', 'Pallof_Press', 'Reverse_Crunch', 'Russian_Twist'];
  await m13cStep(flow, 'apply-chest-with-abs', async () => {
    await page.locator('[data-tab="coach"]').click();
    await coach.getByLabel('Ask the coach').fill('This month I want to build my chest');
    await coach.getByRole('button', { name: 'Send' }).click();
    await coach.locator('[data-coach-followup]').filter({ hasText: '5 days' }).click();
    await coach.locator('[data-coach-followup]').filter({ hasText: /^Yes$/ }).click();
    const card = coach.locator('[data-focus-block-card]').last();
    await card.getByRole('button', { name: 'Apply' }).click();
    await card.locator('[data-card-status="applied"]').waitFor();
    return {};
  });
  await m13cStep(flow, 'preview-with-abs', async () => {
    await page.locator('[data-tab="today"]').click();
    await page.locator('main[data-screen="today"]').waitFor();
    const days = {};
    // The Today hero and each day button: which previews list an abs row?
    const names = ['push-a', 'pull-a', 'legs-a', 'push-b', 'pull-b', 'legs-b'];
    for (const n of names) {
      await page.waitForTimeout(400);
      const dayBtn = page.locator(`main[data-screen="today"] [data-day="${n}"]`).first();
      if (!(await dayBtn.count())) { days[n] = 'no button on Today'; continue; }
      await dayBtn.dispatchEvent('click');
      const prev = page.locator('main[data-screen="preview"]');
      await prev.locator('li.ex-row').first().waitFor({ timeout: 5000 });
      const ids = await prev.locator('li.ex-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-ex')));
      days[n] = ids.filter((x) => ABS.includes(x));
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await page.locator('main[data-screen="today"]').waitFor();
    }
    // The stored block: which dates carry abs rows.
    const state = await page.evaluate(() => new Promise((resolve) => {
      const open = indexedDB.open('gym-clean');
      open.onsuccess = () => {
        const rq = open.result.transaction('trainer').objectStore('trainer').get('current');
        rq.onsuccess = () => { open.result.close(); resolve(rq.result?.state ?? null); };
      };
    }));
    const absDates = (state?.blocks ?? []).flatMap((b) => b.days.filter((d) => d.day?.exercises?.some((e) => ABS.includes(e.exerciseId))).map((d) => `${d.date} ${d.day.name}`));
    const first = absDates[0]?.split(' ')[0];
    let calAbs = [];
    if (first) {
      await page.locator('[data-tab="calendar"]').click();
      await page.locator(`[data-cal-day="${first}"]`).click();
      const day = page.locator('main[data-screen="calendar-day"]');
      await day.waitFor();
      const ids = await day.locator('[data-cal-ex]').evaluateAll((els) => els.map((e) => e.getAttribute('data-cal-ex')));
      calAbs = ids.filter((x) => ABS.includes(x));
      if (calAbs[0]) await day.locator(`[data-cal-ex="${calAbs[0]}"]`).first().scrollIntoViewIfNeeded();
      await m13cShot(p, 'calendar-day-with-abs', { date: first, calAbs });
    }
    return { previews: days, absDates: absDates.slice(0, 8), calendarDay: first, calAbs };
  });
  // The next day (19 Nov, a block day with abs): Today's hero → the preview lists the abs row.
  await m13cStep(flow, 'next-day-preview-with-abs', async () => {
    await page.clock.setSystemTime(new Date(2026, 10, 19, 18, 0).getTime());
    await page.reload();
    await page.locator('[data-cal]').first().waitFor();
    await page.locator('main[data-screen="today"] [data-hero] [data-start]').first().click();
    const prev = page.locator('main[data-screen="preview"]');
    await prev.locator('li.ex-row').first().waitFor();
    await page.waitForTimeout(1000);
    const ids = await prev.locator('li.ex-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-ex')));
    const abs = ids.filter((x) => ABS.includes(x));
    if (abs[0]) await page.evaluate((id) => document.querySelector(`main[data-screen="preview"] li.ex-row[data-ex="${id}"]`)?.scrollIntoView({ block: 'center' }), abs[0]);
    await m13cShot(p, 'preview-with-abs', { ids, abs });
    return { ids, abs, sessions: await m13cCount(page, 'sessions') };
  });
  flow.offsite = p.offsite;
  flow.console = p.log;
  results.push(flow);
  await p.ctx.close();
}

/** Fresh install: welcome → intake up to "Add abs to your plan?". */
async function m13cIntake(browser) {
  const p = await m13cPhone(browser, { fresh: true });
  const { page } = p;
  const flow = { flow: 'm13c-intake', steps: [] };
  await m13cStep(flow, 'intake-abs', async () => {
    const welcome = page.locator('[data-screen="welcome"]');
    await welcome.waitFor();
    while (await welcome.isVisible()) await page.locator('[data-ob="primary"]').click();
    const intake = page.locator('main[data-screen="intake"]');
    await intake.waitFor();
    for (const [id, value] of [['goal', 'muscle'], ['days', '3'], ['length', '45'], ['experience', 'new'], ['easyOn', '']]) {
      await page.waitForFunction((id) => document.querySelector('main[data-screen="intake"]')?.getAttribute('data-step') === id, id);
      if (value) await intake.locator(`[data-option="${value}"]`).click();
      await intake.locator('[data-intake-next]').click();
    }
    await page.waitForFunction(() => document.querySelector('main[data-screen="intake"]')?.getAttribute('data-step') === 'wantsCore');
    const noChecked = await intake.locator('[data-option="no"]').getAttribute('aria-checked');
    await m13cShot(p, 'intake-abs', { noChecked });
    return { noChecked };
  });
  flow.offsite = p.offsite;
  flow.console = p.log;
  results.push(flow);
  await p.ctx.close();
}

/** Reduced motion: the still glow (layer drawn, nothing animates). */
async function m13cReduced(browser) {
  const p = await m13cPhone(browser, { reducedMotion: 'reduce' });
  const flow = { flow: 'm13c-reduced', steps: [] };
  await m13cStep(flow, 'reduced-motion', async () => {
    const g = await m13cGlow(p.page, 'main[data-screen="today"]');
    await m13cShot(p, 'today-reduced-motion', { glow: g });
    return { content: g.content !== 'none', animationName: g.animationName, anims: g.anims };
  });
  flow.offsite = p.offsite;
  flow.console = p.log;
  results.push(flow);
  await p.ctx.close();
}

async function m13c(browser, only) {
  if (!only || only === 'main') await m13cMain(browser);
  if (!only || only === 'personal') await m13cPersonal(browser);
  if (!only || only === 'coach') await m13cCoachAndMore(browser);
  if (!only || only === 'abs') await m13cAbsPreview(browser);
  if (!only || only === 'intake') await m13cIntake(browser);
  if (!only || only === 'reduced') await m13cReduced(browser);
}

// ---------------------------------------------------------------------------------------------
// M13d verify (task 32): node scripts/screenshots.mjs m13d [native|reduced]
//   native  — the iPhone-app look (fake Capacitor + GymHealth, made-up 63.4 kg weigh-in, profile
//             170 cm / 1990 / female), fresh install, en-TH: welcome → Units → Apple Health →
//             intake (summary, plan + Fuel applied) → Set up Fuel in the flow (unit switch to lb +
//             ft·in and back: no drift; then lb kept) → camera / mic / reminders → Today; Settings
//             → Units + Display; Fuel; weigh-in; a workout Exercise + Rest; Text size Larger on
//             Today; a pressed main button. Writes docs/screenshots/m13d-verify-*.png.
//   reduced — the web first run with Reduce Motion: page order welcome → Units → intake → camera,
//             a pressed main button (no scale): m13d-verify-pressed-reduced-motion.png.
const M13D_AT = new Date(2026, 10, 13, 18, 0).getTime();

async function m13dPhone(browser, { native = false, reducedMotion = 'no-preference' } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    ignoreHTTPSErrors: true,
    permissions: ['camera'],
    locale: 'en-TH',
    reducedMotion,
  });
  const offsite = [];
  const fetched = [];
  await ctx.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (/\.(woff2?|ttf|otf|svg)(\?|$)/.test(url.pathname)) fetched.push(url.pathname);
    if (url.hostname === 'localhost' || url.protocol === 'data:' || url.protocol === 'blob:')
      return route.continue();
    offsite.push(url.href);
    return route.abort();
  });
  await ctx.addInitScript(() => {
    window.__spoken = [];
    class FakeUtterance extends EventTarget {
      constructor(text) { super(); this.text = text; this.lang = ''; this.rate = 1; this.volume = 1; this.voice = null; this.pitch = 1; }
    }
    Object.defineProperty(window, 'SpeechSynthesisUtterance', { value: FakeUtterance, configurable: true });
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speak: (u) => { if (u.text && u.volume !== 0) window.__spoken.push(u.text); },
        cancel: () => {}, pause: () => {}, resume: () => {}, getVoices: () => [],
        addEventListener: () => {}, speaking: false, pending: false, paused: false,
      },
    });
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request: async () => ({ addEventListener: () => {}, release: async () => {} }) },
    });
  });
  if (native)
    await ctx.addInitScript(() => {
      const log = { requestRead: [], read: [] };
      window.__fakeHealth = log;
      window.__haptics = [];
      const weighIn = { start: new Date(2026, 10, 13, 7, 0).getTime(), kg: 63.4, source: 'Scale' };
      const GymHealth = {
        isAvailable: async () => ({ available: true }),
        requestRead: async (o) => { log.requestRead.push(o); return { requested: true }; },
        read: async ({ types, since }) => {
          log.read.push([...types]);
          const out = {};
          for (const t of types) out[t] = t === 'bodyMass' && weighIn.start >= since ? [{ ...weighIn }] : [];
          return out;
        },
        readProfile: async () => ({ heightCm: 170, birthYear: 1990, sex: 'female' }),
      };
      const Haptics = { impact: async (o) => { window.__haptics.push(o); } };
      window.Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => 'ios',
        Plugins: { GymHealth, Haptics },
      };
    });
  const page = await ctx.newPage();
  const log = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') log.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => log.push(`pageerror: ${e.message}`));
  m13cPage = page;
  await page.clock.install({ time: M13D_AT });
  return { ctx, page, log, offsite, fetched };
}

async function m13dSetting(page, key) {
  return page.evaluate((key) => new Promise((res, rej) => {
    const o = indexedDB.open('gym-clean');
    o.onerror = () => rej(o.error);
    o.onsuccess = () => {
      const r = o.result.transaction('settings').objectStore('settings').get(key);
      r.onsuccess = () => { o.result.close(); res(r.result?.value); };
      r.onerror = () => rej(r.error);
    };
  }), key);
}

async function m13dRows(page, store) {
  return page.evaluate((store) => new Promise((res, rej) => {
    const o = indexedDB.open('gym-clean');
    o.onerror = () => rej(o.error);
    o.onsuccess = () => {
      const r = o.result.transaction(store).objectStore(store).getAll();
      r.onsuccess = () => { o.result.close(); res(r.result); };
      r.onerror = () => rej(r.error);
    };
  }), store);
}

/** Body-text words in the first viewport, smallest font, paragraphs' size + line-height. */
async function m13dRead(page, scope = 'body') {
  return page.evaluate((scope) => {
    const root = document.querySelector(scope) ?? document.body;
    const vis = (e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
    const inView = (e) => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
    const paras = [...root.querySelectorAll('p')].filter((p) => vis(p) && inView(p) && p.textContent.trim());
    const words = paras.reduce((n, p) => n + p.textContent.trim().split(/\s+/).length, 0);
    const pMin = Math.min(...paras.map((p) => parseFloat(getComputedStyle(p).fontSize)), Infinity);
    const lhMin = Math.min(...paras.map((p) => {
      const cs = getComputedStyle(p);
      return cs.lineHeight === 'normal' ? 1.2 : parseFloat(cs.lineHeight) / parseFloat(cs.fontSize);
    }), Infinity);
    return { paraWords: words, paraMinPx: pMin, paraMinLineHeight: Math.round(lhMin * 100) / 100 };
  }, scope);
}

async function m13dShot(p, name, extra = {}, opts = {}) {
  await p.page.waitForTimeout(opts.wait ?? 450);
  const sizes = await m13cSizes(p.page, opts.scope);
  const read = await m13dRead(p.page, opts.scope);
  await shot(p.page, p.log, `m13d-verify-${name}`, { sizes, read, ...extra });
}

/** Holds a press on `loc` (mouse down), screenshots, returns the circle's transform + timing. */
async function m13dPress(p, loc, name) {
  await loc.scrollIntoViewIfNeeded();
  const box = await loc.boundingBox();
  await p.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await p.page.mouse.down();
  await p.page.waitForTimeout(300);
  const style = await loc.evaluate((el) => {
    const c = el.querySelector('.icon-btn-circle') ?? el;
    const cs = getComputedStyle(c);
    return {
      transform: cs.transform,
      transitionProperty: cs.transitionProperty,
      transitionDuration: cs.transitionDuration,
      circle: (() => { const r = c.getBoundingClientRect(); return `${Math.round(r.width)}x${Math.round(r.height)}`; })(),
    };
  });
  await shot(p.page, p.log, `m13d-verify-${name}`, { press: style });
  await p.page.mouse.up();
  return style;
}

async function m13dNative(browser) {
  const p = await m13dPhone(browser, { native: true });
  const { page } = p;
  const flow = { flow: 'm13d-native', steps: [] };
  const welcome = page.locator('[data-screen="welcome"]');
  const obPage = welcome.locator('[data-ob="page"]');
  const primary = welcome.locator('[data-ob="primary"]');
  const intake = page.locator('main[data-screen="intake"]');
  const setup = page.locator('main[data-screen="fuel-setup"]');
  await page.goto(BASE + '/');
  await welcome.waitFor();

  // Welcome pages → Units → Health (record the step order).
  for (let i = 0; i < 8; i++) {
    const key = await obPage.getAttribute('data-step');
    flow.steps.push(key);
    if (key === 'permission:health') break;
    if (key === 'units') {
      flow.unitsChosen = await welcome.locator('[aria-pressed="true"], [aria-checked="true"]')
        .evaluateAll((els) => els.map((e) => e.textContent.trim()));
      await m13dShot(p, 'first-run-units', { step: key }, { scope: '[data-screen="welcome"]' });
    } else {
      await m13dShot(p, `first-run-${(key ?? String(i)).replace(/[^a-z0-9-]/gi, '-')}`, { step: key }, { scope: '[data-screen="welcome"]' });
      if (i === 0) flow.pressMain = await m13dPress(p, primary, 'pressed-main');
    }
    await primary.tap();
    await page.waitForFunction((k) => document.querySelector('[data-ob="page"]')?.getAttribute('data-step') !== k, key);
  }
  await m13dShot(p, 'first-run-health', { step: 'permission:health',
    intakeOpenYet: await intake.count() }, { scope: '[data-screen="welcome"]' });
  await primary.tap();
  await welcome.locator('[data-ob="granted"]').waitFor();
  flow.healthRequested = await page.evaluate(() => window.__fakeHealth.requestRead);
  flow.haptics = await page.evaluate(() => window.__haptics.length);
  await m13dShot(p, 'first-run-health-connected', {}, { scope: '[data-screen="welcome"]' });
  await primary.tap();

  // Intake.
  await intake.waitFor();
  for (const [id, pick] of [['goal', 'fat'], ['days', '3'], ['length', '45'], ['experience', 'new'], ['easyOn', null], ['wantsCore', null]]) {
    await page.waitForFunction((id) => document.querySelector('main[data-screen="intake"]')?.getAttribute('data-step') === id, id);
    if (id === 'goal') await m13dShot(p, 'intake-goal', {}, { scope: 'main[data-screen="intake"]' });
    if (pick) await intake.locator(`[data-option="${pick}"]`).tap();
    await intake.locator('[data-intake-next]').tap();
  }
  await page.waitForFunction(() => document.querySelector('main[data-screen="intake"]')?.getAttribute('data-step') === 'summary');
  await m13dShot(p, 'intake-summary', {}, { scope: 'main[data-screen="intake"]' });
  for (const id of ['plan', 'fuel']) {
    const b = intake.locator(`[data-apply="${id}"]`);
    if (await b.count()) { await b.tap(); await page.waitForFunction((id) => document.querySelector(`[data-apply="${id}"]`)?.getAttribute('data-applied') === 'true', id); }
  }
  await m13dShot(p, 'intake-summary-applied', {}, { scope: 'main[data-screen="intake"]' });
  await intake.locator('[data-intake-done]').tap();

  // Set up Fuel inside the flow.
  await setup.waitFor();
  const v = (f) => setup.locator(`[data-field="${f}"] .nf-value`);
  const heightText = () => setup.locator('[data-field="height"]').evaluate((el) =>
    [...el.querySelectorAll('input')].map((i) => `${i.getAttribute('data-part') ?? 'v'}=${i.value}`).join(' '));
  flow.fuelStep = {
    inFlow: await page.locator('[data-onboarding-step="fuelSetup"]').count(),
    tabbar: await page.locator('[data-tabbar]').count(),
    fromHealth: await setup.locator('[data-from-health]').evaluateAll((els) => els.map((e) => e.getAttribute('data-from-health'))),
    weight: await v('weight').inputValue(), height: await heightText(),
  };
  await m13dShot(p, 'fuel-setup-in-flow', flow.fuelStep, { scope: 'main[data-screen="fuel-setup"]' });
  await setup.locator('[data-unit-for="weight"]').getByRole('button', { name: 'lb', exact: true }).tap();
  await setup.locator('[data-unit-for="height"]').getByRole('button', { name: 'ft·in', exact: true }).tap();
  flow.switched = { weight: await v('weight').inputValue(), height: await heightText(),
    unitRow: await m13dSetting(page, 'unit'), lengthUnitRow: await m13dSetting(page, 'lengthUnit'),
    nutritionBeforeSave: await m13dSetting(page, 'nutrition') ?? null };
  await m13dShot(p, 'fuel-setup-switch-lb-ftin', flow.switched, { scope: 'main[data-screen="fuel-setup"]' });
  for (let i = 0; i < 10; i++) {
    await setup.locator('[data-unit-for="weight"]').getByRole('button', { name: 'kg', exact: true }).tap();
    await setup.locator('[data-unit-for="weight"]').getByRole('button', { name: 'lb', exact: true }).tap();
    await setup.locator('[data-unit-for="height"]').getByRole('button', { name: 'cm', exact: true }).tap();
    await setup.locator('[data-unit-for="height"]').getByRole('button', { name: 'ft·in', exact: true }).tap();
  }
  await setup.locator('[data-unit-for="weight"]').getByRole('button', { name: 'kg', exact: true }).tap();
  await setup.locator('[data-unit-for="height"]').getByRole('button', { name: 'cm', exact: true }).tap();
  flow.switchedBack = { weight: await v('weight').inputValue(), height: await heightText() };
  // Leave lb + ft·in chosen for the rest of the run (app-wide).
  await setup.locator('[data-unit-for="weight"]').getByRole('button', { name: 'lb', exact: true }).tap();
  await setup.locator('[data-unit-for="height"]').getByRole('button', { name: 'ft·in', exact: true }).tap();
  await setup.locator('[data-field="activity"] [data-choice="moderate"]').tap();
  await setup.locator('[data-setup-save]').tap();
  for (const perm of ['camera', 'mic', 'notifications']) {
    await page.waitForFunction((s) => document.querySelector('[data-ob="page"]')?.getAttribute('data-step') === s, `permission:${perm}`);
    flow.steps.push(`permission:${perm}`);
    if (perm === 'camera') await m13dShot(p, 'first-run-camera', {}, { scope: '[data-screen="welcome"]' });
    await welcome.locator('[data-ob="not-now"]').tap();
  }
  await page.locator('[data-cal]').first().waitFor();
  flow.saved = { nutrition: await m13dSetting(page, 'nutrition'), onboarding: await m13dSetting(page, 'onboarding'),
    unit: await m13dSetting(page, 'unit'), lengthUnit: await m13dSetting(page, 'lengthUnit'),
    weighIns: await m13dRows(page, 'weighIns') };
  await m13dShot(p, 'today', { tabbar: await page.locator('[data-tabbar]').count() });
  await page.reload();
  await page.locator('[data-cal]').first().waitFor();
  flow.reloadWelcome = await welcome.count();

  // Settings → Units + Display.
  await page.locator('[data-tab="settings"]').tap();
  await page.locator('main[data-screen="settings"]').waitFor();
  await m13dShot(p, 'settings-top');
  await page.locator('[data-section="unit"]').scrollIntoViewIfNeeded();
  flow.settingsUnits = await page.locator('[data-section="unit"] [aria-pressed="true"], [data-section="unit"] [aria-checked="true"], [data-section="unit"] .on')
    .evaluateAll((els) => els.map((e) => e.textContent.trim()));
  await m13dShot(p, 'settings-units', { chosen: flow.settingsUnits });
  await page.locator('[data-section="display"]').scrollIntoViewIfNeeded();
  await m13dShot(p, 'settings-display');

  // Fuel + weigh-in.
  await page.locator('[data-tab="fuel"]').tap();
  await page.locator('main[data-screen="fuel"]').waitFor();
  await m13dShot(p, 'fuel');
  await page.locator('[data-weigh-in]').first().tap();
  await page.locator('main[data-screen="weigh-in"]').waitFor();
  await m13dShot(p, 'weigh-in', { value: await page.locator('main[data-screen="weigh-in"] .nf-value').first().inputValue().catch(() => null) });
  // The weigh-in is a sub-screen (no tab bar): its Back returns to Fuel.
  await page.locator('main[data-screen="weigh-in"] [data-swipe-back], main[data-screen="weigh-in"] [data-back]').first().tap();
  await page.locator('main[data-screen="fuel"]').waitFor();
  await page.locator('[data-tab="today"]').tap();
  await page.locator('[data-cal]').first().waitFor();

  // A workout: Exercise + Rest.
  const start = page.locator('main[data-screen="today"] [data-start]').first();
  flow.todayStart = await start.count();
  if (flow.todayStart) {
    await start.click();
    await page.getByRole('button', { name: 'Start workout' }).click();
    await page.locator('[data-screen="exercise"]').waitFor();
    flow.exerciseWeightUnit = await page.locator('[data-screen="exercise"]').evaluate((el) =>
      /\blb\b/.test(el.textContent) ? 'lb' : /\bkg\b/.test(el.textContent) ? 'kg' : '?');
    await m13dShot(p, 'exercise', { unitSwitches: await page.locator('[data-unit-switch]').count() });
    await page.clock.runFor(30_000);
    await page.getByRole('button', { name: 'Set done' }).click();
    await page.locator('[data-rest-clock]').waitFor();
    await page.clock.runFor(2_000);
    await m13dShot(p, 'rest', { unitSwitches: await page.locator('[data-unit-switch]').count() });
    flow.spokenInWorkout = await page.evaluate(() => window.__spoken.length);
    // Leave the workout without saving (back to Today).
    await page.reload();
    await page.locator('main').first().waitFor();
    await page.waitForTimeout(800);
    const tab = page.locator('[data-tab="today"]');
    if (await tab.count()) await tab.tap().catch(() => {});
  }

  // Text size Larger → Today.
  await page.locator('[data-tab="settings"]').tap().catch(() => {});
  await page.locator('[data-section="display"]').scrollIntoViewIfNeeded();
  await page.locator('[data-section="display"]').getByRole('button', { name: 'Larger', exact: true }).tap();
  flow.textSize = { row: await m13dSetting(page, 'textSize'), html: await page.locator('html').getAttribute('data-text-size') };
  await m13dShot(p, 'settings-display-larger', flow.textSize);
  await page.locator('[data-tab="today"]').tap();
  await page.locator('[data-cal]').first().waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  flow.largerToday = await page.evaluate(() => {
    const s = document.querySelector('main[data-screen="today"] [data-start]');
    const r = s?.getBoundingClientRect();
    return { start: !!s, startBottom: r ? Math.round(r.bottom) : null, inFirstViewport: r ? r.top >= 0 && r.bottom <= innerHeight : false,
      bodyPx: parseFloat(getComputedStyle(document.querySelector('main[data-screen="today"] p') ?? document.body).fontSize) };
  });
  await m13dShot(p, 'today-text-larger', flow.largerToday);
  flow.offsite = p.offsite;
  flow.fontOrIconFetches = p.fetched;
  flow.spoken = await page.evaluate(() => window.__spoken);
  results.push(flow);
  await p.ctx.close();
}

async function m13dReduced(browser) {
  const p = await m13dPhone(browser, { reducedMotion: 'reduce' });
  const { page } = p;
  const flow = { flow: 'm13d-web-reduced', steps: [] };
  const welcome = page.locator('[data-screen="welcome"]');
  const obPage = welcome.locator('[data-ob="page"]');
  const primary = welcome.locator('[data-ob="primary"]');
  const intake = page.locator('main[data-screen="intake"]');
  await page.goto(BASE + '/');
  await welcome.waitFor();
  flow.pressReduced = await m13dPress(p, primary, 'pressed-reduced-motion');
  for (let i = 0; i < 8; i++) {
    if (await intake.count()) break;
    const key = await obPage.getAttribute('data-step');
    flow.steps.push(key);
    await primary.tap();
    await page.waitForFunction((k) => document.querySelector('main[data-screen="intake"]') ||
      document.querySelector('[data-ob="page"]')?.getAttribute('data-step') !== k, key);
  }
  flow.steps.push('intake');
  await intake.locator('[data-intake-skip]').tap();
  await obPage.waitFor();
  flow.steps.push(await obPage.getAttribute('data-step'));
  flow.offsite = p.offsite;
  results.push(flow);
  await p.ctx.close();
}

async function m13d(browser, only) {
  if (!only || only === 'native') await m13dNative(browser);
  if (!only || only === 'reduced') await m13dReduced(browser);
}

// ------------------------------------------------- M14 verify (task 31): Wrist and ears, 1.17.0
// The wired app at 390×844 (DPR 2), clock on Fri 13 Nov 2026 18:00, fresh DB with the e2e
// defaults (intake skipped, no warm-ups, permission catch-up seen for 1.17.0), speech + wake lock
// mocked, the fake GymWatch / GymHeadMotion bridges from src/native (Node strips their types).
// Every off-device request is aborted and recorded. All data is made up.
const M14_RELEASE = '1.17.0';

async function m14Phone(browser, { owner = false, watch = { status: 'reachable' }, head = { authorization: 'granted' }, settings = {} } = {}) {
  const { installFakeWatch } = await import('../src/native/fakeWatch.ts');
  const { installFakeHeadMotion } = await import('../src/native/fakeHeadMotion.ts');
  const p = await m13dPhone(browser);
  const { page } = p;
  await page.addInitScript(({ ownerOn, release, rows }) => {
    const proto = IDBFactory.prototype;
    const open = proto.open;
    let fresh = false;
    proto.open = function (name, version) {
      const req = version === undefined ? open.call(this, name) : open.call(this, name, version);
      if (name !== 'gym-clean') return req;
      req.addEventListener('upgradeneeded', (e) => { if (e.oldVersion === 0) fresh = true; });
      req.addEventListener('success', () => {
        if (!fresh) return;
        const db = req.result;
        if (!db.objectStoreNames.contains('settings')) return;
        fresh = false;
        const store = db.transaction('settings', 'readwrite').objectStore('settings');
        store.put({ key: 'intakeSkipped', value: Date.now() });
        store.put({ key: 'permissionCatchUp', value: release });
        store.put({ key: 'trainerKit', value: { warmups: 'off' } });
        if (ownerOn) store.put({ key: 'ownerMode', value: { on: true, setAt: Date.now(), by: 'existing' } });
        for (const [key, value] of Object.entries(rows)) store.put({ key, value });
      });
      return req;
    };
  }, { ownerOn: owner, release: M14_RELEASE, rows: settings });
  if (watch) await page.addInitScript(installFakeWatch, watch);
  if (head) await page.addInitScript(installFakeHeadMotion, head);
  return p;
}

const m14Watch = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__gymCleanFakeWatch)));
const m14LastSnap = async (page) => (await m14Watch(page)).snapshots.at(-1);
/** The watch's hello with its clock = the page clock (offset 0). */
const m14Hello = (page, access) => page.evaluate(({ access, v }) =>
  window.__gymCleanFakeWatchDeliver({ kind: 'hello', watchNow: Date.now(), appVersion: v, healthAccess: access }), { access, v: M14_RELEASE });
const m14Hr = (page, bpms) => page.evaluate((list) => {
  const now = Date.now();
  window.__gymCleanFakeWatchDeliver({ kind: 'hr', samples: list.map((bpm, i) => ({ t: now - (list.length - 1 - i) * 1000, bpm })) });
}, bpms);

async function m14Shot(p, name, extra = {}, opts = {}) {
  await p.page.waitForTimeout(opts.wait ?? 450);
  const sizes = await m13cSizes(p.page, opts.scope);
  await shot(p.page, p.log, `m14-verify-${name}`, { sizes, ...extra });
}

/** Waits until the app listens to the watch and sent the idle snapshot; the watch says hello. */
async function m14LinkUp(page, access = 'granted') {
  await pollUntil(async () => {
    const s = await m14Watch(page);
    return s.calls.includes('addListener:message') && s.snapshots.length > 0;
  }, 15_000);
  const idle = await m14LastSnap(page);
  await m14Hello(page, access);
  return idle;
}

async function m14Rest(browser) {
  const p = await m14Phone(browser, { settings: { watch: { hrInApp: true, recoveryHint: true, sayRecovery: true, saveToHealth: false } } });
  const { page } = p;
  const flow = { flow: 'm14-rest-watch' };
  await page.goto(BASE + '/');
  await page.locator('main[data-screen="today"]').waitFor();
  flow.idle = await m14LinkUp(page);
  await page.getByRole('button', { name: /Push A/ }).first().click();
  await page.getByRole('button', { name: 'Start workout' }).click();
  await page.getByRole('heading', { name: 'Dumbbell Bench Press' }).waitFor();
  await pollUntil(async () => (await m14LastSnap(page))?.phase === 'exercise', 10_000);
  const ex = await m14LastSnap(page);
  flow.exerciseSnap = { phase: ex.phase, dayName: ex.dayName, current: ex.current, next: ex.next, settings: ex.settings };
  flow.exerciseScrollY = await page.evaluate(() => Math.round(scrollY));
  await m14Shot(p, 'exercise-watch', { snap: flow.exerciseSnap, scrollY: flow.exerciseScrollY, chip: await page.locator('[data-watch-chip]').allTextContents() });
  await page.clock.runFor(20_000);
  await m14Hr(page, [130, 135, 140, 138, 132]);
  await page.evaluate((rev) => window.__gymCleanFakeWatchDeliver({ kind: 'event', event: { id: 'v-done-1', type: 'SET_DONE', basedOnRev: rev, watchT: Date.now() } }), ex.rev);
  await page.locator('[data-rest-clock]').waitFor();
  await pollUntil(async () => (await m14Watch(page)).acks.flat().includes('v-done-1'), 10_000);
  await m14Hr(page, [128]);
  await page.locator('[data-watch-strip] [data-hr-bpm]').first().waitFor();
  const strip = page.locator('[data-watch-strip]').first();
  const stripInfo = async () => ({
    bpm: (await strip.locator('[data-hr-bpm]').textContent())?.trim(),
    chip: (await strip.locator('[data-watch-chip]').textContent().catch(() => null))?.trim(),
    ready: (await strip.locator('[data-hr-ready]').textContent().catch(() => null))?.trim(),
    clockPx: await page.locator('[data-rest-clock]').first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize)),
    stripText: (await strip.innerText()).replace(/\s+/g, ' '),
    restSnap: (await m14LastSnap(page))?.phase,
    scrollY: await page.evaluate(() => Math.round(scrollY)),
  });
  flow.restHr = await stripInfo();
  await m14Shot(p, 'rest-hr-watch', flow.restHr);
  // The same Rest from the top (where a phone user lands after scrolling up), for the clock.
  await page.evaluate(() => window.scrollTo(0, 0));
  await m14Shot(p, 'rest-hr-watch-top', { clockPx: flow.restHr.clockPx });
  await page.clock.runFor(50_000);
  await m14Hr(page, [112, 111, 110, 110, 110]);
  await pollUntil(async () => ((await strip.locator('[data-hr-ready]').textContent()) ?? '').trim().length > 0, 10_000);
  flow.restRecovery = await stripInfo();
  await m14Shot(p, 'rest-hr-recovery', flow.restRecovery);
  await page.evaluate(() => window.__gymCleanFakeWatchSetStatus('notReachable'));
  await page.waitForTimeout(600);
  flow.restOffline = await stripInfo();
  await m14Shot(p, 'rest-watch-offline', flow.restOffline);
  // Scroll check: where Rest opens after a phone Set done vs a watch Set done, both from the
  // same Exercise scroll position (DOM clicks, so Playwright doesn't scroll anything itself).
  await page.evaluate(() => window.__gymCleanFakeWatchSetStatus('reachable'));
  const domClick = (name) => page.evaluate((name) => [...document.querySelectorAll('button')]
    .find((b) => b.getAttribute('aria-label') === name || b.textContent.trim() === name)?.click(), name);
  const toExercise = async () => {
    await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /Start (next )?set/.test(b.textContent))?.click());
    await page.getByRole('button', { name: 'Set done' }).waitFor();
    await page.clock.runFor(20_000);
    await page.evaluate(() => window.scrollTo(0, 63));
    await page.waitForTimeout(300);
  };
  await toExercise();
  await domClick('Set done');
  await page.locator('[data-rest-clock]').waitFor();
  await page.waitForTimeout(600);
  flow.restScrollAfterPhoneSetDone = await page.evaluate(() => Math.round(scrollY));
  await toExercise();
  await pollUntil(async () => (await m14LastSnap(page))?.phase === 'exercise', 10_000);
  const ex3 = await m14LastSnap(page);
  await page.evaluate((rev) => window.__gymCleanFakeWatchDeliver({ kind: 'event', event: { id: 'v-done-3', type: 'SET_DONE', basedOnRev: rev, watchT: Date.now() } }), ex3.rev);
  await page.locator('[data-rest-clock]').waitFor();
  await page.waitForTimeout(600);
  flow.restScrollAfterWatchSetDone = await page.evaluate(() => Math.round(scrollY));
  flow.savedSets = (await m13dRows(page, 'sets')).map((r) => ({ setIndex: r.setIndex, reps: r.reps, hr: r.hr }));
  flow.watchCalls = [...new Set((await m14Watch(page)).calls)];
  flow.spoken = await page.evaluate(() => window.__spoken);
  flow.offsite = p.offsite;
  flow.console = [...p.log];
  results.push(flow);
  await p.ctx.close();
}

async function m14Settings(browser) {
  const p = await m14Phone(browser, { owner: true, head: { authorization: 'prompt' } });
  const { page } = p;
  const flow = { flow: 'm14-settings' };
  await page.goto(BASE + '/');
  await page.locator('main[data-screen="today"]').waitFor();
  await m14LinkUp(page, 'notAsked');
  await page.locator('[data-tab="settings"]').tap();
  await page.locator('main[data-screen="settings"]').waitFor();
  await page.locator('[data-watch-open]').scrollIntoViewIfNeeded();
  await m14Shot(p, 'settings-rows', { rows: await page.locator('[data-watch-open], [data-airpods-open]').allTextContents() });

  // Settings → Apple Watch.
  await page.locator('[data-watch-open]').tap();
  const watch = page.locator('main[data-screen="watch-settings"]');
  await watch.waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  const switches = () => watch.locator('[role="switch"]').evaluateAll((els) =>
    els.map((e) => `${e.getAttribute('data-setting')}=${e.getAttribute('aria-checked')} ${Math.round(e.getBoundingClientRect().height)}px`));
  flow.watch = {
    status: await watch.locator('[data-watch-status]').getAttribute('data-watch-status').catch(() => null),
    health: await watch.locator('[data-watch-health]').getAttribute('data-watch-health').catch(() => null),
    switches: await switches(),
    eitherWay: (await watch.locator('[data-watch-either-way]').textContent().catch(() => null))?.trim(),
    keepUnlocked: (await watch.locator('[data-watch-keep-unlocked]').textContent().catch(() => null))?.trim(),
  };
  await m14Shot(p, 'settings-watch', flow.watch, { scope: 'main[data-screen="watch-settings"]' });
  const snapsBefore = (await m14Watch(page)).snapshots.length;
  await watch.locator('[data-setting="watch-save-health"]').scrollIntoViewIfNeeded();
  await watch.locator('[data-setting="watch-save-health"]').tap();
  await watch.locator('[data-watch-save-explain]').waitFor();
  flow.saveExplain = (await watch.locator('[data-watch-save-explain]').innerText()).replace(/\s+/g, ' ');
  await m14Shot(p, 'settings-watch-save-explain', { explain: flow.saveExplain }, { scope: 'main[data-screen="watch-settings"]' });
  await watch.locator('[data-watch-save-confirm]').tap();
  await pollUntil(async () => (await m14Watch(page)).snapshots.length > snapsBefore, 10_000);
  flow.saveOn = {
    switches: await switches(),
    eitherWay: (await watch.locator('[data-watch-either-way]').textContent().catch(() => null))?.trim(),
    snapSettings: (await m14LastSnap(page)).settings,
    watchCalls: [...new Set((await m14Watch(page)).calls)],
    stored: await m13dSetting(page, 'watch'),
  };
  await m14Shot(p, 'settings-watch-save-on', flow.saveOn, { scope: 'main[data-screen="watch-settings"]' });
  await m14Hello(page, 'denied');
  await watch.locator('[data-watch-health="denied"]').waitFor({ timeout: 5000 }).catch(() => {});
  await page.evaluate(() => window.scrollTo(0, 0));
  flow.denied = (await watch.locator('[data-watch-health]').innerText().catch(() => '')).replace(/\s+/g, ' ');
  await m14Shot(p, 'settings-watch-denied', { denied: flow.denied }, { scope: 'main[data-screen="watch-settings"]' });
  await page.getByRole('button', { name: 'Back' }).first().tap();
  await page.locator('main[data-screen="settings"]').waitFor();

  // Settings → AirPods: why page before the permission call, then the switches + owner row.
  await page.locator('[data-airpods-open]').scrollIntoViewIfNeeded();
  await page.locator('[data-airpods-open]').tap();
  const air = page.locator('main[data-screen="airpods-settings"]');
  await air.waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  flow.airpodsOff = { status: await air.locator('[data-airpods-status]').getAttribute('data-airpods-status').catch(() => null),
    switches: await air.locator('[role="switch"]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-setting')}=${e.getAttribute('aria-checked')}`)),
    headClipRow: await air.locator('[data-airpods-head-clip]').count() };
  await m14Shot(p, 'settings-airpods-off', flow.airpodsOff, { scope: 'main[data-screen="airpods-settings"]' });
  await air.locator('[data-setting="airpods-on"]').tap();
  await air.locator('[data-airpods-why]').waitFor();
  flow.why = { text: (await air.locator('[data-airpods-why]').innerText()).replace(/\s+/g, ' '),
    callsBefore: [...(await page.evaluate(() => window.__gymCleanFakeHeadMotion.calls))],
    prompts: await page.evaluate(() => window.__gymCleanFakeHeadMotion.prompts) };
  await m14Shot(p, 'settings-airpods-why', flow.why, { scope: 'main[data-screen="airpods-settings"]' });
  await air.locator('[data-airpods-why-continue]').tap();
  await air.locator('[data-setting="airpods-on"][aria-checked="true"]').waitFor();
  flow.airpodsOn = { switches: await air.locator('[role="switch"]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-setting')}=${e.getAttribute('aria-checked')}`)),
    prompts: await page.evaluate(() => window.__gymCleanFakeHeadMotion.prompts),
    headClipRow: (await air.locator('[data-airpods-head-clip]').textContent().catch(() => null))?.trim(),
    stored: await m13dSetting(page, 'headMotion') };
  await page.evaluate(() => window.scrollTo(0, 0));
  await m14Shot(p, 'settings-airpods-on', flow.airpodsOn, { scope: 'main[data-screen="airpods-settings"]' });
  await air.locator('[data-airpods-head-clip]').scrollIntoViewIfNeeded();
  flow.headClipBox = await air.locator('[data-airpods-head-clip]').evaluate((e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.width)}x${Math.round(r.height)} top ${Math.round(r.top)}`; });
  await m14Shot(p, 'settings-airpods-headclip-row', { box: flow.headClipBox }, { scope: 'main[data-screen="airpods-settings"]' });
  await air.locator('[data-airpods-head-clip]').tap();
  await page.locator('main[data-screen="airpods-settings"]').waitFor({ state: 'detached' });
  await page.waitForTimeout(400);
  flow.headClipScreen = await page.locator('main').first().getAttribute('data-screen');
  await m14Shot(p, 'headclip-recorder', { screen: flow.headClipScreen });
  await page.getByRole('button', { name: 'Back' }).first().tap();
  await air.waitFor();
  flow.backToAirPods = true;

  // Self-check: the two new rows.
  await page.getByRole('button', { name: 'Back' }).first().tap();
  await page.locator('main[data-screen="settings"]').waitFor();
  await page.locator('[data-selfcheck-open]').scrollIntoViewIfNeeded();
  await page.locator('[data-selfcheck-open]').tap();
  await page.locator('[data-selfcheck-summary]').waitFor();
  await pollUntil(async () => !/Checking/.test(await page.locator('[data-selfcheck-summary]').innerText()), 45_000, 500);
  flow.selfCheck = { summary: (await page.locator('[data-selfcheck-summary]').innerText()).replace(/\s+/g, ' '),
    rows: await page.locator('[data-check]').evaluateAll((els) => els.map((e) => `${e.getAttribute('data-check')}: ${e.innerText.replace(/\s+/g, ' ').slice(0, 90)}`)) };
  await page.locator('[data-check="watch"]').scrollIntoViewIfNeeded().catch(() => {});
  await m14Shot(p, 'selfcheck', flow.selfCheck);
  flow.headCalls = [...new Set(await page.evaluate(() => window.__gymCleanFakeHeadMotion.calls))];
  flow.offsite = p.offsite;
  flow.console = [...p.log];
  results.push(flow);
  await p.ctx.close();
}

async function m14Tour(browser) {
  const p = await m14Phone(browser, { owner: true });
  const { page } = p;
  const flow = { flow: 'm14-tour', pages: [] };
  await page.goto(BASE + '/');
  await page.locator('main').first().waitFor();
  await page.waitForTimeout(1500);
  const t0 = new Date(2026, 10, 11, 18, 0, 0).getTime();
  await page.evaluate((t0) => new Promise((res, rej) => {
    const o = indexedDB.open('gym-clean');
    o.onerror = () => rej(o.error);
    o.onsuccess = () => {
      const tx = o.result.transaction(['sessions', 'sets', 'settings'], 'readwrite');
      tx.objectStore('settings').put({ key: 'whatsNew', value: { seenRelease: '1.16.3' } });
      tx.objectStore('sessions').put({ sessionId: 's1', dayId: 'push-a', startedAt: t0, endedAt: t0 + 2_400_000, setsDone: 1, totalVolumeKg: 0, restOverruns: 0 });
      tx.objectStore('sets').put({ sessionId: 's1', exerciseId: 'Dumbbell_Bench_Press', setIndex: 0, reps: 10, weightKg: 20, startedAt: t0 + 60_000, endedAt: t0 + 90_000 });
      tx.oncomplete = () => { o.result.close(); res(true); };
      tx.onerror = () => rej(tx.error);
    };
  }), t0);
  await page.reload();
  const tour = page.locator('[data-tour="whats-new"]');
  await tour.waitFor({ timeout: 15_000 });
  for (let i = 1; i <= 8; i++) {
    const c = (await tour.locator('[data-wn="count"]').textContent().catch(() => null))?.trim();
    const title = (await tour.locator('[data-wn="title"]').first().textContent().catch(() => ''))?.trim();
    const version = (await tour.locator('[data-wn="version"]').textContent().catch(() => null))?.trim();
    const text = (await tour.innerText()).replace(/\s+/g, ' ').slice(0, 500);
    flow.pages.push({ c, title, version, text });
    await page.waitForTimeout(350);
    await m14Shot(p, `whats-new-${i}`, { count: c, title, version }, { scope: '[data-tour="whats-new"]' });
    const next = tour.locator('[data-wn="next"]');
    if (!(await next.count())) break;
    const label = (await next.textContent())?.trim() ?? '';
    flow.nextLabel = label;
    if (/done/i.test(label)) break;
    await next.click();
    await page.waitForTimeout(300);
  }
  flow.offsite = p.offsite;
  flow.console = [...p.log];
  results.push(flow);
  await p.ctx.close();
}

async function m14(browser, only) {
  if (!only || only === 'rest') await m14Rest(browser);
  if (!only || only === 'settings') await m14Settings(browser);
  if (!only || only === 'tour') await m14Tour(browser);
}

// ---- M12 slice 3: Claude coach (1.18.0), fake GymBrain + fake GymClaude (made-up key/replies) ----
const M12S3_RELEASE = '1.18.0';
const M12S3_TODAY = '2026-11-13';
const M12S3_KEY = 'sk-ant-api03-shotFAKEkeyQx7Zr2Lm9Wd4Hs6Tp1Nb8Vc3Jy5-madeup';
const M12S3_CLAUDE_TEXT = 'Claude here: keep the bar path close and breathe out on the way up.';
const M12S3_APPLE_TEXT = 'Keep your elbows tucked on the bench today.';
const M12S3_ON = { on: true, explainerOkAt: new Date(2026, 10, 12, 9).getTime(), model: 'claude-sonnet-5-5', dailyCap: 30, order: 'claudeFirst' };

async function m12s3Phone(browser, { native = true, keySaved = false, apple = { available: true }, owner = false, seen = M12S3_RELEASE, rows = {} } = {}) {
  const p = await m13dPhone(browser);
  const { page } = p;
  p.anthropic = [];
  page.on('request', (r) => { if (r.url().includes('anthropic')) p.anthropic.push(r.url()); });
  await page.addInitScript(({ ownerOn, release, seen, rows }) => {
    const proto = IDBFactory.prototype;
    const open = proto.open;
    let fresh = false;
    proto.open = function (name, version) {
      const req = version === undefined ? open.call(this, name) : open.call(this, name, version);
      if (name !== 'gym-clean') return req;
      req.addEventListener('upgradeneeded', (e) => { if (e.oldVersion === 0) fresh = true; });
      req.addEventListener('success', () => {
        if (!fresh) return;
        const db = req.result;
        if (!db.objectStoreNames.contains('settings')) return;
        fresh = false;
        const store = db.transaction('settings', 'readwrite').objectStore('settings');
        store.put({ key: 'intakeSkipped', value: Date.now() });
        store.put({ key: 'permissionCatchUp', value: release });
        store.put({ key: 'trainerKit', value: { warmups: 'off' } });
        store.put({ key: 'whatsNew', value: { seenRelease: seen } });
        if (ownerOn) store.put({ key: 'ownerMode', value: { on: true, setAt: Date.now(), by: 'existing' } });
        for (const [key, value] of Object.entries(rows)) store.put({ key, value });
      });
      return req;
    };
  }, { ownerOn: owner, release: M12S3_RELEASE, seen, rows });
  await page.addInitScript(({ native, keySaved, apple, claudeText, appleText }) => {
    const cap = window.Capacitor ?? {};
    cap.isNativePlatform = () => native;
    cap.getPlatform = () => (native ? 'ios' : 'web');
    const brain = { availabilityCalls: 0, requests: [] };
    window.__gymBrain = brain;
    const GymBrain = {
      availability: () => { brain.availabilityCalls++; return Promise.resolve({ ...apple }); },
      respond: (req) => { brain.requests.push(1); return Promise.resolve({ text: appleText, toolCalls: [], latencyMs: 420 }); },
      prewarm: () => Promise.resolve({}),
      measure: () => Promise.resolve({ instructions: 1180, tools: 1420, prompt: 950, contextSize: 4096 }),
    };
    const state = { keySaved, savedAt: keySaved ? 1_700_000_000_000 : undefined, calls: [], bodies: [], queue: [] };
    window.__gymClaude = state;
    let key = keySaved ? 'sk-ant-preseeded-made-up' : null;
    window.__gymClaudeKeyIs = (k) => key === k;
    const okBody = JSON.stringify({ id: 'msg_fake_00', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5',
      content: [{ type: 'text', text: claudeText }], stop_reason: 'end_turn', usage: { input_tokens: 2400, output_tokens: 40 } });
    const GymClaude = {
      hasKey: () => { state.calls.push('hasKey'); return Promise.resolve(state.keySaved ? { hasKey: true, savedAt: state.savedAt } : { hasKey: false }); },
      setKey: (o) => { state.calls.push('setKey'); key = o.key; state.keySaved = true; state.savedAt = Date.now(); return Promise.resolve({}); },
      removeKey: () => { state.calls.push('removeKey'); key = null; state.keySaved = false; return Promise.resolve({}); },
      testKey: () => { state.calls.push('testKey'); return Promise.resolve({ ok: true }); },
      send: (o) => {
        state.calls.push('send');
        state.bodies.push(JSON.parse(o.body));
        if (!state.keySaved) return Promise.reject(Object.assign(new Error('no key'), { code: 'noKey' }));
        const step = state.queue.shift() ?? { status: 200, body: okBody };
        return Promise.resolve({ status: step.status, body: step.body, requestId: 'req_fake' });
      },
    };
    cap.Plugins = { ...(cap.Plugins ?? {}), GymBrain, GymClaude };
    window.Capacitor = cap;
  }, { native, keySaved, apple, claudeText: M12S3_CLAUDE_TEXT, appleText: M12S3_APPLE_TEXT });
  return p;
}

async function m12s3Open(p) {
  await p.page.goto(BASE + '/');
  await p.page.locator('[data-cal]').first().waitFor({ timeout: 20_000 });
  await pollUntil(() => p.page.evaluate(() => (window.__gymClaude?.calls ?? []).includes('hasKey')), 15_000).catch(() => {});
}

async function m12s3Coach(page) {
  await page.locator('[data-tab="coach"]').click();
  await page.locator('[data-screen="coach"]').waitFor();
  await page.waitForTimeout(800);
}

async function m12s3Ask(page, text) {
  const coach = page.locator('[data-screen="coach"]');
  const items = coach.locator('li.chat-item-coach');
  const users = coach.locator('.cs-msg-user');
  const before = await items.count();
  const mine = await users.count();
  for (let i = 0; i < 15 && (await users.count()) === mine; i++) {
    await coach.getByLabel('Ask the coach').fill(text);
    await coach.getByRole('button', { name: 'Send' }).click();
    await page.waitForTimeout(500);
  }
  await page.waitForFunction((n) => document.querySelectorAll('[data-screen="coach"] li.chat-item-coach').length > n, before, { timeout: 15_000 });
  await page.waitForFunction(() => !document.querySelector('[data-screen="coach"] [data-chat-typing]'), null, { timeout: 15_000 });
  await page.waitForTimeout(400);
  const reply = items.last();
  return {
    reply,
    source: await reply.locator('[data-chat-source]').first().getAttribute('data-chat-source').catch(() => null),
    badge: (await reply.locator('[data-chat-source]').first().textContent().catch(() => null))?.trim(),
    note: (await reply.locator('[data-chat-note]').first().textContent({ timeout: 500 }).catch(() => null))?.trim() ?? null,
  };
}

async function m12s3Shot(p, name, extra = {}, opts = {}) {
  await p.page.waitForTimeout(opts.wait ?? 450);
  const sizes = await m13cSizes(p.page, opts.scope);
  await shot(p.page, p.log, `m12s3-${name}`, { sizes, ...extra });
}

async function m12s3KeyLeak(page) {
  return page.evaluate((k) => document.documentElement.outerHTML.includes(k) || document.documentElement.outerHTML.includes('sk-ant')
    || [...document.querySelectorAll('input, textarea')].some((i) => i.value.includes(k)), M12S3_KEY);
}

async function m12s3Done(p, flow) {
  flow.claudeCalls = await p.page.evaluate(() => window.__gymClaude?.calls.filter((c) => c !== 'hasKey') ?? null);
  flow.offsite = p.offsite;
  flow.anthropic = p.anthropic;
  flow.spoken = await p.page.evaluate(() => window.__spoken);
  flow.console = [...p.log];
  results.push(flow);
  await p.ctx.close();
}

/** Card (Apple not eligible, Claude off) → Set up → settings off + What is sent → explainer → on → key saved. */
async function m12s3Setup(browser) {
  const p = await m12s3Phone(browser, { apple: { available: false, reason: 'deviceNotEligible' } });
  const { page } = p;
  const flow = { flow: 'm12s3-setup' };
  await m12s3Open(p);
  await m12s3Coach(page);
  const r = await m12s3Ask(page, 'What is the capital of France?');
  flow.cardReplySource = r.source;
  const card = page.locator('[data-claude-offer]');
  await card.waitFor({ timeout: 10_000 });
  await card.scrollIntoViewIfNeeded();
  flow.cardText = (await card.innerText()).replace(/\s+/g, ' ');
  await m12s3Shot(p, 'offer-card', { cardText: flow.cardText }, { scope: '[data-screen="coach"]' });
  const setUp = card.locator('[data-claude-offer-setup]');
  await setUp.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  flow.setUpButton = await setUp.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { text: el.textContent.trim(), top: Math.round(r.top), h: Math.round(r.height), w: Math.round(r.width), hitIsButton: el === hit || el.contains(hit) };
  });
  await m12s3Shot(p, 'offer-card-setup', flow.setUpButton, { scope: '[data-screen="coach"]' });
  await setUp.click();
  const scr = page.locator('main[data-screen="claude-settings"]');
  await scr.waitFor();
  flow.offState = await scr.getAttribute('data-claude-state');
  await m12s3Shot(p, 'settings-off', { state: flow.offState }, { scope: 'main[data-screen="claude-settings"]' });
  const what = scr.locator('[data-claude-what]');
  await what.evaluate((e) => e.scrollIntoView({ block: 'start' }));
  flow.whatText = (await what.innerText()).replace(/\s+/g, ' ');
  await m12s3Shot(p, 'settings-what-sent', { whatText: flow.whatText }, { scope: 'main[data-screen="claude-settings"]' });
  await scr.locator('[data-claude-turn-on]').scrollIntoViewIfNeeded();
  await scr.locator('[data-claude-turn-on]').click();
  await page.waitForFunction(() => document.querySelector('main[data-screen="claude-settings"]')?.getAttribute('data-claude-state') === 'explainer');
  await page.evaluate(() => window.scrollTo(0, 0));
  flow.explainerText = (await scr.innerText()).replace(/\s+/g, ' ').slice(0, 900);
  flow.coachBeforeUnderstand = await m13dSetting(page, 'coach');
  await m12s3Shot(p, 'explainer', {}, { scope: 'main[data-screen="claude-settings"]' });
  await scr.locator('[data-claude-understand]').scrollIntoViewIfNeeded();
  await m12s3Shot(p, 'explainer-understand', {}, { scope: 'main[data-screen="claude-settings"]' });
  await scr.locator('[data-claude-understand]').click();
  await page.waitForFunction(() => document.querySelector('main[data-screen="claude-settings"]')?.getAttribute('data-claude-state') === 'on');
  await page.evaluate(() => window.scrollTo(0, 0));
  await m12s3Shot(p, 'settings-on-no-key', {}, { scope: 'main[data-screen="claude-settings"]' });
  const input = scr.locator('[data-claude-key-input]');
  flow.inputAttrs = await input.evaluate((e) => ({ type: e.type, autocomplete: e.autocomplete, autocapitalize: e.getAttribute('autocapitalize'), spellcheck: e.getAttribute('spellcheck') }));
  await input.fill(M12S3_KEY);
  await scr.locator('[data-claude-key-save]').click();
  await scr.locator('[data-claude-key-saved]').waitFor();
  flow.keySavedText = (await scr.locator('[data-claude-key-saved]').textContent())?.trim();
  flow.keyInPlugin = await page.evaluate((k) => window.__gymClaudeKeyIs(k), M12S3_KEY);
  flow.keyInDom = await m12s3KeyLeak(page);
  flow.coachSetting = await m13dSetting(page, 'coach');
  await m12s3Done(p, flow);
}

/** Claude on, key saved, usage seeded: settings with usage, a Claude reply, a 529 fallback note, Self-check, About. */
async function m12s3On(browser) {
  const usage = { days: {
    [M12S3_TODAY]: { requests: 12, inputTokens: 28_800, outputTokens: 600, cacheReadTokens: 14_000, cacheWriteTokens: 2_000 },
    '2026-11-10': { requests: 20, inputTokens: 48_000, outputTokens: 1_000, cacheReadTokens: 20_000, cacheWriteTokens: 2_000 },
  } };
  const p = await m12s3Phone(browser, { keySaved: true, rows: { coach: { claude: M12S3_ON }, claudeUsage: usage } });
  const { page } = p;
  const flow = { flow: 'm12s3-on' };
  await m12s3Open(p);
  await page.locator('[data-tab="settings"]').click();
  await page.locator('[data-coach-settings-open]').click();
  const row = page.locator('[data-claude-open]');
  await row.waitFor();
  flow.coachRow = (await row.innerText()).replace(/\s+/g, ' ');
  await row.click();
  const scr = page.locator('main[data-screen="claude-settings"]');
  await scr.waitFor();
  await page.waitForTimeout(600);
  flow.state = await scr.getAttribute('data-claude-state');
  flow.screenText = (await scr.innerText()).replace(/\s+/g, ' ');
  await m12s3Shot(p, 'settings-key-saved', { state: flow.state }, { scope: 'main[data-screen="claude-settings"]' });
  const usageEl = scr.getByText(/questions · about US\$/).first();
  if (await usageEl.count()) await usageEl.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  else await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2));
  await m12s3Shot(p, 'settings-usage', {}, { scope: 'main[data-screen="claude-settings"]' });
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await m12s3Shot(p, 'settings-bottom', {}, { scope: 'main[data-screen="claude-settings"]' });
  // Coach: a Claude reply with its badge.
  for (let i = 0; i < 3 && !(await page.locator('[data-tab="coach"]').isVisible()); i++) await page.locator('main [data-back]').first().click();
  await m12s3Coach(page);
  flow.privacyLine = await page.locator('[data-screen="coach"] [data-chat-privacy]').getAttribute('data-chat-privacy').catch(() => null);
  const a = await m12s3Ask(page, 'Any thoughts on how today should go?');
  flow.reply = { source: a.source, badge: a.badge, note: a.note };
  await page.locator('[data-screen="coach"] .cs-msg-user').last().evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await m12s3Shot(p, 'claude-reply', flow.reply, { scope: '[data-screen="coach"]' });
  // 529 → Apple answers with the busy note.
  await page.evaluate(() => window.__gymClaude.queue.push({ status: 529, body: JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'made-up' } }) }));
  const b = await m12s3Ask(page, 'Plan my week please');
  flow.fallback = { source: b.source, badge: b.badge, note: b.note };
  const noteEl = b.reply.locator('[data-chat-note]').first();
  await noteEl.evaluate((e) => e.scrollIntoView({ block: 'end' }));
  await page.waitForTimeout(300);
  flow.noteVisible = await noteEl.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + 20, r.top + r.height / 2);
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), uncovered: el === hit || el.contains(hit) };
  });
  await m12s3Shot(p, 'fallback-note', { ...flow.fallback, noteVisible: flow.noteVisible }, { scope: '[data-screen="coach"]' });
  flow.sends = await page.evaluate(() => window.__gymClaude.calls.filter((c) => c === 'send').length);
  flow.lastBody = await page.evaluate(() => {
    const b = window.__gymClaude.bodies.at(-1) ?? {};
    return { keys: Object.keys(b), model: b.model, tool_choice: b.tool_choice, output_config: b.output_config, fallbacks: b.fallbacks, tools: (b.tools ?? []).length };
  });
  // Self-check row.
  await page.locator('[data-tab="settings"]').click();
  await page.locator('[data-selfcheck-open]').scrollIntoViewIfNeeded();
  await page.locator('[data-selfcheck-open]').click();
  const check = page.locator('main[data-screen="selfcheck"] [data-check="claude"]');
  await check.waitFor();
  await pollUntil(async () => (await check.getAttribute('data-state')) === 'ok', 30_000).catch(() => {});
  flow.selfCheck = { state: await check.getAttribute('data-state'), detail: (await check.locator('.selfcheck-detail').textContent().catch(() => null))?.trim() };
  await check.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  await m12s3Shot(p, 'selfcheck-row', flow.selfCheck, { scope: 'main[data-screen="selfcheck"]' });
  // About: both exceptions.
  for (let i = 0; i < 3 && !(await page.locator('[data-tab="settings"]').isVisible()); i++) await page.locator('main [data-back]').first().click();
  await page.locator('[data-tab="settings"]').click();
  await page.locator('[data-about-open]').scrollIntoViewIfNeeded();
  await page.locator('[data-about-open]').click();
  await page.waitForTimeout(500);
  const exc = page.getByText(/exception/i).first();
  if (await exc.count()) await exc.evaluate((e) => e.scrollIntoView({ block: 'start' }));
  flow.aboutText = (await page.locator('main').first().innerText()).replace(/\s+/g, ' ');
  await m12s3Shot(p, 'about-exceptions', {}, { scope: 'main' });
  await page.evaluate(() => window.scrollBy(0, 500));
  await m12s3Shot(p, 'about-exceptions-2', {}, { scope: 'main' });
  await m12s3Done(p, flow);
}

/** Order Apple first → Apple answers → Ask Claude instead. */
async function m12s3AskInstead(browser) {
  const p = await m12s3Phone(browser, { keySaved: true, rows: { coach: { claude: { ...M12S3_ON, order: 'appleFirst' } } } });
  const { page } = p;
  const flow = { flow: 'm12s3-ask-instead' };
  await m12s3Open(p);
  await m12s3Coach(page);
  const a = await m12s3Ask(page, 'Any thoughts on how today should go?');
  flow.first = { source: a.source, badge: a.badge, note: a.note };
  const btn = page.locator('[data-screen="coach"] [data-ask-claude]');
  await btn.waitFor({ timeout: 10_000 });
  await btn.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  flow.button = await btn.evaluate((e) => { const r = e.getBoundingClientRect(); return { text: e.textContent.trim(), w: Math.round(r.width), h: Math.round(r.height) }; });
  flow.sendsBefore = await page.evaluate(() => window.__gymClaude.calls.filter((c) => c === 'send').length);
  await m12s3Shot(p, 'ask-claude-instead', flow.button, { scope: '[data-screen="coach"]' });
  await btn.click();
  await page.waitForFunction(() => window.__gymClaude.calls.includes('send'), null, { timeout: 10_000 });
  await page.waitForTimeout(800);
  const last = page.locator('[data-screen="coach"] li.chat-item-coach').last();
  flow.after = { source: await last.locator('[data-chat-source]').first().getAttribute('data-chat-source').catch(() => null) };
  await last.evaluate((e) => e.scrollIntoView({ block: 'end' }));
  await m12s3Shot(p, 'ask-claude-answered', flow.after, { scope: '[data-screen="coach"]' });
  await m12s3Done(p, flow);
}

/** Owner mode: Coach eval → Claude → Run → the cost confirm (nothing sent before the tap). */
async function m12s3Eval(browser) {
  const p = await m12s3Phone(browser, { keySaved: true, owner: true, rows: { coach: { claude: M12S3_ON } } });
  const { page } = p;
  const flow = { flow: 'm12s3-eval' };
  await m12s3Open(p);
  await page.locator('[data-tab="settings"]').click();
  await page.locator('[data-brain-eval-open]').scrollIntoViewIfNeeded();
  await page.locator('[data-brain-eval-open]').click();
  await page.locator('[data-eval-brain="claude"]').waitFor();
  await page.locator('[data-eval-brain="claude"]').click();
  await page.waitForTimeout(400);
  await m12s3Shot(p, 'eval-claude-picked', {}, { scope: 'main' });
  await page.locator('[data-eval-run]').click();
  const box = page.locator('[data-eval-confirm-box]');
  await box.waitFor({ timeout: 20_000 });
  await box.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  flow.confirmText = (await box.innerText()).replace(/\s+/g, ' ');
  flow.sendsAtConfirm = await page.evaluate(() => window.__gymClaude.calls.filter((c) => c === 'send').length);
  await m12s3Shot(p, 'eval-confirm', { confirmText: flow.confirmText, sendsAtConfirm: flow.sendsAtConfirm }, { scope: 'main' });
  await m12s3Done(p, flow);
}

/** Web app: What's New 1.18.0 → Try it → the one PWA line; the plugin never called. */
async function m12s3Pwa(browser) {
  const p = await m12s3Phone(browser, { native: false, keySaved: true, seen: '1.17.0', rows: { coach: { claude: M12S3_ON } } });
  const { page } = p;
  const flow = { flow: 'm12s3-pwa' };
  await page.goto(BASE + '/');
  await page.locator('main').first().waitFor();
  const tour = page.locator('[data-tour="whats-new"]');
  await tour.waitFor({ timeout: 20_000 });
  flow.tourText = (await tour.innerText()).replace(/\s+/g, ' ').slice(0, 400);
  await m12s3Shot(p, 'pwa-whats-new', {}, { scope: '[data-tour="whats-new"]' });
  await page.locator('[data-wn="try"]').first().click();
  const scr = page.locator('main[data-screen="claude-settings"]');
  await scr.waitFor({ timeout: 10_000 });
  flow.state = await scr.getAttribute('data-claude-state');
  flow.text = (await scr.innerText()).replace(/\s+/g, ' ');
  flow.pwaLine = (await scr.locator('[data-claude-pwa]').textContent().catch(() => null))?.trim();
  await m12s3Shot(p, 'pwa-line', { state: flow.state, pwaLine: flow.pwaLine }, { scope: 'main[data-screen="claude-settings"]' });
  // Coach settings in the PWA: no Claude row.
  for (let i = 0; i < 3 && !(await page.locator('[data-tab="settings"]').isVisible()); i++) await page.locator('main [data-back]').first().click();
  await page.locator('[data-tab="settings"]').click();
  await page.locator('[data-coach-settings-open]').click();
  await page.locator('main[data-screen="coach-settings"]').waitFor();
  flow.claudeRows = await page.locator('[data-claude-row], [data-claude-open]').count();
  await m12s3Done(p, flow);
}

async function m12s3(browser, only) {
  if (!only || only === 'setup') await m12s3Setup(browser);
  if (!only || only === 'on') await m12s3On(browser);
  if (!only || only === 'ask') await m12s3AskInstead(browser);
  if (!only || only === 'eval') await m12s3Eval(browser);
  if (!only || only === 'pwa') await m12s3Pwa(browser);
}

const milestone = (process.argv[2] ?? 'm4').replace(/^--/, '');
ensureFakeCamera();
mkdirSync(OUT, { recursive: true });
const server = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], {
  stdio: ['ignore', 'pipe', 'pipe'],
});
try {
  await waitForServer(BASE);
  const browser = await chromium.launch({
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      `--use-file-for-fake-video-capture=${FAKE}`,
    ],
  });
  if (milestone === 'm4') await m4(browser);
  else if (milestone === 'm4c') await m4c(browser);
  else if (milestone === 'm4c-flow') await m4cFlow(browser);
  else if (milestone === 'm5b') {
    // m4d-next round: M5b coach flow, S2 gauge, M4d demos + badges, silent hint.
    const only = process.argv[3];
    if (!only || only === 'coach') await m5b(browser);
    if (!only || only === 's2') await s2(browser);
    if (!only || only === 'm4d') await m4d(browser);
    if (!only || only === 'silent') await silentHintShot(browser);
  }
  else if (milestone === 'm5c') await m5c(browser);
  else if (milestone === 'm5c-hold') await m5cHold(browser);
  else if (milestone === 'm5') await m5(browser);
  else if (milestone === 'm4e') await m4e(browser, process.argv[3]);
  else if (milestone === 'm4f') await m4f(browser);
  else if (milestone === 'm4f-setup') await m4fSetup(browser);
  else if (milestone === 'm7') await m7(browser);
  else if (milestone === 'm10e') await m10e(browser);
  else if (milestone === 'cam-verify') await camVerify(browser);
  else if (milestone === 'm11') await m11(browser);
  else if (milestone === 'm12') await m12(browser);
  else if (milestone === 'm12b') await m12b(browser, process.argv[3]);
  else if (milestone === 'store') await store(browser);
  else if (milestone === 'm13') await m13(browser);
  else if (milestone === 'm13b') await m13b(browser, process.argv[3]);
  else if (milestone === 'm13c') await m13c(browser, process.argv[3]);
  else if (milestone === 'm1152') await m1152(browser, process.argv[3]);
  else if (milestone === 'm13d') await m13d(browser, process.argv[3]);
  else if (milestone === 'm14') await m14(browser, process.argv[3]);
  else if (milestone === 'm12s3') await m12s3(browser, process.argv[3]);
  else throw new Error(`unknown milestone ${milestone}`);
  await browser.close();
  console.log(JSON.stringify(results, null, 2));
} finally {
  server.kill();
}
