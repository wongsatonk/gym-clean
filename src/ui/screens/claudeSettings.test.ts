import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkCopy } from '../../core/trainer/replies';
import { CLAUDE_NEVER_SENDS, CLAUDE_SENDS } from '../../core/trainer/claude/sends';
import type { BrainErrorCode, ClaudeSettings } from '../../core/types';
import {
  NO_KEY_LINE,
  PWA_LINE,
  REMOVE_ARMED,
  REMOVE_KEY,
  SAVE_ERROR,
  TEST_ERROR,
  TEST_OK,
  TIP_LINE,
  claudeSettingsCopy,
  createClaudeSettings,
  usageLine,
  type ClaudeSettingsProps,
} from './claudeSettings';
import { CLAUDE_ROW_WORD, claudeRowState } from './coachSettings';
import { asFake, useFakeDom, type FakeEl } from './testDom';

useFakeDom();
afterEach(() => vi.useRealTimers());

// Made-up prices (core models.ts lands in parallel, task 7).
const MODELS: ClaudeSettingsProps['models'] = [
  { id: 'claude-haiku-5-5', label: 'Fast and cheapest', per100Usd: 0.03 },
  { id: 'claude-sonnet-5-5', label: 'Natural, mid cost', per100Usd: 0.52 },
  { id: 'claude-opus-5-5', label: 'Best, most expensive', per100Usd: 1.04 },
];
const OFF: ClaudeSettings = {
  on: false,
  model: 'claude-sonnet-5-5',
  dailyCap: 30,
  order: 'claudeFirst',
};
const ON: ClaudeSettings = { ...OFF, on: true, explainerOkAt: 1 };
const FAKE_KEY = 'sk-ant-test-0000-made-up-key-for-tests';

function props(p: Partial<ClaudeSettingsProps> = {}): ClaudeSettingsProps {
  return {
    native: true,
    settings: OFF,
    models: MODELS,
    defaultModel: 'claude-sonnet-5-5',
    key: { kind: 'none' },
    ...p,
  };
}

function mount(p: Partial<ClaudeSettingsProps> = {}) {
  const log: string[] = [];
  const view = createClaudeSettings(props(p), {
    onBack: () => log.push('back'),
    onTurnOn: () => log.push('on'),
    onTurnOff: () => log.push('off'),
    onSaveKey: (k) => log.push(`save:${k}`),
    onTestKey: () => log.push('test'),
    onRemoveKey: () => log.push('remove'),
    onModel: (id) => log.push(`model:${id}`),
    onDailyCap: (n) => log.push(`cap:${n}`),
    onOrder: (o) => log.push(`order:${o}`),
  });
  return { view, el: asFake(view.el), log };
}

const at = (el: FakeEl, name: string, value?: string) =>
  el.find(
    (e) => e.hasAttribute(name) && (value === undefined || e.getAttribute(name) === value),
  )[0];
const all = (el: FakeEl, name: string) => el.find((e) => e.hasAttribute(name));
const keyInput = (el: FakeEl) => at(el, 'data-claude-key-input') as FakeEl & { value?: string };

/** Every attribute value and text in the tree, plus any `value` property (inputs). */
function everything(el: FakeEl): string {
  const parts: string[] = [el.textContent];
  const walk = (e: FakeEl) => {
    for (const v of e.attrs.values()) parts.push(v);
    const val = (e as { value?: unknown }).value;
    if (typeof val === 'string') parts.push(val);
    for (const c of e.children) walk(c);
  };
  walk(el);
  return parts.join('\n');
}

