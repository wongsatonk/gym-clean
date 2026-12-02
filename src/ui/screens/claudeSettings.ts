// M12 slice 3 task 14: Settings → Claude coach (route 'settings/claude', Pro mood). The opt-in
// Claude coach with your own Anthropic key (Decision "M12 slice 3 answers", 2026-12-01).
//
// Props in / callbacks out. No plugin calls and no storage here: main reads the GymClaude bridge
// (`hasKey`, `testKey`, …), the settings row `'coach'.claude` and the usage row, and hands the
// results in through `update()`. Nothing here is spoken (a settings page, never during a set).
//
// States:
// - Web (PWA): one line, "Claude coach is in the iPhone app." and nothing else (M12-s3-q2).
// - Off: what Claude is, that you pay Anthropic, the "What is sent" card (the same lists as the
//   chat's explain card, `claudeSendsSection`) and **Turn on**. Turn on first shows the
//   explainer again (the lists + I understand / Not now); only **I understand** calls
//   `onTurnOn` (main sets `on` and `explainerOkAt`). Nothing is sent before that yes.
// - On: the switch (off is one tap), the key, the model, the daily limit, who answers first,
//   use today / this month, the spend-limit tip and the What is sent card.
//
// The key: a paste field (`type=password`, no autocomplete / autocapitalize / spellcheck). Save
// hands the trimmed text to `onSaveKey` and clears the field at once; no prop ever carries the
// key, so it is never rendered back. Saved → "Key saved", Test key, Remove key (two taps: the
// first arms it for `confirmMs`, the word says "Tap again to remove").
//
// e2e hooks: `main[data-screen="claude-settings"]` (`data-claude-state` = web | off |
// explainer | on), `[data-claude-pwa]`, `[data-claude-what]` (the What is sent card),
// `[data-claude-turn-on]`, `[data-claude-explainer]`, `[data-claude-understand]`,
// `[data-claude-not-now]`, `[data-setting="claude"]` (the on switch), `[data-claude-key]`
// (`data-key-state`), `[data-claude-key-input]`, `[data-claude-key-save]`,
// `[data-claude-key-error]`, `[data-claude-key-test]`, `[data-claude-key-test-result]`,
// `[data-claude-key-remove]` (`data-armed`), `[data-claude-model=<id>]` (aria-pressed),
// `[data-claude-cap=<n>]`, `[data-claude-order=<order>]`, `[data-claude-usage=today|month]`,
// `[data-claude-tip]`.
import { aboutUsd } from '../../core/trainer/claude/models';
import { CLAUDE_NEVER_SENDS, CLAUDE_SENDS } from '../../core/trainer/claude/sends';
import type { BrainErrorCode, ClaudeModelId, ClaudeSettings } from '../../core/types';
import { backButton } from '../backButton';
import { claudeSendsSection } from '../coach/claudeOfferCard';
import { h } from '../dom';
import { iconButton } from '../iconButton';
import { icon } from '../icons';
import { moodClass } from '../tokens';
import './claudeSettings.css';
import '../settingsButtons.css';

export type ClaudeDailyCap = ClaudeSettings['dailyCap'];
export type ClaudeOrder = ClaudeSettings['order'];

/** The key as main knows it from `hasKey()` (never the key itself). */
export type ClaudeKeyState = { kind: 'checking' } | { kind: 'none' } | { kind: 'saved' };

export type ClaudeTestState =
  { kind: 'idle' } | { kind: 'testing' } | { kind: 'ok' } | { kind: 'error'; code: BrainErrorCode };

/** `shape`: the plugin said it doesn't look like a key; `failed`: the Keychain write failed. */
export type ClaudeSaveState =
  { kind: 'idle' } | { kind: 'saving' } | { kind: 'error'; reason: 'shape' | 'failed' };

/** One picker row. main maps core `CLAUDE_MODELS` + `perHundredQuestions` (task 7) into these. */
export type ClaudeModelOption = {
  id: ClaudeModelId;
  /** "Fast and cheapest", "Natural, mid cost", "Best, most expensive". */
  label: string;
  /** Estimated US$ per 100 questions. */
  per100Usd: number;
};

