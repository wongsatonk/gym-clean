// M14 task 22: pure helpers for the owner-mode head-motion clip recorder (./headClip.ts).
// Builds a real AirPods clip in the fixture format v1 (fixtures/headmotion/README.md):
// `{ format, v, meta, frames }`, `meta.source: 'airpods'`, no `truth`, the measured `rateHz`,
// and the README's file name `<label>__reps-<n>__drifts-<m>[__partials-<k>].json`.
//
// Numbers only: time, attitude, acceleration and gravity, plus the counts typed on the screen.
// No dates, device ids or names. Nothing here stores anything: the recorder keeps frames in
// memory and hands the text to main's saveFile (share sheet) when asked.
import type { HeadFrame } from '../../core/types';

export const HEAD_CLIP_FORMAT = 'gym-clean.headmotion';
export const HEAD_CLIP_VERSION = 1;

/** A gap between frames longer than this is AirPods out / no data, left out of the rate. */
export const GAP_MS = 500;

/** SPEC M14 recording guide: one clean clip and one with deliberate mistakes per exercise. */
export type HeadClipKind = 'clean' | 'mistakes';

export type HeadClipMeta = {
  source: 'airpods';
  /** Folder name under fixtures/headmotion/, e.g. `shrug`. */
  exercise: string;
  /** Catalog id, e.g. `Dumbbell_Shrug`. */
  exerciseId: string;
  label: string;
  reps: number;
  drifts: number;
  partials: number;
  /** Measured average rate (gaps left out), 0.1 Hz steps; 0 when it can't be measured. */
  rateHz: number;
};

export type HeadClip = {
  format: typeof HEAD_CLIP_FORMAT;
  v: typeof HEAD_CLIP_VERSION;
  meta: HeadClipMeta;
  frames: HeadFrame[];
};

export type HeadClipInput = {
  exercise: string;
  exerciseId: string;
  kind: HeadClipKind;
  /** Clip number for the label (1 → `clean-01`). */
  number: number;
  reps: number;
  drifts: number;
  partials: number;
  frames: readonly HeadFrame[];
};

/** A whole number ≥ 0 (NaN → 0). */
const count = (n: number): number => (Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0);

/** `clean-01`, `mistakes-12` (numbers below 1 become 1). */
export function clipLabel(kind: HeadClipKind, n: number): string {
  return `${kind}-${String(Math.max(1, count(n))).padStart(2, '0')}`;
}

/** The README file name; `__partials-<k>` only when there are some. */
export function headClipFileName(m: {
  label: string;
  reps: number;
  drifts: number;
  partials?: number | undefined;
}): string {
  const partials = count(m.partials ?? 0);
  return (
    `${m.label}__reps-${count(m.reps)}__drifts-${count(m.drifts)}` +
    `${partials > 0 ? `__partials-${partials}` : ''}.json`
  );
}

/** `<exercise>/<file name>`: where the clip goes under fixtures/headmotion/. */
export function headClipPath(m: {
  exercise: string;
  label: string;
  reps: number;
  drifts: number;
  partials?: number | undefined;
}): string {
  return `${m.exercise}/${headClipFileName(m)}`;
}

/** Fallback folder name from a catalog name when no short one is set: `dumbbell-shrug`. */
export function clipFolderFromName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'exercise';
}

/**
 * Average frames per second over the intervals between frames, leaving out gaps longer than
 * GAP_MS (AirPods out). Rounded to 0.1 Hz; null with no usable interval.
 */
export function measureRateHz(frames: readonly HeadFrame[]): number | null {
  let n = 0;
  let ms = 0;
  for (let i = 1; i < frames.length; i++) {
    const d = (frames[i]?.t ?? 0) - (frames[i - 1]?.t ?? 0);
    if (d > 0 && d <= GAP_MS) {
      n += 1;
      ms += d;
    }
  }
  if (n === 0 || ms <= 0) return null;
  return Math.round((n / ms) * 10_000) / 10;
}

/** Last frame time − first frame time (0 when empty). */
export function clipDurationMs(frames: readonly HeadFrame[]): number {
  const first = frames[0];
  const last = frames.at(-1);
  return first && last ? Math.max(0, last.t - first.t) : 0;
}

/** `m:ss` for the recorder's timer. */
export function formatClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const round = (x: number, d: number): number => {
  const f = 10 ** d;
  const r = Math.round(x * f) / f;
  return Object.is(r, -0) ? 0 : r;
};

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const okTuple = (v: unknown, n: number): v is number[] =>
  Array.isArray(v) && v.length === n && v.every(finite);

/** Rounded like fixtures/headmotion/gen-synthetic.mjs; null for a malformed frame. */
function cleanFrame(f: HeadFrame): HeadFrame | null {
  if (!finite(f.t) || !okTuple(f.q, 4) || !okTuple(f.acc, 3) || !okTuple(f.grav, 3)) return null;
  const [qx, qy, qz, qw] = f.q.map((v) => round(v, 6)) as [number, number, number, number];
  const [ax, ay, az] = f.acc.map((v) => round(v, 5)) as [number, number, number];
  const [gx, gy, gz] = f.grav.map((v) => round(v, 5)) as [number, number, number];
  return { t: round(f.t, 1), q: [qx, qy, qz, qw], acc: [ax, ay, az], grav: [gx, gy, gz] };
}

/** The clip object. A clean clip has 0 drifts and 0 partials whatever was typed. */
export function buildHeadClip(input: HeadClipInput): HeadClip {
  const frames: HeadFrame[] = [];
  let last = -Infinity;
  for (const raw of input.frames) {
    const f = cleanFrame(raw);
    // Strictly increasing t after rounding: a repeat or a late frame is dropped.
    if (!f || f.t <= last) continue;
    last = f.t;
    frames.push(f);
  }
  const clean = input.kind === 'clean';
  return {
    format: HEAD_CLIP_FORMAT,
    v: HEAD_CLIP_VERSION,
    meta: {
      source: 'airpods',
      exercise: input.exercise,
      exerciseId: input.exerciseId,
      label: clipLabel(input.kind, input.number),
      reps: count(input.reps),
      drifts: clean ? 0 : count(input.drifts),
      partials: clean ? 0 : count(input.partials),
      rateHz: measureRateHz(frames) ?? 0,
    },
    frames,
  };
}

/** JSON text laid out like the synthetic clips: meta one key per line, one frame per line. */
export function headClipText(clip: HeadClip): string {
  const meta = Object.entries(clip.meta)
    .map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`)
    .join(',\n');
  const frames = clip.frames.map((f) => `    ${JSON.stringify(f)}`).join(',\n');
  return (
    `{\n  "format": ${JSON.stringify(clip.format)},\n  "v": ${clip.v},\n` +
    `  "meta": {\n${meta}\n  },\n` +
    `  "frames": [${frames ? `\n${frames}\n  ` : ''}]\n}\n`
  );
}
