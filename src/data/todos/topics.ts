/**
 * M12 slice 1c: the to-do topics (SPEC M12 "Initial topics", release 1.12.0). Data only: a future
 * release adds topics here (with its `since`) and no new screen. Thresholds are step params read
 * by src/core/todo/detectors.ts; decision steps map an option to a setting
 * (`{ key, path, values }`, written by src/data/todos/store.ts `applyDecision`; `path: ''` = the
 * whole settings value). Every string passes `checkCopy` (topics.test.ts).
 *
 * Hands-free (topic 5): its auto step reads the developer log, where every hands-free auto start
 * or stop is an `autoSet` event (src/ui/cameraView.ts `logAuto`). The dev log is on by default; a
 * workout with it off can't tick the step, and he can still finish the topic with Skip.
 *
 * Release 1.13.0 (M12 slice 1b) adds "Trainer kit at the gym" and the VeSync topic's body fat /
 * lean mass auto step. `topicsForRelease` keeps a topic back until the app reaches its `since`.
 *
 * Release 1.14.0 (M12 slice 2) adds "Coach on your iPhone" (Checkpoint J): Apple's on-device
 * coach, the mic, reminders and the weekly check-in. Its last question collects trainer-kit
 * feedback too (slice 1b folds into Checkpoint J).
 *
 * Release 1.15.0 (M13) adds "Published look" (Checkpoint K: a fresh install on a second phone).
 * Like every to-do it shows only in owner mode (src/core/todo/progress.ts).
 *
 * Release 1.15.1 (M13b) adds "One-arm sets" (Checkpoint K2: a one-arm row session at the gym). It
 * folds in M13b-q1 (one-leg exercises too) and M13b-q2 (which side's count is the set's).
 *
 * Release 1.16.0 (M13c) adds "Library, abs and background" (Checkpoint K3: a normal week with the
 * moving glow, search, the badges + Practice, abs through a focus, the coach's plan line, the
 * Claude card and food photos from the library). Ask steps only (no new detector); it folds in the
 * Moving glow vs Plain battery comparison and M13c-q5 (do abs stay after a block). Steps have no
 * platform field, so the two photo-library steps say "In the iPhone app," and offer "Not yet".
 *
 * Release 1.16.3 (M13d) adds "Easier first run" (Checkpoint K4: back up, reinstall or a spare
 * install, the first run again, then a few days of normal use). Ask steps only: units first with
 * the region default (kg + cm on a Thai-region phone), what Health filled, Set up Fuel inside the
 * flow, reading, too much text, each swipe, the unit switch, the round buttons, and a Buddhist-era
 * year (2569) on a Thai-region phone. The Health step says "In the iPhone app,".
 *
 * Release 1.17.0 (M14) adds "Wrist and ears" (Checkpoint L: a few gym sessions with the Apple
 * Watch and AirPods). iPhone-only, ask steps only (no new detector), in the SPEC Checkpoint L
 * order. "Record head clips" points at the owner-only clip recorder (`settings/headclip`); the
 * whole to-do list is owner-only, so the step needs no flag of its own.
 *
 * Release 1.18.0 (M12 slice 3) adds "Claude coach" (Checkpoint N: a few days with Claude on, your
 * own Anthropic key). iPhone-only. Two auto steps (a key saved, read from the bridge's `hasKey`
 * boolean; 5 replies from Claude), then how it talked, wrong changes, the daily cost and anything
 * sent you didn't expect. The key is pasted in Settings > Coach > Claude coach, never here. The
 * "Claude coach and your key" decision now points at that screen.
 */
import { RULES } from '../../core/exercises';
import { TRAINER_KIT_DEFAULTS } from '../../core/trainerKit/defaults';
import { compareReleases } from '../../core/todo/whatsNew';
import type { TodoOption, TodoTopic } from '../../core/types';
import { exerciseName } from '../catalog';

/** M12-q4 defaults (confirmed by the trainer-kit decision step); they live in core since slice 1b. */
export { TRAINER_KIT_DEFAULTS };

const YES_MOSTLY_NO: TodoOption[] = [
  { id: 'yes', label: 'Yes' },
  { id: 'mostly', label: 'Mostly' },
  { id: 'no', label: 'No' },
];
const YES_NO: TodoOption[] = [
  { id: 'yes', label: 'Yes' },
  { id: 'no', label: 'No' },
];
const WRONG_COUNT: TodoOption[] = [
  { id: 'none', label: 'None' },
  { id: 'few', label: '1 to 2' },
  { id: 'many', label: '3 or more' },
];

/** The M4f learning exercises (from the rule data), for "which ones miscounted". */
const LEARNING_OPTIONS: TodoOption[] = [
  ...RULES.filter((r) => r.status === 'learning').map((r) => ({
    id: r.exerciseId,
    label: exerciseName(r.exerciseId),
  })),
  { id: 'none', label: 'None of them' },
];

const R = '1.12.0';
/** M12 slice 1b (trainer kit). */
const R113 = '1.13.0';
/** M12 slice 2 (Apple brain, mic, reminders, check-in). */
const R114 = '1.14.0';
/** M13 Published look (first launch, owner mode, About, Story share). */
const R115 = '1.15.0';
/** M13b one-arm sets (right, Next arm, left). */
const R1151 = '1.15.1';
/** M13c Library, abs and home polish (moving glow, search, badges, abs by choice). */
const R116 = '1.16.0';
/** M13d Easier first run (units, Health pre-fill, easier reading, swipes, round buttons). */
const R1163 = '1.16.3';
/** M14 Wrist and ears (Apple Watch remote + heart rate, AirPods head hints + counts). */
const R117 = '1.17.0';
/** M12 slice 3 Claude coach (opt-in, your own Anthropic key, iPhone app). */
const R118 = '1.18.0';