describe('Settings → Claude coach: web (PWA)', () => {
  it('one line, "Claude coach is in the iPhone app.", and nothing else', () => {
    const { el, log } = mount({ native: false, settings: ON, key: { kind: 'saved' } });
    expect(el.getAttribute('data-screen')).toBe('claude-settings');
    expect(el.getAttribute('data-claude-state')).toBe('web');
    expect(el.classes).toContain('mood-pro');
    expect(at(el, 'data-claude-pwa')?.textContent).toBe(PWA_LINE);
    expect(PWA_LINE).toBe('Claude coach is in the iPhone app.');
    expect(el.byTag('p').length).toBe(1);
    expect(el.byTag('button').length).toBe(1); // Back only
    expect(at(el, 'data-claude-what')).toBeUndefined();
    expect(at(el, 'data-claude-key-input')).toBeUndefined();
    el.byTag('button')[0]?.click();
    expect(log).toEqual(['back']);
  });
});

describe('Settings → Claude coach: off', () => {
  it('what Claude is, you pay Anthropic, the What is sent card with every item, Turn on', () => {
    const { el } = mount();
    expect(el.getAttribute('data-claude-state')).toBe('off');
    expect(el.byTag('h1')[0]?.textContent).toBe('Claude coach');
    expect(el.textContent).toContain('made by Anthropic');
    expect(el.textContent).toContain('you pay Anthropic');
    const card = at(el, 'data-claude-what');
    expect(card?.textContent).toContain('What is sent');
    const sends = all(el, 'data-claude-send').map((e) => e.getAttribute('data-claude-send'));
    const never = all(el, 'data-claude-never-item').map((e) =>
      e.getAttribute('data-claude-never-item'),
    );
    expect(sends).toEqual(CLAUDE_SENDS.map((s) => s.id));
    expect(never).toEqual(CLAUDE_NEVER_SENDS.map((s) => s.id));
    for (const s of [...CLAUDE_SENDS, ...CLAUDE_NEVER_SENDS])
      expect(card?.textContent).toContain(s.label);
    expect(at(el, 'data-claude-turn-on')).toBeDefined();
    // Off: no key field, no model picker, nothing that could send.
    expect(at(el, 'data-claude-key-input')).toBeUndefined();
    expect(at(el, 'data-claude-model')).toBeUndefined();
  });

  it('Turn on shows the explainer first; only I understand turns it on', () => {
    const { el, log } = mount();
    at(el, 'data-claude-turn-on')?.click();
    expect(log).toEqual([]);
    expect(el.getAttribute('data-claude-state')).toBe('explainer');
    const exp = at(el, 'data-claude-explainer');
    expect(exp?.textContent).toContain('Before you turn it on');
    expect(exp?.textContent).toContain('with your key');
    expect(at(exp as FakeEl, 'data-claude-what')).toBeDefined();
    expect(all(exp as FakeEl, 'data-claude-send').length).toBe(CLAUDE_SENDS.length);
    at(el, 'data-claude-understand')?.click();
    expect(log).toEqual(['on']);
  });

  it('Not now closes the explainer and sends nothing', () => {
    const { el, log } = mount();
    at(el, 'data-claude-turn-on')?.click();
    at(el, 'data-claude-not-now')?.click();
    expect(el.getAttribute('data-claude-state')).toBe('off');
    expect(log).toEqual([]);
  });

  it('keyboard: the explainer heading takes focus when it opens; Not now hands it back to Turn on', () => {
    const { el } = mount();
    at(el, 'data-claude-turn-on')?.click();
    const doc = (globalThis as unknown as { document: { activeElement: FakeEl | null } }).document;
    expect(doc.activeElement?.textContent).toBe('Before you turn it on');
    expect(doc.activeElement?.getAttribute('tabindex')).toBe('-1');
    at(el, 'data-claude-not-now')?.click();
    expect(doc.activeElement?.hasAttribute('data-claude-turn-on')).toBe(true);
  });

  it('the explainer stays open across an unrelated update from main', () => {
    const { el, view } = mount();
    at(el, 'data-claude-turn-on')?.click();
    view.update(props({ key: { kind: 'saved' } }));
    expect(el.getAttribute('data-claude-state')).toBe('explainer');
    view.update(props({ settings: ON, key: { kind: 'saved' } }));
    expect(el.getAttribute('data-claude-state')).toBe('on');
  });
});

