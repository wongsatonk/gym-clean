// M14 task 21: Settings → Apple Watch (route 'settings/watch', Pro mood). Pure render: whether
// this is the iPhone app, the watch link state (src/native/watch.ts `WatchStatus`), the watch's
// Health access from its last `hello`, and the stored `WatchSettings` in; element out. Main saves
// each change (`onChange` with the whole next settings value) and puts `saveToHealth` into the
// next snapshot. Nothing here is spoken (it's a settings page) and nothing here asks for a
// permission: Health access is asked on the watch, at its first workout (SPEC M14 Goal 4).
//
// Save to Apple Health (off by default): turning it on is a deliberate two-step. Tapping the Off
// switch opens an explain step in that row (what it does, "Turn on" / "Not now", no dialog) and
// only "Turn on" calls back. Turning it off is one tap. Under the switch, in both states, the
// "Either way…" line says the session's heart rate and calories stay in Health regardless.
//
// "Ready hint" and "Say it" need heart rate in the app: hidden while "Heart rate in the app" is
// off (their stored values are kept and come back with it).
//
// PWA (no native bridge): only the line "Apple Watch and AirPods work in the iPhone app."
//
// Copy: switch labels, the Save to Health lines and the Health access lines are core's
// (src/core/watch/copy.ts); the link-state lines and buttons are here (tested with the same scans).
//
// e2e hooks: `main[data-screen="watch-settings"]`, `[data-watch-pwa]`, `[data-watch-status=
// <status>]`, `[data-watch-health=<notAsked|granted|denied>]`, `[data-watch-keep-unlocked]`,
// `[data-setting="watch-hr"|"watch-ready-hint"|"watch-say"|"watch-save-health"]` (role="switch",
// aria-checked), `[data-watch-save-explain]`, `[data-watch-save-confirm]`,
// `[data-watch-save-cancel]`, `[data-watch-either-way]`.
import { APP_NAME } from '../../core/brand';
import type { WatchSettings } from '../../core/types';
import {
  HEALTH_ACCESS_COPY,
  IPHONE_ONLY_LINE,
  SAVE_TO_HEALTH_COPY,
  WATCH_SETTINGS_COPY,
} from '../../core/watch/copy';
import type { WatchStatus } from '../../native/watch';
import { backButton } from '../backButton';
import { h } from '../dom';
import { icon, type IconName } from '../icons';
import { moodClass } from '../tokens';
import { switchRow } from './settings';
import './wristEars.css';

export type WatchHealthAccess = 'notAsked' | 'granted' | 'denied';

export type WatchSettingsProps = {
  /** True inside the iPhone app. False → only the "iPhone app" line. */
  native: boolean;
  /** The link state (`Watch.status()` / `onStatus`). */
  status: WatchStatus;
  /** From the watch's last `hello.healthAccess`. Missing (no hello yet) reads as not asked. */
  healthAccess?: WatchHealthAccess | undefined;
  settings: WatchSettings;
};

export type WatchSettingsActions = {
  onBack: () => void;
  /** A switch changed: the whole next value, to store (settings 'watch') and send on. */
  onChange: (next: WatchSettings) => void;
};

export const WATCH_TITLE = 'Apple Watch';

/** One line per link state, with its decorative icon. */
export const WATCH_STATUS_COPY: Readonly<Record<WatchStatus, string>> = Object.freeze({
  reachable: 'Your watch is connected.',
  notReachable: 'Your watch is out of reach or asleep right now. It catches up once it is back.',
  notInstalled: `${APP_NAME} isn't on your watch yet. Open the Watch app on your iPhone to install it.`,
  noWatch: 'No Apple Watch is paired with this iPhone.',
});

const STATUS_ICON: Record<WatchStatus, IconName> = {
  reachable: 'check',
  notReachable: 'clock',
  notInstalled: 'help',
  noWatch: 'help',
};

export const SAVE_TURN_ON = 'Turn on';
export const SAVE_NOT_NOW = 'Not now';

type SwitchKey = 'hrInApp' | 'recoveryHint' | 'sayRecovery';

/** The three plain switches, in screen order, with their `data-setting` hooks. */
export const WATCH_SWITCHES: readonly { key: SwitchKey; setting: string }[] = [
  { key: 'hrInApp', setting: 'watch-hr' },
  { key: 'recoveryHint', setting: 'watch-ready-hint' },
  { key: 'sayRecovery', setting: 'watch-say' },
];

/** Every string this screen adds to core's copy (for the copy test). */
export function watchSettingsCopy(): string[] {
  return [WATCH_TITLE, SAVE_TURN_ON, SAVE_NOT_NOW, ...Object.values(WATCH_STATUS_COPY)];
}

function header(onBack: () => void): HTMLElement[] {
  return [
    h('header', { class: 'top-bar' }, backButton(onBack)),
    h('h1', { class: 'page-title' }, WATCH_TITLE),
  ];
}

