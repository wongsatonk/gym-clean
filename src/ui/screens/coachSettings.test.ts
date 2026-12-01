import { describe, expect, it } from 'vitest';
import { checkCopy } from '../../core/trainer/replies';
import type { BrainUnavailableReason } from '../../core/types';
import {
  APPLE_LINE,
  APPLE_TITLE,
  BRAIN_REASON_COPY,
  RULES_TITLE,
  UNKNOWN_LINE,
  SPEAK_OPTIONS,
  SPEAK_SET_NOTE,
  CLAUDE_ROW_WORD,
  coachSettingsCopy,
  coachSettingsScreen,
  type CoachSettingsProps,
} from './coachSettings';
import { asFake, useFakeDom, type FakeEl } from './testDom';

useFakeDom();

function render(p: Partial<CoachSettingsProps> = {}, withRecheck = true) {
  const log: string[] = [];
  const el = asFake(
    coachSettingsScreen(
      { status: { brain: 'apple' }, ...p },
      {
        onBack: () => log.push('back'),
        onSpeakReplies: (v) => log.push(`speak:${v}`),
        onRecheck: withRecheck ? () => log.push('recheck') : undefined,
      },
    ),
  );
  return { el, log };
}
const at = (el: FakeEl, name: string, value?: string) =>
  el.find(
    (e) => e.hasAttribute(name) && (value === undefined || e.getAttribute(name) === value),
  )[0];

const REASONS: BrainUnavailableReason[] = [
  'deviceNotEligible',
  'appleIntelligenceNotEnabled',
  'modelNotReady',
  'unsupported',
  'notNative',
];