export type ClaudeUsageView = { questions: number; costUsd: number };

export type ClaudeSettingsProps = {
  /** Inside the iPhone app. false → the one web line. */
  native: boolean;
  /** `coach.claude` merged with the defaults by main (off, Sonnet, 30, Claude first). */
  settings: ClaudeSettings;
  models: readonly ClaudeModelOption[];
  /** Marked "Default" in the picker (core `DEFAULT_CLAUDE_MODEL`). */
  defaultModel: ClaudeModelId;
  key: ClaudeKeyState;
  test?: ClaudeTestState | undefined;
  save?: ClaudeSaveState | undefined;
  /** Counts from settings 'claudeUsage' (core todayTotals / monthTotals + costEstimate). */
  usage?: { today: ClaudeUsageView; month: ClaudeUsageView } | undefined;
  /** The date the prices were checked (core `checkedOn`), for the estimate note. */
  pricesCheckedOn?: string | undefined;
  /** How long Remove key stays armed (ms). */
  confirmMs?: number | undefined;
};

export type ClaudeSettingsActions = {
  onBack: () => void;
  /** After **I understand**: main sets `on: true` and `explainerOkAt: now`. */
  onTurnOn: () => void;
  onTurnOff: () => void;
  /** The trimmed pasted key. The field is already cleared when this runs. */
  onSaveKey: (key: string) => void;
  onTestKey: () => void;
  onRemoveKey: () => void;
  onModel: (id: ClaudeModelId) => void;
  onDailyCap: (cap: ClaudeDailyCap) => void;
  onOrder: (order: ClaudeOrder) => void;
};

export type ClaudeSettingsView = {
  el: HTMLElement;
  /** New props from main (after a save, a test, a setting change). Keeps the explainer open. */
  update: (next: ClaudeSettingsProps) => void;
};

export const REMOVE_CONFIRM_MS = 3000;
export const DAILY_CAPS: readonly ClaudeDailyCap[] = [10, 30, 60];

export const CLAUDE_TITLE = 'Claude coach';
export const PWA_LINE = 'Claude coach is in the iPhone app.';
export const INTRO =
  'Claude is an AI coach made by Anthropic. It answers in natural words and can suggest plan changes for you to apply.';
export const COST_LINE =
  'It uses your own Anthropic key, so you pay Anthropic for each question. This app never charges you.';
export const OFF_LINE = 'Off. Nothing is sent.';
export const WHAT_HEAD = 'What is sent';
export const SENDS_HEAD = 'Sent with your question';
export const NEVER_HEAD = 'Never sent';
export const TURN_ON = 'Turn on';
export const EXPLAINER_HEAD = 'Before you turn it on';
export const EXPLAINER_LINE =
  'While it is on, your questions and the items below go to Anthropic over the internet, with your key. You can turn it off at any time.';
