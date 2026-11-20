// M4e Settings screen (Pro mood, docs/design/m4e-mix/settings.png). Pure render: values and
// callbacks in, element out. No DB access and no speech: app.ts saves each change, and passes
// in the parts that own their own state (coach voice, speaker check, audio test, developer log)
// as ready-made elements.
//
// Colour roles (mix README): selected/on is a white fill with dark text (switch tracks, the
// chosen accent, the chosen unit); other actions are neutral surface-2; nothing here is orange
// except the active tab marker.
//
// e2e hooks kept from the old inline Settings: `main.screen.settings`, `role="switch"` buttons
// with `data-setting` = spoken-count / coach-tips / hands-free and aria-checked, a "Camera test"
// button, the unit buttons named exactly "kg" / "lb" with aria-pressed, and the slots
// ([data-coach-voice], [data-voice-test], [data-audio-test], [data-devlog=panel]) in the same
// order. Changed: the "‹ Back" button is gone; the Today tab (`[data-tab="today"]`) leaves.
//
// M12 slice 1b task 26: "Your goal" (the intake answers in one line + re-run, the standing
// go-easy list with Remove; each removal is a proposal the caller shows, nothing is removed
// here) and "Progress photos" (a switch, off by default, + Open while on). Hooks:
// `[data-section="goal"]`, `[data-goal-summary]`, `[data-intake-open]`, `[data-easy-on=<area>]`,
// `[data-easy-remove=<area>]`, `[data-section="progress-photos"]`,
// `[data-setting="progress-photos"]`, `[data-progress-photos-open]`.
//
// M12 slice 2 task 18: rows to Settings → Coach (`[data-coach-settings-open]`, section "coach")
// and Settings → Reminders (`[data-reminders-open]`, section "reminders"), and, under Developer
// log, "Coach eval" (`[data-brain-eval-open]`; main passes it in the iPhone app only).
//
// M13 task 16: `owner` (owner mode, default on = everything as before M13). Off hides the
// To-dos row (What's new stays, in its own "What's new" section), the Developer log section
// and Coach eval; About becomes one row (`[data-about-open]`) opening the About screen. On keeps
// today's About lines and adds the same row when `onAbout` is set (the owner-tools switch lives
// on the About screen, so it must stay reachable while owner mode is on).
//
// M14 task 21: rows to Settings → Apple Watch (`[data-watch-open]`, section "watch") and
// Settings → AirPods (`[data-airpods-open]`, section "airpods"), after Health, each only with its
// callback (app.ts passes them in the iPhone app; the PWA's sub-screens show one line).
// Merged with M13d: both rows use settingsRowButton + notesMore like their neighbours.
//
// M13c task 14: Search next to the title (`[data-search-open]`, ../searchButton.ts) when
// `onSearch` is set, and every section is a jump target: `id="settings-<key>"` (settingsSectionId)
// + tabindex=-1. The search items for these sections are in ./settingsIndex.ts.
//
// M13d task 12: "Weight unit" became **Units** (section key still `unit`): Weight (kg / lb, the
// same `data-unit` buttons in the group "Weight unit") and, when `onLengthUnit` is set, Height and
// body (cm / ft·in, `data-length-unit`, group "Height and body unit"). Stored values never change.
//
// M13d task 19 ("some screens have too much text"): a section's one-line note (one sentence,
// ≤ 10 words) stays shown; multi-sentence or long notes sit behind one shared "More" disclosure
// per section (`[data-more="set-<key>"]`, ../moreDisclosure.ts).
// Shown as before: the privacy line (Progress photos), state lines (goal summary / own words,
// "Nothing on the list", "Not set yet") and About's name / version / credit.
//
// M13d task 21: **Display** (section key `display`, right under Your goal, shown when
// `onTextSize` is set): Text size Standard / Large / Larger (../textSizePicker.ts, group
// "Text size", `data-text-size-option`), one short note.
//
// M13d task 40d (Goal 7): every action row (Set your goal, Camera test, My gym, Health, Coach,
// Self-check, Reminders, Plan changes, To-dos, What's new, Open progress photos, Coach eval,
// About, Show the welcome again) is a round icon button with its word beside it
// (`settingsRowButton`, class `set-row`); the whole row stays the tap area. Words, hooks and
// accessible names are unchanged; Camera test also gets `data-camera-test-open`. Go-easy Remove
// is a quiet round button (same aria-label). Switches, the kg / lb and cm / ft·in choices, Text
// size, Accent and Background stay as they are.
import type {
  Accent,
  BackgroundStyle,
  BodyArea,
  Intake,
  LengthUnit,
  TextSize,
} from '../../core/types';
import { lengthUnitFor, type Unit } from '../../core/units';
import { APP_NAME } from '../../core/brand';
import { CREDIT, versionLabel } from '../../core/version';
import { ONBOARDING_BUTTONS, UNITS_PAGE } from '../../data/onboarding';
import { accentPicker } from '../accentPicker';
import { backgroundPicker } from '../backgroundPicker';
import { h } from '../dom';
import { iconButton } from '../iconButton';
import { icon, type IconName } from '../icons';
import { moreDisclosure } from '../moreDisclosure';
import { AREA_LABEL, BODY_AREAS, intakeSummary } from '../intake/intake';
import { PHOTOS_PRIVACY } from '../photos/progressPhotos';
import { pageHead, type OnSearch } from '../searchButton';
import { tabBar, type TabId } from '../tabBar';
import { moodClass } from '../tokens';
import { textSizePicker } from '../textSizePicker';
import './settingsUnits.css';
import '../settingsButtons.css';

