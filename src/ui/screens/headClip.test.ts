/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkHealthCopy } from '../../core/health/copy';
import { checkCopy } from '../../core/trainer/replies';
import type { HeadFrame } from '../../core/types';
import { IPHONE_ONLY_LINE } from '../../core/watch/copy';
import { createFakeHeadMotion } from '../../native/fakeHeadMotion';
import {
  createHeadMotion,
  type HeadMotionBridge,
  type HeadMotionConnection,
  type HeadMotionStartResult,
  type HeadMotionStopReason,
} from '../../native/headMotion';
import type { SaveResult } from '../saveFile';
import { AIRPODS_DENIED, AIRPODS_STATUS_COPY } from './airpodsSettings';
import {
  DISCARD_CONFIRM_MS,
  HC_AUTO_STOPPED,
  HC_DISCARD_ARMED,
  HC_DISCARDED,
  HC_LINK_LOST,
  HC_NO_FRAMES,
  HC_NOT_SAVED,
  HC_SAVE_FAILED,
  HC_SAY_START,
  HC_SAY_STOP,
  HC_SHORT,
  HC_START_FAILED,
  HC_STREAM_ENDED,
  MAX_CLIP_MS,
  TICK_MS,
  WAIT_HINT_MS,
  headClipCopy,
  headClipScreen,
  hcSavedLine,
  type HeadClipExercise,
  type HeadClipMotion,
  type HeadClipProps,
} from './headClip';
import { asFake, useFakeDom, type FakeEl } from './testDom';

useFakeDom();

const GENDERED = /\b(he|she|his|her|him|hers|himself|herself|owner)\b/i;
const MEDICAL = /\b(injur\w*|pain|diagnos\w*|posture problem|spine|vertebra\w*|strain)\b/i;

const EXERCISES: HeadClipExercise[] = [
  { id: 'Dumbbell_Bicep_Curl', name: 'Dumbbell Bicep Curl', folder: 'curl' },
  { id: 'Dumbbell_Shrug', name: 'Dumbbell Shrug', folder: 'shrug', counts: true },
];

/** A controllable stand-in for the HeadMotion API. */
function fakeMotion(startResult: HeadMotionStartResult = { ok: true }) {
  const frameSubs = new Set<(f: HeadFrame) => void>();
  const stopSubs = new Set<(r: HeadMotionStopReason) => void>();
  const linkSubs = new Set<(c: HeadMotionConnection) => void>();
  const calls: string[] = [];
  const motion: HeadClipMotion = {
    start: () => {
      calls.push('start');
      return Promise.resolve(startResult);
    },
    stop: () => {
      calls.push('stop');
      return Promise.resolve();
    },
    onFrame: (cb) => (frameSubs.add(cb), () => void frameSubs.delete(cb)),
    onStopped: (cb) => (stopSubs.add(cb), () => void stopSubs.delete(cb)),
    onConnection: (cb) => (linkSubs.add(cb), () => void linkSubs.delete(cb)),
  };
  return {
    motion,
    calls,
    subs: () => frameSubs.size + stopSubs.size + linkSubs.size,
    emit: (fs: HeadFrame[]) => fs.forEach((f) => [...frameSubs].forEach((cb) => cb(f))),
    stopped: (r: HeadMotionStopReason) => [...stopSubs].forEach((cb) => cb(r)),
    link: (c: HeadMotionConnection) => [...linkSubs].forEach((cb) => cb(c)),
  };
}

const frame = (t: number): HeadFrame => ({
  t,
  q: [0, 0, 0, 1],
  acc: [0, 0, 0],
  grav: [0, 0, -1],
});
const evenly = (n: number, step: number, t0 = 1_763_000_000_000) =>
  Array.from({ length: n }, (_, i) => frame(t0 + i * step));

let clock = 0;
const flush = () => vi.advanceTimersByTimeAsync(0);

function render(
  over: Partial<HeadClipProps> = {},
  save: (name: string, text: string) => Promise<SaveResult> = () => Promise.resolve('shared'),
) {
  const m = fakeMotion();
  const calls = {
    back: 0,
    said: [] as string[],
    saved: [] as { name: string; text: string }[],
  };
  const screen = headClipScreen(
    {
      native: true,
      availability: 'available',
      authorization: 'granted',
      exercises: EXERCISES,
      motion: m.motion,
      now: () => clock,
      ...over,
    },
    {
      onBack: () => calls.back++,
      onSave: (name, text) => {
        calls.saved.push({ name, text });
        return save(name, text);
      },
      onSpeak: (t) => calls.said.push(t),
    },
  );
  return { el: asFake(screen), screen, calls, m };
}

