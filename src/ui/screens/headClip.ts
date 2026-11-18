// M14 task 22: Settings → Head clips (route 'settings/headclip', owner surface 'headClip').
// Records a real AirPods head-motion clip for fixtures/headmotion (SPEC M14 "Head-motion fixture
// recording guide"): pick the exercise, Clean or Mistakes, the clip number and the reps (and, for
// Mistakes, the head mistakes and half reps you did on purpose), Record, do the set, Stop,
// **Save file** → main's saveFile (share sheet first, like the dev log), or Discard.
//
// Props in / callbacks out. The one thing passed in that talks to the phone is `motion` (the
// HeadMotion API from src/native/headMotion.ts: start/stop/onFrame/onStopped/onConnection); the
// screen subscribes only while recording. Frames live in this closure only: never stored,
// logged, persisted or sent. Leaving (Back, `dispose()`) stops the stream and drops them; Save
// hands the JSON text to `onSave` and clears them once the file is out.
//
// Mid-set the screen is not watched: "Recording." / "Stopped." go to `onSpeak` (main's voice
// queue). The big timer is visual only (no live region; it would chatter). State changes
// (saved, stopped, errors) land in one role="status" line.
//
// Pure parts (file name, JSON, rate) are in ./headClipFile.ts.
//
// e2e hooks: `main[data-screen="head-clip"][data-hc-phase=setup|starting|recording|review]`,
// `[data-hc-pwa]`, `[data-hc-status]`, `[data-hc-denied]`, `[data-hc-exercise]` (opens the list),
// `[data-hc-option=<id>]`, `[data-hc-kind=clean|mistakes]` (aria-pressed),
// `[data-hc-step=<field>-down|<field>-up]`, `[data-hc-value=<field>]` (number|reps|drifts|partials),
// `[data-hc-path]`, `[data-hc-record]`, `[data-hc-timer]`, `[data-hc-frames]`, `[data-hc-rate]`,
// `[data-hc-wait]`, `[data-hc-link]`, `[data-hc-stop]`, `[data-hc-summary]`, `[data-hc-short]`,
// `[data-hc-save]`, `[data-hc-discard]` (`data-armed` after the first tap), `[data-hc-note]`.
import type { HeadFrame } from '../../core/types';
import type {
  HeadMotion,
  HeadMotionStartCode,
  HeadMotionStopReason,
} from '../../native/headMotion';
import { IPHONE_ONLY_LINE } from '../../core/watch/copy';
import { backButton } from '../backButton';
import { h } from '../dom';
import { icon } from '../icons';
import type { SaveResult } from '../saveFile';
import { moodClass } from '../tokens';
import {
  AIRPODS_DENIED,
  AIRPODS_DENIED_HOW,
  AIRPODS_STATUS_COPY,
  type AirPodsAuthorization,
  type AirPodsAvailability,
} from './airpodsSettings';
import {
  buildHeadClip,
  clipDurationMs,
  clipLabel,
  formatClock,
  headClipPath,
  headClipText,
  measureRateHz,
  type HeadClipKind,
} from './headClipFile';
import './wristEars.css';
import './headClip.css';

/** One exercise with a head rule. `folder` is the fixtures folder (`shrug`, `calf-raise`). */
export type HeadClipExercise = {
  id: string;
  name: string;
  folder: string;
  /** Head-counted reps (calf raises, shrugs): the Mistakes clip also has half reps. */
  counts?: boolean | undefined;
};

export type HeadClipMotion = Pick<
  HeadMotion,
  'start' | 'stop' | 'onFrame' | 'onStopped' | 'onConnection'
>;

export type HeadClipProps = {
  /** True inside the iPhone app. False → only the "iPhone app" line. */
  native: boolean;
  /** `HeadMotion.availability()` when the screen opened ('notNative' is `native: false`). */
  availability: AirPodsAvailability;
  /** `HeadMotion.authorization()`; 'prompt'/null: Record may show the iOS motion prompt. */
  authorization: AirPodsAuthorization;
  /** Exercises with a head rule, in the order to list them. */
  exercises: readonly HeadClipExercise[];
  motion: HeadClipMotion;
  /** Exercise picked first (default: the first one). */
  exerciseId?: string | undefined;
  /** Clock for the timer (tests). Default Date.now. */
  now?: (() => number) | undefined;
};