export type SettingsProps = {
  accent: Accent;
  /** M13c: settings 'background' (Moving glow / Plain). Missing → Moving glow. */
  background?: BackgroundStyle | undefined;
  spokenCount: boolean;
  coachTips: boolean;
  handsFree: boolean;
  unit: Unit;
  /**
   * M13d: the 'lengthUnit' row (height in ft·in, tape in inches when 'in'). Missing → follows the
   * weight unit (the no-row behaviour of 1.16).
   */
  lengthUnit?: LengthUnit | undefined;
  /** M13d task 21: settings 'textSize' (Display → Text size). Missing → Standard. */
  textSize?: TextSize | undefined;
  /** `createCoachVoiceSettings(...).el`. */
  coachVoice: HTMLElement;
  /** The speaker check (`voiceTest()` in app.ts, the `.voice-test` block). */
  speakerCheck: HTMLElement;
  /** `audioTestPanel()`. */
  audioTest: HTMLElement;
  /** `createDevLogPanel(...).el`. */
  devLog: HTMLElement;
  /** M7: `nutritionSettings(...)` (src/ui/fuel). Omitted → no Nutrition section. */
  nutrition?: HTMLElement | null | undefined;
  /** M7b: `createFoodPhotosSettings(...).el` (./foodPhotos). Omitted → no Food photos section. */
  foodPhotos?: HTMLElement | null | undefined;
  /** M9 B2: `backupPanel(...)`. Omitted → no Backup section. */
  backup?: HTMLElement | null | undefined;
  /** M12 slice 1c: the About version line. Default `versionLabel()`. */
  version?: string | undefined;
  /** M12 slice 1b: the stored intake answers (settings 'intake'), null when never answered. */
  intake?: Intake | null | undefined;
  /** M12 slice 1b: the standing go-easy list (`TrainerState.easyOn`). */
  easyOn?: readonly BodyArea[] | undefined;
  /** M12 slice 1b: is the Progress photos switch on? Default off. */
  progressPhotos?: boolean | undefined;
  /**
   * M13: owner mode. Off → no To-dos row, no Developer log section, no Coach eval, and About is
   * one row to the About screen. Default true (as before M13) until app.ts passes it.
   */
  owner?: boolean | undefined;
};

