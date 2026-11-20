/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkHealthCopy } from '../../core/health/copy';
import { checkCopy } from '../../core/trainer/replies';
import type { HeadMotionSettings } from '../../core/types';
import { IPHONE_ONLY_LINE } from '../../core/watch/copy';
import { HEAD_MOTION_SETTINGS_DEFAULT } from '../../data/wristEars';
import {
  AIRPODS_DENIED,
  AIRPODS_DENIED_HOW,
  AIRPODS_HEAD_CLIP,
  AIRPODS_STATUS_COPY,
  AIRPODS_SWITCH_COPY,
  airpodsSettingsCopy,
  airpodsSettingsScreen,
  type AirPodsSettingsProps,
} from './airpodsSettings';
import {
  AIRPODS_WHY,
  AIRPODS_WHY_ASKING,
  AIRPODS_WHY_CONTINUE,
  airpodsWhyCopy,
  airpodsWhyPage,
} from './airpodsWhy';
import { asFake, useFakeDom, type FakeEl } from './testDom';

useFakeDom();

const GENDERED = /\b(he|she|his|her|him|hers|himself|herself|owner)\b/i;
/** Coaching words only (CLAUDE.md: no medical claims). */
const MEDICAL = /\b(injur\w*|pain|diagnos\w*|posture problem|spine|vertebra\w*|strain)\b/i;

const OFF: HeadMotionSettings = { ...HEAD_MOTION_SETTINGS_DEFAULT };
const ON: HeadMotionSettings = { ...HEAD_MOTION_SETTINGS_DEFAULT, on: true };