export type HeadClipActions = {
  onBack: () => void;
  /** Save the clip: main calls saveFile(new Blob([text], { type: 'application/json' }), name, …). */
  onSave: (name: string, text: string) => Promise<SaveResult>;
  /** Short spoken lines ("Recording.", "Stopped.") through main's voice queue. */
  onSpeak?: ((text: string) => void) | undefined;
};

export type HeadClipScreen = HTMLElement & {
  /** Stops a running recording and drops every frame (route change). Safe to call twice. */
  dispose(): void;
};

/** Timer / live numbers refresh. */
export const TICK_MS = 250;
/** A recording stops by itself after this (keeps memory bounded; the guide asks 10–30 s). */
export const MAX_CLIP_MS = 180_000;
/** No frame after this long while recording → the "waiting" line. */
export const WAIT_HINT_MS = 2000;
/** Below this the review shows the "short clip" line (the guide asks 10–30 s). */
export const SHORT_CLIP_MS = 10_000;
/** The fixture test wants more than 100 frames. */
export const MIN_FRAMES = 101;
export const DISCARD_CONFIRM_MS = 3000;

export const HC_TITLE = 'Head clips';
export const HC_INTRO =
  'Records your head movement from AirPods as a test clip. It stays in memory until you save the file; nothing is kept in the app.';
export const HC_GUIDE: Readonly<Record<HeadClipKind, string>> = Object.freeze({
  clean: 'Head still, full range. 10 to 30 seconds.',
  mistakes: '2 or 3 looks to the side and 2 chin-up or chin-down moments. 10 to 30 seconds.',
});
export const HC_GUIDE_HALF = ' Add 2 half reps.';
export const HC_KIND_LABEL: Readonly<Record<HeadClipKind, string>> = Object.freeze({
  clean: 'Clean',
  mistakes: 'Mistakes',
});
export const HC_FIELD_LABEL = Object.freeze({
  exercise: 'Exercise',
  kind: 'Clip',
  number: 'Clip number',
  reps: 'Reps',
  drifts: 'Head mistakes',
  partials: 'Half reps',
  file: 'File',
});
export const HC_CHANGE = 'Change';
export const HC_RECORD = 'Record';
export const HC_STARTING = 'Starting…';
export const HC_STOP = 'Stop';
export const HC_SAVE = 'Save file';
export const HC_DISCARD = 'Discard';
export const HC_DISCARD_ARMED = 'Tap again to discard';
export const HC_SAY_START = 'Recording.';
export const HC_SAY_STOP = 'Stopped.';
export const HC_WAITING = 'Waiting for head movement. Check your AirPods are in.';
export const HC_LINK_LOST = 'AirPods disconnected. Recording goes on when they are back.';
export const HC_NO_FRAMES = 'No head movement came in. Check your AirPods are in and try again.';
export const HC_SHORT = 'Short clip: 10 to 30 seconds with more than 100 frames works best.';
export const HC_NOT_SAVED = 'Not saved. The clip is still here.';
export const HC_SAVE_FAILED = "Couldn't save the file. Try again.";
export const HC_DISCARDED = 'Clip discarded.';
export const HC_AUTO_STOPPED = 'Stopped at 3 minutes.';
export const HC_START_FAILED: Readonly<Record<HeadMotionStartCode | HeadMotionStopReason, string>> =
  Object.freeze({
    notNative: IPHONE_ONLY_LINE,
    unsupported: AIRPODS_STATUS_COPY.unsupported,
    denied: AIRPODS_DENIED,
    failed: "Head movement didn't start. Check your AirPods and try again.",
  });
