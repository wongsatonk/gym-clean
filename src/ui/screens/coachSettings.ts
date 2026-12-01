// M12 slice 2 task 18: Settings → Coach (route 'settings/coach', Pro mood, like Health). Pure
// render: which brain answers (and why), how to turn on Apple Intelligence, and Speak replies.
// No plugin calls: main reads the Apple brain's `status()` / availability and saves
// `coach.speakReplies`. Nothing here is spoken (a settings page).
//
// "Who answers": On-device AI (Apple's model on this iPhone) or Quick replies (the rules brain:
// set phrases and the chips), with one plain line why and, where he can fix it, how.
// Speak replies: Mic only (default) / Always / Off, a segmented choice with aria-pressed and a
// check mark on the chosen one (never colour alone) and a line on what it does. Never in a set.
//
// e2e hooks: `main[data-screen="coach-settings"]`, `[data-brain-status="apple"|"rules"|"unknown"]`
// (+ `data-brain-reason`), `[data-brain-howto]`, `[data-brain-recheck]`,
// `[data-speak-replies=<mic|always|off>]` (aria-pressed), `[data-speak-note]`,
// `[data-claude-open]` (`data-claude-row` = off | on | noKey; M12 slice 3 task 14).
import type { BrainUnavailableReason, CoachSettings } from '../../core/types';
import { backButton } from '../backButton';
import { h } from '../dom';
import { iconButton } from '../iconButton';
import { icon } from '../icons';
import { moodClass } from '../tokens';
import './coachSettings.css';
import '../settingsButtons.css';

export type SpeakReplies = NonNullable<CoachSettings['speakReplies']>;

/** 'unknown': the check itself failed (plugin error / timeout) or hasn't run yet — not a real
 * unavailable reason, so Check again stays on (only off while checking). */
export type BrainStatusView =
  { brain: 'apple' } | { brain: 'rules'; reason: BrainUnavailableReason } | { brain: 'unknown' };

export type CoachSettingsProps = {
  status: BrainStatusView;
  /** Stored `coach.speakReplies`; undefined → 'mic' (the default). */
  speakReplies?: SpeakReplies | undefined;
  /** A status check is running (after Check again). */
  checking?: boolean | undefined;
  /** M12 slice 3: the Claude coach row's word (main computes it with `claudeRowState`). */
  claude?: ClaudeRowState | undefined;
};

export type CoachSettingsActions = {
  onBack: () => void;
  onSpeakReplies: (v: SpeakReplies) => void;
  /** Read Apple Intelligence's status again (after he turned it on). Omit → no button. */
  onRecheck?: (() => void) | undefined;
  /** M12 slice 3: opens Settings → Claude coach. Omit → no Claude coach row. */
  onClaude?: (() => void) | undefined;
};

export const APPLE_TITLE = 'On-device AI';
export const APPLE_LINE =
  'Apple Intelligence on this iPhone answers your questions. Nothing leaves the phone.';
export const RULES_TITLE = 'Quick replies';
export const RULES_LINE = 'Quick replies know set phrases and the chips. They work everywhere.';
export const UNKNOWN_LINE =
  "Couldn't check Apple Intelligence just now. Quick replies answer until it can.";

/** Why quick replies answer, and how to change it (null: nothing he can do). */
export const BRAIN_REASON_COPY: Record<
  BrainUnavailableReason,
  { why: string; how: string | null }
> = {
  appleIntelligenceNotEnabled: {
    why: 'Apple Intelligence is off.',
    how: 'Turn it on in iPhone Settings > Apple Intelligence & Siri, then tap Check again.',
  },
  modelNotReady: {
    why: 'Apple Intelligence is still downloading.',
    how: 'Keep the iPhone on Wi-Fi and charging. Quick replies until it is ready.',
  },
  deviceNotEligible: {
    why: "This iPhone can't run Apple Intelligence.",
    how: null,
  },
  unsupported: {
    why: "Apple's on-device model isn't available on this iPhone.",
    how: 'Update iOS in iPhone Settings > General, then tap Check again.',
  },
  notNative: {
    why: 'On-device AI works in the iPhone app.',
    how: null,
  },
};

export const SPEAK_OPTIONS: readonly { id: SpeakReplies; label: string; note: string }[] = [
  { id: 'mic', label: 'Mic only', note: 'Speaks a reply when you asked with the mic.' },
  { id: 'always', label: 'Always', note: 'Speaks every reply.' },
  { id: 'off', label: 'Off', note: 'Replies stay on screen only.' },
];
export const SPEAK_SET_NOTE = 'Never during a set.';
export const CLAUDE_ROW_LABEL = 'Claude coach';

/** M12 slice 3: the Coach row's word for Claude coach. */
export type ClaudeRowState = 'off' | 'on' | 'noKey';
export const CLAUDE_ROW_WORD: Record<ClaudeRowState, string> = {
  off: 'Off',
  on: 'On',
  noKey: 'No key',
};

/** What the row says, from the stored `coach.claude` and the bridge's `hasKey()`. */
export function claudeRowState(
  claude: CoachSettings['claude'] | undefined,
  hasKey: boolean,
): ClaudeRowState {
  if (!claude?.on) return 'off';
  return hasKey ? 'on' : 'noKey';
}
export const CLAUDE_ROW_NOTE = 'Optional. Uses your own Anthropic key.';

