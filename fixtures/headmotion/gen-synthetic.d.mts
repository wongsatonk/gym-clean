// Types for gen-synthetic.mjs (used by src/native/headMotion.fixtures.test.ts).
export const FORMAT: string;
export const FORMAT_VERSION: number;
export const DEFAULT_RATE_HZ: number;
export const DEFAULT_RATE2_HZ: number;
export const SYNTHETIC_DIR: string;

/** Every synthetic file as `{ path (relative to fixtures/headmotion/synthetic), text }`. */
export function generateAll(options?: { rate?: number; rate2?: number }): {
  path: string;
  text: string;
}[];