export const HC_STREAM_ENDED = 'Head movement stopped.';
export const hcSavedLine = (path: string): string => `Saved ${path}.`;
export const hcFramesLine = (n: number): string => `${n} ${n === 1 ? 'frame' : 'frames'}`;
export const hcRateLine = (hz: number | null): string =>
  hz === null ? '– Hz' : `${hz.toFixed(1)} Hz`;

/** Every fixed string this screen adds (for the copy test). */
export function headClipCopy(): string[] {
  return [
    HC_TITLE,
    HC_INTRO,
    ...Object.values(HC_GUIDE),
    HC_GUIDE_HALF.trim(),
    ...Object.values(HC_KIND_LABEL),
    ...Object.values(HC_FIELD_LABEL),
    HC_CHANGE,
    HC_RECORD,
    HC_STARTING,
    HC_STOP,
    HC_SAVE,
    HC_DISCARD,
    HC_DISCARD_ARMED,
    HC_SAY_START,
    HC_SAY_STOP,
    HC_WAITING,
    HC_LINK_LOST,
    HC_NO_FRAMES,
    HC_SHORT,
    HC_NOT_SAVED,
    HC_SAVE_FAILED,
    HC_DISCARDED,
    HC_AUTO_STOPPED,
    ...Object.values(HC_START_FAILED),
    HC_STREAM_ENDED,
  ];
}

type Phase = 'setup' | 'starting' | 'recording' | 'review';
type Field = 'number' | 'reps' | 'drifts' | 'partials';

const LIMITS: Record<Field, { min: number; max: number }> = {
  number: { min: 1, max: 99 },
  reps: { min: 0, max: 99 },
  drifts: { min: 0, max: 20 },
  partials: { min: 0, max: 20 },
};

const DEFAULTS = { number: 1, reps: 12, drifts: 3, partials: 2 } as const;

/** Attribute, not the property, so the test DOM and the real one agree. */
function setHidden(el: HTMLElement, hidden: boolean): void {
  if (hidden) el.setAttribute('hidden', '');
  else el.removeAttribute('hidden');
}

