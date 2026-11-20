/// <reference types="node" />
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FORMAT, FORMAT_VERSION } from '../../../fixtures/headmotion/gen-synthetic.mjs';
import type { HeadFrame } from '../../core/types';
import { isHeadFrame } from '../../native/headMotion';
import {
  GAP_MS,
  HEAD_CLIP_FORMAT,
  HEAD_CLIP_VERSION,
  buildHeadClip,
  clipDurationMs,
  clipFolderFromName,
  clipLabel,
  formatClock,
  headClipFileName,
  headClipPath,
  headClipText,
  measureRateHz,
  type HeadClipInput,
} from './headClipFile';

const FIX = join(process.cwd(), 'fixtures/headmotion/synthetic');
const fixtureFrames = (rel: string): HeadFrame[] =>
  (JSON.parse(readFileSync(join(FIX, rel), 'utf8')) as { frames: HeadFrame[] }).frames;

/** Same name rule as src/native/headMotion.fixtures.test.ts. */
const NAME =
  /^(?<label>[a-z0-9-]+)__reps-(?<reps>\d+)__drifts-(?<drifts>\d+)(?:__partials-(?<partials>\d+))?\.json$/;

const frame = (t: number): HeadFrame => ({
  t,
  q: [0, 0, 0, 1],
  acc: [0, 0, 0],
  grav: [0, 0, -1],
});
/** n frames every `step` ms from t0. */
const evenly = (n: number, step: number, t0 = 0) =>
  Array.from({ length: n }, (_, i) => frame(t0 + i * step));

const INPUT: HeadClipInput = {
  exercise: 'shrug',
  exerciseId: 'Dumbbell_Shrug',
  kind: 'clean',
  number: 1,
  reps: 12,
  drifts: 0,
  partials: 0,
  frames: evenly(300, 40, 1_763_000_000_000),
};

describe('format constants', () => {
  it('match the fixture generator', () => {
    expect(HEAD_CLIP_FORMAT).toBe(FORMAT);
    expect(HEAD_CLIP_VERSION).toBe(FORMAT_VERSION);
  });
});

describe('clipLabel / headClipFileName / headClipPath', () => {
  it('labels are kind + two-digit number', () => {
    expect(clipLabel('clean', 1)).toBe('clean-01');
    expect(clipLabel('mistakes', 12)).toBe('mistakes-12');
    expect(clipLabel('clean', 0)).toBe('clean-01');
    expect(clipLabel('clean', 2.7)).toBe('clean-03');
  });

  it('follows the README rule, partials only when there are some', () => {
    expect(headClipFileName({ label: 'clean-01', reps: 12, drifts: 0, partials: 0 })).toBe(
      'clean-01__reps-12__drifts-0.json',
    );
    expect(headClipFileName({ label: 'mistakes-02', reps: 12, drifts: 2, partials: 2 })).toBe(
      'mistakes-02__reps-12__drifts-2__partials-2.json',
    );
    expect(headClipPath({ exercise: 'shrug', label: 'clean-01', reps: 12, drifts: 0 })).toBe(
      'shrug/clean-01__reps-12__drifts-0.json',
    );
  });

  it('every name it makes passes the fixture test regex', () => {
    for (const [reps, drifts, partials] of [
      [0, 0, 0],
      [12, 3, 2],
      [30, 0, 1],
    ] as const) {
      const name = headClipFileName({ label: 'mistakes-03', reps, drifts, partials });
      const m = NAME.exec(name);
      expect(m, name).not.toBeNull();
      expect(Number(m?.groups?.partials ?? 0)).toBe(partials);
    }
  });

  it('clamps bad counts to whole numbers ≥ 0', () => {
    expect(headClipFileName({ label: 'clean-01', reps: -3, drifts: 1.6, partials: NaN })).toBe(
      'clean-01__reps-0__drifts-2.json',
    );
  });
});

describe('clipFolderFromName', () => {
  it('makes a short folder slug from a catalog name', () => {
    expect(clipFolderFromName('Dumbbell Shrug')).toBe('dumbbell-shrug');
    expect(clipFolderFromName('  Push-Ups (Close Grip)! ')).toBe('push-ups-close-grip');
    expect(clipFolderFromName('')).toBe('exercise');
  });
});

describe('measureRateHz', () => {
  it('is null with fewer than two frames', () => {
    expect(measureRateHz([])).toBeNull();
    expect(measureRateHz([frame(0)])).toBeNull();
  });

  it('reads an even 25 Hz and 50 Hz stream', () => {
    expect(measureRateHz(evenly(100, 40))).toBe(25);
    expect(measureRateHz(evenly(100, 20))).toBe(50);
  });

  it('leaves out AirPods-out gaps longer than GAP_MS', () => {
    const frames = [...evenly(50, 40), ...evenly(50, 40, 49 * 40 + GAP_MS + 3000)];
    expect(measureRateHz(frames)).toBe(25);
  });

  it('is null when every interval is a gap', () => {
    expect(measureRateHz([frame(0), frame(GAP_MS + 1)])).toBeNull();
  });

  it('measures the synthetic clips at their own rates', () => {
    expect(measureRateHz(fixtureFrames('curl/still-50hz__reps-10__drifts-0.json'))).toBe(50);
    expect(measureRateHz(fixtureFrames('curl/dropout-50hz__reps-10__drifts-0.json'))).toBe(50);
    const jitter = measureRateHz(fixtureFrames('curl/still-25hz-jitter__reps-10__drifts-0.json'));
    expect(jitter).toBeGreaterThan(23.5);
    expect(jitter).toBeLessThan(25.5);
  });
});

