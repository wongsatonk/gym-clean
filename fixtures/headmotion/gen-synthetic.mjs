// M14 task 4: made-up AirPods head-motion clips for the core tests (src/core/headmotion).
//
//   node fixtures/headmotion/gen-synthetic.mjs                 write fixtures/headmotion/synthetic/**
//   node fixtures/headmotion/gen-synthetic.mjs --check         exit 1 if the files on disk differ
//   node fixtures/headmotion/gen-synthetic.mjs --rate 50 --rate2 25
//
// The format is in fixtures/headmotion/README.md. Everything is computed from a fixed seed with
// plain arithmetic, so a run gives byte-identical files (the --check mode and
// src/native/headMotion.fixtures.test.ts prove it). The main set uses --rate (default 50 Hz, the
// rate measured on AirPods Pro 2 in M14 task 2, 2026-11-18) and three clips are repeated at
// --rate2 (default 25 Hz) with jittered timestamps and dropped frames, on an epoch-like clock, so
// the core never leans on a fixed rate or on t starting at 0.
//
// No eslint node globals here (fixtures/** lints as browser code): node APIs come from imports.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const FORMAT = 'gym-clean.headmotion';
export const FORMAT_VERSION = 1;
export const DEFAULT_RATE_HZ = 50;
export const DEFAULT_RATE2_HZ = 25;

const HERE = dirname(fileURLToPath(import.meta.url));
export const SYNTHETIC_DIR = join(HERE, 'synthetic');