export const UNDERSTAND = 'I understand';
export const NOT_NOW = 'Not now';
export const SWITCH_LABEL = 'Claude coach';
export const ON_LINE = 'On. Claude answers your questions in Coach.';
export const NO_KEY_LINE = 'On, but no key yet. Add your key below.';
export const KEY_SECTION_HEAD = 'Your key';
export const KEY_HEAD = 'Your Anthropic key';
export const KEY_HELP = 'Paste it from your Anthropic account. It starts with sk-ant-.';
export const KEY_STAYS = "Your key stays in this iPhone's Keychain. The app never shows it again.";
export const KEY_CHECKING = 'Checking for a saved key…';
export const KEY_SAVED = 'Key saved';
export const SAVE_KEY = 'Save key';
export const SAVING_KEY = 'Saving…';
export const SAVE_ERROR: Record<'shape' | 'failed', string> = {
  shape: "That doesn't look like an Anthropic key. It starts with sk-ant-.",
  failed: "Couldn't save the key. Try again.",
};
export const TEST_KEY = 'Test key';
export const TESTING_KEY = 'Testing…';
export const TEST_OK = 'Your key works.';
export const TEST_ERROR: Record<BrainErrorCode, string> = {
  auth: "Anthropic didn't accept this key. Check it in your Anthropic account.",
  rateLimited: 'Anthropic is at its limit right now. Try again later.',
  busy: 'Anthropic is busy right now. Try again later.',
  offline: 'No internet. Try again when you are online.',
  timeout: "Anthropic didn't answer in time. Try again.",
  guardrail: "Couldn't test the key just now. Try again.",
  contextTooLong: "Couldn't test the key just now. Try again.",
  unsupportedLanguage: "Couldn't test the key just now. Try again.",
  other: "Couldn't test the key just now. Try again.",
};
export const REMOVE_KEY = 'Remove key';
export const REMOVE_ARMED = 'Tap again to remove';
export const MODEL_HEAD = 'Model';
export const DEFAULT_MARK = 'Default';
export const CAP_HEAD = 'Daily limit';
export const CAP_NOTE = "Questions a day. After that, the phone's coach answers until tomorrow.";
export const ORDER_HEAD = 'Who answers first';
export const ORDER_OPTIONS: readonly { id: ClaudeOrder; label: string; note: string }[] = [
  {
    id: 'claudeFirst',
    label: 'Claude first',
    note: "Claude answers. With no internet, or once the limit is used up, the phone's coach answers.",
  },
  {
    id: 'appleFirst',
    label: 'Apple first',
    note: "The phone's coach answers first. Tap Ask Claude instead under a reply to ask Claude.",
  },
];
export const USAGE_HEAD = 'Your use';
export const TIP_LINE = 'You can also set a monthly spend limit in your Anthropic account.';

/** Short model names by id (the labels say what each is for). */
export const MODEL_NAME: Record<ClaudeModelId, string> = {
  'claude-haiku-5-5': 'Haiku',
  'claude-sonnet-5-5': 'Sonnet',
  'claude-opus-5-5': 'Opus',
};

/** "12 questions · about US$0.04" / "1 question · …" / "No questions yet". */
export function usageLine(u: ClaudeUsageView): string {
  if (u.questions <= 0) return 'No questions yet';
  const q = u.questions === 1 ? '1 question' : `${u.questions} questions`;
  return `${q} · ${aboutUsd(u.costUsd)}`;
}

export const usageNote = (checkedOn?: string): string =>
  checkedOn
    ? `Estimates from prices checked on ${checkedOn}. Your Anthropic account shows the real cost.`
    : 'Estimates. Your Anthropic account shows the real cost.';

/** Every string the screen can show (copy test). */
export function claudeSettingsCopy(): string[] {
  return [
    CLAUDE_TITLE,
    PWA_LINE,
    INTRO,
    COST_LINE,
    OFF_LINE,
    WHAT_HEAD,
    SENDS_HEAD,
    NEVER_HEAD,
    TURN_ON,
    EXPLAINER_HEAD,
    EXPLAINER_LINE,
    UNDERSTAND,
    NOT_NOW,
    ON_LINE,
    NO_KEY_LINE,
    KEY_SECTION_HEAD,
    KEY_HEAD,
    KEY_HELP,
    KEY_STAYS,
    KEY_CHECKING,
    KEY_SAVED,
    SAVE_KEY,
    TEST_KEY,
    TEST_OK,
    REMOVE_KEY,
    REMOVE_ARMED,
    MODEL_HEAD,
    CAP_HEAD,
    CAP_NOTE,
    ORDER_HEAD,
    USAGE_HEAD,
    TIP_LINE,
    usageNote(),
    usageNote('2026-12-01'),
    ...Object.values(SAVE_ERROR),
    ...Object.values(TEST_ERROR),
    ...ORDER_OPTIONS.flatMap((o) => [o.label, o.note]),
  ];
}

let seq = 0;