/** A line with a decorative icon in front (status, Health access, the PWA line). */
function iconLine(name: IconName, text: string, attrs: Record<string, string | boolean>) {
  return h('p', { class: 'set-note we-line', ...attrs }, icon(name, 'sm'), h('span', {}, text));
}

function plainRow(
  key: SwitchKey,
  setting: string,
  s: WatchSettings,
  onChange: (next: WatchSettings) => void,
): HTMLElement {
  const copy = WATCH_SETTINGS_COPY[key];
  const helpId = `we-help-${setting}`;
  const sw = switchRow(setting, copy.label, s[key], (next) => onChange({ ...s, [key]: next }));
  sw.setAttribute('aria-describedby', helpId);
  return h(
    'li',
    { class: 'we-row', 'data-watch-row': key },
    sw,
    h('p', { class: 'we-help', id: helpId }, copy.help),
  );
}

function saveRow(s: WatchSettings, onChange: (next: WatchSettings) => void): HTMLElement {
  const on = s.saveToHealth;
  let open = false;
  const explain = h('div', {
    class: 'we-explain',
    'data-watch-save-explain': true,
    role: 'group',
    'aria-label': SAVE_TO_HEALTH_COPY.label,
    hidden: true,
  });
  const sw = switchRow('watch-save-health', SAVE_TO_HEALTH_COPY.label, on, (next) => {
    if (!next) {
      onChange({ ...s, saveToHealth: false });
      return;
    }
    // Off → explain first; only "Turn on" saves.
    if (open) return close();
    openExplain();
  });
  sw.setAttribute('aria-describedby', on ? 'we-save-on we-help-save' : 'we-help-save');
  const close = () => {
    open = false;
    explain.setAttribute('hidden', '');
    explain.replaceChildren();
    sw.setAttribute('aria-expanded', 'false');
  };
  const openExplain = () => {
    open = true;
    explain.removeAttribute('hidden');
    sw.setAttribute('aria-expanded', 'true');
    const turnOn = h(
      'button',
      {
        type: 'button',
        class: 'we-btn we-btn-main',
        'data-watch-save-confirm': true,
        onclick: () => onChange({ ...s, saveToHealth: true }),
      },
      icon('check', 'sm'),
      h('span', {}, SAVE_TURN_ON),
    );
    explain.replaceChildren(
      h('p', { class: 'we-explain-text' }, SAVE_TO_HEALTH_COPY.on),
      h(
        'div',
        { class: 'we-actions' },
        turnOn,
        h(
          'button',
          {
            type: 'button',
            class: 'we-btn',
            'data-watch-save-cancel': true,
            onclick: () => {
              close();
              sw.focus();
            },
          },
          SAVE_NOT_NOW,
        ),
      ),
    );
    turnOn.focus();
  };
  if (!on) sw.setAttribute('aria-expanded', 'false');
  return h(
    'li',
    { class: 'we-row', 'data-watch-row': 'saveToHealth' },
    sw,
    explain,
    // On: what it does. Both states: the "Either way…" line (SPEC M14 Goal 4).
    on ? h('p', { class: 'we-help', id: 'we-save-on' }, SAVE_TO_HEALTH_COPY.on) : null,
    h(
      'p',
      { class: 'we-help', id: 'we-help-save', 'data-watch-either-way': true },
      SAVE_TO_HEALTH_COPY.eitherWay,
    ),
  );
}

export function watchSettingsScreen(
  props: WatchSettingsProps,
  actions: WatchSettingsActions,
): HTMLElement {
  const screen = (...kids: (HTMLElement | null)[]) =>
    h(
      'main',
      {
        class: `screen watch-settings settings ${moodClass('pro')}`,
        'data-screen': 'watch-settings',
      },
      ...header(actions.onBack),
      ...kids,
    );

  if (!props.native) {
    return screen(iconLine('help', IPHONE_ONLY_LINE, { 'data-watch-pwa': true }));
  }

  const access: WatchHealthAccess = props.healthAccess ?? 'notAsked';
  const s = props.settings;
  return screen(
    iconLine(STATUS_ICON[props.status], WATCH_STATUS_COPY[props.status], {
      'data-watch-status': props.status,
      role: 'status',
    }),
    h(
      'p',
      {
        class: access === 'denied' ? 'set-note we-line we-denied' : 'set-note we-line',
        'data-watch-health': access,
      },
      icon(access === 'granted' ? 'check' : access === 'denied' ? 'close' : 'help', 'sm'),
      h('span', {}, HEALTH_ACCESS_COPY[access]),
    ),
    h(
      'ul',
      { class: 'we-list', 'aria-label': WATCH_TITLE },
      // Ready hint and Say it need heart rate in the app: hidden while it is off (values kept).
      ...WATCH_SWITCHES.filter((w) => s.hrInApp || w.key === 'hrInApp').map((w) =>
        plainRow(w.key, w.setting, s, actions.onChange),
      ),
      saveRow(s, actions.onChange),
    ),
    iconLine('help', WATCH_SETTINGS_COPY.keepUnlocked, { 'data-watch-keep-unlocked': true }),
  );
}
