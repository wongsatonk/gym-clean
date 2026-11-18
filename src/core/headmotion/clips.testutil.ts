// Test-only helpers for the head-motion core (M14 tasks 8-10): the committed clips in
// fixtures/headmotion (README format v1) and a noise-free frame builder for unit tests.
// Imported by *.test.ts files only; app code never imports this file.
import type { HeadFrame } from '../types';

/** The value, or a test failure when it is missing (no `!` in this repo). */
export function must<T>(value: T | undefined | null, what = 'value'): T {
  if (value === undefined || value === null) throw new Error(`missing ${what}`);
  return value;
}

export type ClipTruth = {
  reps: { t: number; full: boolean }[];
  events: { type: 'drift' | 'neck'; start: number; end: number }[];
  gaps: { start: number; end: number }[];
};

export type ClipMeta = {
  source: string;
  exercise: string;
  exerciseId: string;
  label: string;
  reps: number;
  drifts: number;
  partials?: number;
  rateHz: number;
  truth?: ClipTruth;
};

export type Clip = {
  /** Path under fixtures/headmotion, e.g. `synthetic/curl/still-25hz__reps-10__drifts-0.json`. */
  rel: string;
  folder: string;
  /** Counts from the file name (what the core must match). */
  reps: number;
  drifts: number;
  partials: number;
  meta: ClipMeta;
  frames: HeadFrame[];
};

const RAW = import.meta.glob<{ meta: ClipMeta; frames: HeadFrame[] }>(
  '../../../fixtures/headmotion/**/*.json',
  { eager: true, import: 'default' },
);
const PREFIX = '../../../fixtures/headmotion/';
const NAME =
  /^(?<label>[a-z0-9-]+)__reps-(?<reps>\d+)__drifts-(?<drifts>\d+)(?:__partials-(?<partials>\d+))?\.json$/;

/** Every committed head-motion clip (synthetic and real), sorted by path. */
export function loadClips(): Clip[] {
  return Object.entries(RAW)
    .map(([path, json]) => {
      const rel = path.slice(PREFIX.length);
      const parts = rel.split('/');
      const m = NAME.exec(parts.at(-1) ?? '');
      if (!m?.groups) throw new Error(`bad head-motion clip name: ${rel}`);
      return {
        rel,
        folder: parts.at(-2) ?? '',
        reps: Number(m.groups.reps),
        drifts: Number(m.groups.drifts),
        partials: Number(m.groups.partials ?? 0),
        meta: json.meta,
        frames: json.frames,
      };
    })
    .sort((a, b) => a.rel.localeCompare(b.rel));
}

// ---------------------------------------------------------------------------------------------
// Noise-free frames (README "Axes and angles": q = qz(yaw) · qx(pitch) · qy(roll), Hamilton).
// Written out here, independent of attitude.ts, so the tests check the core against the README.

type Q = [number, number, number, number];
const DEG = Math.PI / 180;
const G = 9.80665;

function mul(a: Q, b: Q): Q {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

function axis(i: 0 | 1 | 2, deg: number): Q {
  const q: Q = [0, 0, 0, Math.cos((deg * DEG) / 2)];
  q[i] = Math.sin((deg * DEG) / 2);
  return q;
}

/** README attitude: yaw about z (left +), pitch about x (chin down −), roll about y. */
export function qAttitude(yawDeg: number, pitchDeg: number, rollDeg: number): Q {
  return mul(mul(axis(2, yawDeg), axis(0, pitchDeg)), axis(1, rollDeg));
}

/** A reference-frame vector read in the head frame: conj(q) · v · q. */
export function toHeadFrame(q: Q, v: [number, number, number]): [number, number, number] {
  const c: Q = [-q[0], -q[1], -q[2], q[3]];
  const r = mul(mul(c, [v[0], v[1], v[2], 0]), q);
  return [r[0], r[1], r[2]];
}

export type Motion = {
  yaw?: (s: number) => number;
  pitch?: (s: number) => number;
  roll?: (s: number) => number;
  /** Head height (m) over time (s). */
  up?: (s: number) => number;
};

/**
 * Frames at `rateHz` for `seconds`, t from `startMs`. `skip(s)` drops frames (gaps). Acceleration
 * is the second derivative of `up`, with Core Motion's sign (acc · grav = upward acceleration).
 */
export function framesFrom(
  motion: Motion,
  opts: { rateHz: number; seconds: number; startMs?: number; skip?: (s: number) => boolean },
): HeadFrame[] {
  const out: HeadFrame[] = [];
  const up = motion.up ?? (() => 0);
  const h = 0.002;
  for (let k = 0; k / opts.rateHz <= opts.seconds; k++) {
    const s = k / opts.rateHz;
    if (opts.skip?.(s)) continue;
    const q = qAttitude(motion.yaw?.(s) ?? 0, motion.pitch?.(s) ?? 0, motion.roll?.(s) ?? 0);
    const aUp = (up(s + h) - 2 * up(s) + up(s - h)) / (h * h) / G;
    out.push({
      t: (opts.startMs ?? 0) + s * 1000,
      q,
      acc: toHeadFrame(q, [0, 0, -aUp]),
      grav: toHeadFrame(q, [0, 0, -1]),
    });
  }
  return out;
}

/** 0 → 1 smooth cosine step over [t0, t0 + d] (seconds). */
export function step(s: number, t0: number, d: number): number {
  if (s <= t0) return 0;
  if (s >= t0 + d) return 1;
  return (1 - Math.cos((Math.PI * (s - t0)) / d)) / 2;
}

/** Up over `rise`, hold `hold`, down over `fall` (0 → 1 → 0). */
export function pulse(s: number, t0: number, rise: number, hold: number, fall: number): number {
  return step(s, t0, rise) - step(s, t0 + rise + hold, fall);
}
