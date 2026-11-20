// M14 task 21: Settings → AirPods (route 'settings/airpods', Pro mood). Pure render: whether this
// is the iPhone app, what the AirPods bridge reports (src/native/headMotion.ts `availability()` /
// `authorization()`, both read without a prompt) and the stored `HeadMotionSettings` in; element
// out. Main stores each change (settings 'headMotion').
//
// The "Use AirPods" switch: the first time (motion permission never asked) it opens the why page
// in place of the switches (./airpodsWhy.ts). "Continue" calls `onAllowMotion`: main asks iOS
// (`HeadMotion.requestAccess()`), stores `on: true` when granted and renders this screen again
// with the answer. "Not now" / Back go back to the switches and nothing is asked. Once the
// permission was answered, the switch is one tap either way. Turning it on keeps the three uses
// as stored (all on by default, src/data/wristEars.ts); each shows only while AirPods are on.
//
// Missing, unsupported or disconnected AirPods never show an error: one line says which. On an
// iPhone without headphone motion the switches are gone (they couldn't work). Motion access off:
// a box says head movement can't be read and how to allow it. Nothing here is spoken.
//
// PWA (no native bridge): only the line "Apple Watch and AirPods work in the iPhone app."
//
// Owner tools: with `onHeadClip` passed (owner mode on, iPhone app) a "Record head-motion clip" row
// button under the switches opens the head-clip recorder. Without it there is no row.
//
// e2e hooks: `main[data-screen="airpods-settings"]`, `[data-airpods-pwa]`, `[data-airpods-head-clip]`,
// `[data-airpods-status=<available|noAirPods|unsupported>]`, `[data-airpods-denied]`,
// `[data-setting="airpods-on"|"airpods-still"|"airpods-neck"|"airpods-count"]` (role="switch",
// aria-checked), plus the why page's hooks (./airpodsWhy.ts).
import { APP_NAME } from '../../core/brand';
import type { HeadMotionSettings } from '../../core/types';
import { IPHONE_ONLY_LINE } from '../../core/watch/copy';
import { backButton } from '../backButton';
import { h } from '../dom';
import { icon, type IconName } from '../icons';
import { moodClass } from '../tokens';
import { airpodsWhyPage } from './airpodsWhy';
import { settingsRowButton, switchRow } from './settings';
import './wristEars.css';

/** `HeadMotion.availability()` on the iPhone app ('notNative' is `native: false`). */
export type AirPodsAvailability = 'available' | 'noAirPods' | 'unsupported';
/** `HeadMotion.authorization()`: 'prompt' = never asked; null = unknown (treated as never asked). */
export type AirPodsAuthorization = 'granted' | 'denied' | 'prompt' | null;

export type AirPodsSettingsProps = {
  /** True inside the iPhone app. False → only the "iPhone app" line. */
  native: boolean;
  availability: AirPodsAvailability;
  authorization: AirPodsAuthorization;
  settings: HeadMotionSettings;
  /** Main is waiting on the iOS prompt: the why page shows with Continue disabled. */
  asking?: boolean | undefined;
};

export type AirPodsSettingsActions = {
  onBack: () => void;
  /** A switch changed: the whole next value, to store (settings 'headMotion'). */
  onChange: (next: HeadMotionSettings) => void;
  /**
   * "Continue" on the why page: ask iOS for motion access now (`requestAccess()`), then store
   * `on: true` if granted and render again with the answer.
   */
  onAllowMotion: () => void;
  /**
   * Owner tools only: "Record head-motion clip" opens the head-clip recorder (route
   * `settings/headclip`). Main passes it only when `isVisible('headClip', ownerOn())`; omitted →
   * no row. Never on the PWA line or the why page.
   */
  onHeadClip?: (() => void) | undefined;
};

export const AIRPODS_TITLE = 'AirPods';

export const AIRPODS_STATUS_COPY: Readonly<Record<AirPodsAvailability, string>> = Object.freeze({
  available: 'Your AirPods are connected.',
  noAirPods:
    'No AirPods connected right now. Head movement needs AirPods with head tracking, like AirPods Pro.',
  unsupported: "This iPhone can't read head movement from headphones.",
});

const STATUS_ICON: Record<AirPodsAvailability, IconName> = {
  available: 'check',
  noAirPods: 'help',
  unsupported: 'close',
};

export const AIRPODS_HEAD_CLIP = 'Record head-motion clip';

export const AIRPODS_DENIED = `Motion access is off for ${APP_NAME}, so head movement can't be read.`;
export const AIRPODS_DENIED_HOW = `To allow it: iPhone Settings > Privacy & Security > Motion & Fitness > ${APP_NAME}.`;

type UseKey = 'still' | 'neck' | 'count';

/** The master switch and the three uses: label, help and `data-setting` hook. */
export const AIRPODS_SWITCH_COPY: Readonly<
  Record<'on' | UseKey, { setting: string; label: string; help: string }>