export type SettingsActions = {
  /** A different accent was picked: save it (setAccent) and apply it (applyAccent). */
  onAccent: (accent: Accent) => void;
  /**
   * M13c: the other background was picked: save it (settings 'background') and apply it
   * (applyBackground). Omitted → no Background row.
   */
  onBackground?: ((style: BackgroundStyle) => void) | undefined;
  onSpokenCount: (on: boolean) => void;
  onCoachTips: (on: boolean) => void;
  onHandsFree: (on: boolean) => void;
  /** A different unit was picked. */
  onUnit: (unit: Unit) => void;
  /**
   * M13d: a different height-and-body unit was picked (save 'lengthUnit'). Omitted → Units shows
   * only the Weight choice.
   */
  onLengthUnit?: ((unit: LengthUnit) => void) | undefined;
  /**
   * M13d task 21: a different text size was picked: save it (setTextSize) and apply it
   * (applyTextSize, ../textSizePicker). Omitted → no Display section.
   */
  onTextSize?: ((size: TextSize) => void) | undefined;
  onCameraTest: () => void;
  onTab: (tab: TabId) => void;
  /** M10: opens Settings → Plan changes. Omitted → no Plan section. */
  onPlanChanges?: (() => void) | undefined;
  /** M10e: opens Settings → My gym. Omitted → no Gym section. */
  onMyGym?: (() => void) | undefined;
  /** M11: opens Settings → Health. Omitted → no Health section. */
  onHealth?: (() => void) | undefined;
  /** M14: opens Settings → Apple Watch (route 'settings/watch'). Omitted → no Apple Watch section. */
  onWatch?: (() => void) | undefined;
  /** M14: opens Settings → AirPods (route 'settings/airpods'). Omitted → no AirPods section. */
  onAirPods?: (() => void) | undefined;
  /** M12 slice 1c: opens the To-do list. With onWhatsNew: the To-dos section. */
  onTodos?: (() => void) | undefined;
  /** M12 slice 1c: replays this release's What's New tour. */
  onWhatsNew?: (() => void) | undefined;
  /** M12 slice 1b: opens the intake again (route 'settings/goal'). Omitted → no goal section. */
  onIntake?: (() => void) | undefined;
  /**
   * M12 slice 1b: Remove on one go-easy area. The caller offers it as a proposal (Apply / Undo);
   * the row stays until the list in props changes. Omitted → the list has no Remove buttons.
   */
  onEasyOnRemove?: ((area: BodyArea) => void) | undefined;
  /** M12 slice 1b: the Progress photos switch. Omitted → no Progress photos section. */
  onProgressPhotos?: ((on: boolean) => void) | undefined;
  /** M12 slice 1b: opens Settings → Progress photos (shown only while the switch is on). */
  onProgressPhotosOpen?: (() => void) | undefined;
  /** M12 slice 2: opens Settings → Coach (route 'settings/coach'). Omitted → no Coach section. */
  onCoachSettings?: (() => void) | undefined;
  /** M12 slice 2: opens Settings → Reminders. Omitted → no Reminders section. */
  onReminders?: (() => void) | undefined;
  /** M12 slice 2: the developer Coach eval (iPhone app only). Omitted → no row. */
  onBrainEval?: (() => void) | undefined;
  /** M13: opens Settings → About (route 'settings/about'). Omitted → no About row. */
  onAbout?: (() => void) | undefined;
  /** M13: "Show the welcome again" (route 'welcome'). Omitted → no row. Shown owner on or off. */
  onRerunWelcome?: (() => void) | undefined;
  /** 1.15.0: Self-check (is the app ready for the gym?). Omitted → no row. Shown owner on or off. */
  onSelfCheck?: (() => void) | undefined;
  /** M13c: Search next to the title (opens the Library, field focused). Omitted → no button. */
  onSearch?: OnSearch | undefined;
};

/**
 * M13c: the element id of a Settings section (`data-section` key → `settings-<key>`). Each
 * section also has tabindex=-1, so app.ts can scroll to it and focus it after a search hit.
 */
export function settingsSectionId(key: string): string {
  return `settings-${key}`;
}

export const GOAL_NOT_SET = 'Not set yet.';
export const GOAL_SET_LABEL = 'Set your goal';
export const GOAL_RERUN_LABEL = 'Change your goal & answers';
export const EASY_ON_HEAD = 'Go easy on';
export const EASY_ON_EMPTY = 'Nothing on the list.';
export const EASY_ON_NOTE =
  'The coach keeps the load light on these. Remove shows the change first; you choose Apply.';

/** The unit help line under the kg / lb choice. */
export function unitNote(unit: Unit): string {
  return unit === 'kg'
    ? 'Weights step by 2.5 kg.'
    : 'Weights step by 5 lb. Saved weights are converted, nothing is lost if you switch back.';
}

/** M13d: the help line under the cm / ft·in choice. */
export function lengthNote(unit: LengthUnit): string {
  return unit === 'in' ? 'Height in feet and inches, tape in inches.' : 'Height and tape in cm.';
}