// ---------------------------------------------------------------------------------------------
// Deterministic randomness

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rand) {
  // Box-Muller; 1 - rand() keeps log() away from 0.
  const u = 1 - rand();
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// ---------------------------------------------------------------------------------------------
// Quaternions (Hamilton, stored x, y, z, w)

const DEG = Math.PI / 180;
const G = 9.80665;

function qmul(a, b) {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

const qconj = ([x, y, z, w]) => [-x, -y, -z, w];
const axisQ = (axis, rad) => {
  const s = Math.sin(rad / 2);
  const c = Math.cos(rad / 2);
  return axis === 'x' ? [s, 0, 0, c] : axis === 'y' ? [0, s, 0, c] : [0, 0, s, c];
};

/** Head attitude: q = qz(yaw) · qx(pitch) · qy(roll). Degrees in, unit quaternion out. */
export function attitude(yawDeg, pitchDeg, rollDeg) {
  return qmul(qmul(axisQ('z', yawDeg * DEG), axisQ('x', pitchDeg * DEG)), axisQ('y', rollDeg * DEG));
}

/** A reference-frame vector expressed in the head frame: conj(q) · v · q. */
export function toHead(q, v) {
  const r = qmul(qmul(qconj(q), [v[0], v[1], v[2], 0]), q);
  return [r[0], r[1], r[2]];
}

// ---------------------------------------------------------------------------------------------
// Motion building blocks (time in seconds, angles in degrees, height in metres)

/** 0 → 1 smooth cosine step over [t0, t0 + d]. */
function step(t, t0, d) {
  if (t <= t0) return 0;
  if (t >= t0 + d) return 1;
  return (1 - Math.cos((Math.PI * (t - t0)) / d)) / 2;
}

/** Up, hold, down: 0 → 1 over `rise`, stays for `hold`, back to 0 over `fall`. */
function pulse(t, t0, rise, hold, fall) {
  return step(t, t0, rise) - step(t, t0 + rise + hold, fall);
}

/**
 * Reps one after another. Each rep: `rise` s up, `top` s hold, `fall` s down, `bottom` s rest,
 * full height or `half` of it for a half rep. Returns the height function and the rep truth
 * (t at the end of each rep's way back down, in seconds).
 */
function repTrain({ start, count, rise, top, fall, bottom, height, halfAt = [], half = 0.45 }) {
  const reps = [];
  let t0 = start;
  for (let i = 0; i < count; i++) {
    const full = !halfAt.includes(i);
    reps.push({ t0, full, end: t0 + rise + top + fall });
    t0 += rise + top + fall + bottom;
  }
  const at = (t) => {
    let h = 0;
    for (const r of reps) h += (r.full ? 1 : half) * height * pulse(t, r.t0, rise, top, fall);
    return h;
  };
  return { at, reps, end: t0 };
}

/** Slow natural wander (deg) from a few incommensurate sines; phase from the clip seed. */
function wander(t, amp, phase) {
  return (
    amp * 0.6 * Math.sin(2 * Math.PI * 0.11 * t + phase) +
    amp * 0.3 * Math.sin(2 * Math.PI * 0.37 * t + 2.1 * phase) +
    amp * 0.1 * Math.sin(2 * Math.PI * 0.93 * t + 0.7 * phase)
  );
}

// ---------------------------------------------------------------------------------------------
// The clips

/** Arbitrary yaw of the AirPods reference frame (the core must work relative to the set start). */
const BASE_YAW = 37;

function curlClip({ drifts }) {
  const lead = 2;
  const train = repTrain({
    start: lead,
    count: 10,
    rise: 0.9,
    top: 0.3,
    fall: 1.1,
    bottom: 0.3,
    height: 0.004, // the body bobs a little with each curl
  });
  // Side looks: yaw away 35° (left, right, left), 0.35 s turn, 1.3 s hold, 0.35 s back.
  const looks = drifts === 0 ? [] : [2, 5, 7].slice(0, drifts).map((i, k) => ({
    start: train.reps[i].t0 + 0.6,
    sign: k % 2 === 0 ? 1 : -1,
  }));
  const LOOK = { turn: 0.35, hold: 1.3, deg: 35 };
  const events = looks.map((l) => ({
    type: 'drift',
    start: l.start,
    end: l.start + 2 * LOOK.turn + LOOK.hold,
  }));
  return {
    duration: train.end + 1.5,
    reps: train.reps,
    events,
    pose(t, phase) {
      let yaw = BASE_YAW + wander(t, 2.5, phase);
      for (const l of looks) yaw += l.sign * LOOK.deg * pulse(t, l.start, LOOK.turn, LOOK.hold, LOOK.turn);
      const nod = train.at(t) / 0.004; // 0..1 with each rep
      return {
        yaw,
        pitch: -4 + wander(t, 1.5, phase + 1) - 1.5 * nod,
        roll: wander(t, 2, phase + 2),
        up: train.at(t),
      };
    },
  };
}

function pushUpClip({ drifts }) {
  const lead = 2;
  // Head goes down 0.25 m and back up; plank face-down, pitch about -70°.
  const train = repTrain({
    start: lead,
    count: 10,
    rise: 1.0,
    top: 0.2,
    fall: 0.8,
    bottom: 0.4,
    height: 0.25,
  });
  // Chin drops: 30° further down for 1.2 s, during reps 3 and 7.
  const drops = [3, 7].slice(0, drifts).map((i) => ({ start: train.reps[i].t0 + 0.2 }));
  const DROP = { turn: 0.3, hold: 1.2, deg: 30 };
  const events = drops.map((d) => ({
    type: 'neck',
    start: d.start,
    end: d.start + 2 * DROP.turn + DROP.hold,
  }));
  return {
    duration: train.end + 1.5,
    reps: train.reps,
    events,
    pose(t, phase) {
      let pitch = -70 + wander(t, 2, phase + 1);
      for (const d of drops) pitch -= DROP.deg * pulse(t, d.start, DROP.turn, DROP.hold, DROP.turn);
      // Lowering is a rise of the "down" pulse: height goes negative.
      return {
        yaw: BASE_YAW + wander(t, 2, phase),
        pitch: pitch - 3 * (train.at(t) / 0.25),
        roll: wander(t, 1.5, phase + 2),
        up: -train.at(t),
      };
    },
  };
}

function riseClip({ height, rise, top, fall, bottom, halfAt }) {
  const lead = 2;
  const train = repTrain({ start: lead, count: 12 + halfAt.length, rise, top, fall, bottom, height, halfAt });
  return {
    duration: train.end + 1.5,
    reps: train.reps,
    events: [],
    pose(t, phase) {
      return {
        yaw: BASE_YAW + wander(t, 2, phase),
        pitch: -3 + wander(t, 1.5, phase + 1),
        roll: wander(t, 1.5, phase + 2),
        up: train.at(t),
      };
    },
  };
}

const calfRaise = (halfAt) =>
  riseClip({ height: 0.07, rise: 0.7, top: 0.5, fall: 0.8, bottom: 0.4, halfAt });
const shrug = (halfAt) =>
  riseClip({ height: 0.045, rise: 0.6, top: 0.6, fall: 0.7, bottom: 0.3, halfAt });

/**
 * The reconnect blips in the shrug clips (s), both in rep 7 (2 s lead + 6 reps × 2.2 s = 15.2;
 * up to 15.8, hold to 16.4). `shrug/reconnect-*`: 400 ms inside the top hold.
 * `shrug/reconnect-moving-*`: 350 ms halfway up, while the head moves.
 */
const BLIP = { start: 15.9, end: 16.3 };
const BLIP_MOVING = { start: 15.325, end: 15.675 };

/** Every clip, at the main rate and (three of them) again at the second rate. */
export function clipSpecs({ rate = DEFAULT_RATE_HZ, rate2 = DEFAULT_RATE2_HZ } = {}) {
  const main = [
    { folder: 'curl', exerciseId: 'Dumbbell_Bicep_Curl', label: 'still', seed: 11, make: () => curlClip({ drifts: 0 }) },
    { folder: 'curl', exerciseId: 'Dumbbell_Bicep_Curl', label: 'side-looks', seed: 12, make: () => curlClip({ drifts: 3 }) },
    {
      folder: 'curl',
      exerciseId: 'Dumbbell_Bicep_Curl',
      label: 'dropout',
      seed: 13,
      make: () => curlClip({ drifts: 0 }),
      // AirPods out of the ears / out of range for 3.5 s mid-set: no frames at all.
      gaps: [[12, 15.5]],
    },
    { folder: 'push-up', exerciseId: 'Pushups', label: 'clean', seed: 21, make: () => pushUpClip({ drifts: 0 }) },
    { folder: 'push-up', exerciseId: 'Pushups', label: 'chin-drops', seed: 22, make: () => pushUpClip({ drifts: 2 }) },
    { folder: 'calf-raise', exerciseId: 'Standing_Dumbbell_Calf_Raise', label: 'clean', seed: 31, make: () => calfRaise([]) },
    { folder: 'calf-raise', exerciseId: 'Standing_Dumbbell_Calf_Raise', label: 'half-reps', seed: 32, make: () => calfRaise([4, 9]) },
    { folder: 'shrug', exerciseId: 'Dumbbell_Shrug', label: 'clean', seed: 41, make: () => shrug([]) },
    { folder: 'shrug', exerciseId: 'Dumbbell_Shrug', label: 'half-reps', seed: 42, make: () => shrug([5, 10]) },
    {
      folder: 'shrug',
      exerciseId: 'Dumbbell_Shrug',
      label: 'reconnect',
      seed: 43,
      make: () => shrug([]),
      // M14 task 2: the AirPods report "disconnected" then "connected" again within moments (a
      // bud out and back, or the app becoming active): a 400 ms hole mid-set, shorter than the
      // core's gap (attitude.ts GAP_MS), so the set carries on and every rep counts. This one
      // sits in a hold, where the head is still.
      gaps: [[BLIP.start, BLIP.end]],
    },
    {
      folder: 'shrug',
      exerciseId: 'Dumbbell_Shrug',
      label: 'reconnect-moving',
      seed: 44,
      make: () => shrug([]),
      // The same blip while the head moves: 350 ms halfway up rep 7. The counter treats a step
      // longer than 100 ms and more than 3× the median step as a hole and bridges it, so the
      // set carries on and at most the rep the hole lands in is lost (truth: all 12).
      gaps: [[BLIP_MOVING.start, BLIP_MOVING.end]],
    },
  ].map((c) => ({ ...c, rateHz: rate, jitter: false }));
  const again = ['curl/still', 'curl/side-looks', 'calf-raise/clean'].map((key) => {
    const c = main.find((m) => `${m.folder}/${m.label}` === key);
    return { ...c, seed: c.seed + 100, rateHz: rate2, jitter: true };
  });
  return [...main, ...again];
}

// ---------------------------------------------------------------------------------------------
// Sampling

/** Epoch-like start for the jittered clips (14 Nov 2025, UTC): the core must not assume t = 0. */
const EPOCH_BASE_MS = 1_763_100_000_000;

const round = (x, d) => {
  const f = 10 ** d;
  const r = Math.round(x * f) / f;
  return r === 0 ? 0 : r; // no -0 in the files
};

function heightAccel(pose, t, phase) {
  // Second derivative of the height by central difference on the smooth curve (m/s²).
  const h = 0.002;
  return (pose(t + h, phase).up - 2 * pose(t, phase).up + pose(t - h, phase).up) / (h * h);
}

/**
 * Samples one clip. `t` in ms; q = head attitude; grav = gravity in the head frame (g, points
 * down); acc = user acceleration in the head frame (g) with Core Motion's sign, so the upward
 * acceleration is acc · grav.
 */
export function renderClip(spec) {
  const clip = spec.make();
  const rand = mulberry32(spec.seed);
  const phase = rand() * 2 * Math.PI;
  const period = 1 / spec.rateHz;
  const base = spec.jitter ? EPOCH_BASE_MS : 0;
  const inGap = (s) => (spec.gaps ?? []).some(([a, b]) => s >= a && s < b);
  const frames = [];
  for (let k = 0; k * period <= clip.duration; k++) {
    // Jitter: ±30% of a period around the nominal time, and about 2% of frames never arrive.
    const jitter = spec.jitter ? (rand() - 0.5) * 0.6 * period : 0;
    const dropped = spec.jitter && rand() < 0.02;
    const s = k * period + jitter;
    const noise = [0, 1, 2, 3, 4, 5].map(() => gaussian(rand));
    if (dropped || inGap(s) || s < 0) continue;
    const p = clip.pose(s, phase);
    const q = attitude(p.yaw + 0.3 * noise[0], p.pitch + 0.3 * noise[1], p.roll + 0.3 * noise[2]);
    const sway = 0.01 * Math.sin(2 * Math.PI * 0.9 * s + phase); // small sideways sway, g
    const aUp = heightAccel(clip.pose, s, phase) / G;
    // Kinematic acceleration in the reference frame (g), then Core Motion's sign (negated).
    const kin = [sway + 0.004 * noise[3], 0.004 * noise[4], aUp + 0.004 * noise[5]];
    const acc = toHead(q, [-kin[0], -kin[1], -kin[2]]);
    const grav = toHead(q, [0, 0, -1]);
    frames.push({
      t: round(base + s * 1000, 1),
      q: q.map((v) => round(v, 6)),
      acc: acc.map((v) => round(v, 5)),
      grav: grav.map((v) => round(v, 5)),
    });
  }
  const ms = (sec) => round(base + sec * 1000, 1);
  const full = clip.reps.filter((r) => r.full).length;
  const partials = clip.reps.length - full;
  const meta = {
    source: 'synthetic',
    exercise: spec.folder,
    exerciseId: spec.exerciseId,
    label: `${spec.label}-${spec.rateHz}hz${spec.jitter ? '-jitter' : ''}`,
    reps: full,
    drifts: clip.events.length,
    partials,
    rateHz: spec.rateHz,
    jitter: spec.jitter,
    seed: spec.seed,
    truth: {
      reps: clip.reps.map((r) => ({ t: ms(r.end), full: r.full })),
      events: clip.events.map((e) => ({ type: e.type, start: ms(e.start), end: ms(e.end) })),
      gaps: (spec.gaps ?? []).map(([a, b]) => ({ start: ms(a), end: ms(b) })),
    },
  };
  return { meta, frames };
}

export function clipFileName(meta) {
  const partials = meta.partials > 0 ? `__partials-${meta.partials}` : '';
  return `${meta.label}__reps-${meta.reps}__drifts-${meta.drifts}${partials}.json`;
}

/** The file text: meta pretty-printed, one frame per line (small, readable git diffs). */
export function clipText({ meta, frames }) {
  const list = (items, pad) =>
    items.length === 0
      ? '[]'
      : `[\n${items.map((x) => `${pad}  ${JSON.stringify(x)}`).join(',\n')}\n${pad}]`;
  const metaLines = Object.entries(meta).map(([k, v]) => {
    if (k !== 'truth') return `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`;
    const inner = Object.entries(v)
      .map(([tk, tv]) => `      ${JSON.stringify(tk)}: ${list(tv, '      ')}`)
      .join(',\n');
    return `    "truth": {\n${inner}\n    }`;
  });
  const metaText = `{\n${metaLines.join(',\n')}\n  }`;
  const frameLines = frames.map((f) => `    ${JSON.stringify(f)}`).join(',\n');
  return (
    `{\n  "format": ${JSON.stringify(FORMAT)},\n  "v": ${FORMAT_VERSION},\n` +
    `  "meta": ${metaText},\n  "frames": [\n${frameLines}\n  ]\n}\n`
  );
}

/** Every synthetic file as `{ path (relative to fixtures/headmotion/synthetic), text }`. */
export function generateAll(options) {
  return clipSpecs(options).map((spec) => {
    const clip = renderClip(spec);
    return { path: `${spec.folder}/${clipFileName(clip.meta)}`, text: clipText(clip) };
  });
}

function listJson(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...listJson(p));
    else if (e.name.endsWith('.json')) out.push(relative(SYNTHETIC_DIR, p));
  }
  return out.sort();
}

