// AirPods head attitude for the head-motion rules (SPEC M14 goals 5-6, PROGRESS M14 task 8).
// Pure: HeadFrames in (fixtures/headmotion/README.md format), HeadSamples out. Everything is
// timed from each frame's own `t` (the AirPods rate is not documented), never by frame counts.
//
// The AirPods' reference frame has an arbitrary yaw, so angles are always relative to the set's
// own start: the median attitude of its first second (REFERENCE_WINDOW_MS); after a gap or a
// rebase, of the next second. The vertical bias comes from the set's first second only. The relative turn is
// read in the reference head frame (conj(ref) · q), so "pitch" stays the nod axis even face down
// in a plank and a chin drop past 90° never flips the Euler angles.
import type { HeadFrame } from '../types';

/** The set reference: median attitude of this much time from the first frame (SPEC M14). */
export const REFERENCE_WINDOW_MS = 1000;

/**
 * Frames further apart than this are a gap (AirPods out of the ears or out of range): the
 * detectors reset without events and a new reference is taken from the next second, because
 * Core Motion may restart its reference frame when the AirPods come back.
 */
export const GAP_MS = 750;

/**
 * A shorter hole (an AirPods blip, a few dropped frames) stays in the segment, but a step longer
 * than HOLE_MIN_MS and HOLE_FACTOR × the usual step (median of the last HOLE_HISTORY steps) can't
 * be bridged: the sample after it is flagged `hole` and integrals restart there. Both bounds, so
 * a single dropped frame is never a hole (at 25 Hz with jitter: ~80-100 ms; at 12 Hz: 167 ms).
 */
export const HOLE_MIN_MS = 100;
export const HOLE_FACTOR = 3;
export const HOLE_HISTORY = 25;
/** Steps seen before any can be a hole (the usual step is unknown until then, e.g. at 8 Hz). */
export const HOLE_MIN_STEPS = 3;

/**
 * Sign of the upward acceleration: up = VERTICAL_SIGN · (acc · grav). The README's convention
 * (Core Motion's iPhone sign). NOT VERIFIED on real AirPods (M14 task 2 / 28): if the first
 * real calf-raise clip reads the other way, flip this one constant (and the generator).
 */
export const VERTICAL_SIGN: 1 | -1 = 1;

/** Standard gravity: frames carry acceleration in g, the counter works in m/s². */
export const G_MS2 = 9.80665;

export type Quat = readonly [x: number, y: number, z: number, w: number];

/** Degrees. yaw: turn (left +); pitch: nod (chin down −); roll: ear toward a shoulder. */
export type HeadAngles = { yaw: number; pitch: number; roll: number };

/** One frame read against the set reference. */
export type HeadSample = HeadAngles & {
  /** Frame time (ms, the frame's own clock). */
  t: number;
  /** Time since the previous sample of the same segment (ms); 0 on a segment's first sample. */
  dtMs: number;
  /** Upward head acceleration (m/s²) minus the set's first reference window median. */
  up: number;
  /**
   * The step before this sample is a hole (see HOLE_MIN_MS): too long to integrate across, too
   * short for a gap. Angles are still good; speed and height built from `up` are not.
   */
  hole: boolean;
  /** Increases after every gap (and rebase): consumers reset their state when it changes. */
  segment: number;
};

const RAD = 180 / Math.PI;

function mul(a: Quat, b: Quat): [number, number, number, number] {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

const conj = ([x, y, z, w]: Quat): Quat => [-x, -y, -z, w];
const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));

/**
 * Yaw, pitch, roll (degrees) of an attitude in Core Motion's order, q = qz(yaw) · qx(pitch) ·
 * qy(roll) (README "Axes and angles"). Pitch is within ±90°.
 */
export function eulerDeg(q: Quat): HeadAngles {
  const [x, y, z, w] = q;
  const n = x * x + y * y + z * z + w * w || 1;
  const s = 2 / n;
  // Rotation matrix entries used by the ZXY decomposition.
  const r01 = s * (x * y - z * w);
  const r11 = 1 - s * (x * x + z * z);
  const r20 = s * (x * z - y * w);
  const r21 = s * (y * z + x * w);
  const r22 = 1 - s * (x * x + y * y);
  return {
    yaw: Math.atan2(-r01, r11) * RAD,
    pitch: Math.asin(clamp1(r21)) * RAD,
    roll: Math.atan2(-r20, r22) * RAD,
  };
}

/** The turn from `ref` to `q`, read in the reference head frame. */
export function relativeAngles(ref: Quat, q: Quat): HeadAngles {
  return eulerDeg(mul(conj(ref), q));
}

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const mid = v.length >> 1;
  return v.length % 2 ? (v[mid] ?? 0) : ((v[mid - 1] ?? 0) + (v[mid] ?? 0)) / 2;
}

