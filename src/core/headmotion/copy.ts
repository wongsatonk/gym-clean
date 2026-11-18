// AirPods head hints (SPEC M14 goal 6), word for word. Spoken only, between reps (hints.ts).
// Coaching words only, "you" (the app has a second user); passes `checkCopy` (tested).
import type { HeadEvent } from '../types';

/** What a head hint is about: `drift` = head still (yaw / roll), `neck` = neck neutral (pitch). */
export type HeadHintKind = Extract<HeadEvent['type'], 'drift' | 'neck'>;

export const HEAD_HINT_COPY: Readonly<Record<HeadHintKind, string>> = Object.freeze({
  drift: 'Keep your head still.',
  neck: 'Keep your neck long, eyes ahead.',
});

export function headHintText(kind: HeadHintKind): string {
  return HEAD_HINT_COPY[kind];
}