function argValue(args, name, fallback) {
  const i = args.indexOf(name);
  if (i < 0) return fallback;
  const n = Number(args[i + 1]);
  if (!Number.isFinite(n) || n <= 0 || n > 400) throw new Error(`${name} needs a rate in Hz`);
  return n;
}

function main(args) {
  const options = {
    rate: argValue(args, '--rate', DEFAULT_RATE_HZ),
    rate2: argValue(args, '--rate2', DEFAULT_RATE2_HZ),
  };
  const files = generateAll(options);
  const wanted = new Set(files.map((f) => f.path));
  if (args.includes('--check')) {
    const bad = files.filter((f) => {
      const p = join(SYNTHETIC_DIR, f.path);
      return !existsSync(p) || readFileSync(p, 'utf8') !== f.text;
    });
    const extra = listJson(SYNTHETIC_DIR).filter((p) => !wanted.has(p));
    for (const f of bad) console.error(`differs: ${f.path}`);
    for (const p of extra) console.error(`not generated: ${p}`);
    if (bad.length || extra.length) process.exit(1);
    console.log(`headmotion: ${files.length} synthetic clips match`);
    return;
  }
  // The generator owns synthetic/: stale clips (an old rate) are removed.
  for (const p of listJson(SYNTHETIC_DIR)) {
    if (!wanted.has(p)) rmSync(join(SYNTHETIC_DIR, p));
  }
  for (const f of files) {
    const p = join(SYNTHETIC_DIR, f.path);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, f.text);
    console.log(`wrote synthetic/${f.path}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