/** Component-wise median after putting every q in the first one's hemisphere, normalised. */
export function medianQuat(qs: readonly Quat[]): Quat {
  const first = qs[0];
  if (!first) return [0, 0, 0, 1];
  const aligned = qs.map((q) => {
    const dot = q[0] * first[0] + q[1] * first[1] + q[2] * first[2] + q[3] * first[3];
    return dot < 0 ? q.map((c) => -c) : [...q];
  });
  const m = [0, 1, 2, 3].map((i) => median(aligned.map((q) => q[i] ?? 0)));
  const len = Math.hypot(...m) || 1;
  const [x = 0, y = 0, z = 0, w = 1] = m;
  return [x / len, y / len, z / len, w / len];
}

/** Upward head acceleration in m/s² (gravity points down, so acc · grav is "up"). */
export function upAccel(f: HeadFrame): number {
  const dot = f.acc[0] * f.grav[0] + f.acc[1] * f.grav[1] + f.acc[2] * f.grav[2];
  return VERTICAL_SIGN * dot * G_MS2;
}

export type AttitudeTracker = {
  /**
   * Adds a frame. Returns nothing while the reference window fills, then the whole window at
   * once, then one sample per frame. A frame whose `t` doesn't move forward is dropped.
   */
  push(frame: HeadFrame): HeadSample[];
  /** Take a fresh attitude reference from the next REFERENCE_WINDOW_MS of frames (new segment). */
  rebase(): void;
  /** A reference is set (samples flow). */
  readonly ready: boolean;
};

export type AttitudeOptions = {
  windowMs?: number;
  gapMs?: number;
  holeMinMs?: number;
  holeFactor?: number;
};

export function createAttitudeTracker(opts: AttitudeOptions = {}): AttitudeTracker {
  const windowMs = opts.windowMs ?? REFERENCE_WINDOW_MS;
  const gapMs = opts.gapMs ?? GAP_MS;
  const holeMinMs = opts.holeMinMs ?? HOLE_MIN_MS;
  const holeFactor = opts.holeFactor ?? HOLE_FACTOR;

  let segment = 0;
  let lastT = -Infinity;
  let buffer: HeadFrame[] = [];
  let ref: Quat | null = null;
  /**
   * Vertical bias from the set's first reference window only: after a gap or a rebase the head is
   * often moving through the new window, and its median acceleration is no bias.
   */
  let upBias: number | null = null;
  let prevSampleT: number | null = null;
  let pendingRebase = false;
  /** The last HOLE_HISTORY regular steps (ms), across segments: the rate doesn't change. */
  const steps: number[] = [];

  function isHole(dtMs: number): boolean {
    if (dtMs <= holeMinMs || steps.length < HOLE_MIN_STEPS) return false;
    return dtMs > holeFactor * median(steps);
  }

  function sample(f: HeadFrame): HeadSample {
    const dtMs = prevSampleT === null ? 0 : f.t - prevSampleT;
    prevSampleT = f.t;
    const hole = dtMs > 0 && isHole(dtMs);
    if (dtMs > 0 && !hole) {
      steps.push(dtMs);
      if (steps.length > HOLE_HISTORY) steps.shift();
    }
    return {
      ...relativeAngles(ref as Quat, f.q),
      t: f.t,
      dtMs,
      up: upAccel(f) - (upBias ?? 0),
      hole,
      segment,
    };
  }

  function newSegment(): void {
    if (ref !== null || buffer.length > 0) segment++;
    ref = null;
    buffer = [];
    prevSampleT = null;
  }

  return {
    push(f) {
      if (!(f.t > lastT)) return [];
      const gap = f.t - lastT > gapMs && lastT !== -Infinity;
      lastT = f.t;
      if (gap || pendingRebase) {
        pendingRebase = false;
        newSegment();
      }
      if (ref) return [sample(f)];
      buffer.push(f);
      const first = buffer[0] as HeadFrame;
      if (f.t - first.t < windowMs) return [];
      const window = buffer.filter((b) => b.t - first.t < windowMs);
      ref = medianQuat(window.map((b) => b.q));
      upBias ??= median(window.map(upAccel));
      const out = buffer.map(sample);
      buffer = [];
      return out;
    },
    rebase() {
      pendingRebase = true;
    },
    get ready() {
      return ref !== null;
    },
  };
}

/** Batch form: every frame of a clip as samples (frames still filling a reference are lost). */
export function headSamples(frames: readonly HeadFrame[], opts?: AttitudeOptions): HeadSample[] {
  const tr = createAttitudeTracker(opts);
  return frames.flatMap((f) => tr.push(f));
}