describe('clipDurationMs / formatClock', () => {
  it('is last t − first t', () => {
    expect(clipDurationMs([])).toBe(0);
    expect(clipDurationMs(evenly(11, 100, 5000))).toBe(1000);
  });

  it('formats m:ss', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(9_999)).toBe('0:09');
    expect(formatClock(75_000)).toBe('1:15');
    expect(formatClock(-5)).toBe('0:00');
  });
});

describe('buildHeadClip', () => {
  it('builds the v1 shape: format, v, meta (source airpods, no truth), frames', () => {
    const clip = buildHeadClip(INPUT);
    expect(Object.keys(clip)).toEqual(['format', 'v', 'meta', 'frames']);
    expect(clip.format).toBe('gym-clean.headmotion');
    expect(clip.v).toBe(1);
    expect(clip.meta).toEqual({
      source: 'airpods',
      exercise: 'shrug',
      exerciseId: 'Dumbbell_Shrug',
      label: 'clean-01',
      reps: 12,
      drifts: 0,
      partials: 0,
      rateHz: 25,
    });
    expect('truth' in clip.meta).toBe(false);
    expect(clip.frames).toHaveLength(300);
  });

  it('a clean clip never carries drifts or partials', () => {
    const clip = buildHeadClip({ ...INPUT, drifts: 3, partials: 2 });
    expect(clip.meta.drifts).toBe(0);
    expect(clip.meta.partials).toBe(0);
  });

  it('a mistakes clip keeps them', () => {
    const clip = buildHeadClip({ ...INPUT, kind: 'mistakes', number: 2, drifts: 3, partials: 2 });
    expect(clip.meta.label).toBe('mistakes-02');
    expect(clip.meta.drifts).toBe(3);
    expect(clip.meta.partials).toBe(2);
  });

  it('rounds like the generator and keeps t strictly increasing', () => {
    const frames: HeadFrame[] = [
      { t: 1000.04, q: [0.1234567, 0, 0, 0.9923546], acc: [0.123456, 0, 0], grav: [0, 0, -1] },
      { t: 1000.01, q: [0, 0, 0, 1], acc: [0, 0, 0], grav: [0, 0, -1] }, // same after rounding
      { t: 999, q: [0, 0, 0, 1], acc: [0, 0, 0], grav: [0, 0, -1] }, // earlier: dropped
      { t: 1040.06, q: [0, 0, 0, 1], acc: [0, 0, 0], grav: [0, 0, -1.000004] },
    ];
    const clip = buildHeadClip({ ...INPUT, frames });
    expect(clip.frames.map((f) => f.t)).toEqual([1000, 1040.1]);
    expect(clip.frames[0]?.q).toEqual([0.123457, 0, 0, 0.992355]);
    expect(clip.frames[0]?.acc).toEqual([0.12346, 0, 0]);
    expect(clip.frames[1]?.grav).toEqual([0, 0, -1]);
  });

  it('drops malformed frames and copies the rest (no shared arrays with the input)', () => {
    const good = frame(10);
    const bad = { t: 20, q: [0, 0, 1], acc: [0, 0, 0], grav: [0, 0, -1] } as unknown as HeadFrame;
    const clip = buildHeadClip({ ...INPUT, frames: [good, bad, frame(30)] });
    expect(clip.frames.map((f) => f.t)).toEqual([10, 30]);
    expect(clip.frames[0]?.q).not.toBe(good.q);
  });

  it('rateHz is 0 when it cannot be measured (the screen only saves clips with a rate)', () => {
    const clip = buildHeadClip({ ...INPUT, frames: [frame(0), frame(GAP_MS + 10)] });
    expect(clip.meta.rateHz).toBe(0);
  });
});

describe('headClipText', () => {
  it('parses back to the same clip, one frame per line, only the four top keys', () => {
    const clip = buildHeadClip(INPUT);
    const text = headClipText(clip);
    expect(JSON.parse(text)).toEqual(clip);
    expect(text.endsWith('\n')).toBe(true);
    const frameLines = text.split('\n').filter((l) => l.trimStart().startsWith('{"t":'));
    expect(frameLines).toHaveLength(300);
    expect(Object.keys(JSON.parse(text) as object).sort()).toEqual([
      'format',
      'frames',
      'meta',
      'v',
    ]);
  });

  it('a real-looking clip passes the same rules as src/native/headMotion.fixtures.test.ts', () => {
    // Replay every synthetic clip's frames through the recorder's builder.
    for (const folder of readdirSync(FIX)) {
      for (const file of readdirSync(join(FIX, folder))) {
        const frames = fixtureFrames(`${folder}/${file}`);
        const clip = buildHeadClip({
          ...INPUT,
          exercise: folder,
          kind: 'mistakes',
          drifts: 2,
          partials: 1,
          frames,
        });
        const back = JSON.parse(headClipText(clip)) as typeof clip;
        const name = headClipFileName(back.meta);
        const g = NAME.exec(name)?.groups ?? {};
        expect(back.meta.label).toBe(g.label);
        expect(back.meta.reps).toBe(Number(g.reps));
        expect(back.meta.drifts).toBe(Number(g.drifts));
        expect(back.meta.partials).toBe(Number(g.partials ?? 0));
        expect(back.meta.rateHz).toBeGreaterThan(0);
        expect(back.frames.length).toBeGreaterThan(100);
        let last = -Infinity;
        for (const f of back.frames) {
          expect(isHeadFrame(f)).toBe(true);
          expect(f.t).toBeGreaterThan(last);
          last = f.t;
          expect(Math.hypot(...f.q)).toBeCloseTo(1, 4);
          expect(Math.hypot(...f.grav)).toBeCloseTo(1, 2);
          expect(Object.keys(f).sort()).toEqual(['acc', 'grav', 'q', 't']);
        }
      }
    }
  });
});