> = Object.freeze({
  on: {
    setting: 'airpods-on',
    label: 'Use AirPods',
    help: 'Reads your head movement during a set, only for the moves below.',
  },
  still: {
    setting: 'airpods-still',
    label: 'Head still',
    help: 'Curls, rows, presses and raises: a short hint between reps when your head turns or tilts.',
  },
  neck: {
    setting: 'airpods-neck',
    label: 'Neck',
    help: 'Push-ups, rows and goblet squats: a short hint between reps to keep your neck long.',
  },
  count: {
    setting: 'airpods-count',
    label: 'Count reps',
    help: 'Counts calf raises and shrugs from your head movement. Still learning: check the number on Rest.',
  },
});

const USES: readonly UseKey[] = ['still', 'neck', 'count'];

/** Every string this screen adds (for the copy test). */
export function airpodsSettingsCopy(): string[] {
  return [
    AIRPODS_TITLE,
    AIRPODS_HEAD_CLIP,
    AIRPODS_DENIED,
    AIRPODS_DENIED_HOW,
    ...Object.values(AIRPODS_STATUS_COPY),
    ...Object.values(AIRPODS_SWITCH_COPY).flatMap((c) => [c.label, c.help]),
  ];
}

function row(
  key: 'on' | UseKey,
  on: boolean,
  onToggle: (next: boolean) => void,
): { li: HTMLElement; sw: HTMLElement } {
  const c = AIRPODS_SWITCH_COPY[key];
  const helpId = `we-help-${c.setting}`;
  const sw = switchRow(c.setting, c.label, on, onToggle);
  sw.setAttribute('aria-describedby', helpId);
  const li = h(
    'li',
    { class: key === 'on' ? 'we-row we-row-main' : 'we-row', 'data-airpods-row': key },
    sw,
    h('p', { class: 'we-help', id: helpId }, c.help),
  );
  return { li, sw };
}

export function airpodsSettingsScreen(
  props: AirPodsSettingsProps,
  actions: AirPodsSettingsActions,
): HTMLElement {
  const main = h('main', {
    class: `screen airpods-settings settings ${moodClass('pro')}`,
    'data-screen': 'airpods-settings',
  });
  const show = (onBack: () => void, ...kids: (HTMLElement | null)[]) =>
    main.replaceChildren(
      h('header', { class: 'top-bar' }, backButton(onBack)),
      h('h1', { class: 'page-title' }, AIRPODS_TITLE),
      ...kids.filter((k): k is HTMLElement => k !== null),
    );

  if (!props.native) {
    show(
      actions.onBack,
      h(
        'p',
        { class: 'set-note we-line', 'data-airpods-pwa': true },
        icon('help', 'sm'),
        h('span', {}, IPHONE_ONLY_LINE),
      ),
    );
    return main;
  }

  const s = props.settings;
  const neverAsked = props.authorization === 'prompt' || props.authorization === null;

  // Owner tools: the head-clip recorder's way in (built once, re-shown with the switches).
  const onHeadClip = actions.onHeadClip;
  const headClip = onHeadClip
    ? h(
        'div',
        { class: 'we-tools' },
        settingsRowButton('play', AIRPODS_HEAD_CLIP, 'data-airpods-head-clip', onHeadClip),
      )
    : null;

  // The "Use AirPods" switch of the last switches render (focus returns to it from the why page).
  let master: HTMLElement | null = null;

  const why = (busy: boolean) => {
    const back = () => {
      showSwitches();
      master?.focus();
    };
    show(
      back,
      airpodsWhyPage({ busy }, { onContinue: () => actions.onAllowMotion(), onNotNow: back }),
    );
  };

  const showSwitches = () => {
    master = null;
    const on = row('on', s.on, (next) => {
      if (next && neverAsked) return why(false);
      actions.onChange({ ...s, on: next });
    });
    show(
      actions.onBack,
      h(
        'p',
        { class: 'set-note we-line', 'data-airpods-status': props.availability, role: 'status' },
        icon(STATUS_ICON[props.availability], 'sm'),
        h('span', {}, AIRPODS_STATUS_COPY[props.availability]),
      ),
      props.authorization === 'denied'
        ? h(
            'div',
            { class: 'we-denied-box', 'data-airpods-denied': true, role: 'note' },
            h(
              'p',
              { class: 'we-line we-denied-head' },
              icon('close', 'sm'),
              h('span', {}, AIRPODS_DENIED),
            ),
            h('p', { class: 'set-note' }, AIRPODS_DENIED_HOW),
          )
        : null,
      props.availability === 'unsupported'
        ? null
        : h(
            'ul',
            { class: 'we-list', 'aria-label': AIRPODS_TITLE },
            on.li,
            ...(s.on
              ? USES.map((k) => row(k, s[k], (next) => actions.onChange({ ...s, [k]: next })).li)
              : []),
          ),
      headClip,
    );
    if (props.availability !== 'unsupported') master = on.sw;
  };

  if (props.asking === true) why(true);
  else showSwitches();
  return main;
}
