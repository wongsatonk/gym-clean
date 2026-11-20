import { describe, expect, it } from 'vitest';
import { checkHealthCopy } from '../../core/health/copy';
import { checkCopy } from '../../core/trainer/replies';
import type { WatchSettings } from '../../core/types';
import {
  HEALTH_ACCESS_COPY,
  IPHONE_ONLY_LINE,
  SAVE_TO_HEALTH_COPY,
  WATCH_SETTINGS_COPY,
} from '../../core/watch/copy';
import { WATCH_SETTINGS_DEFAULT } from '../../data/wristEars';
import type { WatchStatus } from '../../native/watch';
import { asFake, useFakeDom, type FakeEl } from './testDom';
import {
  WATCH_STATUS_COPY,
  watchSettingsCopy,
  watchSettingsScreen,
  type WatchSettingsProps,
} from './watchSettings';

useFakeDom();

const GENDERED = /\b(he|she|his|her|him|hers|himself|herself|owner)\b/i;
const NO_HR_JUDGEMENT = /\b(zones?|max|maximum|peak|safe|unsafe|too high|dangerous|normal)\b/i;
const NOTHING_SAVED =
  /nothing else|nothing is saved|nothing in health|nothing goes to health|no data/i;

function render(over: Partial<WatchSettingsProps> = {}) {
  const calls = { back: 0, changes: [] as WatchSettings[] };
  const el = asFake(
    watchSettingsScreen(
      {
        native: true,
        status: 'reachable',
        settings: { ...WATCH_SETTINGS_DEFAULT },
        ...over,
      },
      { onBack: () => calls.back++, onChange: (s) => calls.changes.push(s) },
    ),
  );
  return { el, calls };
}

const all = (el: FakeEl, name: string, value?: string) =>
  el.find((e) => (value === undefined ? e.hasAttribute(name) : e.getAttribute(name) === value));
const one = (el: FakeEl, name: string, value?: string) => {
  const hit = all(el, name, value)[0];
  if (!hit) throw new Error(`no [${name}${value === undefined ? '' : `=${value}`}]`);
  return hit;
};
const sw = (el: FakeEl, setting: string) => one(el, 'data-setting', setting);
const text = (el: FakeEl) => el.textContent;

describe('Apple Watch settings copy', () => {
  it('every string this screen adds passes checkCopy, the M11 list and the anyone-scan', () => {
    for (const s of watchSettingsCopy()) {
      expect(checkCopy(s).hits, s).toEqual([]);
      expect(checkHealthCopy(s).hits, s).toEqual([]);
      expect(s, s).not.toMatch(GENDERED);
      expect(s, s).not.toMatch(NO_HR_JUDGEMENT);
      expect(s, s).not.toMatch(NOTHING_SAVED);
    }
  });

  it('has a line for every link state', () => {
    const states: WatchStatus[] = ['noWatch', 'notInstalled', 'reachable', 'notReachable'];
    for (const s of states) expect(WATCH_STATUS_COPY[s].length).toBeGreaterThan(0);
  });
});

