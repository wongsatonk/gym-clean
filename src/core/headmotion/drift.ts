// Head still / neck neutral detectors (SPEC M14 goal 6, PROGRESS M14 task 8). Pure and
// streaming: HeadSamples (attitude.ts, angles relative to the set's first second) in, HeadEvents
// out. `still`: yaw or roll beyond the rule's limit for holdMs → 'drift'. `neck`: pitch beyond
// the rule's band for holdMs → 'neck'. One event per excursion; it re-arms once the head is back
// inside the limit by REARM_DEG. A gap (new segment) resets the timers without an event; over a
// hole (attitude.ts HOLE_MIN_MS) the timers go on, but the unseen time counts toward neither a
// hold nor the tracked time. All times come from sample `t`, never frame counts. When to speak is hints.ts' job (task 10).
import type { HeadEvent, HeadFrame, HeadRule } from '../types';
import { createAttitudeTracker, type HeadSample } from './attitude';

/** Back inside the limit by this much (deg) before the same part can fire again. */
export const REARM_DEG = 3;

/** Which parts run (Settings → AirPods "Head still" / "Neck"); both by default. */
export type DriftUse = { still?: boolean; neck?: boolean };

/** Time tracked and time inside every limit in use (ms), for SetLog.head.stillPct. */
export type DriftStats = { trackedMs: number; insideMs: number };

export type DriftDetector = {
  push(sample: HeadSample): HeadEvent[];
  stats(): DriftStats;
};

type Part = {
  type: 'drift' | 'neck';
  holdMs: number;
  beyond: (s: HeadSample) => boolean;
  rearmed: (s: HeadSample) => boolean;
  since: number | null;
  armed: boolean;
};

function partsOf(rule: HeadRule, use: DriftUse): Part[] {
  const parts: Part[] = [];
  const still = rule.still;
  if (still && use.still !== false) {
    parts.push({
      type: 'drift',
      holdMs: still.holdMs,
      beyond: (s) => Math.abs(s.yaw) > still.maxYawDeg || Math.abs(s.roll) > still.maxRollDeg,
      rearmed: (s) =>
        Math.abs(s.yaw) <= still.maxYawDeg - REARM_DEG &&
        Math.abs(s.roll) <= still.maxRollDeg - REARM_DEG,
      since: null,
      armed: true,
    });
  }
  const neck = rule.neck;
  if (neck && use.neck !== false) {
    parts.push({
      type: 'neck',
      holdMs: neck.holdMs,
      beyond: (s) => Math.abs(s.pitch) > neck.maxPitchDeg,
      rearmed: (s) => Math.abs(s.pitch) <= neck.maxPitchDeg - REARM_DEG,
      since: null,
      armed: true,
    });
  }
  return parts;
}

export function createDriftDetector(rule: HeadRule, use: DriftUse = {}): DriftDetector {
  const parts = partsOf(rule, use);
  let segment: number | null = null;
  let trackedMs = 0;
  let insideMs = 0;

  return {
    push(s) {
      if (parts.length === 0) return [];
      if (s.segment !== segment) {
        segment = s.segment;
        for (const p of parts) {
          p.since = null;
          p.armed = true;
        }
      }
      const events: HeadEvent[] = [];
      let inside = true;
      for (const p of parts) {
        const out = p.beyond(s);
        if (out) inside = false;
        if (!p.armed && p.rearmed(s)) p.armed = true;
        if (!out) {
          p.since = null;
          continue;
        }
        // Over a hole only the time seen counts toward the hold: move its start by the hole.
        if (p.since !== null && s.hole) p.since += s.dtMs;
        p.since ??= s.t;
        if (p.armed && s.t - p.since >= p.holdMs) {
          events.push({ type: p.type, t: s.t });
          p.armed = false;
        }
      }
      if (!s.hole) {
        trackedMs += s.dtMs;
        if (inside) insideMs += s.dtMs;
      }
      return events;
    },
    stats() {
      return { trackedMs, insideMs };
    },
  };
}

/** Share of the tracked time the head stayed inside its limits, 0-100; undefined if none. */
export function stillPct(stats: DriftStats): number | undefined {
  if (!(stats.trackedMs > 0)) return undefined;
  return Math.round((100 * stats.insideMs) / stats.trackedMs);
}

/** Batch form over raw frames (fixtures, tests): attitude tracker + detector. */
export function detectDrift(
  frames: readonly HeadFrame[],
  rule: HeadRule,
  use?: DriftUse,
): HeadEvent[] {
  const tracker = createAttitudeTracker();
  const detector = createDriftDetector(rule, use);
  return frames.flatMap((f) => tracker.push(f).flatMap((s) => detector.push(s)));
}