/** M13d: the group names of the two Units choices (as on the first-run Units page). */
export const WEIGHT_UNIT_GROUP = 'Weight unit';
export const LENGTH_UNIT_GROUP = 'Height and body unit';

/** A one-line note stays shown; longer ones fold behind More (M13d review). */
export const SHORT_NOTE_WORDS = 10;

/** True for a one-sentence note of at most SHORT_NOTE_WORDS words ("2.5 kg." is one). Pure. */
export function isShortNote(note: string): boolean {
  const t = note.trim();
  const sentences = t.split(/[.!?](?:\s+|$)/).filter((x) => x.trim() !== '');
  return sentences.length <= 1 && t.split(/\s+/).filter(Boolean).length <= SHORT_NOTE_WORDS;
}

/**
 * A section's explanatory note(s) (M13d task 19 + review): one-line notes stay shown
 * (`.set-note[data-set-note=<key>]`); multi-sentence or long ones sit behind one "More"
 * (`[data-more="set-<key>"]`). Both kinds: a `display: contents` wrapper, so the section's gap holds.
 */
function notesMore(key: string, about: string, ...notes: (string | null)[]): HTMLElement | null {
  const all = notes.filter((n): n is string => Boolean(n));
  const note = (n: string, attrs: Record<string, string | boolean> = {}) =>
    h('p', { class: 'muted set-note', ...attrs }, n);
  const shown = all.filter(isShortNote).map((n) => note(n, { 'data-set-note': key }));
  const folded = all.filter((n) => !isShortNote(n));
  const more = folded.length
    ? moreDisclosure(
        folded.map((n) => note(n)),
        { about, hook: `set-${key}` },
      ).el
    : null;
  const parts = [...shown, more].filter((p): p is HTMLElement => p !== null);
  if (parts.length <= 1) return parts[0] ?? null;
  return h('div', { class: 'set-notes' }, ...parts);
}

/** A section heading: icon + words (the icon is decorative). */
function sectionTitle(name: IconName, text: string, id: string): HTMLElement {
  return h('h2', { class: 'set-head', id }, icon(name, 'md'), h('span', {}, text));
}

/**
 * A settings row that toggles: the label, the state as a word (On/Off) and a drawn track.
 * The word and track are aria-hidden: role="switch" + aria-checked carry the state, and the
 * accessible name stays the label alone.
 */
export function switchRow(
  setting: string,
  label: string,
  on: boolean,
  onToggle: (next: boolean) => void,
): HTMLElement {
  return h(
    'button',
    {
      type: 'button',
      class: on ? 'switch-btn on' : 'switch-btn',
      role: 'switch',
      'aria-checked': on ? 'true' : 'false',
      'data-setting': setting,
      onclick: () => onToggle(!on),
    },
    h('span', { class: 'switch-label' }, label),
    h('span', { class: 'switch-state', 'aria-hidden': 'true' }, on ? 'On' : 'Off'),
  );
}

/**
 * M13d task 40d: a Settings action (opens a sub-screen or runs something) as a round icon button
 * with its word beside it; the whole row stays the tap area (it replaced a full-width bar).
 * `hook` is the e2e / app data attribute (e.g. `data-my-gym-open`); the word is the accessible
 * name, as before.
 */
export function settingsRowButton(
  iconName: IconName,
  label: string,
  hook: string | null,
  onTap: () => void,
): HTMLButtonElement {
  return iconButton({
    icon: iconName,
    label,
    labelAt: 'beside',
    wideHit: true,
    class: 'set-ib-pill set-row',
    hooks: hook ? { [hook]: true } : {},
    onClick: () => onTap(),
  });
}

/**
 * M12 slice 1c: "To-dos" + "What's new" rows (each only when its callback is set). M13: owner
 * mode off → no To-dos row; What's new alone is its own "What's new" section.
 */
