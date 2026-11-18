/**
 * M14 watch copy (SPEC M14 Goals 4, Privacy; Decision "M14 task 1 findings"). One source for the
 * Rest screen line, Settings → Apple Watch explainers and the Health access lines. Coaching words
 * only: no zones, no age-based maximum, no safe/unsafe, never a number spoken. Every string says
 * "you" (the app has a second user) and passes `checkCopy` + the M11 banned list (tested), which
 * is why the "Recovery hint" switch reads "Ready hint" here ("recover*" is on the M11 list).
 *
 * Save to Apple Health: with it off there is no workout record, but the heart rate and calories
 * the watch measures during the session stay in Health (`discardWorkout` keeps samples already
 * added), so no string may say or imply that nothing reaches Health (tested).
 */
import { APP_NAME } from '../brand';

/** Shown on the watch and the Rest screen when heart rate has come back down; "Say it" speaks it. */
export const RECOVERY_LINE = 'Heart rate back down. Ready when you are.';

/** The word next to the heart glyph on the Rest screen's heart-rate line. */
export const HR_LINE_LABEL = 'Heart rate';

/** The PWA's one line in Settings → Apple Watch / AirPods. */
export const IPHONE_ONLY_LINE = 'Apple Watch and AirPods work in the iPhone app.';

type Switch = Readonly<{ label: string; help: string }>;

/** Settings → Apple Watch: the switches (defaults in src/data/watchSettings.ts) and the setup line. */
export const WATCH_SETTINGS_COPY: Readonly<{
  hrInApp: Switch;
  recoveryHint: Switch;
  sayRecovery: Switch;
  keepUnlocked: string;
}> = Object.freeze({
  hrInApp: Object.freeze({
    label: 'Heart rate in the app',
    help: 'Shows your heart rate on the Rest screen and keeps a short summary with each set.',
  }),
  recoveryHint: Object.freeze({
    label: 'Ready hint',
    help: `During rest, shows "${RECOVERY_LINE}" once your heart rate has come back down.`,
  }),
  sayRecovery: Object.freeze({
    label: 'Say it',
    help: 'Says that line out loud too.',
  }),
  keepUnlocked:
    'Keep your iPhone unlocked with the screen on, in a pocket or face down. Your watch follows it within about a second.',
});

/** The Save to Apple Health switch (off by default). `on` is the explain step and its help. */
export const SAVE_TO_HEALTH_COPY: Readonly<{ label: string; on: string; eitherWay: string }> =
  Object.freeze({
    label: 'Save to Apple Health',
    on: 'Saves each gym session as a Strength Training workout in Apple Health.',
    eitherWay:
      'Either way, the heart rate and calories your watch measures during the session stay in Health, like your other Apple Watch readings.',
  });

/** Settings → Apple Watch, from `hello.healthAccess` (the watch's workout-write status). */
export const HEALTH_ACCESS_COPY: Readonly<Record<'notAsked' | 'granted' | 'denied', string>> =
  Object.freeze({
    notAsked: 'Your watch asks for Health access the first time you start a workout with it.',
    granted: 'Health access is on, so your watch shows your heart rate during a workout.',
    denied: `Health access is off, so heart rate is off. Your watch still works as a remote. To allow it, open the Health app on your iPhone, tap your picture, then Apps, then ${APP_NAME}.`,
  });

/** Every user-facing string above, for the copy scans. */
export function watchCopyStrings(): string[] {
  const s = WATCH_SETTINGS_COPY;
  return [
    RECOVERY_LINE,
    HR_LINE_LABEL,
    IPHONE_ONLY_LINE,
    s.hrInApp.label,
    s.hrInApp.help,
    s.recoveryHint.label,
    s.recoveryHint.help,
    s.sayRecovery.label,
    s.sayRecovery.help,
    s.keepUnlocked,
    ...Object.values(SAVE_TO_HEALTH_COPY),
    ...Object.values(HEALTH_ACCESS_COPY),
  ];
}