describe('Settings → Claude coach: on, the key', () => {
  it('on with no key: says so, the paste field has the right attributes and a visible label', () => {
    const { el } = mount({ settings: ON });
    expect(el.getAttribute('data-claude-state')).toBe('on');
    expect(at(el, 'data-claude-status')?.getAttribute('data-claude-status')).toBe('noKey');
    expect(el.textContent).toContain(NO_KEY_LINE);
    const input = keyInput(el);
    expect(input?.getAttribute('type')).toBe('password');
    expect(input?.getAttribute('autocomplete')).toBe('off');
    expect(input?.getAttribute('autocapitalize')).toBe('off');
    expect(input?.getAttribute('spellcheck')).toBe('false');
    const label = el.byTag('label')[0];
    expect(label?.getAttribute('for')).toBe(input?.getAttribute('id'));
    expect(label?.textContent).toBe('Your Anthropic key');
  });

  it('Save hands over the trimmed key and clears the field at once', () => {
    const { el, log } = mount({ settings: ON });
    const input = keyInput(el);
    let atSave: string | undefined;
    const view = createClaudeSettings(props({ settings: ON }), {
      onBack: () => undefined,
      onTurnOn: () => undefined,
      onTurnOff: () => undefined,
      onSaveKey: () => (atSave = keyInput(asFake(view.el)).value),
      onTestKey: () => undefined,
      onRemoveKey: () => undefined,
      onModel: () => undefined,
      onDailyCap: () => undefined,
      onOrder: () => undefined,
    });
    keyInput(asFake(view.el)).value = `  ${FAKE_KEY}\n`;
    at(asFake(view.el), 'data-claude-key-save')?.click();
    expect(atSave).toBe('');

    if (input) input.value = `  ${FAKE_KEY} `;
    at(el, 'data-claude-key-save')?.click();
    expect(log).toEqual([`save:${FAKE_KEY}`]);
    expect(input?.value).toBe('');
  });

  it('keyboard: Return in the field (form submit) saves; an empty field saves nothing', () => {
    const { el, log } = mount({ settings: ON });
    const form = el.byTag('form')[0];
    let prevented = 0;
    const ev = { preventDefault: () => prevented++ };
    form?.dispatch('submit', ev);
    expect(log).toEqual([]);
    const input = keyInput(el);
    if (input) input.value = FAKE_KEY;
    form?.dispatch('submit', ev);
    expect(prevented).toBe(2);
    expect(log).toEqual([`save:${FAKE_KEY}`]);
  });

  it('the key is never rendered back: not after save, not when saved, not in an error', () => {
    const { el, view } = mount({ settings: ON });
    const input = keyInput(el);
    if (input) input.value = FAKE_KEY;
    at(el, 'data-claude-key-save')?.click();
    expect(everything(el)).not.toContain('sk-ant-test');
    view.update(props({ settings: ON, save: { kind: 'error', reason: 'shape' } }));
    expect(everything(el)).not.toContain('sk-ant-test');
    view.update(props({ settings: ON, key: { kind: 'saved' }, test: { kind: 'ok' } }));
    expect(everything(el)).not.toContain('sk-ant-test');
    expect(at(el, 'data-claude-key-input')).toBeUndefined();
  });

  it('saving: the field and Save are disabled; errors show next to the field', () => {
    const { el, view } = mount({ settings: ON, save: { kind: 'saving' } });
    expect(keyInput(el)?.hasAttribute('disabled')).toBe(true);
    expect(at(el, 'data-claude-key-save')?.hasAttribute('disabled')).toBe(true);
    for (const reason of ['shape', 'failed'] as const) {
      view.update(props({ settings: ON, save: { kind: 'error', reason } }));
      const err = at(el, 'data-claude-key-error');
      expect(err?.textContent).toBe(SAVE_ERROR[reason]);
      expect(err?.getAttribute('role')).toBe('alert');
      const input = keyInput(el);
      expect(input?.getAttribute('aria-invalid')).toBe('true');
      expect(input?.getAttribute('aria-describedby')).toContain(err?.getAttribute('id') ?? '!');
      expect(input?.hasAttribute('disabled')).toBe(false);
    }
  });

  it('key saved: Key saved, Test key, Remove key; no field', () => {
    const { el, log } = mount({ settings: ON, key: { kind: 'saved' } });
    expect(at(el, 'data-claude-key')?.getAttribute('data-key-state')).toBe('saved');
    expect(at(el, 'data-claude-key-saved')?.textContent).toBe('Key saved');
    expect(at(el, 'data-claude-status')?.getAttribute('data-claude-status')).toBe('on');
    at(el, 'data-claude-key-test')?.click();
    expect(log).toEqual(['test']);
    expect(at(el, 'data-claude-key-remove')?.textContent).toBe(REMOVE_KEY);
  });

  it('Test key: testing disables it; ok and each error code read as words', () => {
    const { el, view } = mount({ settings: ON, key: { kind: 'saved' }, test: { kind: 'testing' } });
    expect(at(el, 'data-claude-key-test')?.hasAttribute('disabled')).toBe(true);
    expect(at(el, 'data-claude-key-test')?.textContent).toBe('Testing…');
    view.update(props({ settings: ON, key: { kind: 'saved' }, test: { kind: 'ok' } }));
    const res = () => at(el, 'data-claude-key-test-result');
    expect(res()?.textContent).toBe(TEST_OK);
    expect(res()?.getAttribute('role')).toBe('status');
    const codes: BrainErrorCode[] = ['auth', 'rateLimited', 'busy', 'offline', 'timeout', 'other'];
    for (const code of codes) {
      view.update(props({ settings: ON, key: { kind: 'saved' }, test: { kind: 'error', code } }));
      expect(res()?.textContent).toBe(TEST_ERROR[code]);
      expect(res()?.getAttribute('data-claude-key-test-result')).toBe(code);
    }
  });

  it('Remove key takes two taps; the arm runs out after confirmMs', () => {
    vi.useFakeTimers();
    const { el, log } = mount({ settings: ON, key: { kind: 'saved' }, confirmMs: 3000 });
    const remove = () => at(el, 'data-claude-key-remove');
    remove()?.click();
    expect(log).toEqual([]);
    expect(remove()?.textContent).toBe(REMOVE_ARMED);
    expect(remove()?.hasAttribute('data-armed')).toBe(true);
    vi.advanceTimersByTime(3001);
    expect(remove()?.textContent).toBe(REMOVE_KEY);
    expect(remove()?.hasAttribute('data-armed')).toBe(false);
    remove()?.click();
    remove()?.click();
    expect(log).toEqual(['remove']);
  });

  it('keyboard: the armed Remove keeps focus on the re-rendered button', () => {
    const { el } = mount({ settings: ON, key: { kind: 'saved' } });
    at(el, 'data-claude-key-remove')?.click();
    const doc = (globalThis as unknown as { document: { activeElement: FakeEl | null } }).document;
    expect(doc.activeElement).toBe(at(el, 'data-claude-key-remove'));
  });

  it('the switch turns it off in one tap', () => {
    const { el, log } = mount({ settings: ON, key: { kind: 'saved' } });
    const sw = at(el, 'data-setting', 'claude');
    expect(sw?.getAttribute('role')).toBe('switch');
    expect(sw?.getAttribute('aria-checked')).toBe('true');
    sw?.click();
    expect(log).toEqual(['off']);
  });
});

