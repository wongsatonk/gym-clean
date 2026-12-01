// M13c task 6d: the "Claude could help with this" explain card (SPEC M13c goal 6, Decision
// "M13c answers": "If coach does not have information enough and need to send data to Claude Api,
// explain to user."). The chat draws it under a coach reply the phone's coach couldn't answer
// (chat.ts prop `claudeOffer`); main decides when (core `claudeOfferFor`) and saves what a tap means.
//
// What it shows: the title, the why line, "What would be sent" (every `CLAUDE_SENDS` item),
// "Never sent" (every `CLAUDE_NEVER_SENDS` item), "Your key isn't set up yet." and exactly two
// buttons, the same size: **Set up Claude coach** (→ `onSetUp`; M12 slice 3 task 15b: main opens
// Settings → Claude coach, where the explainer and I understand come before anything is sent) and
// **Not now** (→ `onDismiss`). All copy comes from core (offer.ts `CLAUDE_OFFER`); the only
// strings here are the screen-reader row prefixes. Shown, never spoken (no live region; main never
// passes it to `say`). A tap disables both buttons, so one answer is acted on once.
//
// No request exists behind the card: this module imports only the DOM helpers, the icons and pure
// core copy (claudeOfferCard.test.ts walks its import graph). Setting up happens on the Settings
// screen, never from here.
//
// e2e hooks: `[data-claude-offer]`, `[data-claude-sends]` > `[data-claude-send=<id>]`,
// `[data-claude-never]` > `[data-claude-never-item=<id>]`, `[data-claude-offer-setup]`,
// `[data-claude-offer-dismiss]`.
import { CLAUDE_OFFER } from '../../core/trainer/claude/offer';
import {
  CLAUDE_NEVER_SENDS,
  CLAUDE_SENDS,
  type ClaudeSendItem,
} from '../../core/trainer/claude/sends';
import { h } from '../dom';
import { iconButton } from '../iconButton';
import { icon, type IconName } from '../icons';
import './coach.css';
import './coachButtons.css';

export type ClaudeOfferCardActions = {
  /** "Set up Claude coach": main opens Settings → Claude coach (`settings/claude`). */
  onSetUp: () => void;
  /** "Not now": main saves `claudeOfferShown(today)` and drops the card. */
  onDismiss: () => void;
};

/** Screen-reader prefixes, so each row says which list it is in (the lists aren't colour-coded). */
export const CLAUDE_CARD_SR = Object.freeze({
  send: 'Would be sent: ',
  never: 'Never sent: ',
});

let seq = 0;

/**
 * The two lists ("sent" / "never sent") with their heads, as the card shows them. Exported for
 * Settings → Claude coach (M12 slice 3 task 14), so both places look and read the same.
 */
export function claudeSendsSection(
  head: string,
  headIcon: IconName,
  items: readonly ClaudeSendItem[],
  kind: 'sends' | 'never',
  headTag: 'h3' | 'h4' = 'h4',
): HTMLElement[] {
  const id = `co-head-${kind}-${++seq}`;
  const rowHook = kind === 'sends' ? 'data-claude-send' : 'data-claude-never-item';
  const sr = kind === 'sends' ? CLAUDE_CARD_SR.send : CLAUDE_CARD_SR.never;
  return [
    h(headTag, { class: `co-head co-head-${kind}`, id }, icon(headIcon, 'sm'), h('span', {}, head)),
    h(
      'ul',
      {
        class: `co-list co-list-${kind}`,
        'aria-labelledby': id,
        [kind === 'sends' ? 'data-claude-sends' : 'data-claude-never']: true,
      },
      ...items.map((item) =>
        h(
          'li',
          { class: 'co-item', [rowHook]: item.id },
          h('span', { class: 'sr-only' }, sr),
          h('span', {}, item.label),
        ),
      ),
    ),
  ];
}

/** The card and its two buttons (`controls`, for a focus cycle). */
export function buildClaudeOfferCard(a: ClaudeOfferCardActions): {
  el: HTMLElement;
  controls: HTMLElement[];
} {
  const titleId = `co-title-${++seq}`;
  let answered = false;
  const answer = (cb: () => void) => () => {
    if (answered) return;
    answered = true;
    for (const b of buttons) b.setAttribute('disabled', '');
    cb();
  };
  // M13d task 40f: two secondary round buttons of the same size side by side (equal weight for a
  // consent choice: neither is the orange main action), each word under its circle.
  const setUp = iconButton({
    icon: 'gear',
    label: CLAUDE_OFFER.setUp,
    class: 'co-choice co-setup',
    hooks: { 'data-claude-offer-setup': true },
    onClick: answer(a.onSetUp),
  });
  const dismiss = iconButton({
    icon: 'close',
    label: CLAUDE_OFFER.dismiss,
    class: 'co-choice co-dismiss',
    hooks: { 'data-claude-offer-dismiss': true },
    onClick: answer(a.onDismiss),
  });
  const buttons = [setUp, dismiss];

  const el = h(
    'section',
    { class: 'co-card', 'aria-labelledby': titleId, 'data-claude-offer': true },
    h(
      'h3',
      { class: 'co-title', id: titleId },
      icon('spark', 'sm'),
      h('span', {}, CLAUDE_OFFER.title),
    ),
    h('p', { class: 'co-why' }, CLAUDE_OFFER.why),
    ...claudeSendsSection(CLAUDE_OFFER.sendsHead, 'chat', CLAUDE_SENDS, 'sends'),
    ...claudeSendsSection(CLAUDE_OFFER.neverHead, 'lock', CLAUDE_NEVER_SENDS, 'never'),
    h('p', { class: 'co-key' }, icon('help', 'sm'), h('span', {}, CLAUDE_OFFER.keyNote)),
    h('div', { class: 'co-actions co-choices' }, setUp, dismiss),
  );
  return { el, controls: buttons };
}