describe('watchSettingsScreen', () => {
  it('PWA: only the "iPhone app" line, no switches', () => {
    const { el, calls } = render({ native: false });
    expect(el.getAttribute('data-screen')).toBe('watch-settings');
    expect(text(one(el, 'data-watch-pwa'))).toBe(IPHONE_ONLY_LINE);
    expect(all(el, 'role', 'switch')).toHaveLength(0);
    expect(all(el, 'data-watch-status')).toHaveLength(0);
    expect(all(el, 'data-watch-health')).toHaveLength(0);
    one(el, 'data-back').click();
    expect(calls.back).toBe(1);
  });

  it.each<WatchStatus>(['noWatch', 'notInstalled', 'reachable', 'notReachable'])(
    'status %s: its line, as a status',
    (status) => {
      const { el } = render({ status });
      const line = one(el, 'data-watch-status', status);
      expect(text(line)).toBe(WATCH_STATUS_COPY[status]);
      expect(line.getAttribute('role')).toBe('status');
    },
  );

  it('Health access: no hello yet reads as not asked', () => {
    const { el } = render();
    expect(text(one(el, 'data-watch-health', 'notAsked'))).toBe(HEALTH_ACCESS_COPY.notAsked);
  });

  it.each(['notAsked', 'granted', 'denied'] as const)('Health access %s: its line', (access) => {
    const { el } = render({ healthAccess: access });
    const line = one(el, 'data-watch-health', access);
    expect(text(line)).toBe(HEALTH_ACCESS_COPY[access]);
    // Denied is marked by a bar and an icon too, and its words say heart rate is off.
    expect(line.classes.includes('we-denied')).toBe(access === 'denied');
  });

  it('the denied line says heart rate is off and how to allow it in the Health app', () => {
    const { el } = render({ healthAccess: 'denied' });
    expect(text(one(el, 'data-watch-health', 'denied'))).toMatch(/heart rate is off/);
    expect(text(one(el, 'data-watch-health', 'denied'))).toMatch(/Health app/);
  });

  it('four switches in order, with core labels, defaults and a help line each', () => {
    const { el } = render();
    const switches = all(el, 'role', 'switch');
    expect(switches.map((s) => s.getAttribute('data-setting'))).toEqual([
      'watch-hr',
      'watch-ready-hint',
      'watch-say',
      'watch-save-health',
    ]);
    expect(switches.map((s) => s.getAttribute('aria-checked'))).toEqual([
      'true',
      'true',
      'false',
      'false',
    ]);
    expect(text(one(sw(el, 'watch-hr'), 'class', 'switch-label'))).toBe(
      WATCH_SETTINGS_COPY.hrInApp.label,
    );
    expect(text(one(sw(el, 'watch-ready-hint'), 'class', 'switch-label'))).toBe('Ready hint');
    expect(text(one(sw(el, 'watch-say'), 'class', 'switch-label'))).toBe('Say it');
    expect(text(one(sw(el, 'watch-save-health'), 'class', 'switch-label'))).toBe(
      SAVE_TO_HEALTH_COPY.label,
    );
    const helps = el.byClass('we-help').map(text);
    expect(helps).toContain(WATCH_SETTINGS_COPY.hrInApp.help);
    expect(helps).toContain(WATCH_SETTINGS_COPY.recoveryHint.help);
    expect(helps).toContain(WATCH_SETTINGS_COPY.sayRecovery.help);
    // Each plain switch points at its help line.
    for (const s of ['watch-hr', 'watch-ready-hint', 'watch-say']) {
      const id = sw(el, s).getAttribute('aria-describedby');
      expect(text(one(el, 'id', id ?? '?')).length).toBeGreaterThan(0);
    }
  });

  it('the plain switches call back with the whole next value', () => {
    const { el, calls } = render();
    sw(el, 'watch-hr').click();
    sw(el, 'watch-ready-hint').click();
    sw(el, 'watch-say').click();
    expect(calls.changes).toEqual([
      { ...WATCH_SETTINGS_DEFAULT, hrInApp: false },
      { ...WATCH_SETTINGS_DEFAULT, recoveryHint: false },
      { ...WATCH_SETTINGS_DEFAULT, sayRecovery: true },
    ]);
  });

  it('"Heart rate in the app" off: Ready hint and Say it are hidden, their values kept', () => {
    const { el, calls } = render({
      settings: { ...WATCH_SETTINGS_DEFAULT, hrInApp: false, sayRecovery: true },
    });
    expect(all(el, 'role', 'switch').map((s) => s.getAttribute('data-setting'))).toEqual([
      'watch-hr',
      'watch-save-health',
    ]);
    expect(all(el, 'data-watch-row', 'recoveryHint')).toHaveLength(0);
    expect(all(el, 'data-watch-row', 'sayRecovery')).toHaveLength(0);
    // Turning heart rate back on keeps the hidden switches as they were.
    sw(el, 'watch-hr').click();
    expect(calls.changes).toEqual([
      { ...WATCH_SETTINGS_DEFAULT, hrInApp: true, sayRecovery: true },
    ]);
  });

  it('the help text says to keep the iPhone unlocked with the screen on', () => {
    const { el } = render();
    expect(text(one(el, 'data-watch-keep-unlocked'))).toBe(WATCH_SETTINGS_COPY.keepUnlocked);
    expect(WATCH_SETTINGS_COPY.keepUnlocked).toMatch(
      /Keep your iPhone unlocked with the screen on/,
    );
  });

  it('the "Either way…" line shows under Save to Apple Health with it off and with it on', () => {
    for (const saveToHealth of [false, true]) {
      const { el } = render({ settings: { ...WATCH_SETTINGS_DEFAULT, saveToHealth } });
      const row = one(el, 'data-watch-row', 'saveToHealth');
      expect(text(one(row, 'data-watch-either-way'))).toBe(SAVE_TO_HEALTH_COPY.eitherWay);
      const ids = (sw(el, 'watch-save-health').getAttribute('aria-describedby') ?? '').split(' ');
      expect(ids).toContain(one(row, 'data-watch-either-way').getAttribute('id'));
    }
  });

  it('Save on: says what it does under the switch; off: only after the tap (explain step)', () => {
    const on = render({ settings: { ...WATCH_SETTINGS_DEFAULT, saveToHealth: true } }).el;
    expect(on.byClass('we-help').map(text)).toContain(SAVE_TO_HEALTH_COPY.on);
    const off = render().el;
    expect(off.byClass('we-help').map(text)).not.toContain(SAVE_TO_HEALTH_COPY.on);
  });

  it('Save off → tap: the explain step first, nothing saved until "Turn on"', () => {
    const { el, calls } = render();
    const box = one(el, 'data-watch-save-explain');
    expect(box.hasAttribute('hidden')).toBe(true);
    const s = sw(el, 'watch-save-health');
    expect(s.getAttribute('aria-expanded')).toBe('false');
    s.click();
    expect(calls.changes).toEqual([]);
    expect(box.hasAttribute('hidden')).toBe(false);
    expect(s.getAttribute('aria-expanded')).toBe('true');
    expect(text(box)).toContain(SAVE_TO_HEALTH_COPY.on);
    const confirm = one(box, 'data-watch-save-confirm');
    // Focus moves to the choice (no hunting for it).
    expect((globalThis as { document: { activeElement: unknown } }).document.activeElement).toBe(
      confirm,
    );
    confirm.click();
    expect(calls.changes).toEqual([{ ...WATCH_SETTINGS_DEFAULT, saveToHealth: true }]);
  });

  it('Save explain → "Not now": closed, nothing saved, focus back on the switch', () => {
    const { el, calls } = render();
    const s = sw(el, 'watch-save-health');
    s.click();
    one(el, 'data-watch-save-cancel').click();
    expect(calls.changes).toEqual([]);
    expect(one(el, 'data-watch-save-explain').hasAttribute('hidden')).toBe(true);
    expect(s.getAttribute('aria-expanded')).toBe('false');
    expect((globalThis as { document: { activeElement: unknown } }).document.activeElement).toBe(s);
    // A second tap on the switch while open closes it too.
    s.click();
    s.click();
    expect(one(el, 'data-watch-save-explain').hasAttribute('hidden')).toBe(true);
    expect(calls.changes).toEqual([]);
  });

  it('Save on → tap: off in one tap, no explain step', () => {
    const { el, calls } = render({ settings: { ...WATCH_SETTINGS_DEFAULT, saveToHealth: true } });
    sw(el, 'watch-save-health').click();
    expect(calls.changes).toEqual([{ ...WATCH_SETTINGS_DEFAULT, saveToHealth: false }]);
    expect(one(el, 'data-watch-save-explain').hasAttribute('hidden')).toBe(true);
  });

  it('no permission action exists: the phone never asks for Health access here', () => {
    const { el } = render();
    const buttons = el.byTag('button').map(text).join(' | ');
    expect(buttons).not.toMatch(/connect|allow|permission/i);
  });
});