describe('Settings → Claude coach: on, the choices', () => {
  it('model picker: three rows with label + price per 100 questions, Sonnet marked Default', () => {
    const { el, log } = mount({ settings: ON, key: { kind: 'saved' } });
    const rows = all(el, 'data-claude-model');
    expect(rows.map((r) => r.getAttribute('data-claude-model'))).toEqual(MODELS.map((m) => m.id));
    expect(rows.map((r) => r.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
    expect(rows[0]?.textContent).toContain('Fast and cheapest');
    expect(rows[0]?.textContent).toContain('about US$0.03 per 100 questions');
    expect(rows[2]?.textContent).toContain('about US$1.04 per 100 questions');
    const def = all(el, 'data-claude-default');
    expect(def.length).toBe(1);
    expect(rows[1]?.textContent).toContain('Default');
    rows[1]?.click(); // already chosen
    rows[0]?.click();
    expect(log).toEqual(['model:claude-haiku-5-5']);
  });

  it('daily limit 10 / 30 / 60 (30 chosen) and who answers first', () => {
    const { el, log, view } = mount({ settings: ON, key: { kind: 'saved' } });
    const caps = all(el, 'data-claude-cap');
    expect(caps.map((c) => c.getAttribute('data-claude-cap'))).toEqual(['10', '30', '60']);
    expect(at(el, 'data-claude-cap', '30')?.getAttribute('aria-pressed')).toBe('true');
    at(el, 'data-claude-cap', '60')?.click();
    expect(at(el, 'data-claude-order', 'claudeFirst')?.getAttribute('aria-pressed')).toBe('true');
    expect(at(el, 'data-claude-order-note')?.textContent).toContain("the phone's coach answers");
    at(el, 'data-claude-order', 'appleFirst')?.click();
    expect(log).toEqual(['cap:60', 'order:appleFirst']);
    view.update(props({ settings: { ...ON, order: 'appleFirst' }, key: { kind: 'saved' } }));
    expect(at(el, 'data-claude-order-note')?.textContent).toContain('Ask Claude instead');
  });

  it('use today and this month, the estimate note and the spend-limit tip', () => {
    const { el } = mount({
      settings: ON,
      key: { kind: 'saved' },
      usage: {
        today: { questions: 12, costUsd: 0.04 },
        month: { questions: 1, costUsd: 0.01 },
      },
      pricesCheckedOn: '2026-12-01',
    });
    expect(at(el, 'data-claude-usage', 'today')?.textContent).toContain(
      '12 questions · about US$0.04',
    );
    expect(at(el, 'data-claude-usage', 'month')?.textContent).toContain(
      '1 question · about US$0.01',
    );
    expect(el.textContent).toContain('prices checked on 2026-12-01');
    expect(at(el, 'data-claude-tip')?.textContent).toBe(TIP_LINE);
    expect(TIP_LINE).toBe('You can also set a monthly spend limit in your Anthropic account.');
    // The What is sent card is on this page too.
    expect(at(el, 'data-claude-what')).toBeDefined();
  });
});

describe('helpers and copy', () => {
  it('usageLine words (amounts already rounded up by core costEstimate)', () => {
    expect(usageLine({ questions: 0, costUsd: 0 })).toBe('No questions yet');
    expect(usageLine({ questions: 2, costUsd: 0.01 })).toBe('2 questions · about US$0.01');
  });

  it('claudeRowState: Off / On / No key', () => {
    expect(claudeRowState(undefined, true)).toBe('off');
    expect(claudeRowState(OFF, true)).toBe('off');
    expect(claudeRowState(ON, true)).toBe('on');
    expect(claudeRowState(ON, false)).toBe('noKey');
    expect(Object.values(CLAUDE_ROW_WORD)).toEqual(['Off', 'On', 'No key']);
  });

  it('every string passes checkCopy, says "you", never he/she, and no key-like text', () => {
    for (const s of claudeSettingsCopy()) {
      expect(checkCopy(s).ok, s).toBe(true);
      expect(s, s).not.toMatch(/\b(he|she|his|her|him)\b/i);
      expect(s).not.toMatch(/sk-ant-\w/);
    }
  });
});