function todosSection(
  owner: boolean,
  actions: SettingsActions,
  section: (
    key: string,
    iconName: IconName,
    title: string,
    ...c: (HTMLElement | null)[]
  ) => HTMLElement,
): HTMLElement | null {
  const onTodos = owner ? actions.onTodos : undefined;
  if (!onTodos && !actions.onWhatsNew) return null;
  const row = (iconName: IconName, hook: string, label: string, onTap: (() => void) | undefined) =>
    onTap ? settingsRowButton(iconName, label, hook, onTap) : null;
  if (!owner)
    return section(
      'whats-new',
      'list',
      "What's new",
      row('spark', 'data-whats-new-open', "What's new", actions.onWhatsNew),
      notesMore('whats-new', "What's new", 'What changed in this version.'),
    );
  return section(
    'todos',
    'list',
    'To-dos',
    row('list', 'data-todos-open', 'To-dos', onTodos),
    row('spark', 'data-whats-new-open', "What's new", actions.onWhatsNew),
    notesMore('todos', 'To-dos', 'Things to try and answer, and what changed in this version.'),
  );
}

/** M12 slice 1b: "Your goal": the answers in one line, re-run, and the go-easy list. */
function goalSection(
  props: SettingsProps,
  actions: SettingsActions,
  section: (
    key: string,
    iconName: IconName,
    title: string,
    ...c: (HTMLElement | null)[]
  ) => HTMLElement,
): HTMLElement | null {
  if (!actions.onIntake) return null;
  const intake = props.intake ?? null;
  const areas = BODY_AREAS.filter((a) => (props.easyOn ?? []).includes(a));
  const onRemove = actions.onEasyOnRemove;
  return section(
    'goal',
    'flag',
    'Your goal',
    h(
      'p',
      { class: intake ? 'set-goal-summary' : 'muted set-note', 'data-goal-summary': true },
      intake ? intakeSummary(intake) : GOAL_NOT_SET,
    ),
    intake?.goalText
      ? h('p', { class: 'set-note', 'data-goal-words': true }, intake.goalText)
      : null,
    settingsRowButton('flag', intake ? GOAL_RERUN_LABEL : GOAL_SET_LABEL, 'data-intake-open', () =>
      actions.onIntake?.(),
    ),
    h('h3', { class: 'set-easy-head', id: 'set-easy-h' }, EASY_ON_HEAD),
    areas.length
      ? h(
          'ul',
          { class: 'set-easy-list', 'aria-labelledby': 'set-easy-h' },
          ...areas.map((a) =>
            h(
              'li',
              { class: 'set-easy-row', 'data-easy-on': a },
              h('span', { class: 'set-easy-name' }, AREA_LABEL[a]),
              onRemove
                ? iconButton({
                    icon: 'close',
                    label: 'Remove',
                    variant: 'quiet',
                    labelAt: 'beside',
                    ariaLabel: `Remove ${AREA_LABEL[a]} from the go-easy list`,
                    class: 'set-easy-remove',
                    hooks: { 'data-easy-remove': a },
                    onClick: () => onRemove(a),
                  })
                : null,
            ),
          ),
        )
      : h('p', { class: 'muted set-note', 'data-easy-empty': true }, EASY_ON_EMPTY),
    areas.length ? notesMore('goal', EASY_ON_HEAD, EASY_ON_NOTE) : null,
  );
}

/** M12 slice 1b: the Progress photos switch (off by default), Open while on, the privacy line. */
function progressPhotosSection(
  props: SettingsProps,
  actions: SettingsActions,
  section: (
    key: string,
    iconName: IconName,
    title: string,
    ...c: (HTMLElement | null)[]
  ) => HTMLElement,
): HTMLElement | null {
  const onToggle = actions.onProgressPhotos;
  if (!onToggle) return null;
  const on = props.progressPhotos === true;
  return section(
    'progress-photos',
    'camera',
    'Progress photos',
    switchRow('progress-photos', 'Progress photos', on, onToggle),
    on && actions.onProgressPhotosOpen
      ? settingsRowButton('camera', 'Open progress photos', 'data-progress-photos-open', () =>
          actions.onProgressPhotosOpen?.(),
        )
      : null,
    h(
      'p',
      { class: 'muted set-note', 'data-progress-photos-privacy': true },
      icon('lock', 'sm'),
      ` ${PHOTOS_PRIVACY}`,
    ),
  );
}

/** The row that opens the About screen (M13). */
function aboutRow(onAbout: () => void): HTMLElement {
  return settingsRowButton('info', `About ${APP_NAME}`, 'data-about-open', onAbout);
}

/** The row that shows the first-launch welcome again (M13). */
function rerunWelcomeRow(onRerun: () => void): HTMLElement {
  return settingsRowButton('refresh', ONBOARDING_BUTTONS.rerun, 'data-welcome-rerun', onRerun);
}