const all = (el: FakeEl, name: string, value?: string) =>
  el.find((e) => (value === undefined ? e.hasAttribute(name) : e.getAttribute(name) === value));
const one = (el: FakeEl, name: string, value?: string) => {
  const hit = all(el, name, value)[0];
  if (!hit) throw new Error(`no [${name}${value === undefined ? '' : `=${value}`}]`);
  return hit;
};
const has = (el: FakeEl, name: string, value?: string) => all(el, name, value).length > 0;
const text = (el: FakeEl, name: string, value?: string) => one(el, name, value).textContent;
const phase = (el: FakeEl) => el.getAttribute('data-hc-phase');

beforeEach(() => {
  vi.useFakeTimers();
  clock = 1_000_000;
});
afterEach(() => {
  vi.useRealTimers();
});

/** Record, deliver `frames` over `ms`, Stop. */
async function recordClip(r: ReturnType<typeof render>, frames: HeadFrame[], ms = 24_000) {
  one(r.el, 'data-hc-record').click();
  await flush();
  r.m.emit(frames);
  clock += ms;
  await vi.advanceTimersByTimeAsync(TICK_MS);
  one(r.el, 'data-hc-stop').click();
}

describe('head clip copy', () => {
  it('passes checkCopy, the M11 list, the anyone-scan and has no medical words', () => {
    for (const s of headClipCopy()) {
      expect(checkCopy(s).hits, s).toEqual([]);
      expect(checkHealthCopy(s).hits, s).toEqual([]);
      expect(s, s).not.toMatch(GENDERED);
      expect(s, s).not.toMatch(MEDICAL);
    }
  });
});

describe('setup', () => {
  it('PWA: only the iPhone-app line, no Record', () => {
    const { el } = render({ native: false });
    expect(text(el, 'data-hc-pwa')).toContain(IPHONE_ONLY_LINE);
    expect(has(el, 'data-hc-record')).toBe(false);
  });

  it('shows the AirPods state, the first exercise, Clean, and the file name', () => {
    const { el } = render();
    expect(phase(el)).toBe('setup');
    expect(text(el, 'data-hc-status')).toContain(AIRPODS_STATUS_COPY.available);
    expect(text(el, 'data-hc-exercise')).toContain('Dumbbell Bicep Curl');
    expect(one(el, 'data-hc-kind', 'clean').getAttribute('aria-pressed')).toBe('true');
    expect(text(el, 'data-hc-path')).toBe('curl/clean-01__reps-12__drifts-0.json');
    expect(has(el, 'data-hc-value', 'drifts')).toBe(false);
    expect(one(el, 'data-hc-record').hasAttribute('disabled')).toBe(false);
  });

  it('picks another exercise from the list', () => {
    const { el } = render();
    expect(has(el, 'data-hc-option')).toBe(false);
    one(el, 'data-hc-exercise').click();
    expect(one(el, 'data-hc-exercise').getAttribute('aria-expanded')).toBe('true');
    one(el, 'data-hc-option', 'Dumbbell_Shrug').click();
    expect(has(el, 'data-hc-option')).toBe(false);
    expect(text(el, 'data-hc-exercise')).toContain('Dumbbell Shrug');
    expect(text(el, 'data-hc-path')).toBe('shrug/clean-01__reps-12__drifts-0.json');
  });

  it('Mistakes adds head mistakes, and half reps only for a counted exercise', () => {
    const { el } = render();
    one(el, 'data-hc-kind', 'mistakes').click();
    expect(has(el, 'data-hc-value', 'drifts')).toBe(true);
    expect(has(el, 'data-hc-value', 'partials')).toBe(false);
    expect(text(el, 'data-hc-path')).toBe('curl/mistakes-01__reps-12__drifts-3.json');
    one(el, 'data-hc-exercise').click();
    one(el, 'data-hc-option', 'Dumbbell_Shrug').click();
    expect(has(el, 'data-hc-value', 'partials')).toBe(true);
    expect(text(el, 'data-hc-path')).toBe('shrug/mistakes-01__reps-12__drifts-3__partials-2.json');
    expect(text(el, 'data-hc-guide')).toContain('half reps');
  });

  it('steppers change the counts within their limits', () => {
    const { el } = render();
    one(el, 'data-hc-step', 'reps-up').click();
    one(el, 'data-hc-step', 'number-up').click();
    expect(text(el, 'data-hc-value', 'reps')).toBe('13');
    expect(text(el, 'data-hc-value', 'number')).toBe('02');
    expect(one(el, 'data-hc-step', 'number-up').hasAttribute('disabled')).toBe(false);
    one(el, 'data-hc-step', 'number-down').click();
    expect(one(el, 'data-hc-step', 'number-down').hasAttribute('disabled')).toBe(true);
    one(el, 'data-hc-step', 'number-down').click(); // disabled: stays 1
    expect(text(el, 'data-hc-value', 'number')).toBe('01');
    expect(text(el, 'data-hc-path')).toBe('curl/clean-01__reps-13__drifts-0.json');
  });

  it('Record is off without head motion or with motion access off', () => {
    expect(
      one(render({ availability: 'unsupported' }).el, 'data-hc-record').hasAttribute('disabled'),
    ).toBe(true);
    const denied = render({ authorization: 'denied' }).el;
    expect(has(denied, 'data-hc-denied')).toBe(true);
    expect(one(denied, 'data-hc-record').hasAttribute('disabled')).toBe(true);
    expect(one(render({ exercises: [] }).el, 'data-hc-record').hasAttribute('disabled')).toBe(true);
  });

  it('No AirPods yet still lets you record (they may go in before the set)', () => {
    const { el } = render({ availability: 'noAirPods' });
    expect(text(el, 'data-hc-status')).toContain(AIRPODS_STATUS_COPY.noAirPods);
    expect(one(el, 'data-hc-record').hasAttribute('disabled')).toBe(false);
  });
});