export function headClipScreen(props: HeadClipProps, actions: HeadClipActions): HeadClipScreen {
  const now = props.now ?? (() => Date.now());
  const main = h('main', {
    class: `screen head-clip settings ${moodClass('pro')}`,
    'data-screen': 'head-clip',
  }) as HeadClipScreen;

  const exercises = props.exercises;
  let phase: Phase = 'setup';
  let exerciseId = exercises.find((e) => e.id === props.exerciseId)?.id ?? exercises[0]?.id ?? '';
  let kind: HeadClipKind = 'clean';
  const values: Record<Field, number> = { ...DEFAULTS };
  let picking = false;
  let note: { text: string; warn: boolean } | null = null;
  let denied = props.authorization === 'denied';

  // The clip: memory only.
  let frames: HeadFrame[] = [];
  let startedAt = 0;
  let stoppedAt = 0;
  let lastFrameAt = 0;
  let linkLost = false;
  let unsubs: (() => void)[] = [];
  let ticker: ReturnType<typeof setInterval> | undefined;
  let discardTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  // Live nodes updated on each tick (no re-render while recording).
  let live: {
    timer: HTMLElement;
    frames: HTMLElement;
    rate: HTMLElement;
    wait: HTMLElement;
    link: HTMLElement;
  } | null = null;

  const exercise = (): HeadClipExercise | undefined => exercises.find((e) => e.id === exerciseId);
  const counts = (): boolean => exercise()?.counts === true;
  const drifts = (): number => (kind === 'clean' ? 0 : values.drifts);
  const partials = (): number => (kind === 'clean' || !counts() ? 0 : values.partials);
  const path = (): string =>
    headClipPath({
      exercise: exercise()?.folder ?? 'exercise',
      label: clipLabel(kind, values.number),
      reps: values.reps,
      drifts: drifts(),
      partials: partials(),
    });
  const say = (text: string) => actions.onSpeak?.(text);
  const canRecord = (): boolean =>
    props.native && props.availability !== 'unsupported' && !denied && exercise() !== undefined;

  // ---------- recording ----------

  const unsubscribe = () => {
    for (const u of unsubs) u();
    unsubs = [];
    if (ticker !== undefined) clearInterval(ticker);
    ticker = undefined;
  };

  const tick = () => {
    if (phase !== 'recording' || !live) return;
    const t = now();
    live.timer.textContent = formatClock(t - startedAt);
    live.frames.textContent = hcFramesLine(frames.length);
    live.rate.textContent = hcRateLine(measureRateHz(frames));
    const waiting = t - (frames.length > 0 ? lastFrameAt : startedAt) >= WAIT_HINT_MS;
    setHidden(live.wait, !waiting || linkLost);
    setHidden(live.link, !linkLost);
    if (t - startedAt >= MAX_CLIP_MS) finish(HC_AUTO_STOPPED, false);
  };

  /** Ends the stream; to review when there is something to save, else back to setup. */
  const finish = (message: string | null, warn: boolean) => {
    if (phase !== 'recording' && phase !== 'starting') return;
    unsubscribe();
    void props.motion.stop();
    stoppedAt = now();
    say(HC_SAY_STOP);
    if (frames.length < 2) {
      frames = [];
      phase = 'setup';
      note = { text: message ?? HC_NO_FRAMES, warn: true };
    } else {
      phase = 'review';
      note = message ? { text: message, warn } : null;
    }
    render('hc-save');
  };

  const record = async () => {
    if (phase !== 'setup' || !canRecord()) return;
    phase = 'starting';
    note = null;
    frames = [];
    linkLost = false;
    render('hc-stop');
    unsubs = [
      props.motion.onFrame((f) => {
        if (phase !== 'recording' && phase !== 'starting') return;
        frames.push(f);
        lastFrameAt = now();
      }),
      props.motion.onStopped((reason) => {
        if (reason === 'denied') denied = true;
        finish(reason === 'denied' ? AIRPODS_DENIED : HC_STREAM_ENDED, true);
      }),
      props.motion.onConnection((c) => {
        linkLost = c === 'disconnected';
        tick();
      }),
    ];
    const res = await props.motion.start();
    if (disposed || phase !== 'starting') return;
    if (!res.ok) {
      unsubscribe();
      frames = [];
      if (res.code === 'denied') denied = true;
      phase = 'setup';
      note = { text: HC_START_FAILED[res.code], warn: true };
      render('hc-record');
      return;
    }
    phase = 'recording';
    startedAt = now();
    lastFrameAt = startedAt;
    say(HC_SAY_START);
    render('hc-stop');
    ticker = setInterval(tick, TICK_MS);
  };

  const save = async () => {
    if (phase !== 'review') return;
    const ex = exercise();
    if (!ex) return;
    const clip = buildHeadClip({
      exercise: ex.folder,
      exerciseId: ex.id,
      kind,
      number: values.number,
      reps: values.reps,
      drifts: drifts(),
      partials: partials(),
      frames,
    });
    const where = path();
    const name = where.slice(where.lastIndexOf('/') + 1);
    let result: SaveResult | 'failed';
    try {
      result = await actions.onSave(name, headClipText(clip));
    } catch {
      result = 'failed';
    }
    if (disposed || phase !== 'review') return;
    if (result === 'shared' || result === 'downloaded') {
      frames = [];
      phase = 'setup';
      values.number = Math.min(LIMITS.number.max, values.number + 1);
      note = { text: hcSavedLine(where), warn: false };
      render('hc-record');
    } else {
      note = { text: result === 'cancelled' ? HC_NOT_SAVED : HC_SAVE_FAILED, warn: true };
      render('hc-save');
    }
  };

  const discard = () => {
    frames = [];
    phase = 'setup';
    note = { text: HC_DISCARDED, warn: false };
    render('hc-record');
  };

  main.dispose = () => {
    if (disposed) return;
    disposed = true;
    if (phase === 'recording' || phase === 'starting') void props.motion.stop();
    unsubscribe();
    if (discardTimer !== undefined) clearTimeout(discardTimer);
    frames = [];
    live = null;
  };

  // ---------- pieces ----------

  const line = (iconName: 'help' | 'check' | 'close', text: string, hooks: Record<string, true>) =>
    h('p', { class: 'set-note we-line', ...hooks }, icon(iconName, 'sm'), h('span', {}, text));

  const stepper = (field: Field) => {
    const v = values[field];
    const { min, max } = LIMITS[field];
    const label = HC_FIELD_LABEL[field];
    const id = `hc-label-${field}`;
    const step = (d: number) => () => {
      const next = Math.min(max, Math.max(min, values[field] + d));
      if (next === values[field]) return;
      values[field] = next;
      render(`hc-${field}-${d < 0 ? 'down' : 'up'}`);
    };
    return h(
      'div',
      { class: 'hc-step-row', role: 'group', 'aria-labelledby': id },
      h('span', { class: 'hc-step-label', id }, label),
      h(
        'div',
        { class: 'hc-stepper' },
        h(
          'button',
          {
            type: 'button',
            class: 'hc-step-btn',
            'aria-label': `${label}: one less`,
            'data-hc-step': `${field}-down`,
            'data-focus': `hc-${field}-down`,
            disabled: v <= min,
            onclick: step(-1),
          },
          icon('minus', 'lg', { stroke: 3 }),
        ),
        h(
          'span',
          { class: 'stepper-value hc-step-num', 'data-hc-value': field, 'aria-live': 'polite' },
          field === 'number' ? String(v).padStart(2, '0') : String(v),
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'hc-step-btn',
            'aria-label': `${label}: one more`,
            'data-hc-step': `${field}-up`,
            'data-focus': `hc-${field}-up`,
            disabled: v >= max,
            onclick: step(1),
          },
          icon('plus', 'lg', { stroke: 3 }),
        ),
      ),
    );
  };

  const kindBtn = (k: HeadClipKind) =>
    h(
      'button',
      {
        type: 'button',
        class: kind === k ? 'seg-btn hc-seg active' : 'seg-btn hc-seg',
        'aria-pressed': kind === k ? 'true' : 'false',
        'data-hc-kind': k,
        'data-focus': `hc-kind-${k}`,
        onclick: () => {
          if (kind === k) return;
          kind = k;
          render(`hc-kind-${k}`);
        },
      },
      kind === k ? icon('check', 'sm') : null,
      h('span', {}, HC_KIND_LABEL[k]),
    );

  const exercisePicker = () => {
    const ex = exercise();
    const head = h(
      'button',
      {
        type: 'button',
        class: 'hc-pick',
        'aria-expanded': picking ? 'true' : 'false',
        'aria-controls': 'hc-options',
        'data-hc-exercise': true,
        'data-focus': 'hc-exercise',
        onclick: () => {
          picking = !picking;
          render('hc-exercise');
        },
      },
      h('span', { class: 'hc-pick-name' }, ex?.name ?? '–'),
      h('span', { class: 'hc-pick-change' }, HC_CHANGE),
    );
    const list = picking
      ? h(
          'ul',
          { class: 'hc-options', id: 'hc-options', 'aria-label': HC_FIELD_LABEL.exercise },
          ...exercises.map((e) =>
            h(
              'li',
              {},
              h(
                'button',
                {
                  type: 'button',
                  class: e.id === exerciseId ? 'hc-option active' : 'hc-option',
                  'aria-pressed': e.id === exerciseId ? 'true' : 'false',
                  'data-hc-option': e.id,
                  onclick: () => {
                    exerciseId = e.id;
                    picking = false;
                    render('hc-exercise');
                  },
                },
                e.id === exerciseId ? icon('check', 'sm') : null,
                h('span', {}, e.name),
              ),
            ),
          ),
        )
      : null;
    return h(
      'div',
      { class: 'hc-field' },
      h('span', { class: 'hc-step-label' }, HC_FIELD_LABEL.exercise),
      head,
      list,
    );
  };

  const form = () => {
    const guide = HC_GUIDE[kind] + (kind === 'mistakes' && counts() ? HC_GUIDE_HALF : '');
    return h(
      'div',
      { class: 'hc-form' },
      exercisePicker(),
      h(
        'div',
        { class: 'hc-field' },
        h('span', { class: 'hc-step-label', id: 'hc-label-kind' }, HC_FIELD_LABEL.kind),
        h(
          'div',
          { class: 'segmented', role: 'group', 'aria-labelledby': 'hc-label-kind' },
          kindBtn('clean'),
          kindBtn('mistakes'),
        ),
        h('p', { class: 'we-help', 'data-hc-guide': true }, guide),
      ),
      stepper('number'),
      stepper('reps'),
      kind === 'mistakes' ? stepper('drifts') : null,
      kind === 'mistakes' && counts() ? stepper('partials') : null,
      h(
        'div',
        { class: 'hc-field' },
        h('span', { class: 'hc-step-label' }, HC_FIELD_LABEL.file),
        h('p', { class: 'hc-path', 'data-hc-path': true }, path()),
      ),
    );
  };

  const noteLine = () =>
    h(
      'p',
      {
        class: note?.warn ? 'hc-note hc-note-warn' : 'hc-note',
        role: 'status',
        'data-hc-note': true,
        hidden: note === null,
      },
      note?.text ?? '',
    );

  const statusLines = () => [
    line(
      props.availability === 'available' ? 'check' : 'help',
      AIRPODS_STATUS_COPY[props.availability],
      {
        'data-hc-status': true,
      },
    ),
    denied
      ? h(
          'div',
          { class: 'we-denied-box', 'data-hc-denied': true, role: 'note' },
          h(
            'p',
            { class: 'we-line we-denied-head' },
            icon('close', 'sm'),
            h('span', {}, AIRPODS_DENIED),
          ),
          h('p', { class: 'set-note' }, AIRPODS_DENIED_HOW),
        )
      : null,
  ];

  // ---------- views ----------

  const show = (...kids: (HTMLElement | null)[]) => {
    main.setAttribute('data-hc-phase', phase);
    main.replaceChildren(
      h(
        'header',
        { class: 'top-bar' },
        backButton(() => {
          main.dispose();
          actions.onBack();
        }),
      ),
      h('h1', { class: 'page-title' }, HC_TITLE),
      ...kids.filter((k): k is HTMLElement => k !== null),
    );
  };

  const setupView = () => {
    live = null;
    const busy = phase === 'starting';
    show(
      h('p', { class: 'we-help hc-intro' }, HC_INTRO),
      ...statusLines(),
      noteLine(),
      form(),
      h(
        'button',
        {
          type: 'button',
          class: 'primary-btn hc-record',
          'data-hc-record': true,
          'data-focus': 'hc-record',
          disabled: busy || !canRecord(),
          'aria-busy': busy ? 'true' : undefined,
          onclick: () => void record(),
        },
        h('span', { class: 'hc-dot', 'aria-hidden': 'true' }),
        h('span', {}, busy ? HC_STARTING : HC_RECORD),
      ),
    );
  };

  const recordingView = () => {
    const ex = exercise();
    const timer = h(
      'p',
      { class: 'hc-timer', 'data-hc-timer': true },
      formatClock(now() - startedAt),
    );
    const framesEl = h('span', { 'data-hc-frames': true }, hcFramesLine(frames.length));
    const rate = h('span', { 'data-hc-rate': true }, hcRateLine(measureRateHz(frames)));
    const wait = h(
      'p',
      { class: 'hc-note hc-note-warn', 'data-hc-wait': true, hidden: true },
      HC_WAITING,
    );
    const link = h(
      'p',
      { class: 'hc-note hc-note-warn', 'data-hc-link': true, hidden: !linkLost },
      HC_LINK_LOST,
    );
    live = { timer, frames: framesEl, rate, wait, link };
    show(
      h(
        'p',
        { class: 'hc-rec-line' },
        h('span', { class: 'hc-dot hc-dot-live', 'aria-hidden': 'true' }),
        h('span', {}, `${ex?.name ?? ''} · ${clipLabel(kind, values.number)}`),
      ),
      timer,
      h('p', { class: 'hc-stats' }, framesEl, h('span', { 'aria-hidden': 'true' }, ' · '), rate),
      wait,
      link,
      h(
        'button',
        {
          type: 'button',
          class: 'hc-stop',
          'data-hc-stop': true,
          'data-focus': 'hc-stop',
          onclick: () => finish(null, false),
        },
        h('span', { class: 'hc-square', 'aria-hidden': 'true' }),
        h('span', {}, HC_STOP),
      ),
    );
  };

  const reviewView = () => {
    live = null;
    const ms = clipDurationMs(frames) || stoppedAt - startedAt;
    const short = ms < SHORT_CLIP_MS || frames.length < MIN_FRAMES;
    const discardBtn = h(
      'button',
      {
        type: 'button',
        class: 'ghost-btn danger hc-discard',
        'data-hc-discard': true,
        'data-focus': 'hc-discard',
      },
      h('span', {}, HC_DISCARD),
    );
    const disarm = () => {
      if (discardTimer !== undefined) clearTimeout(discardTimer);
      discardTimer = undefined;
      discardBtn.removeAttribute('data-armed');
      discardBtn.replaceChildren(h('span', {}, HC_DISCARD));
    };
    discardBtn.addEventListener('click', () => {
      if (discardBtn.getAttribute('data-armed') !== null) {
        disarm();
        discard();
        return;
      }
      discardBtn.setAttribute('data-armed', 'true');
      discardBtn.replaceChildren(h('span', {}, HC_DISCARD_ARMED));
      discardTimer = setTimeout(disarm, DISCARD_CONFIRM_MS);
    });
    show(
      h(
        'div',
        { class: 'hc-summary', 'data-hc-summary': true },
        h('p', { class: 'hc-summary-time' }, formatClock(ms)),
        h(
          'p',
          { class: 'hc-stats' },
          h('span', { 'data-hc-frames': true }, hcFramesLine(frames.length)),
          h('span', { 'aria-hidden': 'true' }, ' · '),
          h('span', { 'data-hc-rate': true }, hcRateLine(measureRateHz(frames))),
        ),
        short ? h('p', { class: 'hc-note hc-note-warn', 'data-hc-short': true }, HC_SHORT) : null,
      ),
      noteLine(),
      form(),
      h(
        'div',
        { class: 'hc-actions' },
        h(
          'button',
          {
            type: 'button',
            class: 'primary-btn hc-save',
            'data-hc-save': true,
            'data-focus': 'hc-save',
            onclick: () => void save(),
          },
          h('span', {}, HC_SAVE),
        ),
        discardBtn,
      ),
    );
  };

  /** Re-renders the phase's view and puts focus back on the control that was used. */
  function render(focusKey?: string) {
    if (disposed) return;
    if (!props.native) {
      main.setAttribute('data-hc-phase', 'setup');
      main.replaceChildren(
        h(
          'header',
          { class: 'top-bar' },
          backButton(() => actions.onBack()),
        ),
        h('h1', { class: 'page-title' }, HC_TITLE),
        line('help', IPHONE_ONLY_LINE, { 'data-hc-pwa': true }),
      );
      return;
    }
    if (phase === 'recording') recordingView();
    else if (phase === 'review') reviewView();
    else setupView();
    if (focusKey) {
      const el = (main as Partial<HTMLElement>).querySelector?.<HTMLElement>(
        `[data-focus="${focusKey}"]`,
      );
      if (el && !el.hasAttribute('disabled')) el.focus();
    }
  }

  render();
  return main;
}