/**
 * About, always the last section. Owner on: today's name / version / credit lines (M12 slice
 * 1c), plus the About row when `onAbout` is set. Owner off: the About row only (the version, the
 * privacy promise and the credit are on the About screen). "Show the welcome again" follows the
 * About row either way when `onRerunWelcome` is set.
 */
function aboutSection(
  props: SettingsProps,
  actions: SettingsActions,
  owner: boolean,
  section: (
    key: string,
    iconName: IconName,
    title: string,
    ...c: (HTMLElement | null)[]
  ) => HTMLElement,
): HTMLElement | null {
  const open = actions.onAbout ? aboutRow(actions.onAbout) : null;
  const rerun = actions.onRerunWelcome ? rerunWelcomeRow(actions.onRerunWelcome) : null;
  if (!owner) return open || rerun ? section('about', 'logo', 'About', open, rerun) : null;
  // Plain text, no links, nothing sent.
  return section(
    'about',
    'logo',
    'About',
    h('p', { class: 'about-name', 'data-about': 'name' }, APP_NAME),
    h('p', { class: 'set-note', 'data-about': 'version' }, props.version ?? versionLabel()),
    h('p', { class: 'muted set-note', 'data-about': 'credit' }, CREDIT),
    open,
    rerun,
  );
}

export function settingsScreen(props: SettingsProps, actions: SettingsActions): HTMLElement {
  const owner = props.owner ?? true;
  const lengthUnit = props.lengthUnit ?? lengthUnitFor(props.unit);
  const lengthBtn = (u: LengthUnit) => {
    const on = lengthUnit === u;
    return h(
      'button',
      {
        type: 'button',
        class: on ? 'seg-btn active' : 'seg-btn',
        'aria-pressed': on ? 'true' : 'false',
        'data-length-unit': u,
        onclick: () => {
          if (!on) actions.onLengthUnit?.(u);
        },
      },
      on ? icon('check', 'sm') : null,
      h('span', {}, UNITS_PAGE.length.options[u]),
    );
  };
  // The visible words above each choice are hidden from screen readers: the group name says it.
  const unitsLabel = (text: string) =>
    h('p', { class: 'set-units-label', 'aria-hidden': 'true' }, text);
  const unitBtn = (u: Unit) => {
    const on = props.unit === u;
    return h(
      'button',
      {
        type: 'button',
        class: on ? 'seg-btn active' : 'seg-btn',
        'aria-pressed': on ? 'true' : 'false',
        'data-unit': u,
        onclick: () => {
          if (!on) actions.onUnit(u);
        },
      },
      on ? icon('check', 'sm') : null,
      h('span', {}, u),
    );
  };

  const section = (
    key: string,
    iconName: IconName,
    title: string,
    ...children: (HTMLElement | null)[]
  ) =>
    h(
      'section',
      {
        class: 'set-section',
        'data-section': key,
        id: settingsSectionId(key),
        tabindex: -1,
        'aria-labelledby': `set-${key}`,
      },
      sectionTitle(iconName, title, `set-${key}`),
      ...children,
    );

  return h(
    'main',
    { class: `screen settings has-tabbar ${moodClass('pro')}`, 'data-screen': 'settings' },
    pageHead('Settings', actions.onSearch),
    goalSection(props, actions, section),
    actions.onTextSize
      ? section(
          'display',
          'text',
          'Display',
          textSizePicker(props.textSize ?? 'standard', actions.onTextSize),
        )
      : null,
    section(
      'accent',
      'palette',
      'Accent colour',
      accentPicker(props.accent, actions.onAccent),
      actions.onBackground
        ? backgroundPicker(props.background ?? 'glow', actions.onBackground)
        : null,
    ),
    section(
      'voice',
      'speaker',
      'Voice',
      switchRow('spoken-count', 'Count reps out loud', props.spokenCount, actions.onSpokenCount),
      switchRow('coach-tips', 'Coach tips after a set', props.coachTips, actions.onCoachTips),
      props.coachVoice,
      props.speakerCheck,
      props.audioTest,
    ),
    section(
      'camera',
      'camera',
      'Camera',
      switchRow('hands-free', 'Hands-free sets', props.handsFree, actions.onHandsFree),
      settingsRowButton('camera', 'Camera test', 'data-camera-test-open', () =>
        actions.onCameraTest(),
      ),
    ),
    section(
      'unit',
      'ruler',
      'Units',
      h(
        'div',
        { class: 'set-units', 'data-units-choice': 'weight' },
        unitsLabel(UNITS_PAGE.weight.label),
        h(
          'div',
          { class: 'segmented', role: 'group', 'aria-label': WEIGHT_UNIT_GROUP },
          unitBtn('kg'),
          unitBtn('lb'),
        ),
      ),
      actions.onLengthUnit
        ? h(
            'div',
            { class: 'set-units', 'data-units-choice': 'length' },
            unitsLabel(UNITS_PAGE.length.label),
            h(
              'div',
              { class: 'segmented', role: 'group', 'aria-label': LENGTH_UNIT_GROUP },
              lengthBtn('cm'),
              lengthBtn('in'),
            ),
          )
        : null,
      notesMore(
        'unit',
        'Units',
        unitNote(props.unit),
        actions.onLengthUnit ? lengthNote(lengthUnit) : null,
      ),
    ),
    props.nutrition ? section('nutrition', 'flame', 'Nutrition', props.nutrition) : null,
    props.foodPhotos ? section('food-photos', 'bowl', 'Food photos', props.foodPhotos) : null,
    actions.onMyGym
      ? section(
          'gym',
          'dumbbell',
          'Gym',
          settingsRowButton('dumbbell', 'My gym', 'data-my-gym-open', () => actions.onMyGym?.()),
          notesMore('gym', 'Gym', 'The kit your gym has. Swaps use only that.'),
        )
      : null,
    actions.onHealth
      ? section(
          'health',
          'trend',
          'Health',
          settingsRowButton('trend', 'Health', 'data-health-open', () => actions.onHealth?.()),
          notesMore('health', 'Health', 'What the coach reads from Apple Health.'),
        )
      : null,
    actions.onWatch
      ? section(
          'watch',
          'timer',
          'Apple Watch',
          settingsRowButton('timer', 'Apple Watch', 'data-watch-open', () => actions.onWatch?.()),
          notesMore('watch', 'Apple Watch', 'Remote, heart rate and Save to Apple Health.'),
        )
      : null,
    actions.onAirPods
      ? section(
          'airpods',
          'speaker',
          'AirPods',
          settingsRowButton('speaker', 'AirPods', 'data-airpods-open', () => actions.onAirPods?.()),
          notesMore('airpods', 'AirPods', 'Head movement hints and counted reps.'),
        )
      : null,
    actions.onCoachSettings
      ? section(
          'coach',
          'chat',
          'Coach',
          settingsRowButton('chat', 'Coach', 'data-coach-settings-open', () =>
            actions.onCoachSettings?.(),
          ),
          notesMore('coach', 'Coach', 'Who answers, and when replies are spoken.'),
        )
      : null,
    actions.onSelfCheck
      ? section(
          'selfcheck',
          'check',
          'Self-check',
          settingsRowButton('check', 'Self-check', 'data-selfcheck-open', () =>
            actions.onSelfCheck?.(),
          ),
          notesMore('selfcheck', 'Self-check', 'Is the app ready for the gym?'),
        )
      : null,
    actions.onReminders
      ? section(
          'reminders',
          'clock',
          'Reminders',
          settingsRowButton('clock', 'Reminders', 'data-reminders-open', () =>
            actions.onReminders?.(),
          ),
          notesMore('reminders', 'Reminders', 'Off until you turn them on.'),
        )
      : null,
    actions.onPlanChanges
      ? section(
          'plan',
          'calendar',
          'Plan',
          settingsRowButton('calendar', 'Plan changes', 'data-plan-changes-open', () =>
            actions.onPlanChanges?.(),
          ),
        )
      : null,
    todosSection(owner, actions, section),
    progressPhotosSection(props, actions, section),
    props.backup ? section('backup', 'lock', 'Backup', props.backup) : null,
    owner
      ? section(
          'devlog',
          'bars',
          'Developer log',
          props.devLog,
          actions.onBrainEval
            ? settingsRowButton('bars', 'Coach eval', 'data-brain-eval-open', () =>
                actions.onBrainEval?.(),
              )
            : null,
        )
      : null,
    aboutSection(props, actions, owner, section),
    tabBar('settings', actions.onTab),
  );
}