describe('coachSettingsScreen', () => {
  it('a Pro sub-screen: Back, the title, who answers, Speak replies', () => {
    const { el, log } = render();
    expect(el.getAttribute('data-screen')).toBe('coach-settings');
    expect(el.classes).toContain('mood-pro');
    expect(el.byTag('h1')[0]?.textContent).toBe('Coach');
    el.byTag('button')[0]?.click();
    expect(log).toEqual(['back']);
  });

  it('Apple available: "On-device AI" with what it means; no how-to, no Check again', () => {
    const { el } = render();
    const card = at(el, 'data-brain-status', 'apple');
    expect(card?.textContent).toContain(APPLE_TITLE);
    expect(card?.textContent).toContain(APPLE_LINE);
    expect(at(el, 'data-brain-howto')).toBeUndefined();
    expect(at(el, 'data-brain-recheck')).toBeUndefined();
  });

  it('Apple Intelligence off: Quick replies, why, how to turn it on, Check again', () => {
    const { el, log } = render({
      status: { brain: 'rules', reason: 'appleIntelligenceNotEnabled' },
    });
    const card = at(el, 'data-brain-status', 'rules');
    expect(card?.getAttribute('data-brain-reason')).toBe('appleIntelligenceNotEnabled');
    expect(card?.textContent).toContain(RULES_TITLE);
    expect(at(el, 'data-brain-why')?.textContent).toBe('Apple Intelligence is off.');
    expect(at(el, 'data-brain-howto')?.textContent).toContain(
      'iPhone Settings > Apple Intelligence & Siri',
    );
    at(el, 'data-brain-recheck')?.click();
    expect(log).toEqual(['recheck']);
  });

  it('every reason has a why; nothing to fix → no how-to and no Check again', () => {
    for (const reason of REASONS) {
      const { el } = render({ status: { brain: 'rules', reason } });
      expect(at(el, 'data-brain-why')?.textContent).toBe(BRAIN_REASON_COPY[reason].why);
      const fixable = BRAIN_REASON_COPY[reason].how !== null;
      expect(at(el, 'data-brain-howto') !== undefined).toBe(fixable);
      expect(at(el, 'data-brain-recheck') !== undefined).toBe(fixable);
    }
  });

  it('checking: Check again is disabled and says so', () => {
    const { el } = render({ status: { brain: 'rules', reason: 'modelNotReady' }, checking: true });
    const b = at(el, 'data-brain-recheck');
    expect(b?.hasAttribute('disabled')).toBe(true);
    expect(b?.textContent).toBe('Checking…');
  });

  it("couldn't check (plugin error / timeout): Quick replies, a plain line, Check again enabled", () => {
    const { el, log } = render({ status: { brain: 'unknown' } });
    const card = at(el, 'data-brain-status', 'unknown');
    expect(card?.textContent).toContain(RULES_TITLE);
    expect(card?.hasAttribute('data-brain-reason')).toBe(false);
    expect(at(el, 'data-brain-why')?.textContent).toBe(UNKNOWN_LINE);
    expect(UNKNOWN_LINE).toBe(
      "Couldn't check Apple Intelligence just now. Quick replies answer until it can.",
    );
    expect(at(el, 'data-brain-howto')).toBeUndefined();
    const b = at(el, 'data-brain-recheck');
    expect(b?.hasAttribute('disabled')).toBe(false);
    expect(b?.textContent).toBe('Check again');
    b?.click();
    expect(log).toEqual(['recheck']);
    const busy = render({ status: { brain: 'unknown' }, checking: true });
    expect(at(busy.el, 'data-brain-recheck')?.hasAttribute('disabled')).toBe(true);
    expect(at(busy.el, 'data-brain-recheck')?.textContent).toBe('Checking…');
    expect(
      at(render({ status: { brain: 'unknown' } }, false).el, 'data-brain-recheck'),
    ).toBeUndefined();
    expect(coachSettingsCopy()).toContain(UNKNOWN_LINE);
  });

  it('no onRecheck → no Check again button', () => {
    const { el } = render({ status: { brain: 'rules', reason: 'modelNotReady' } }, false);
    expect(at(el, 'data-brain-recheck')).toBeUndefined();
  });

  it('Speak replies: Mic only by default, pressed + a check mark (not colour alone)', () => {
    const { el } = render();
    const opts = SPEAK_OPTIONS.map((o) => at(el, 'data-speak-replies', o.id));
    expect(opts.map((b) => b?.textContent)).toEqual(['Mic only', 'Always', 'Off']);
    expect(opts.map((b) => b?.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
    expect(opts[0]?.find((e) => e.getAttribute('data-icon') === 'check')).toHaveLength(1);
    expect(at(el, 'data-speak-note')?.textContent).toBe(
      `Speaks a reply when you asked with the mic. ${SPEAK_SET_NOTE}`,
    );
  });

  it('a choice calls back once; tapping the chosen one does nothing', () => {
    const { el, log } = render({ speakReplies: 'always' });
    at(el, 'data-speak-replies', 'always')?.click();
    at(el, 'data-speak-replies', 'off')?.click();
    expect(log).toEqual(['speak:off']);
  });

  it('Off: the note says replies stay on screen (no set line)', () => {
    const { el } = render({ speakReplies: 'off' });
    expect(at(el, 'data-speak-note')?.textContent).toBe('Replies stay on screen only.');
  });

  it('copy passes the coaching-words check', () => {
    for (const s of coachSettingsCopy()) expect(checkCopy(s), s).toEqual({ ok: true, hits: [] });
  });
});

describe('coachSettingsScreen: the Claude coach row (M12 slice 3 task 14)', () => {
  function withClaude(claude?: 'off' | 'on' | 'noKey', onClaude = true) {
    const log: string[] = [];
    const el = asFake(
      coachSettingsScreen(
        { status: { brain: 'apple' }, ...(claude ? { claude } : {}) },
        {
          onBack: () => log.push('back'),
          onSpeakReplies: () => undefined,
          onClaude: onClaude ? () => log.push('claude') : undefined,
        },
      ),
    );
    return { el, log };
  }

  it('no onClaude → no row (the screen as before)', () => {
    const { el } = withClaude('on', false);
    expect(at(el, 'data-claude-open')).toBeUndefined();
  });

  it('Off / On / No key as a word, the whole row opens the screen', () => {
    for (const state of ['off', 'on', 'noKey'] as const) {
      const { el, log } = withClaude(state);
      const row = at(el, 'data-claude-open');
      expect(row?.getAttribute('data-claude-row')).toBe(state);
      expect(row?.textContent).toContain('Claude coach');
      expect(row?.textContent).toContain(CLAUDE_ROW_WORD[state]);
      expect(row?.getAttribute('aria-label')).toBe(`Claude coach: ${CLAUDE_ROW_WORD[state]}`);
      row?.click();
      expect(log).toEqual(['claude']);
    }
    // Missing → Off.
    expect(at(withClaude().el, 'data-claude-open')?.getAttribute('data-claude-row')).toBe('off');
  });

  it('sits between Who answers and Speak replies', () => {
    const { el } = withClaude('off');
    const order = el
      .find((e) => e.hasAttribute('data-brain-status') || e.hasAttribute('data-section'))
      .map((e) => e.getAttribute('data-section') ?? 'status');
    expect(order).toEqual(['status', 'claude', 'speak-replies']);
  });
});