export const TODO_TOPICS: readonly TodoTopic[] = [
  {
    id: 'claude-coach',
    title: 'Claude coach',
    checkpoint: 'Checkpoint N',
    since: R118,
    platform: 'native',
    steps: [
      {
        id: 'key-saved',
        title: 'Save your Anthropic key in Settings',
        why: 'Paste it in Settings > Coach > Claude coach on this phone, never in a chat.',
        tryIt: 'settings/claude',
        kind: 'auto',
        detector: 'claudeKeySaved',
      },
      {
        id: 'claude-answers',
        title: 'Get 5 answers from Claude',
        why: 'Ask in your own words, like "How should this week go if I sleep badly?"',
        tryIt: 'coach',
        kind: 'auto',
        detector: 'claudeAnswers',
        params: { min: 5 },
      },
      {
        id: 'like-a-person',
        title: 'Did Claude talk like a person?',
        kind: 'ask',
        note: 'optional',
        options: YES_MOSTLY_NO,
      },
      {
        id: 'wrong-action',
        title: 'Did Claude offer a wrong change to your plan?',
        why: 'Write what you asked and what it offered in the note.',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'no', label: 'No' },
          { id: 'yes', label: 'Yes, see my note' },
        ],
      },
      {
        id: 'cost',
        title: 'How did the daily cost feel?',
        why: "Settings > Coach > Claude coach shows today's questions and about what they cost.",
        tryIt: 'settings/claude',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'fine', label: 'Fine' },
          { id: 'high', label: 'Too high' },
          { id: 'notLooked', label: "Didn't look" },
        ],
      },
      {
        id: 'unexpected',
        title: "Was anything sent to Claude that you didn't expect?",
        why: 'The "What is sent" card in Claude coach settings lists it all.',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'no', label: 'No' },
          { id: 'yes', label: 'Yes, see my note' },
        ],
      },
    ],
  },
  {
    id: 'wrist-ears',
    title: 'Wrist and ears',
    checkpoint: 'Checkpoint L',
    since: R117,
    platform: 'native',
    steps: [
      {
        id: 'phone-place',
        title: 'Where did the watch keep up with your phone?',
        why: 'Do one session with the phone in your pocket and one with it on the floor, unlocked, screen on.',
        tryIt: 'today',
        kind: 'ask',
        multi: true,
        note: 'optional',
        options: [
          { id: 'pocket', label: 'In my pocket' },
          { id: 'floor', label: 'On the floor' },
          { id: 'neither', label: 'Neither, see my note' },
          { id: 'notYet', label: 'Not tried yet' },
        ],
      },
      {
        id: 'watch-buttons',
        title: 'Did Set done, Start now, Pause and Next arm work from the watch?',
        tryIt: 'today',
        kind: 'ask',
        note: 'optional',
        options: YES_MOSTLY_NO,
      },
      {
        id: 'haptics',
        title: 'Did you feel the watch tap at 10 s left and when rest ends?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'both', label: 'Both' },
          { id: 'one', label: 'Only one, see my note' },
          { id: 'neither', label: 'Neither' },
        ],
      },
      {
        id: 'walk-away',
        title: 'When you walked away from the phone and came back, did the watch catch up?',
        why: 'Away from the phone, the watch shows Not connected and keeps the rest countdown.',
        kind: 'ask',
        note: 'optional',
        options: [...YES_MOSTLY_NO, { id: 'untried', label: "Didn't try it" }],
      },
      {
        id: 'queued-taps',
        title: 'Did taps made with the phone out of reach arrive once you were back?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'yes', label: 'Yes' },
          { id: 'some', label: 'Some, see my note' },
          { id: 'no', label: 'No' },
          { id: 'untried', label: "Didn't try it" },
        ],
      },
      {
        id: 'hr-rest',
        title: 'Did your heart rate show on the Rest screen?',
        tryIt: 'settings/watch',
        kind: 'ask',
        note: 'optional',
        options: YES_MOSTLY_NO,
      },
      {
        id: 'back-down',
        title: 'When did "Heart rate back down" come?',
        why: 'It shows once per rest, when your heart rate has come back down.',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'right', label: 'About right' },
          { id: 'early', label: 'Too early' },
          { id: 'late', label: 'Too late' },
          { id: 'notSeen', label: "Didn't see it" },
        ],
      },
      {
        id: 'health-sheet',
        title: 'Did Health ask for access at your first watch workout?',
        why: 'The watch shows one short screen first, then the Health sheet.',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'yes', label: 'Yes' },
          { id: 'no', label: 'No, see my note' },
          { id: 'notYet', label: 'Not yet' },
        ],
      },
      {
        id: 'save-off',
        title: 'After a session with Save to Apple Health off, what did Health show?',
        why: 'Expected: no workout from this app, but the heart rate from the session is there.',
        tryIt: 'settings/watch',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'asExpected', label: 'As expected' },
          { id: 'workout', label: 'A workout was saved' },
          { id: 'noHr', label: 'No heart rate' },
          { id: 'notYet', label: 'Not tried yet' },
        ],
      },
      {
        id: 'save-on',
        title: 'After a session with Save to Apple Health on, was the workout in Health?',
        tryIt: 'settings/watch',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'yes', label: 'Yes' },
          { id: 'no', label: 'No, see my note' },
          { id: 'notYet', label: 'Not tried yet' },
        ],
      },
      {
        id: 'whoop-double',
        title: 'Did WHOOP count the saved workout twice?',
        why: 'Check the WHOOP app for the same session listed two times.',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'no', label: 'No' },
          { id: 'yes', label: 'Yes, see my note' },
          { id: 'noWhoop', label: "I don't use WHOOP" },
          { id: 'notYet', label: 'Not checked yet' },
        ],
      },
      {
        id: 'head-hints',
        title:
          'Did the head hints come when you looked around, and stay quiet when you kept still?',
        why: '"Keep your head still." and "Keep your neck long, eyes ahead." come between reps.',
        tryIt: 'settings/airpods',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'yes', label: 'Yes' },
          { id: 'missed', label: 'Missed some looks' },
          { id: 'extra', label: 'Spoke when I was still' },
          { id: 'untried', label: "Didn't turn them on" },
        ],
      },
      {
        id: 'head-counts',
        title: 'How many calf raise or shrug counts from your AirPods were wrong?',
        why: 'Count each set as one.',
        tryIt: 'settings/airpods',
        kind: 'ask',
        note: 'optional',
        options: [...WRONG_COUNT, { id: 'untried', label: "Didn't try it" }],
      },
      {
        id: 'head-clips',
        title: 'Record head clips: one clean and one with mistakes per exercise',
        why: 'Settings, AirPods, Record head-motion clip. Save each file to the Mac with AirDrop.',
        tryIt: 'settings/headclip',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'all', label: 'All recorded and on the Mac' },
          { id: 'some', label: 'Some, see my note' },
          { id: 'notYet', label: 'Not yet' },
        ],
      },
      {
        id: 'anything-off',
        title: 'Anything off with the watch or AirPods?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'nothing', label: 'Nothing' },
          { id: 'something', label: 'Something, see my note' },
        ],
      },
    ],
  },
  {
    id: 'easier-first-run',
    title: 'Easier first run',
    checkpoint: 'Checkpoint K4',
    since: R1163,
    platform: 'any',
    steps: [
      {
        id: 'fresh-install',
        title: 'Did you run the first run again on a fresh install?',
        why: 'Tap Back up in Settings first. Then delete and reinstall the app, or use a spare install.',
        tryIt: 'settings',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'fresh', label: 'Yes, reinstalled' },
          { id: 'spare', label: 'Yes, a spare install' },
          { id: 'notYet', label: 'Not yet' },
        ],
      },
      {
        id: 'units-first',
        title: 'Did Units come first, with kg and cm already picked?',
        why: 'On a Thai-region phone it should pick kg and cm by itself.',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'yes', label: 'Yes' },
          { id: 'lb', label: 'It picked lb or ft·in' },
          { id: 'notFirst', label: 'Units did not come first' },
        ],
      },
      {
        id: 'health-fill',
        title: 'In the iPhone app, did Set up Fuel fill in what Apple Health knows?',
        why: 'Height, birth year, sex and weight, each marked From Apple Health. An older install asks once for the new ones.',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'all', label: 'All of it' },
          { id: 'some', label: 'Some, see my note' },
          { id: 'none', label: 'Nothing filled' },
          { id: 'noHealth', label: 'No Apple Health data' },
        ],
      },
      {
        id: 'ends-today',
        title: 'Did Set up Fuel come inside the first run, and did it end on Today?',
        why: 'Not now on Set up Fuel should also carry on to Today.',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'yes', label: 'Yes' },
          { id: 'no', label: 'No, see my note' },
        ],
      },
      {
        id: 'easier-read',
        title: 'After a few days, is the text easier to read?',
        why: 'Settings, then Display, then Text size makes it bigger.',
        tryIt: 'settings',
        kind: 'ask',
        note: 'optional',
        options: YES_MOSTLY_NO,
      },
      {
        id: 'too-much-text',
        title: 'Which screens still have too much text?',
        kind: 'ask',
        multi: true,
        note: 'optional',
        options: [
          { id: 'firstRun', label: 'The first run' },
          { id: 'fuel', label: 'Fuel' },
          { id: 'settings', label: 'Settings' },
          { id: 'coach', label: 'Coach' },
          { id: 'learn', label: 'Learn cards or How-to' },
          { id: 'other', label: 'Another, see my note' },
          { id: 'none', label: 'None' },
        ],
      },
      {
        id: 'swipes-ios',
        title: 'Do the swipes feel like other iPhone apps?',
        why: 'Back from the left edge, sideways between pages, down to close a sheet, left on a meal.',
        kind: 'ask',
        note: 'optional',
        options: YES_MOSTLY_NO,
      },
      {
        id: 'swipe-off',
        title: 'Which swipes felt off?',
        kind: 'ask',
        multi: true,
        note: 'optional',
        options: [
          { id: 'back', label: 'Back from the left edge' },
          { id: 'pages', label: 'Sideways between pages' },
          { id: 'sheet', label: 'A sheet bounced back instead of closing' },
          { id: 'meal', label: 'Swipe left on a meal' },
          { id: 'none', label: 'None' },
        ],
      },
      {
        id: 'unit-switch',
        title: 'Was the unit switch where you expected it?',
        why: 'It sits next to the field in Set up Fuel, the weigh-in and Measurements.',
        tryIt: 'fuel',
        kind: 'ask',
        note: 'optional',
        options: [...YES_MOSTLY_NO, { id: 'untried', label: "Didn't try it" }],
      },
      {
        id: 'buttons-look',
        title: 'Do the round buttons look clean, with words you can read?',
        tryIt: 'today',
        kind: 'ask',
        note: 'optional',
        options: YES_MOSTLY_NO,
      },
      {
        id: 'buttons-hit',
        title: 'Are they easy to hit, also at the gym?',
        why: 'Name any button you missed or hit by mistake in the note.',
        kind: 'ask',
        note: 'optional',
        options: YES_MOSTLY_NO,
      },
      {
        id: 'thai-year',
        title: 'Does any date show a year like 2569?',
        why: 'A Thai-region phone can show the Buddhist year. Check the Calendar and Share month.',
        tryIt: 'calendar',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'no', label: 'No' },
          { id: 'yes', label: 'Yes, see my note' },
        ],
      },
    ],
  },
  {
    id: 'library-abs',
    title: 'Library, abs and background',
    checkpoint: 'Checkpoint K3',
    since: R116,
    platform: 'any',
    steps: [
      {
        id: 'glow-reads',
        title: 'Does the moving background read well, at the gym and at home?',
        why: 'Workout screens stay black. Settings has a Plain background if you prefer it.',
        tryIt: 'today',
        kind: 'ask',
        note: 'optional',
        options: YES_MOSTLY_NO,
      },
      {
        id: 'battery',
        title: 'Battery: an hour of normal use with Moving glow, then an hour with Plain',
        why: 'Switch under Background in Settings. Put the battery % each hour used in the note.',
        tryIt: 'settings',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'same', label: 'About the same' },
          { id: 'glowMore', label: 'Moving glow used more' },
          { id: 'notYet', label: 'Not compared yet' },
        ],
      },
      {
        id: 'warm',
        title: 'Did the phone get warm with Moving glow?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'no', label: 'No' },
          { id: 'yes', label: 'Yes, see my note' },
        ],
      },
      {
        id: 'search-finds',
        title: 'Did Search find what you typed?',
        why: 'Try a Thai body word, a date like "yesterday", a line from a coach chat and a meal.',
        tryIt: 'today',
        kind: 'ask',
        note: 'optional',
        options: YES_MOSTLY_NO,
      },
      {
        id: 'search-missed',
        title: 'Which searches missed?',
        kind: 'ask',
        multi: true,
        note: 'optional',
        options: [
          { id: 'exercises', label: 'Exercise names' },
          { id: 'thai', label: 'Thai words' },
          { id: 'dates', label: 'Dates' },
          { id: 'chat', label: 'Coach chat' },
          { id: 'meals', label: 'Meals' },
          { id: 'settings', label: 'Settings' },
          { id: 'none', label: 'None missed' },
        ],
      },
      {
        id: 'badges-setup',
        title: 'Did the badges and Practice help you set up before a set?',
        why: 'On the day preview, tap 3D demo, Camera or Learning. Practice saves nothing.',
        tryIt: 'today',
        kind: 'ask',
        note: 'optional',
        options: [...YES_MOSTLY_NO, { id: 'untried', label: "Didn't try them" }],
      },
      {
        id: 'abs-focus',
        title: 'Did choosing abs through a focus work the way you meant?',
        why: 'Ask the coach for Abs & core, or say Yes to abs after picking another focus.',
        tryIt: 'coach',
        kind: 'ask',
        note: 'optional',
        options: [...YES_MOSTLY_NO, { id: 'untried', label: "Didn't try it" }],
      },
      {
        id: 'abs-after-block',
        title: 'When a focus block with abs ends, what should happen to the abs?',
        why: 'Today they end with the block, and the next-block card offers Keep abs in one tap.',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'offer', label: 'End with the block, offer to keep (as now)' },
          { id: 'keep', label: 'Keep abs in my plan for good' },
          { id: 'ask', label: 'Ask me each time' },
        ],
      },
      {
        id: 'coach-plan',
        title: 'Did the coach know your plan?',
        why: 'Ask something like "Is there abs work in my plan?"',
        tryIt: 'coach',
        kind: 'ask',
        note: 'optional',
        options: YES_MOSTLY_NO,
      },
      {
        id: 'claude-card',
        title: 'Was the Claude card clear about what would be sent?',
        why: "It shows at most once a day when the coach on this phone can't answer. Nothing is sent.",
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'clear', label: 'Clear' },
          { id: 'unclear', label: 'Not clear, see my note' },
          { id: 'notSeen', label: "Didn't see it" },
        ],
      },
      {
        id: 'library-find',
        title: 'Was anything in the Library hard to find?',
        why: 'Try each grouping and the My gym only switch.',
        tryIt: 'today',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'nothing', label: 'Nothing' },
          { id: 'something', label: 'Something, see my note' },
        ],
      },
      {
        id: 'photo-library',
        title: 'In the iPhone app, did Choose from library open your photos?',
        why: 'Log food, tap Choose from library and pick a meal photo you saved.',
        tryIt: 'fuel',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'yes', label: 'Yes' },
          { id: 'no', label: 'No, see my note' },
          { id: 'notYet', label: 'Not tried yet' },
        ],
      },
      {
        id: 'photo-recognised',
        title: 'In the iPhone app, did it recognise the saved meal photo?',
        why: 'The right food in the top 3 counts as yes.',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'yes', label: 'Yes' },
          { id: 'no', label: 'No, see my note' },
          { id: 'noModel', label: 'No food model yet' },
          { id: 'notYet', label: 'Not tried yet' },
        ],
      },
    ],
  },
  {
    id: 'one-arm-sets',
    title: 'One-arm sets',
    checkpoint: 'Checkpoint K2',
    since: R1151,
    platform: 'any',
    steps: [
      {
        id: 'one-arm-set',
        title: 'Finish a one-arm set with Next arm',
        why: 'Right arm, tap Next arm, then left arm, in one set. One-Arm Dumbbell Row is a good one.',
        tryIt: 'today',
        kind: 'auto',
        detector: 'oneSidedSet',
        params: { min: 1 },
      },
      {
        id: 'in-view',
        title: 'Did the camera keep you in view while bent over?',
        kind: 'ask',
        note: 'optional',
        options: YES_MOSTLY_NO,
      },
      {
        id: 'arm-counts',
        title: 'How many arm counts were wrong?',
        why: 'Count each arm of each set as one.',
        kind: 'ask',
        note: 'optional',
        options: WRONG_COUNT,
      },
      {
        id: 'next-arm-easy',
        title: 'Was Next arm easy to tap with a dumbbell in hand?',
        kind: 'ask',
        note: 'optional',
        options: YES_MOSTLY_NO,
      },
      {
        id: 'setup-card',
        title: 'Did the phone set-up card stay out of the way?',
        why: 'After the first rep, losing you should show one line at the top, not the card.',
        kind: 'ask',
        note: 'optional',
        options: YES_MOSTLY_NO,
      },
      {
        id: 'one-leg',
        title: 'Step-ups and split squats also go right, then left. Keep that?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'fine', label: 'Keep it' },
          { id: 'oneTotal', label: 'Count them as one total' },
          { id: 'untried', label: "Didn't try one" },
        ],
      },
      {
        id: 'set-number',
        title: 'Which arm should count as the set?',
        why: 'Today the lower count counts for targets and bests. Both are saved.',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'lower', label: 'The lower arm (as now)' },
          { id: 'higher', label: 'The higher arm' },
        ],
      },
    ],
  },
  {
    id: 'coach-calendar',
    title: 'Coach tab and Calendar',
    checkpoint: 'Checkpoint I',
    since: R,
    platform: 'any',
    steps: [
      {
        id: 'asked',
        title: 'Ask the coach a question',
        why: 'Type anything, like "How is my week?"',
        tryIt: 'coach',
        kind: 'auto',
        detector: 'chatAsked',
        params: { min: 1 },
      },
      {
        id: 'proposal',
        title: 'Apply or undo one coach change',
        tryIt: 'coach',
        kind: 'auto',
        detector: 'proposalOutcome',
        params: { min: 1 },
      },
      {
        id: 'calendar',
        title: 'Open the Calendar after a training day',
        tryIt: 'calendar',
        kind: 'auto',
        detector: 'calendarAfterSession',
      },
      {
        id: 'felt-off',
        title: 'Did anything feel off in the Coach tab or Calendar?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'nothing', label: 'Nothing' },
          { id: 'something', label: 'Something, see my note' },
        ],
      },
      {
        id: 'motion',
        title: 'How did the motion feel?',
        why: 'Screens slide and cards settle when they change.',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'right', label: 'Just right' },
          { id: 'much', label: 'Too much' },
          { id: 'little', label: 'Too little' },
        ],
      },
      {
        id: 'old-days',
        title: 'Old Calendar days: what should they show?',
        why: 'Days before a plan change can show your plan as it is now, or as it was then.',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'keep', label: 'Keep as now' },
          { id: 'then', label: 'Show what was planned then' },
        ],
      },
      {
        id: 'block-size',
        title: 'How did the focus block size feel?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'right', label: 'Right' },
          { id: 'much', label: 'Too much' },
          { id: 'little', label: 'Too little' },
          { id: 'untried', label: "Didn't try it" },
        ],
      },
      {
        id: 'week-scope',
        title: '"How is my week?" counts gym workouts only. Is that OK?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'gym', label: 'Gym only is fine' },
          { id: 'outside', label: 'Add outside workouts' },
        ],
      },
    ],
  },
  {
    id: 'coach-iphone',
    title: 'Coach on your iPhone',
    checkpoint: 'Checkpoint J',
    since: R114,
    platform: 'native',
    steps: [
      {
        id: 'apple-answers',
        title: "Get 5 answers from Apple's on-device coach",
        why: 'Ask in your own words, like "What should I train if my legs are tired?"',
        tryIt: 'coach',
        kind: 'auto',
        detector: 'appleAnswers',
        params: { min: 5 },
      },
      {
        id: 'mic',
        title: 'Send 3 messages with the mic',
        why: 'Hold the mic button, speak, then let go. Good between sets.',
        tryIt: 'coach',
        kind: 'auto',
        detector: 'micUses',
        params: { min: 3 },
      },
      {
        id: 'reminder',
        title: 'Turn on one reminder',
        why: 'Reminders are off until you turn them on.',
        tryIt: 'settings/reminders',
        kind: 'auto',
        detector: 'reminderOn',
      },
      {
        id: 'check-in',
        title: 'Answer one weekly check-in',
        why: 'The coach asks about your energy, sleep and soreness once a week.',
        tryIt: 'coach',
        kind: 'auto',
        detector: 'checkInDone',
        params: { min: 1 },
      },
      {
        id: 'wrong-answers',
        title: 'How many answers were wrong?',
        why: 'Write what you asked and what it said in the note.',
        kind: 'ask',
        note: 'optional',
        options: WRONG_COUNT,
      },
      {
        id: 'wrong-action',
        title: 'Did the coach offer a wrong change to your plan?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'no', label: 'No' },
          { id: 'yes', label: 'Yes, see my note' },
        ],
      },
      {
        id: 'voice',
        title: 'How did the spoken replies feel?',
        why: 'Speak replies in Coach settings sets when the coach talks.',
        tryIt: 'settings/coach',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'right', label: 'Just right' },
          { id: 'much', label: 'Too much' },
          { id: 'little', label: 'Too little' },
        ],
      },
      {
        id: 'mic-heard',
        title: 'Did the mic hear you right?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'mostly', label: 'Mostly' },
          { id: 'half', label: 'About half' },
          { id: 'rarely', label: 'Rarely' },
        ],
      },
      {
        id: 'kit-off',
        title: 'Anything in the trainer kit that felt off?',
        why: 'Effort taps, warm-ups, your goal, short on time, tape and photos.',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'nothing', label: 'Nothing' },
          { id: 'something', label: 'Something, see my note' },
        ],
      },
    ],
  },
  {
    id: 'trainer-kit-gym',
    title: 'Trainer kit at the gym',
    checkpoint: 'Checkpoint J',
    since: R113,
    platform: 'any',
    steps: [
      {
        id: 'effort',
        title: 'Tap Easy, Good or Hard after 6 sets',
        why: 'The row shows on the rest screen. It is optional and never asked during a set.',
        tryIt: 'today',
        kind: 'auto',
        detector: 'effortSets',
        params: { min: 6 },
      },
      {
        id: 'warm-ups',
        title: 'Do one workout with warm-up sets',
        why: "They come before the day's first heavy lift.",
        tryIt: 'today',
        kind: 'auto',
        detector: 'warmupSession',
        params: { min: 1 },
      },
      {
        id: 'intake',
        title: 'Answer the goal questions',
        why: 'Your goal, training days, session length and areas to go easy on.',
        tryIt: 'intake',
        kind: 'auto',
        detector: 'intakeDone',
      },
      {
        id: 'measurement',
        title: 'Log one tape measurement',
        tryIt: 'fuel/measurements',
        kind: 'auto',
        detector: 'measurementLogged',
        params: { min: 1 },
      },
      {
        id: 'warmup-weights',
        title: 'Were the warm-up weights right?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'right', label: 'Right' },
          { id: 'light', label: 'Too light' },
          { id: 'heavy', label: 'Too heavy' },
        ],
      },
      {
        id: 'effort-helped',
        title: 'Did your effort taps lead to a better next weight?',
        kind: 'ask',
        note: 'optional',
        options: YES_MOSTLY_NO,
      },
      {
        id: 'short-on-time',
        title: 'Short on time: did the shorter workout fit your time?',
        why: 'Tell the coach how many minutes you have.',
        tryIt: 'coach',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'fit', label: 'It fit' },
          { id: 'over', label: 'It ran over' },
          { id: 'untried', label: "Didn't use it" },
        ],
      },
      {
        id: 'setup-cues',
        title: 'The setup cues before a lift were:',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'helpful', label: 'Helpful' },
          { id: 'many', label: 'Too many' },
          { id: 'notNeeded', label: 'Not needed' },
        ],
      },
      {
        id: 'anything-off',
        title: 'Anything off in the trainer kit?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'nothing', label: 'Nothing' },
          { id: 'something', label: 'Something, see my note' },
        ],
      },
    ],
  },
  {
    id: 'published-look',
    title: 'Published look',
    checkpoint: 'Checkpoint K',
    since: R115,
    platform: 'any',
    steps: [
      {
        id: 'home-made',
        title: 'Does anything still look home-made?',
        why: 'Think of a screen you would not show a friend. Name it in the note.',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'nothing', label: 'Nothing' },
          { id: 'something', label: 'Something, see my note' },
        ],
      },
      {
        id: 'assumed-you',
        title: 'Did any screen or line assume who uses the app?',
        why: 'A goal, a name or a word that only fits one person.',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'no', label: 'No' },
          { id: 'yes', label: 'Yes, see my note' },
        ],
      },
      {
        id: 'first-launch',
        title: 'How did the first launch feel on a fresh install?',
        why: 'The welcome pages, the questions and the permission pages.',
        tryIt: 'welcome',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'fine', label: 'Fine' },
          { id: 'much', label: 'It asked too much' },
        ],
      },
      {
        id: 'second-install',
        title: 'Which app went on the second phone?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'iphone', label: 'The iPhone app' },
          { id: 'pwa', label: 'The Home Screen web app' },
          { id: 'notYet', label: 'Not installed yet' },
        ],
      },
    ],
  },
  {
    id: 'health-week',
    title: 'Apple Health week',
    checkpoint: 'Checkpoint H',
    since: R,
    platform: 'native',
    steps: [
      {
        id: 'connected',
        title: 'Connect Apple Health',
        tryIt: 'settings/health',
        kind: 'auto',
        detector: 'healthConnected',
      },
      {
        id: 'seven-days',
        title: 'Health data on 7 of the last 7 days',
        why: 'Wear your watch or ring and open the app each day.',
        kind: 'auto',
        detector: 'healthDays',
        params: { min: 7 },
      },
      {
        id: 'right-days',
        title: 'Did the "Lighter today?" card show on the right days?',
        kind: 'ask',
        note: 'optional',
        options: YES_MOSTLY_NO,
      },
      {
        id: 'reasons',
        title: 'Did its reasons match how you felt?',
        kind: 'ask',
        note: 'optional',
        options: YES_MOSTLY_NO,
      },
      {
        id: 'weigh-in',
        title: 'Any wrong weigh-in from Health?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'no', label: 'No' },
          { id: 'yes', label: 'Yes, see my note' },
        ],
      },
      {
        id: 'whoop-types',
        title: 'Which types does WHOOP write to Health?',
        why: 'Check in Health, under each type, which apps write data.',
        kind: 'ask',
        multi: true,
        note: 'optional',
        options: [
          { id: 'weight', label: 'Weight' },
          { id: 'workouts', label: 'Workouts' },
          { id: 'activeCalories', label: 'Active calories' },
          { id: 'sleep', label: 'Sleep' },
          { id: 'restingHr', label: 'Resting heart rate' },
          { id: 'hrv', label: 'HRV' },
        ],
      },
    ],
  },
  {
    id: 'iphone-week',
    title: 'iPhone app week',
    checkpoint: 'Checkpoint G',
    since: R,
    platform: 'native',
    steps: [
      {
        id: 'running',
        title: 'Train with the iPhone app',
        kind: 'auto',
        detector: 'nativeApp',
      },
      {
        id: 'sessions',
        title: 'Log 3 gym sessions in the iPhone app',
        tryIt: 'today',
        kind: 'auto',
        detector: 'nativeSessions',
        params: { min: 3 },
      },
      {
        id: 'ducking',
        title: 'Did the voice lower your music and bring it back?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'yes', label: 'Yes' },
          { id: 'sometimes', label: 'Sometimes' },
          { id: 'no', label: 'No' },
        ],
      },
      {
        id: 'screen-on',
        title: 'Did the screen stay on during sets?',
        kind: 'ask',
        note: 'optional',
        options: YES_NO,
      },
      {
        id: 'camera',
        title: 'Did the camera work?',
        kind: 'ask',
        note: 'optional',
        options: YES_MOSTLY_NO,
      },
      {
        id: 'different',
        title: 'Anything different from the web app?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'nothing', label: 'Nothing' },
          { id: 'something', label: 'Something, see my note' },
        ],
      },
    ],
  },
  {
    id: 'coach-gym',
    title: 'Coach at the gym',
    checkpoint: 'Checkpoint E',
    since: R,
    platform: 'any',
    steps: [
      {
        id: 'changes',
        title: 'Apply 2 coach changes: Not today, Go easy or a swap',
        tryIt: 'coach',
        kind: 'auto',
        detector: 'coachChanges',
        params: { min: 2 },
      },
      {
        id: 'leg-swap',
        title: 'Log a Legs B session with the leg press swapped',
        why: 'Tell the coach your gym has no leg press, or untick it in My gym.',
        tryIt: 'settings/myGym',
        kind: 'auto',
        detector: 'legSwapSession',
      },
      {
        id: 'swap-weight',
        title: 'What weight did you use on the replacement?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'noted', label: 'In my note' },
          { id: 'skipped', label: "Didn't do it" },
        ],
      },
      {
        id: 'prompt',
        title: 'Did the gym prompt feel right?',
        kind: 'ask',
        note: 'optional',
        options: YES_MOSTLY_NO,
      },
      {
        id: 'helpful',
        title: 'Were the coach answers helpful?',
        kind: 'ask',
        note: 'optional',
        options: YES_MOSTLY_NO,
      },
    ],
  },
  {
    id: 'hands-free',
    title: 'Hands-free sets',
    checkpoint: 'Checkpoint B3',
    since: R,
    platform: 'any',
    steps: [
      {
        id: 'session',
        title: 'Train one day with hands-free on',
        why: 'Ticks after a camera set starts or stops by itself, with the developer log on.',
        tryIt: 'today',
        kind: 'auto',
        detector: 'handsFreeSession',
        params: { min: 1 },
      },
      {
        id: 'wrong-starts',
        title: 'Wrong auto starts?',
        kind: 'ask',
        note: 'optional',
        options: WRONG_COUNT,
      },
      {
        id: 'wrong-stops',
        title: 'Wrong auto stops?',
        kind: 'ask',
        note: 'optional',
        options: WRONG_COUNT,
      },
      {
        id: 'still-stop',
        title: 'The stop after 6 seconds still felt:',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'right', label: 'Right' },
          { id: 'quick', label: 'Too quick' },
          { id: 'slow', label: 'Too slow' },
        ],
      },
      {
        id: 'undo',
        title: 'Were 5 seconds enough to tap Undo?',
        kind: 'ask',
        note: 'optional',
        options: YES_NO,
      },
      {
        id: 'push-up-hold',
        title: 'Did the push-up hold and tap feel right?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'yes', label: 'Yes' },
          { id: 'no', label: 'No' },
          { id: 'untried', label: "Didn't try it" },
        ],
      },
      {
        id: 'devlog',
        title: 'Did you export the developer log?',
        tryIt: 'settings/devlog',
        kind: 'ask',
        note: 'none',
        options: [
          { id: 'yes', label: 'Yes' },
          { id: 'notYet', label: 'Not yet' },
        ],
      },
    ],
  },
  {
    id: 'camera',
    title: 'Camera counting, form cues, learning exercises',
    checkpoint: 'Checkpoints C + F1',
    since: R,
    platform: 'any',
    steps: [
      {
        id: 'full-session',
        title: 'One workout with 6 sets counted by the camera',
        tryIt: 'today',
        kind: 'auto',
        detector: 'cameraSession',
        params: { min: 6 },
      },
      {
        id: 'learning',
        title: 'Camera sets on 3 learning exercises',
        why: 'Learning exercises are the newer camera moves, still being tuned.',
        tryIt: 'today',
        kind: 'auto',
        detector: 'learningCamera',
        params: { min: 3 },
      },
      {
        id: 'counts',
        title: 'Were the counts right?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'all', label: 'All right' },
          { id: 'off', label: 'Off by 1 to 2' },
          { id: 'often', label: 'Often wrong, see my note' },
        ],
      },
      {
        id: 'cues',
        title: 'Were the form cues helpful?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'yes', label: 'Yes' },
          { id: 'sometimes', label: 'Sometimes' },
          { id: 'no', label: 'No' },
        ],
      },
      {
        id: 'miscounted',
        title: 'Which learning exercises miscounted?',
        kind: 'ask',
        multi: true,
        note: 'optional',
        options: LEARNING_OPTIONS,
      },
      {
        id: 'commit-landmarks',
        title: 'OK to keep the pose points of the sets you OK for tuning?',
        why: 'Only numbers for body points are kept, never video.',
        kind: 'ask',
        note: 'optional',
        options: YES_NO,
      },
    ],
  },
  {
    id: 'food-photos',
    title: 'Food photos',
    checkpoint: 'Checkpoint D',
    since: R,
    platform: 'any',
    steps: [
      {
        id: 'model',
        title: 'Import the food model',
        tryIt: 'settings/foodPhotos',
        kind: 'auto',
        detector: 'foodModel',
      },
      {
        id: 'days',
        title: 'Log meals from a photo on 7 days',
        tryIt: 'fuel',
        kind: 'auto',
        detector: 'photoMealDays',
        params: { min: 7 },
      },
      {
        id: 'top-guess',
        title: 'Was the top guess right?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'mostly', label: 'Mostly' },
          { id: 'half', label: 'About half' },
          { id: 'rarely', label: 'Rarely' },
        ],
      },
      {
        id: 'fast',
        title: 'Was it fast enough?',
        kind: 'ask',
        note: 'optional',
        options: YES_NO,
      },
      {
        id: 'never-gets',
        title: 'Any dish it never gets?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'no', label: 'No' },
          { id: 'yes', label: 'Yes, see my note' },
        ],
      },
    ],
  },
  {
    id: 'vesync',
    title: 'VeSync scale types',
    checkpoint: 'VeSync check',
    since: R,
    platform: 'native',
    steps: [
      {
        id: 'types',
        title: 'In Health, Body Measurements: does VeSync write Body Fat % and Lean Body Mass?',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'both', label: 'Both' },
          { id: 'bodyFat', label: 'Body fat only' },
          { id: 'neither', label: 'Neither' },
          { id: 'notSure', label: 'Not sure' },
        ],
      },
      {
        // Release 1.13.0: ticks once Health has given a body fat or lean mass reading.
        id: 'body-comp',
        title: 'Body fat or lean mass from Health on 1 day',
        why: 'Turn on Body fat or Lean mass in Health settings, then step on the scale.',
        tryIt: 'settings/health',
        kind: 'auto',
        detector: 'bodyCompDays',
        params: { min: 1 },
      },
    ],
  },
  {
    id: 'apple-card',
    title: "Apple's coach and the Health card",
    checkpoint: 'Decision M12-q1',
    since: R,
    platform: 'any',
    steps: [
      {
        id: 'reasons',
        title: "May Apple's on-device coach read the card's reason sentences?",
        why: 'Only the sentences, never numbers, and never sent to Claude.',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'yes', label: 'Yes' },
          { id: 'no', label: 'No' },
        ],
        setting: { key: 'coach', path: 'appleCardReasons', values: { yes: true, no: false } },
      },
    ],
  },
  {
    id: 'trainer-kit',
    title: 'Trainer kit defaults',
    checkpoint: 'Decision M12-q4',
    since: R,
    platform: 'any',
    steps: [
      {
        id: 'defaults',
        title: 'Keep the trainer kit defaults?',
        why: 'Tape sites: arms, chest, waist, hips, thighs. Warm-ups before the first heavy lift. A review every 5 weeks.',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'keep', label: 'Keep the defaults' },
          { id: 'change', label: 'Change something, see my note' },
        ],
        setting: { key: 'trainerKit', path: '', values: { keep: TRAINER_KIT_DEFAULTS } },
      },
    ],
  },
  {
    id: 'claude',
    title: 'Claude coach and your key',
    checkpoint: 'Decision: Claude brain',
    since: R,
    platform: 'any',
    steps: [
      {
        id: 'wanted',
        title: 'Do you want the Claude coach later?',
        why: 'Your key goes in Settings > Coach > Claude coach. It is never asked for here.',
        tryIt: 'settings/claude',
        kind: 'ask',
        note: 'none',
        options: [
          { id: 'yes', label: "Yes, I'll add my key in Settings" },
          { id: 'later', label: 'Not now' },
          { id: 'no', label: 'No' },
        ],
        setting: {
          key: 'coach',
          path: 'claudeWanted',
          values: { yes: 'yes', later: 'later', no: 'no' },
        },
      },
    ],
  },
  {
    id: 'resign',
    title: '7-day re-sign',
    checkpoint: 'Re-sign (M9-q1)',
    since: R,
    platform: 'native',
    recurring: true,
    steps: [
      {
        id: 'days-left',
        title: 'At least 3 days left before the app needs re-signing',
        why: 'A free Apple ID build runs for 7 days. Re-sign it from your Mac.',
        kind: 'auto',
        detector: 'resignDaysLeft',
        params: { minDaysLeft: 3 },
      },
      {
        id: 'account',
        title: 'Keep the free weekly re-sign or switch to the paid account?',
        why: 'The paid account stops this reminder.',
        kind: 'ask',
        note: 'optional',
        options: [
          { id: 'free', label: 'Keep the free re-sign' },
          { id: 'paid', label: 'Switch to the paid account' },
        ],
        setting: { key: 'signing', path: 'signing', values: { free: 'free', paid: 'paid' } },
      },
    ],
  },
];

/**
 * The topics the running release knows: those whose `since` is at or before it, in data order.
 * A topic added for the next release stays out of the list (and the counts) until the version
 * reaches it.
 */
export function topicsForRelease(
  release: string,
  topics: readonly TodoTopic[] = TODO_TOPICS,
): TodoTopic[] {
  return topics.filter((t) => compareReleases(t.since, release) <= 0);
}