/** The screen with its own small state (explainer open, Remove armed, the key field). */
export function createClaudeSettings(
  props: ClaudeSettingsProps,
  a: ClaudeSettingsActions,
): ClaudeSettingsView {
  let p = props;
  let explainer = false;
  let armed = false;
  let armTimer: ReturnType<typeof setTimeout> | undefined;
  const uid = ++seq;
  /** Focus targets by key, so a re-render hands focus to the new copy of the same control. */
  let focusables = new Map<string, HTMLElement>();
  const reg = <T extends HTMLElement>(key: string, el: T): T => {
    el.setAttribute('data-focus-key', key);
    focusables.set(key, el);
    return el;
  };

  const root = h('main', {
    class: `screen claude-settings settings ${moodClass('pro')}`,
    'data-screen': 'claude-settings',
  });

  // The paste field lives across re-renders (main's update must not drop what you pasted).
  const inputId = `claude-key-${uid}`;
  const helpId = `claude-key-help-${uid}`;
  const errorId = `claude-key-error-${uid}`;
  const input = h('input', {
    id: inputId,
    type: 'password',
    class: 'claude-key-input',
    autocomplete: 'off',
    autocapitalize: 'off',
    autocorrect: 'off',
    spellcheck: 'false',
    inputmode: 'text',
    enterkeyhint: 'done',
    'data-claude-key-input': true,
    'aria-describedby': helpId,
  });
  reg('key-input', input);

  const disarm = (): void => {
    if (armTimer !== undefined) clearTimeout(armTimer);
    armTimer = undefined;
    armed = false;
  };

  const saveKey = (): void => {
    const raw = typeof input.value === 'string' ? input.value : '';
    input.value = ''; // cleared at once, before anything else runs
    const key = raw.trim();
    if (key === '') return;
    a.onSaveKey(key);
  };

  function whatCard(): HTMLElement {
    const id = `claude-what-${uid}`;
    return h(
      'section',
      { class: 'co-card claude-what', 'aria-labelledby': id, 'data-claude-what': true },
      h('h2', { class: 'co-title', id }, icon('lock', 'sm'), h('span', {}, WHAT_HEAD)),
      ...claudeSendsSection(SENDS_HEAD, 'chat', CLAUDE_SENDS, 'sends', 'h3'),
      ...claudeSendsSection(NEVER_HEAD, 'lock', CLAUDE_NEVER_SENDS, 'never', 'h3'),
    );
  }

  function offView(): HTMLElement[] {
    return [
      h('p', { class: 'claude-lead' }, INTRO),
      h('p', { class: 'set-note' }, COST_LINE),
      h(
        'p',
        { class: 'claude-state', 'data-claude-status': 'off' },
        icon('close', 'sm'),
        h('span', {}, OFF_LINE),
      ),
      whatCard(),
      reg(
        'turn-on',
        iconButton({
          icon: 'spark',
          label: TURN_ON,
          variant: 'main',
          wideHit: true,
          class: 'set-ib-pill',
          hooks: { 'data-claude-turn-on': true },
          onClick: () => {
            explainer = true;
            render('explainer-head');
          },
        }),
      ),
    ];
  }

  function explainerView(): HTMLElement[] {
    const head = reg(
      'explainer-head',
      h(
        'h2',
        { class: 'claude-explainer-head', id: `claude-exp-${uid}`, tabindex: '-1' },
        EXPLAINER_HEAD,
      ),
    );
    return [
      h(
        'section',
        {
          class: 'claude-explainer',
          'aria-labelledby': `claude-exp-${uid}`,
          'data-claude-explainer': true,
        },
        head,
        h('p', { class: 'claude-lead' }, EXPLAINER_LINE),
        h('p', { class: 'set-note' }, COST_LINE),
        whatCard(),
        h(
          'div',
          { class: 'claude-explainer-actions' },
          reg(
            'understand',
            iconButton({
              icon: 'check',
              label: UNDERSTAND,
              variant: 'main',
              wideHit: true,
              class: 'set-ib-pill',
              hooks: { 'data-claude-understand': true },
              onClick: () => {
                explainer = false;
                a.onTurnOn();
              },
            }),
          ),
          reg(
            'not-now',
            iconButton({
              icon: 'close',
              label: NOT_NOW,
              labelAt: 'beside',
              wideHit: true,
              class: 'set-ib-pill',
              hooks: { 'data-claude-not-now': true },
              onClick: () => {
                explainer = false;
                render('turn-on');
              },
            }),
          ),
        ),
      ),
    ];
  }

  function keySection(): HTMLElement {
    const k = p.key;
    const save = p.save ?? { kind: 'idle' };
    const test = p.test ?? { kind: 'idle' };
    const headId = `claude-key-head-${uid}`;
    const body: (HTMLElement | null)[] = [];
    if (k.kind === 'checking') {
      body.push(h('p', { class: 'set-note', role: 'status' }, KEY_CHECKING));
    } else if (k.kind === 'none') {
      const saving = save.kind === 'saving';
      const err = save.kind === 'error' ? SAVE_ERROR[save.reason] : null;
      input.setAttribute('aria-describedby', err ? `${helpId} ${errorId}` : helpId);
      if (err) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
      if (saving) input.setAttribute('disabled', '');
      else input.removeAttribute('disabled');
      body.push(
        h(
          'form',
          {
            class: 'claude-key-form',
            novalidate: true,
            onsubmit: (ev: Event) => {
              ev.preventDefault();
              if (!saving) saveKey();
            },
          },
          h('label', { class: 'claude-key-label', for: inputId }, KEY_HEAD),
          input,
          h('p', { class: 'set-note claude-key-help', id: helpId }, KEY_HELP),
          err
            ? h(
                'p',
                {
                  class: 'claude-key-error',
                  id: errorId,
                  role: 'alert',
                  'data-claude-key-error': save.kind === 'error' ? save.reason : true,
                },
                icon('flag', 'sm'),
                h('span', {}, err),
              )
            : null,
          reg(
            'key-save',
            iconButton({
              icon: 'check',
              label: saving ? SAVING_KEY : SAVE_KEY,
              labelAt: 'beside',
              wideHit: true,
              class: 'set-ib-pill',
              disabled: saving,
              hooks: { 'data-claude-key-save': true },
              onClick: () => saveKey(),
            }),
          ),
        ),
        h('p', { class: 'set-note muted' }, KEY_STAYS),
      );
    } else {
      const testing = test.kind === 'testing';
      const result =
        test.kind === 'ok'
          ? { ok: true, text: TEST_OK }
          : test.kind === 'error'
            ? { ok: false, text: TEST_ERROR[test.code] }
            : null;
      body.push(
        h(
          'p',
          { class: 'claude-key-saved', 'data-claude-key-saved': true },
          icon('check', 'md'),
          h('span', {}, KEY_SAVED),
        ),
        h('p', { class: 'set-note muted' }, KEY_STAYS),
        reg(
          'key-test',
          iconButton({
            icon: 'refresh',
            label: testing ? TESTING_KEY : TEST_KEY,
            labelAt: 'beside',
            wideHit: true,
            class: 'set-ib-pill',
            disabled: testing,
            hooks: { 'data-claude-key-test': true },
            onClick: () => a.onTestKey(),
          }),
        ),
        h(
          'p',
          {
            class: result && !result.ok ? 'claude-test-result bad' : 'claude-test-result',
            role: 'status',
            'aria-atomic': 'true',
            'data-claude-key-test-result':
              test.kind === 'error' ? test.code : test.kind === 'ok' ? 'ok' : '',
          },
          ...(result ? [icon(result.ok ? 'check' : 'flag', 'sm'), h('span', {}, result.text)] : []),
        ),
        reg(
          'key-remove',
          iconButton({
            icon: 'trash',
            label: armed ? REMOVE_ARMED : REMOVE_KEY,
            labelAt: 'beside',
            variant: 'danger',
            wideHit: true,
            class: 'set-ib-pill',
            hooks: { 'data-claude-key-remove': true, 'data-armed': armed },
            onClick: () => {
              if (armed) {
                disarm();
                a.onRemoveKey();
                render('key-remove');
                return;
              }
              armed = true;
              armTimer = setTimeout(() => {
                disarm();
                render();
              }, p.confirmMs ?? REMOVE_CONFIRM_MS);
              render('key-remove');
            },
          }),
        ),
      );
    }
    return h(
      'section',
      {
        class: 'set-section',
        'data-section': 'claude-key',
        'data-claude-key': true,
        'data-key-state': k.kind,
        'aria-labelledby': headId,
      },
      h(
        'h2',
        { class: 'set-head', id: headId },
        icon('lock', 'md'),
        h('span', {}, KEY_SECTION_HEAD),
      ),
      ...body,
    );
  }

  function modelSection(): HTMLElement {
    const headId = `claude-model-head-${uid}`;
    const rows = p.models.map((m) => {
      const on = m.id === p.settings.model;
      return reg(
        `model-${m.id}`,
        h(
          'button',
          {
            type: 'button',
            class: on ? 'claude-model active' : 'claude-model',
            'aria-pressed': on ? 'true' : 'false',
            'data-claude-model': m.id,
            onclick: () => {
              if (!on) a.onModel(m.id);
            },
          },
          h(
            'span',
            { class: 'claude-model-mark', 'aria-hidden': 'true' },
            on ? icon('check', 'sm') : null,
          ),
          h(
            'span',
            { class: 'claude-model-text' },
            h(
              'span',
              { class: 'claude-model-name' },
              MODEL_NAME[m.id],
              m.id === p.defaultModel
                ? h('span', { class: 'claude-default', 'data-claude-default': true }, DEFAULT_MARK)
                : null,
            ),
            h('span', { class: 'claude-model-label' }, m.label),
            h(
              'span',
              { class: 'claude-model-price' },
              `${aboutUsd(m.per100Usd)} per 100 questions`,
            ),
          ),
        ),
      );
    });
    return h(
      'section',
      { class: 'set-section', 'data-section': 'claude-model', 'aria-labelledby': headId },
      h('h2', { class: 'set-head', id: headId }, icon('spark', 'md'), h('span', {}, MODEL_HEAD)),
      h('div', { class: 'claude-models', role: 'group', 'aria-labelledby': headId }, ...rows),
    );
  }

  function capSection(): HTMLElement {
    const headId = `claude-cap-head-${uid}`;
    const seg = DAILY_CAPS.map((n) => {
      const on = n === p.settings.dailyCap;
      return reg(
        `cap-${n}`,
        h(
          'button',
          {
            type: 'button',
            class: on ? 'seg-btn active' : 'seg-btn',
            'aria-pressed': on ? 'true' : 'false',
            'data-claude-cap': String(n),
            onclick: () => {
              if (!on) a.onDailyCap(n);
            },
          },
          on ? icon('check', 'sm') : null,
          h('span', {}, String(n)),
        ),
      );
    });
    return h(
      'section',
      { class: 'set-section', 'data-section': 'claude-cap', 'aria-labelledby': headId },
      h('h2', { class: 'set-head', id: headId }, icon('timer', 'md'), h('span', {}, CAP_HEAD)),
      h('div', { class: 'segmented seg-3', role: 'group', 'aria-labelledby': headId }, ...seg),
      h('p', { class: 'set-note' }, CAP_NOTE),
    );
  }

  function orderSection(): HTMLElement {
    const headId = `claude-order-head-${uid}`;
    const chosen = ORDER_OPTIONS.find((o) => o.id === p.settings.order) ?? ORDER_OPTIONS[0];
    const seg = ORDER_OPTIONS.map((o) => {
      const on = o.id === p.settings.order;
      return reg(
        `order-${o.id}`,
        h(
          'button',
          {
            type: 'button',
            class: on ? 'seg-btn active' : 'seg-btn',
            'aria-pressed': on ? 'true' : 'false',
            'data-claude-order': o.id,
            onclick: () => {
              if (!on) a.onOrder(o.id);
            },
          },
          on ? icon('check', 'sm') : null,
          h('span', {}, o.label),
        ),
      );
    });
    return h(
      'section',
      { class: 'set-section', 'data-section': 'claude-order', 'aria-labelledby': headId },
      h('h2', { class: 'set-head', id: headId }, icon('chat', 'md'), h('span', {}, ORDER_HEAD)),
      h(
        'div',
        { class: 'segmented claude-order', role: 'group', 'aria-labelledby': headId },
        ...seg,
      ),
      h('p', { class: 'set-note', 'data-claude-order-note': true }, chosen?.note ?? ''),
    );
  }

  function usageSection(): HTMLElement | null {
    const u = p.usage;
    if (!u) return null;
    const headId = `claude-usage-head-${uid}`;
    const row = (key: 'today' | 'month', label: string, v: ClaudeUsageView) =>
      h(
        'li',
        { class: 'claude-usage-row', 'data-claude-usage': key },
        h('span', { class: 'claude-usage-when' }, label),
        h('span', { class: 'claude-usage-value' }, usageLine(v)),
      );
    return h(
      'section',
      { class: 'set-section', 'data-section': 'claude-usage', 'aria-labelledby': headId },
      h('h2', { class: 'set-head', id: headId }, icon('bars', 'md'), h('span', {}, USAGE_HEAD)),
      h(
        'ul',
        { class: 'claude-usage' },
        row('today', 'Today', u.today),
        row('month', 'This month', u.month),
      ),
      h('p', { class: 'set-note muted' }, usageNote(p.pricesCheckedOn)),
    );
  }

  function onView(): (HTMLElement | null)[] {
    const noKey = p.key.kind === 'none';
    return [
      // Settings' switch row markup (settings.ts `switchRow`), not imported to keep this screen
      // off the Settings module.
      reg(
        'switch',
        h(
          'button',
          {
            type: 'button',
            class: 'switch-btn on',
            role: 'switch',
            'aria-checked': 'true',
            'data-setting': 'claude',
            onclick: () => {
              disarm();
              a.onTurnOff();
            },
          },
          h('span', { class: 'switch-label' }, SWITCH_LABEL),
          h('span', { class: 'switch-state', 'aria-hidden': 'true' }, 'On'),
        ),
      ),
      h(
        'p',
        {
          class: noKey ? 'claude-state warn' : 'claude-state',
          'data-claude-status': noKey ? 'noKey' : p.key.kind === 'saved' ? 'on' : 'checking',
        },
        icon(noKey ? 'flag' : 'check', 'sm'),
        h('span', {}, noKey ? NO_KEY_LINE : ON_LINE),
      ),
      keySection(),
      modelSection(),
      capSection(),
      orderSection(),
      usageSection(),
      h(
        'p',
        { class: 'claude-tip', 'data-claude-tip': true },
        icon('help', 'sm'),
        h('span', {}, TIP_LINE),
      ),
      whatCard(),
    ];
  }

  function render(focusKey?: string): void {
    const active = (globalThis as { document?: { activeElement?: unknown } }).document
      ?.activeElement as HTMLElement | null | undefined;
    const keep =
      focusKey ??
      (active && typeof active.getAttribute === 'function'
        ? (active.getAttribute('data-focus-key') ?? undefined)
        : undefined);
    const hadFocus = active != null && root.contains?.(active) !== false && keep !== undefined;
    focusables = new Map();
    focusables.set('key-input', input);
    const state = !p.native ? 'web' : p.settings.on ? 'on' : explainer ? 'explainer' : 'off';
    root.setAttribute('data-claude-state', state);
    const content: (HTMLElement | null)[] = !p.native
      ? [h('p', { class: 'claude-lead', 'data-claude-pwa': true }, PWA_LINE)]
      : p.settings.on
        ? onView()
        : explainer
          ? explainerView()
          : offView();
    root.replaceChildren(
      h('header', { class: 'top-bar' }, backButton(a.onBack)),
      h('h1', { class: 'page-title' }, CLAUDE_TITLE),
      ...content.filter((c): c is HTMLElement => c !== null),
    );
    // Hand focus to the new copy of the control (or the explainer's heading when it opens).
    if (keep !== undefined && (focusKey !== undefined || hadFocus)) {
      const target = focusables.get(keep);
      if (target && target !== active) target.focus();
    }
  }

  render();

  return {
    el: root,
    update(next) {
      if (next.key.kind !== 'saved') disarm();
      // After I understand, focus lands on the switch (the control that undoes it).
      const turnedOn = next.native && next.settings.on && !p.settings.on;
      if (next.settings.on) explainer = false;
      p = next;
      render(turnedOn ? 'switch' : undefined);
    },
  };
}

/** Convenience for a one-shot render (tests, a static harness). */
export function claudeSettingsScreen(
  props: ClaudeSettingsProps,
  a: ClaudeSettingsActions,
): HTMLElement {
  return createClaudeSettings(props, a).el;
}
