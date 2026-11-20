import { describe, expect, it } from 'vitest';
import type { HeadFrame } from '../types';
import {
  GAP_MS,
  G_MS2,
  HOLE_FACTOR,
  HOLE_MIN_MS,
  REFERENCE_WINDOW_MS,
  VERTICAL_SIGN,
  createAttitudeTracker,
  eulerDeg,
  headSamples,
  medianQuat,
  relativeAngles,
  upAccel,
  type HeadSample,
} from './attitude';
import { framesFrom, loadClips, must, qAttitude, toHeadFrame } from './clips.testutil';

const close = (a: number, b: number, tol = 0.01) => expect(Math.abs(a - b)).toBeLessThan(tol);

const still = (q = qAttitude(0, 0, 0)): HeadFrame => ({
  t: 0,
  q,
  acc: [0, 0, 0],
  grav: [0, 0, -1],
});

describe('eulerDeg (Core Motion order: q = qz(yaw) · qx(pitch) · qy(roll))', () => {
  it.each([
    [0, 0, 0],
    [37, 0, 0],
    [-120, 0, 0],
    [0, -70, 0],
    [0, 25, 0],
    [0, 0, 15],
    [37, -4, 2],
    [-10, 30, -20],
    [170, -60, 40],
  ])('reads yaw %d, pitch %d, roll %d back', (yaw, pitch, roll) => {
    const a = eulerDeg(qAttitude(yaw, pitch, roll));
    close(a.yaw, yaw);
    close(a.pitch, pitch);
    close(a.roll, roll);
  });

  it('gives the same angles for q and −q', () => {
    const q = qAttitude(20, -30, 10);
    const a = eulerDeg(q);
    const b = eulerDeg([-q[0], -q[1], -q[2], -q[3]]);
    close(a.yaw, b.yaw);
    close(a.pitch, b.pitch);
    close(a.roll, b.roll);
  });
});

describe('relativeAngles (head turn from the set reference, in the reference head frame)', () => {
  it('ignores the arbitrary yaw of the AirPods reference frame', () => {
    for (const base of [0, 37, -150, 179]) {
      const r = relativeAngles(qAttitude(base, -4, 0), qAttitude(base + 30, -4, 0));
      close(r.yaw, 30, 0.5);
      close(r.pitch, 0, 1);
      // A turn about the vertical with the chin 4° down reads partly as roll in the head frame
      // (30° · sin 4° ≈ 2°): fine for limits of 15° and more.
      close(r.roll, 0, 2.5);
    }
  });

  it('reads a chin drop from a face-down plank past 90° without flipping (push-up)', () => {
    const r = relativeAngles(qAttitude(37, -70, 0), qAttitude(37, -103, 0));
    close(r.pitch, -33, 0.01);
    close(r.yaw, 0, 0.01);
    close(r.roll, 0, 0.01);
  });

  it('reads a head tilt as roll', () => {
    const r = relativeAngles(qAttitude(10, -5, 0), qAttitude(10, -5, 18));
    close(r.roll, 18, 0.01);
    close(r.yaw, 0, 0.01);
  });
});

describe('medianQuat', () => {
  it('takes the component median, aligned to one hemisphere, normalised', () => {
    const qs = [qAttitude(30, 0, 0), qAttitude(31, 0, 0), qAttitude(32, 0, 0), qAttitude(90, 0, 0)];
    const flipped = qs.map((q, i) => (i === 1 ? q.map((x) => -x) : q) as typeof q);
    const m = medianQuat(flipped);
    expect(Math.hypot(...m)).toBeCloseTo(1, 9);
    // The 90° outlier doesn't pull it: between 30 and 32.
    const yaw = eulerDeg(m).yaw;
    expect(yaw).toBeGreaterThan(30);
    expect(yaw).toBeLessThan(32);
  });
});

