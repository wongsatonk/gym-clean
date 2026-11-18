// M14 task 21 (SPEC M14 Goal 7): the AirPods why page, shown before the iOS motion prompt. It
// uses the M13 permission page's look (src/ui/onboarding/permissionPage.ts: `.ob-perm` icon,
// title, why text, note; "Not now" + the primary button side by side) without its data, because
// motion is not a first-launch permission (SPEC M14: "neither is in the first-launch flow").
//
// Pure render: nothing here asks iOS. "Continue" calls `onContinue`; the caller asks
// (`HeadMotion.requestAccess()`), stores the answer and re-renders. "Not now" / Back call
// `onNotNow` and nothing is asked. While `busy` (the prompt is up) Continue is disabled.
//
// The why text is the iPhone `NSMotionUsageDescription` word for word (tested against
// ios/App/App/Info.plist), so the page and the iOS prompt say the same thing.
//
// e2e hooks: `[data-airpods-why]`, `[data-ob="title"|"why"|"note"]`, `[data-airpods-why-continue]`
// (also `data-ob="primary"`), `[data-airpods-why-not-now]` (also `data-ob="not-now"`).
import { APP_NAME } from '../../core/brand';
import { h } from '../dom';
import { icon } from '../icons';
import '../onboarding/onboarding.css';
import './wristEars.css';

export const AIRPODS_WHY_TITLE = 'Use your AirPods?';
/** SPEC M14 Goal 7 and the iPhone NSMotionUsageDescription. */
export const AIRPODS_WHY =
  "Uses your AirPods' head movement to remind you to keep your head still and to count some reps. Stays on this phone.";
export const AIRPODS_WHY_NOTE = `Next, iPhone asks if ${APP_NAME} may use Motion & Fitness. You can change it later in iPhone Settings.`;
export const AIRPODS_WHY_CONTINUE = 'Continue';
export const AIRPODS_WHY_ASKING = 'Asking…';
export const AIRPODS_WHY_NOT_NOW = 'Not now';

export type AirPodsWhyProps = {
  /** The iOS prompt is up: Continue is disabled and says so. */
  busy?: boolean | undefined;
  /** id for the title (the page's aria-labelledby). */
  titleId?: string | undefined;
};

export type AirPodsWhyActions = {
  onContinue: () => void;
  onNotNow: () => void;
};

export function airpodsWhyCopy(): string[] {
  return [
    AIRPODS_WHY_TITLE,
    AIRPODS_WHY,
    AIRPODS_WHY_NOTE,
    AIRPODS_WHY_CONTINUE,
    AIRPODS_WHY_ASKING,
    AIRPODS_WHY_NOT_NOW,
  ];
}

/** The why page body + its two buttons, as one section. */
export function airpodsWhyPage(props: AirPodsWhyProps, actions: AirPodsWhyActions): HTMLElement {
  const titleId = props.titleId ?? 'airpods-why-title';
  const busy = props.busy === true;
  return h(
    'section',
    { class: 'we-why', 'data-airpods-why': true, 'aria-labelledby': titleId },
    h(
      'div',
      { class: 'ob-perm' },
      h('div', { class: 'ob-icon' }, icon('speaker', 'lg')),
      h('h2', { class: 'ob-title', id: titleId, 'data-ob': 'title' }, AIRPODS_WHY_TITLE),
      h('p', { class: 'ob-text', 'data-ob': 'why' }, AIRPODS_WHY),
      h('p', { class: 'ob-note', 'data-ob': 'note' }, AIRPODS_WHY_NOTE),
    ),
    h(
      'div',
      { class: 'ob-nav ob-nav-ask' },
      h(
        'div',
        { class: 'ob-nav-row' },
        h(
          'button',
          {
            type: 'button',
            class: 'ob-not-now',
            'data-ob': 'not-now',
            'data-airpods-why-not-now': true,
            onclick: () => actions.onNotNow(),
          },
          AIRPODS_WHY_NOT_NOW,
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'ob-primary cta-btn',
            'data-ob': 'primary',
            'data-airpods-why-continue': true,
            disabled: busy || undefined,
            'aria-busy': busy ? 'true' : undefined,
            onclick: () => actions.onContinue(),
          },
          busy ? AIRPODS_WHY_ASKING : AIRPODS_WHY_CONTINUE,
        ),
      ),
    ),
  );
}