function render(over: Partial<AirPodsSettingsProps> = {}, headClip = false) {
  const calls = { back: 0, allow: 0, headClip: 0, changes: [] as HeadMotionSettings[] };
  const el = asFake(
    airpodsSettingsScreen(
      {
        native: true,
        availability: 'available',
        authorization: 'granted',
        settings: OFF,
        ...over,
      },
      {
        onBack: () => calls.back++,
        onChange: (s) => calls.changes.push(s),
        onAllowMotion: () => calls.allow++,
        ...(headClip ? { onHeadClip: () => calls.headClip++ } : {}),
      },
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
const settingsOf = (el: FakeEl) =>
  all(el, 'role', 'switch').map(
    (s) => `${s.getAttribute('data-setting')}=${s.getAttribute('aria-checked')}`,
  );
const active = () =>
  (globalThis as { document: { activeElement: unknown } }).document.activeElement;

describe('AirPods copy', () => {
  it('every string passes checkCopy, the M11 list, the anyone-scan and has no medical words', () => {
    for (const s of [...airpodsSettingsCopy(), ...airpodsWhyCopy()]) {
      expect(checkCopy(s).hits, s).toEqual([]);
      expect(checkHealthCopy(s).hits, s).toEqual([]);
      expect(s, s).not.toMatch(GENDERED);
      expect(s, s).not.toMatch(MEDICAL);
    }
  });

  it('the why text is SPEC M14 Goal 7 and the iPhone NSMotionUsageDescription, word for word', () => {
    expect(AIRPODS_WHY).toBe(
      "Uses your AirPods' head movement to remind you to keep your head still and to count some reps. Stays on this phone.",
    );
    const plist = readFileSync(new URL('../../../ios/App/App/Info.plist', import.meta.url), 'utf8');
    const m = /<key>NSMotionUsageDescription<\/key>\s*<string>([^<]*)<\/string>/.exec(plist);
    expect(m?.[1]?.replace(/&apos;/g, "'")).toBe(AIRPODS_WHY);
  });
});

describe('airpodsSettingsScreen', () => {
  it('PWA: only the "iPhone app" line, no switches', () => {
    const { el, calls } = render({ native: false });
    expect(el.getAttribute('data-screen')).toBe('airpods-settings');
    expect(one(el, 'data-airpods-pwa').textContent).toBe(IPHONE_ONLY_LINE);
    expect(all(el, 'role', 'switch')).toHaveLength(0);
    expect(all(el, 'data-airpods-status')).toHaveLength(0);
    one(el, 'data-back').click();
    expect(calls.back).toBe(1);
  });

  it.each(['available', 'noAirPods', 'unsupported'] as const)(
    'availability %s: its line, as a status, never an error screen',
    (availability) => {
      const { el } = render({ availability });
      const line = one(el, 'data-airpods-status', availability);
      expect(line.textContent).toBe(AIRPODS_STATUS_COPY[availability]);
      expect(line.getAttribute('role')).toBe('status');
    },
  );

  it('unsupported iPhone: no switches (they could not work)', () => {
    expect(settingsOf(render({ availability: 'unsupported' }).el)).toEqual([]);
  });

  it('no AirPods connected: the switches stay (they apply once AirPods connect)', () => {
    expect(settingsOf(render({ availability: 'noAirPods', settings: ON }).el)).toHaveLength(4);
  });

  it('off: only "Use AirPods", off (the uses show once it is on)', () => {
    const { el } = render();
    expect(settingsOf(el)).toEqual(['airpods-on=false']);
    expect(one(el, 'data-setting', 'airpods-on').textContent).toContain('Use AirPods');
  });

  it('on: Head still / Neck / Count reps under it, each with its help line', () => {
    const { el } = render({ settings: { on: true, still: true, neck: false, count: true } });
    expect(settingsOf(el)).toEqual([
      'airpods-on=true',
      'airpods-still=true',
      'airpods-neck=false',
      'airpods-count=true',
    ]);
    for (const k of ['on', 'still', 'neck', 'count'] as const) {
      const c = AIRPODS_SWITCH_COPY[k];
      const s = one(el, 'data-setting', c.setting);
      expect(s.textContent).toContain(c.label);
      expect(one(el, 'id', s.getAttribute('aria-describedby') ?? '?').textContent).toBe(c.help);
    }
  });

  it('each use calls back with the whole next value', () => {
    const { el, calls } = render({ settings: ON });
    one(el, 'data-setting', 'airpods-still').click();
    one(el, 'data-setting', 'airpods-neck').click();
    one(el, 'data-setting', 'airpods-count').click();
    one(el, 'data-setting', 'airpods-on').click();
    expect(calls.changes).toEqual([
      { ...ON, still: false },
      { ...ON, neck: false },
      { ...ON, count: false },
      { ...ON, on: false },
    ]);
    expect(calls.allow).toBe(0);
  });

  it.each(['prompt', null] as const)(
    'first switch-on (authorization %s): the why page, not a permission call',
    (authorization) => {
      const { el, calls } = render({ authorization });
      one(el, 'data-setting', 'airpods-on').click();
      expect(calls.changes).toEqual([]);
      expect(calls.allow).toBe(0);
      const why = one(el, 'data-airpods-why');
      expect(one(why, 'data-ob', 'why').textContent).toBe(AIRPODS_WHY);
      expect(all(el, 'role', 'switch')).toHaveLength(0);
      // Continue → main asks iOS (only now).
      one(el, 'data-airpods-why-continue').click();
      expect(calls.allow).toBe(1);
      expect(calls.changes).toEqual([]);
    },
  );

  it('why page → Not now: back to the switches, nothing asked, focus on the switch', () => {
    const { el, calls } = render({ authorization: 'prompt' });
    one(el, 'data-setting', 'airpods-on').click();
    one(el, 'data-airpods-why-not-now').click();
    expect(calls.allow).toBe(0);
    expect(calls.changes).toEqual([]);
    expect(all(el, 'data-airpods-why')).toHaveLength(0);
    const s = one(el, 'data-setting', 'airpods-on');
    expect(s.getAttribute('aria-checked')).toBe('false');
    expect(active()).toBe(s);
  });

  it('why page → Back: the same as Not now (stays on AirPods)', () => {
    const { el, calls } = render({ authorization: 'prompt' });
    one(el, 'data-setting', 'airpods-on').click();
    one(el, 'data-back').click();
    expect(calls.back).toBe(0);
    expect(calls.allow).toBe(0);
    expect(all(el, 'data-setting', 'airpods-on')).toHaveLength(1);
    one(el, 'data-back').click();
    expect(calls.back).toBe(1);
  });

  it('asking: the why page with Continue disabled ("Asking…")', () => {
    const { el } = render({ authorization: 'prompt', asking: true });
    const btn = one(el, 'data-airpods-why-continue');
    expect(btn.hasAttribute('disabled')).toBe(true);
    expect(btn.textContent).toBe(AIRPODS_WHY_ASKING);
  });

  it('already answered: one tap on, no why page', () => {
    const { el, calls } = render({ authorization: 'granted' });
    one(el, 'data-setting', 'airpods-on').click();
    expect(calls.changes).toEqual([ON]);
    expect(all(el, 'data-airpods-why')).toHaveLength(0);
  });

  it('motion access off: a box with how to allow it; the switch still stores', () => {
    const { el, calls } = render({ authorization: 'denied' });
    const box = one(el, 'data-airpods-denied');
    expect(box.textContent).toContain(AIRPODS_DENIED);
    expect(box.textContent).toContain(AIRPODS_DENIED_HOW);
    one(el, 'data-setting', 'airpods-on').click();
    expect(calls.changes).toEqual([ON]);
    expect(calls.allow).toBe(0);
    expect(all(render({ authorization: 'granted' }).el, 'data-airpods-denied')).toHaveLength(0);
  });
});

describe('airpodsSettingsScreen: Record head-motion clip (owner tools)', () => {
  it('absent without the callback (owner mode off, or main leaves it out)', () => {
    for (const settings of [OFF, ON]) {
      const { el } = render({ settings });
      expect(all(el, 'data-airpods-head-clip')).toHaveLength(0);
      expect(el.textContent).not.toContain(AIRPODS_HEAD_CLIP);
    }
  });

  it('present with the callback: one round row button, named for what it opens', () => {
    const { el } = render({}, true);
    const btn = one(el, 'data-airpods-head-clip');
    expect(btn.tag).toBe('button');
    expect(btn.getAttribute('aria-label') ?? btn.textContent).toContain(AIRPODS_HEAD_CLIP);
    expect(AIRPODS_HEAD_CLIP).toBe('Record head-motion clip');
  });

  it('tapping it calls onHeadClip, nothing else', () => {
    const { el, calls } = render({ settings: ON }, true);
    one(el, 'data-airpods-head-clip').click();
    expect(calls.headClip).toBe(1);
    expect(calls).toMatchObject({ back: 0, allow: 0, changes: [] });
  });

  it('shown whether AirPods are on, off, missing or unsupported (the recorder says which)', () => {
    for (const over of [
      { settings: OFF },
      { settings: ON },
      { availability: 'noAirPods' as const },
      { availability: 'unsupported' as const },
      { authorization: 'denied' as const },
    ]) {
      expect(all(render(over, true).el, 'data-airpods-head-clip'), JSON.stringify(over)).toHaveLength(1);
    }
  });

  it('PWA: never, even with the callback (the recorder needs the iPhone app)', () => {
    expect(all(render({ native: false }, true).el, 'data-airpods-head-clip')).toHaveLength(0);
  });

  it('not on the why page', () => {
    const { el } = render({ authorization: 'prompt' }, true);
    one(el, 'data-setting', 'airpods-on').click();
    expect(all(el, 'data-airpods-head-clip')).toHaveLength(0);
  });
});

describe('airpodsWhyPage', () => {
  it('uses the permission page look: icon, title, why, note, Not now + Continue', () => {
    const log: string[] = [];
    const el = asFake(
      airpodsWhyPage({}, { onContinue: () => log.push('go'), onNotNow: () => log.push('no') }),
    );
    expect(el.byClass('ob-perm')).toHaveLength(1);
    expect(el.byClass('ob-icon')).toHaveLength(1);
    const title = one(el, 'data-ob', 'title');
    expect(el.getAttribute('aria-labelledby')).toBe(title.getAttribute('id'));
    expect(one(el, 'data-ob', 'note').textContent).toMatch(/Motion & Fitness/);
    const primary = one(el, 'data-ob', 'primary');
    expect(primary.textContent).toBe(AIRPODS_WHY_CONTINUE);
    expect(primary.hasAttribute('disabled')).toBe(false);
    one(el, 'data-ob', 'not-now').click();
    primary.click();
    expect(log).toEqual(['no', 'go']);
  });
});