describe('recording', () => {
  it('starts, says "Recording.", counts frames and the rate, stops and says "Stopped."', async () => {
    const r = render();
    one(r.el, 'data-hc-record').click();
    expect(phase(r.el)).toBe('starting');
    await flush();
    expect(phase(r.el)).toBe('recording');
    expect(r.m.calls).toEqual(['start']);
    expect(r.calls.said).toEqual([HC_SAY_START]);
    r.m.emit(evenly(250, 40));
    clock += 10_000;
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(text(r.el, 'data-hc-timer')).toBe('0:10');
    expect(text(r.el, 'data-hc-frames')).toBe('250 frames');
    expect(text(r.el, 'data-hc-rate')).toBe('25.0 Hz');
    one(r.el, 'data-hc-stop').click();
    expect(r.m.calls).toEqual(['start', 'stop']);
    expect(r.calls.said).toEqual([HC_SAY_START, HC_SAY_STOP]);
    expect(phase(r.el)).toBe('review');
    expect(r.m.subs()).toBe(0);
  });

  it('shows the waiting line when no frame comes in', async () => {
    const r = render();
    one(r.el, 'data-hc-record').click();
    await flush();
    expect(one(r.el, 'data-hc-wait').hasAttribute('hidden')).toBe(true);
    clock += WAIT_HINT_MS;
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(one(r.el, 'data-hc-wait').hasAttribute('hidden')).toBe(false);
    r.m.emit([frame(1)]);
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(one(r.el, 'data-hc-wait').hasAttribute('hidden')).toBe(true);
  });

  it('shows the disconnected line while AirPods are out', async () => {
    const r = render();
    one(r.el, 'data-hc-record').click();
    await flush();
    r.m.link('disconnected');
    expect(one(r.el, 'data-hc-link').hasAttribute('hidden')).toBe(false);
    expect(text(r.el, 'data-hc-link')).toBe(HC_LINK_LOST);
    r.m.link('connected');
    expect(one(r.el, 'data-hc-link').hasAttribute('hidden')).toBe(true);
  });

  it('Stop with no frames goes back to setup with a note', async () => {
    const r = render();
    one(r.el, 'data-hc-record').click();
    await flush();
    one(r.el, 'data-hc-stop').click();
    expect(phase(r.el)).toBe('setup');
    expect(text(r.el, 'data-hc-note')).toBe(HC_NO_FRAMES);
  });

  it('a failed start says why and records nothing', async () => {
    for (const code of ['denied', 'unsupported', 'failed'] as const) {
      const m = fakeMotion({ ok: false, code });
      const el = asFake(
        headClipScreen(
          {
            native: true,
            availability: 'available',
            authorization: 'prompt',
            exercises: EXERCISES,
            motion: m.motion,
          },
          { onBack: () => undefined, onSave: () => Promise.resolve('shared') },
        ),
      );
      one(el, 'data-hc-record').click();
      await flush();
      expect(phase(el)).toBe('setup');
      expect(text(el, 'data-hc-note')).toBe(HC_START_FAILED[code]);
      expect(m.subs()).toBe(0);
      expect(has(el, 'data-hc-denied')).toBe(code === 'denied');
    }
  });

  it('a denial at the iOS prompt mid-recording ends it and shows the access box', async () => {
    const r = render({ authorization: 'prompt' });
    one(r.el, 'data-hc-record').click();
    await flush();
    r.m.stopped('denied');
    expect(phase(r.el)).toBe('setup');
    expect(text(r.el, 'data-hc-note')).toBe(AIRPODS_DENIED);
    expect(has(r.el, 'data-hc-denied')).toBe(true);
  });

  it('a stream that ends by itself keeps what came in for review', async () => {
    const r = render();
    one(r.el, 'data-hc-record').click();
    await flush();
    r.m.emit(evenly(200, 40));
    r.m.stopped('failed');
    expect(phase(r.el)).toBe('review');
    expect(text(r.el, 'data-hc-note')).toBe(HC_STREAM_ENDED);
  });

  it('stops by itself at the time limit', async () => {
    const r = render();
    one(r.el, 'data-hc-record').click();
    await flush();
    r.m.emit(evenly(300, 40));
    clock += MAX_CLIP_MS;
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(phase(r.el)).toBe('review');
    expect(text(r.el, 'data-hc-note')).toBe(HC_AUTO_STOPPED);
    expect(r.m.calls).toEqual(['start', 'stop']);
  });

  it('Back while recording stops the stream, drops frames and leaves', async () => {
    const r = render();
    one(r.el, 'data-hc-record').click();
    await flush();
    r.m.emit(evenly(50, 40));
    one(r.el, 'data-back').click();
    expect(r.calls.back).toBe(1);
    expect(r.m.calls).toEqual(['start', 'stop']);
    expect(r.m.subs()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('dispose() mid-start: a late start answer changes nothing', async () => {
    const r = render();
    one(r.el, 'data-hc-record').click();
    r.screen.dispose();
    r.screen.dispose();
    await flush();
    expect(r.m.subs()).toBe(0);
    expect(r.calls.said).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('review + save', () => {
  it('shows duration, frames and rate; Save hands main the README name and v1 JSON', async () => {
    const r = render();
    one(r.el, 'data-hc-exercise').click();
    one(r.el, 'data-hc-option', 'Dumbbell_Shrug').click();
    await recordClip(r, evenly(600, 40));
    expect(text(r.el, 'data-hc-summary')).toContain('0:23');
    expect(text(r.el, 'data-hc-frames')).toBe('600 frames');
    expect(text(r.el, 'data-hc-rate')).toBe('25.0 Hz');
    expect(has(r.el, 'data-hc-short')).toBe(false);
    // The counts can still be fixed after the set.
    one(r.el, 'data-hc-step', 'reps-down').click();
    one(r.el, 'data-hc-save').click();
    await flush();
    expect(r.calls.saved).toHaveLength(1);
    const saved = r.calls.saved[0];
    expect(saved?.name).toBe('clean-01__reps-11__drifts-0.json');
    const json = JSON.parse(saved?.text ?? '') as Record<string, unknown> & {
      meta: Record<string, unknown>;
      frames: unknown[];
    };
    expect(Object.keys(json)).toEqual(['format', 'v', 'meta', 'frames']);
    expect(json.meta).toEqual({
      source: 'airpods',
      exercise: 'shrug',
      exerciseId: 'Dumbbell_Shrug',
      label: 'clean-01',
      reps: 11,
      drifts: 0,
      partials: 0,
      rateHz: 25,
    });
    expect(json.frames).toHaveLength(600);
    // Saved: back to setup, next clip number, frames gone.
    expect(phase(r.el)).toBe('setup');
    expect(text(r.el, 'data-hc-note')).toBe(hcSavedLine('shrug/clean-01__reps-11__drifts-0.json'));
    expect(text(r.el, 'data-hc-value', 'number')).toBe('02');
  });

  it('a short clip says so but can still be saved', async () => {
    const r = render();
    await recordClip(r, evenly(50, 40), 2000);
    expect(text(r.el, 'data-hc-short')).toBe(HC_SHORT);
    expect(has(r.el, 'data-hc-save')).toBe(true);
  });

  it('a cancelled share sheet keeps the clip; a failed save says so', async () => {
    const r = render({}, () => Promise.resolve('cancelled'));
    await recordClip(r, evenly(300, 40));
    one(r.el, 'data-hc-save').click();
    await flush();
    expect(phase(r.el)).toBe('review');
    expect(text(r.el, 'data-hc-note')).toBe(HC_NOT_SAVED);

    const f = render({}, () => Promise.reject(new Error('nope')));
    await recordClip(f, evenly(300, 40));
    one(f.el, 'data-hc-save').click();
    await flush();
    expect(phase(f.el)).toBe('review');
    expect(text(f.el, 'data-hc-note')).toBe(HC_SAVE_FAILED);
  });

  it('Discard takes two taps; the first one disarms after a few seconds', async () => {
    const r = render();
    await recordClip(r, evenly(300, 40));
    one(r.el, 'data-hc-discard').click();
    expect(one(r.el, 'data-hc-discard').hasAttribute('data-armed')).toBe(true);
    expect(text(r.el, 'data-hc-discard')).toBe(HC_DISCARD_ARMED);
    await vi.advanceTimersByTimeAsync(DISCARD_CONFIRM_MS);
    expect(one(r.el, 'data-hc-discard').hasAttribute('data-armed')).toBe(false);
    one(r.el, 'data-hc-discard').click();
    one(r.el, 'data-hc-discard').click();
    expect(phase(r.el)).toBe('setup');
    expect(text(r.el, 'data-hc-note')).toBe(HC_DISCARDED);
    expect(r.calls.saved).toEqual([]);
  });
});

describe('nothing persisted', () => {
  it('a whole record → save never touches storage', async () => {
    const g = globalThis as Record<string, unknown>;
    const keys = ['indexedDB', 'localStorage', 'sessionStorage', 'fetch'] as const;
    // Descriptors, not values: reading Node's localStorage getter prints a warning.
    const saved = keys.map((k) => [k, Object.getOwnPropertyDescriptor(g, k)] as const);
    for (const k of keys) {
      Object.defineProperty(g, k, {
        configurable: true,
        get() {
          throw new Error(`${k} touched`);
        },
      });
    }
    try {
      const r = render();
      await recordClip(r, evenly(300, 40));
      one(r.el, 'data-hc-save').click();
      await flush();
      expect(phase(r.el)).toBe('setup');
    } finally {
      for (const [k, d] of saved) {
        if (d) Object.defineProperty(g, k, d);
        else Reflect.deleteProperty(g, k);
      }
    }
  });

  it('the source has no storage, network or logging calls', () => {
    const src = readFileSync(new URL('./headClip.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/indexedDB|localStorage|sessionStorage|fetch\(|console\.|devlog|db\./i);
  });
});

describe('with the real HeadMotion wrapper and the plugin fake', () => {
  it('records frames the plugin sends and stops the plugin', async () => {
    const fake = createFakeHeadMotion();
    const motion = createHeadMotion(fake.plugin as unknown as HeadMotionBridge);
    const r = render({ motion });
    one(r.el, 'data-hc-record').click();
    await flush();
    expect(fake.state.streaming).toBe(true);
    fake.state.emit(evenly(150, 20));
    clock += 3000;
    await vi.advanceTimersByTimeAsync(TICK_MS);
    expect(text(r.el, 'data-hc-frames')).toBe('150 frames');
    expect(text(r.el, 'data-hc-rate')).toBe('50.0 Hz');
    one(r.el, 'data-hc-stop').click();
    await flush();
    expect(fake.state.streaming).toBe(false);
    expect(fake.state.calls).toEqual(['start', 'stop']);
  });
});