describe('upAccel', () => {
  it('is acc · grav in m/s², positive going up (README sign, one constant)', () => {
    expect(VERTICAL_SIGN).toBe(1);
    // Head upright, accelerating up at 0.1 g: Core Motion reports acc = −0.1 g along the
    // reference z, read in the head frame.
    close(upAccel({ ...still(), acc: [0, 0, -0.1] }), 0.1 * G_MS2, 1e-9);
    close(upAccel({ ...still(), acc: [0, 0, 0.05] }), -0.05 * G_MS2, 1e-9);
  });

  it('does not depend on head attitude', () => {
    const q = qAttitude(40, -70, 10);
    const grav = toHeadFrame(q, [0, 0, -1]);
    // Upward 0.1 g in a tilted head frame: acc = toHead(−[0, 0, 0.1]) = 0.1 · grav.
    const tilted: HeadFrame = { t: 0, q, grav, acc: [0.1 * grav[0], 0.1 * grav[1], 0.1 * grav[2]] };
    close(upAccel(tilted), 0.1 * G_MS2, 1e-9);
  });
});

describe('createAttitudeTracker', () => {
  const turnAt = (from: number) => (s: number) => (s >= from ? 30 : 0);

  it('waits for the first second, then emits it all relative to its median', () => {
    const frames = framesFrom(
      { yaw: (s) => 37 + turnAt(2)(s), pitch: () => -5 },
      {
        rateHz: 25,
        seconds: 3,
        startMs: 1_763_100_000_000,
      },
    );
    const tr = createAttitudeTracker();
    const out: HeadSample[] = [];
    let firstEmitAt: number | null = null;
    for (const f of frames) {
      const got = tr.push(f);
      if (got.length && firstEmitAt === null) firstEmitAt = f.t;
      out.push(...got);
    }
    expect(firstEmitAt).toBe(1_763_100_000_000 + REFERENCE_WINDOW_MS);
    expect(out.length).toBe(frames.length);
    expect(out.map((s) => s.t)).toEqual(frames.map((f) => f.t));
    for (const s of out) {
      close(s.yaw, s.t - must(frames[0]).t >= 2000 ? 30 : 0, 0.5);
      close(s.pitch, 0, 1);
    }
    expect(out[0]?.dtMs).toBe(0);
    close(out[1]?.dtMs ?? 0, 40, 1e-6);
    expect(new Set(out.map((s) => s.segment))).toEqual(new Set([0]));
  });

  it('uses frame time, not frame counts (same first emit at 10 Hz and 60 Hz)', () => {
    for (const rateHz of [10, 60]) {
      const tr = createAttitudeTracker();
      const frames = framesFrom({}, { rateHz, seconds: 2 });
      const firstEmit = frames.find((f) => tr.push(f).length > 0);
      expect(firstEmit?.t).toBe(REFERENCE_WINDOW_MS);
    }
  });

  it('removes the reference window vertical bias', () => {
    const frames = framesFrom({}, { rateHz: 25, seconds: 2 }).map((f) => ({
      ...f,
      acc: [0, 0, -0.01] as [number, number, number],
    }));
    for (const s of headSamples(frames)) close(s.up, 0, 1e-9);
  });

  it('drops frames whose time does not move forward', () => {
    const frames = framesFrom({}, { rateHz: 25, seconds: 2 });
    const mixed = [...frames.slice(0, 30), must(frames[10]), must(frames[29]), ...frames.slice(30)];
    expect(headSamples(mixed).map((s) => s.t)).toEqual(frames.map((f) => f.t));
  });

  it('starts a new segment and a new reference after a gap (AirPods out)', () => {
    // Yaw jumps by 50° while the AirPods are out (Core Motion may restart its reference).
    const frames = framesFrom(
      { yaw: (s) => (s < 3 ? 10 : 60) },
      {
        rateHz: 25,
        seconds: 7,
        skip: (s) => s >= 2.5 && s < 2.5 + (GAP_MS + 100) / 1000,
      },
    );
    const out = headSamples(frames);
    expect(new Set(out.map((s) => s.segment))).toEqual(new Set([0, 1]));
    const second = out.filter((s) => s.segment === 1);
    expect(second[0]?.dtMs).toBe(0);
    for (const s of out) close(s.yaw, 0, 0.01);
    // The new segment waited for its own first second.
    expect(second.length).toBe(frames.filter((f) => f.t >= must(second[0]).t).length);
  });

  it('keeps one segment over short gaps (a dropped frame or two)', () => {
    const frames = framesFrom({}, { rateHz: 25, seconds: 3, skip: (s) => s > 1.5 && s < 1.7 });
    expect(new Set(headSamples(frames).map((s) => s.segment)).size).toBe(1);
  });

  it('flags a step too long to bridge as a hole (short of a gap), at any rate', () => {
    // 50 Hz, frames missing for 200 ms at 2 s: one hole, on the frame after it.
    const holed = headSamples(
      framesFrom({}, { rateHz: 50, seconds: 4, skip: (s) => s >= 2 && s < 2.2 }),
    );
    expect(holed.filter((s) => s.hole).map((s) => s.t)).toEqual([2200]);
    expect(new Set(holed.map((s) => s.segment)).size).toBe(1);
    // The bound: HOLE_MIN_MS, or HOLE_FACTOR × the usual step at a slower rate.
    const at = (rateHz: number, holeMs: number) =>
      headSamples(
        framesFrom({}, { rateHz, seconds: 4, skip: (s) => s > 2 && s < 2 + holeMs / 1000 }),
      ).some((s) => s.hole);
    expect(at(50, HOLE_MIN_MS - 20)).toBe(false);
    expect(at(50, HOLE_MIN_MS + 20)).toBe(true);
    expect(at(25, HOLE_FACTOR * 40 - 50)).toBe(false);
    expect(at(25, HOLE_FACTOR * 40 + 10)).toBe(true);
    expect(at(12, 100)).toBe(false);
    expect(at(8, 600)).toBe(true);
    // Plain rates and single dropped frames are no holes (8 Hz: steps over HOLE_MIN_MS).
    for (const rateHz of [8, 12, 25, 50, 100]) {
      expect(at(rateHz, 0), `${rateHz} Hz`).toBe(false);
      expect(at(rateHz, 1000 / rateHz), `${rateHz} Hz, one frame dropped`).toBe(false);
    }
    // Nor the jittered clips' ~2% dropped frames.
    for (const clip of loadClips().filter((c) => c.rel.includes('jitter'))) {
      expect(
        headSamples(clip.frames).filter((s) => s.hole),
        clip.rel,
      ).toEqual([]);
    }
  });

  it("keeps the vertical bias of the set's first second across a gap and a rebase", () => {
    // A bias of 0.01 g while still; after the gap the head moves (here: a steady 0.03 g) through
    // the new reference second, which must not be read as the bias.
    const tr = createAttitudeTracker();
    const out: HeadSample[] = [];
    const frames = framesFrom({}, { rateHz: 25, seconds: 6 }).filter(
      (f) => f.t < 2000 || f.t > 2000 + GAP_MS + 100,
    );
    for (const f of frames) {
      if (f.t === 4600) tr.rebase();
      const acc: [number, number, number] = [0, 0, f.t < 2000 ? -0.01 : -0.03];
      out.push(...tr.push({ ...f, acc }));
    }
    expect(new Set(out.map((s) => s.segment)).size).toBe(3);
    for (const s of out) close(s.up, s.t < 2000 ? 0 : 0.02 * G_MS2, 1e-9);
  });

  it('rebase() takes a fresh reference from the next second', () => {
    const tr = createAttitudeTracker();
    const frames = framesFrom({ yaw: (s) => (s < 2 ? 0 : 45) }, { rateHz: 25, seconds: 5 });
    const out: HeadSample[] = [];
    for (const f of frames) {
      if (f.t === 2000) tr.rebase();
      out.push(...tr.push(f));
    }
    const after = out.filter((s) => s.t >= 2000);
    expect(after[0]?.dtMs).toBe(0);
    for (const s of after) close(s.yaw, 0, 0.01);
    expect(after.length).toBe(frames.filter((f) => f.t >= 2000).length);
  });

  it('reads every committed clip as level at its start (relative angles near 0)', () => {
    for (const clip of loadClips()) {
      const out = headSamples(clip.frames);
      expect(out.length, clip.rel).toBeGreaterThan(0);
      const t0 = must(clip.frames[0]).t;
      for (const s of out.filter((x) => x.t - t0 < 1000)) {
        expect(Math.abs(s.yaw), clip.rel).toBeLessThan(5);
        expect(Math.abs(s.pitch), clip.rel).toBeLessThan(5);
        expect(Math.abs(s.roll), clip.rel).toBeLessThan(5);
      }
    }
  });

  it('splits the dropout clip into two segments at its 3.5 s gap', () => {
    const clip = loadClips().find((c) => c.rel.includes('curl/dropout'));
    expect(clip).toBeDefined();
    const segs = new Set(headSamples(clip?.frames ?? []).map((s) => s.segment));
    expect(segs.size).toBe(2);
  });
});
