// M14 task 4: every head-motion clip in fixtures/headmotion is a valid v1 file whose name matches
// its meta, and the synthetic clips are exactly what the generator makes (byte for byte).
import { describe, expect, it } from 'vitest';
import { FORMAT, FORMAT_VERSION, generateAll } from '../../fixtures/headmotion/gen-synthetic.mjs';
import { isHeadFrame } from './headMotion';

const RAW = import.meta.glob<string>('../../fixtures/headmotion/**/*.json', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const PREFIX = '../../fixtures/headmotion/';
const NAME =
  /^(?<label>[a-z0-9-]+)__reps-(?<reps>\d+)__drifts-(?<drifts>\d+)(?:__partials-(?<partials>\d+))?\.json$/;

type Meta = Record<string, unknown> & {
  source: string;
  exercise: string;
  exerciseId: string;
  label: string;
  reps: number;
  drifts: number;
  partials?: number;
  rateHz: number;
};

const clips = Object.entries(RAW).map(([path, text]) => ({
  rel: path.slice(PREFIX.length),
  text,
  json: JSON.parse(text) as { format: unknown; v: unknown; meta: Meta; frames: unknown[] },
}));

describe('head-motion fixtures', () => {
  it('has the synthetic set', () => {
    expect(clips.filter((c) => c.rel.startsWith('synthetic/')).length).toBeGreaterThanOrEqual(12);
  });

  it.each(clips.map((c) => [c.rel, c] as const))('%s is a valid v1 clip', (rel, c) => {
    expect(c.json.format).toBe(FORMAT);
    expect(c.json.v).toBe(FORMAT_VERSION);

    // Name ↔ meta.
    const parts = rel.split('/');
    const file = parts.at(-1) ?? '';
    const folder = parts.at(-2);
    const m = NAME.exec(file);
    expect(m, `file name ${file}`).not.toBeNull();
    const g = m?.groups ?? {};
    const meta = c.json.meta;
    expect(meta.exercise).toBe(folder);
    expect(meta.label).toBe(g.label);
    expect(meta.reps).toBe(Number(g.reps));
    expect(meta.drifts).toBe(Number(g.drifts));
    expect(meta.partials ?? 0).toBe(Number(g.partials ?? 0));
    expect(typeof meta.exerciseId).toBe('string');
    expect(meta.rateHz).toBeGreaterThan(0);
    expect(['synthetic', 'airpods']).toContain(meta.source);
    if (rel.startsWith('synthetic/')) {
      expect(meta.source).toBe('synthetic');
      expect(meta.label).toContain(`-${meta.rateHz}hz`);
    }

    // Frames: HeadFrame[], strictly increasing t, unit quaternions, gravity about 1 g.
    const frames = c.json.frames;
    expect(frames.length).toBeGreaterThan(100);
    let last = -Infinity;
    for (const f of frames) {
      expect(isHeadFrame(f)).toBe(true);
      if (!isHeadFrame(f)) return;
      expect(f.t).toBeGreaterThan(last);
      last = f.t;
      expect(Math.hypot(...f.q)).toBeCloseTo(1, 4);
      expect(Math.hypot(...f.grav)).toBeCloseTo(1, 2);
    }
  });

  it('numbers only: no keys beyond the format', () => {
    for (const c of clips) {
      expect(Object.keys(c.json).sort()).toEqual(['format', 'frames', 'meta', 'v']);
      for (const f of c.json.frames.slice(0, 50)) {
        expect(Object.keys(f as object).sort()).toEqual(['acc', 'grav', 'q', 't']);
      }
    }
  });

  it('synthetic clips are exactly what gen-synthetic.mjs makes (regenerating changes nothing)', () => {
    const generated = generateAll();
    const onDisk = new Map(
      clips.filter((c) => c.rel.startsWith('synthetic/')).map((c) => [c.rel, c.text]),
    );
    expect([...onDisk.keys()].sort()).toEqual(generated.map((g) => `synthetic/${g.path}`).sort());
    for (const g of generated) expect(onDisk.get(`synthetic/${g.path}`)).toBe(g.text);
  });

  it('the second-rate clips have jittered timestamps on an epoch-like clock', () => {
    const jittered = clips.filter((c) => c.json.meta.label.endsWith('-jitter'));
    expect(jittered.length).toBe(3);
    for (const c of jittered) {
      const ts = (c.json.frames as { t: number }[]).map((f) => f.t);
      const first = ts[0] ?? 0;
      expect(first).toBeGreaterThan(1e12);
      const gaps = ts.slice(1).map((t, i) => t - (ts[i] ?? 0));
      expect(new Set(gaps.map((d) => Math.round(d))).size).toBeGreaterThan(5);
    }
  });
});