/** Every string the screen can show (copy test). */
export function coachSettingsCopy(): string[] {
  return [
    APPLE_TITLE,
    APPLE_LINE,
    RULES_TITLE,
    RULES_LINE,
    UNKNOWN_LINE,
    SPEAK_SET_NOTE,
    CLAUDE_ROW_LABEL,
    CLAUDE_ROW_NOTE,
    ...Object.values(CLAUDE_ROW_WORD),
    ...Object.values(BRAIN_REASON_COPY).flatMap((c) => [c.why, ...(c.how ? [c.how] : [])]),
    ...SPEAK_OPTIONS.flatMap((o) => [o.label, o.note]),
  ];
}

function statusCard(p: CoachSettingsProps, a: CoachSettingsActions): HTMLElement {
  const s = p.status;
  if (s.brain === 'apple') {
    return h(
      'section',
      { class: 'brain-card', 'data-brain-status': 'apple', 'aria-labelledby': 'brain-who' },
      h('h2', { class: 'brain-who-head', id: 'brain-who' }, 'Who answers'),
      h('p', { class: 'brain-name' }, icon('check', 'md'), h('span', {}, APPLE_TITLE)),
      h('p', { class: 'set-note' }, APPLE_LINE),
      h('p', { class: 'set-note muted' }, 'Changes still wait for your tap on Apply.'),
    );
  }
  const unknown = s.brain === 'unknown';
  const copy = unknown ? { why: UNKNOWN_LINE, how: null } : BRAIN_REASON_COPY[s.reason];
  const checking = p.checking === true;
  const recheck =
    a.onRecheck && (unknown || copy.how)
      ? // M13d task 40d: a round icon button, word beside, the whole row the tap area.
        iconButton({
          icon: 'refresh',
          label: checking ? 'Checking…' : 'Check again',
          labelAt: 'beside',
          wideHit: true,
          class: 'set-ib-pill brain-recheck',
          disabled: checking,
          hooks: { 'data-brain-recheck': true },
          onClick: () => a.onRecheck?.(),
        })
      : null;
  return h(
    'section',
    {
      class: 'brain-card',
      'data-brain-status': unknown ? 'unknown' : 'rules',
      'data-brain-reason': unknown ? undefined : s.reason,
      'aria-labelledby': 'brain-who',
    },
    h('h2', { class: 'brain-who-head', id: 'brain-who' }, 'Who answers'),
    h('p', { class: 'brain-name' }, icon('chat', 'md'), h('span', {}, RULES_TITLE)),
    h('p', { class: 'brain-why', 'data-brain-why': true }, copy.why),
    copy.how
      ? h(
          'p',
          { class: 'brain-howto', 'data-brain-howto': true },
          icon('help', 'sm'),
          h('span', {}, copy.how),
        )
      : null,
    h('p', { class: 'set-note muted' }, RULES_LINE),
    recheck,
  );
}

/** "Claude coach  Off / On / No key" → Settings → Claude coach (a round button, word beside). */
function claudeRow(state: ClaudeRowState, onOpen: () => void): HTMLElement {
  const word = CLAUDE_ROW_WORD[state];
  return h(
    'section',
    { class: 'set-section', 'data-section': 'claude', 'aria-labelledby': 'claude-row-head' },
    h(
      'h2',
      { class: 'set-head', id: 'claude-row-head' },
      icon('spark', 'md'),
      h('span', {}, CLAUDE_ROW_LABEL),
    ),
    iconButton({
      icon: 'spark',
      label: `${CLAUDE_ROW_LABEL}: ${word}`,
      labelAt: 'beside',
      wideHit: true,
      class: 'set-ib-pill set-row claude-row',
      labelContent: [
        h('span', { class: 'claude-row-name' }, CLAUDE_ROW_LABEL),
        h('span', { class: `claude-row-state is-${state}` }, word),
      ],
      ariaLabel: `${CLAUDE_ROW_LABEL}: ${word}`,
      hooks: { 'data-claude-open': true, 'data-claude-row': state },
      onClick: () => onOpen(),
    }),
    h('p', { class: 'set-note muted' }, CLAUDE_ROW_NOTE),
  );
}

export function coachSettingsScreen(p: CoachSettingsProps, a: CoachSettingsActions): HTMLElement {
  const speak = p.speakReplies ?? 'mic';
  const chosen = SPEAK_OPTIONS.find((o) => o.id === speak) ?? SPEAK_OPTIONS[0];
  const seg = SPEAK_OPTIONS.map((o) => {
    const on = o.id === speak;
    return h(
      'button',
      {
        type: 'button',
        class: on ? 'seg-btn active' : 'seg-btn',
        'aria-pressed': on ? 'true' : 'false',
        'data-speak-replies': o.id,
        onclick: () => {
          if (!on) a.onSpeakReplies(o.id);
        },
      },
      on ? icon('check', 'sm') : null,
      h('span', {}, o.label),
    );
  });
  return h(
    'main',
    {
      class: `screen coach-settings settings ${moodClass('pro')}`,
      'data-screen': 'coach-settings',
    },
    h('header', { class: 'top-bar' }, backButton(a.onBack)),
    h('h1', { class: 'page-title' }, 'Coach'),
    statusCard(p, a),
    a.onClaude ? claudeRow(p.claude ?? 'off', a.onClaude) : null,
    h(
      'section',
      { class: 'set-section', 'data-section': 'speak-replies', 'aria-labelledby': 'speak-head' },
      h(
        'h2',
        { class: 'set-head', id: 'speak-head' },
        icon('speaker', 'md'),
        h('span', {}, 'Speak replies'),
      ),
      h('div', { class: 'segmented seg-3', role: 'group', 'aria-label': 'Speak replies' }, ...seg),
      h(
        'p',
        { class: 'set-note', 'data-speak-note': speak },
        speak === 'off' ? (chosen?.note ?? '') : `${chosen?.note ?? ''} ${SPEAK_SET_NOTE}`,
      ),
    ),
  );
}
