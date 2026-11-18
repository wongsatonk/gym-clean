// M14 task 20: the watch strip on both rest renderers (src/ui/screens/rest.ts and
// src/ui/cameraRestPanel.ts). Props in, nothing out: app.ts gets `hrLine` from core
// `restHrView(...)` and the link state from the watch bridge, and passes them in; speaking the
// ready line ("Say it") is main's voice queue, never this module.
//
// - Heart-rate row: an original heart glyph (decorative), the words "Heart rate", the number and
//   "bpm". Not a live region: a number changing every second must not chatter. No zones, no
//   maximum, no judgement of the value: just the reading.
// - Ready line: core's RECOVERY_LINE as text, one polite atomic status message.
// - Watch chip: "Watch" / "Watch offline" in words (not colour alone), not a button.
// With nothing to show the strip is `hidden` (no watch = today's screen).
import type { RestHrView } from '../../core/watch/heartRate';
import { HR_LINE_LABEL } from '../../core/watch/copy';
import { h } from '../dom';
import './watch.css';

/** What a rest renderer shows from `restHrView(...)` (its `fire` / `say` are main's). */
export type HrLine = Pick<RestHrView, 'bpm' | 'recovery'>;
/** The watch link as the chip shows it. */
export type WatchLink = 'connected' | 'offline';
/** For `set()` and the renderers: undefined leaves a part as it is, null clears it. */
export type WatchStripUpdate = {
  hrLine?: HrLine | null | undefined;
  watch?: WatchLink | null | undefined;
};

export const WATCH_CHIP_TEXT: Readonly<Record<WatchLink, string>> = Object.freeze({
  connected: 'Watch',
  offline: 'Watch offline',
});

/** The reading as shown: a whole number, or null when there is no real reading. */
export function bpmText(bpm: number | undefined): string | null {
  return bpm !== undefined && Number.isFinite(bpm) && bpm > 0 ? String(Math.round(bpm)) : null;
}

/** True when the strip has anything to show. */
export function watchStripShows(
  hrLine: HrLine | null | undefined,
  watch: WatchLink | null | undefined,
): boolean {
  return !!watch || bpmText(hrLine?.bpm) !== null || !!hrLine?.recovery;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Original heart glyph (two lobes meeting in a point), filled, decorative. */
function heartGlyph(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries({
    class: 'hr-heart',
    viewBox: '0 0 24 24',
    'aria-hidden': 'true',
    focusable: 'false',
  }))
    svg.setAttribute(k, v);
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute(
    'd',
    'M12 20.5c-.4 0-7.8-4.6-8.6-10A4.6 4.6 0 0 1 12 7.2a4.6 4.6 0 0 1 8.6 3.3c-.8 5.4-8.2 10-8.6 10z',
  );
  p.setAttribute('fill', 'currentColor');
  svg.append(p);
  return svg;
}

const setText = (el: HTMLElement, text: string) => {
  if (el.textContent !== text) el.textContent = text;
};
const show = (el: Element, on: boolean) => {
  if (on === !el.hasAttribute('hidden')) return;
  if (on) el.removeAttribute('hidden');
  else el.setAttribute('hidden', '');
};

export type WatchStrip = {
  readonly el: HTMLElement;
  /** Cheap: writes only what changed, so it can run on every rest tick. */
  set(u: WatchStripUpdate): void;
};

export function createWatchStrip(init: WatchStripUpdate = {}): WatchStrip {
  const bpm = h('b', { class: 'hr-bpm', 'data-hr-bpm': true });
  const now = h(
    'p',
    { class: 'hr-now', 'data-hr-now': true },
    heartGlyph(),
    h('span', { class: 'hr-label' }, HR_LINE_LABEL),
    bpm,
    h('span', { class: 'hr-unit' }, 'bpm'),
  );
  const chipText = h('span', {});
  const chip = h(
    'span',
    { class: 'watch-chip', 'data-watch-chip': '' },
    h('span', { class: 'watch-chip-dot', 'aria-hidden': 'true' }),
    chipText,
  );
  const ready = h('p', {
    class: 'hr-ready',
    role: 'status',
    'aria-atomic': 'true',
    'data-hr-ready': true,
  });
  const el = h('div', { class: 'watch-strip', 'data-watch-strip': true }, now, chip, ready);

  let hrLine: HrLine | null = null;
  let watch: WatchLink | null = null;

  function paint(): void {
    const n = bpmText(hrLine?.bpm);
    if (n !== null) setText(bpm, n);
    show(now, n !== null);
    if (watch) {
      if (chip.getAttribute('data-watch-chip') !== watch)
        chip.setAttribute('data-watch-chip', watch);
      setText(chipText, WATCH_CHIP_TEXT[watch]);
    }
    show(chip, watch !== null);
    setText(ready, hrLine?.recovery ?? '');
    show(el, watchStripShows(hrLine, watch));
  }

  function set(u: WatchStripUpdate): void {
    if (u.hrLine !== undefined) hrLine = u.hrLine;
    if (u.watch !== undefined) watch = u.watch;
    paint();
  }

  set(init);
  return { el, set };
}
