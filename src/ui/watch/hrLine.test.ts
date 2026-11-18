import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkHealthCopy } from '../../core/health/copy';
import { checkCopy } from '../../core/trainer/replies';
import { HR_LINE_LABEL, RECOVERY_LINE } from '../../core/watch/copy';
import { FakeEl, asFake, useFakeDom } from '../screens/testDom';
import { WATCH_CHIP_TEXT, bpmText, createWatchStrip, watchStripShows } from './hrLine';

useFakeDom();

const shown = (e: FakeEl) => !e.hasAttribute('hidden');
const one = (el: FakeEl, name: string) => {
  const hit = el.find((e) => e.hasAttribute(name))[0];
  if (!hit) throw new Error(`no [${name}]`);
  return hit;
};

describe('bpmText', () => {
  it('a whole number for a real reading, nothing otherwise', () => {
    expect(bpmText(128)).toBe('128');
    expect(bpmText(127.6)).toBe('128');
    expect(bpmText(undefined)).toBeNull();
    expect(bpmText(0)).toBeNull();
    expect(bpmText(-3)).toBeNull();
    expect(bpmText(Number.NaN)).toBeNull();
    expect(bpmText(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe('watchStripShows', () => {
  it('only with something to show', () => {
    expect(watchStripShows(undefined, undefined)).toBe(false);
    expect(watchStripShows(null, null)).toBe(false);
    expect(watchStripShows({}, undefined)).toBe(false);
    expect(watchStripShows({ bpm: 0 }, undefined)).toBe(false);
    expect(watchStripShows({ bpm: 120 }, undefined)).toBe(true);
    expect(watchStripShows({ recovery: RECOVERY_LINE }, undefined)).toBe(true);
    expect(watchStripShows(undefined, 'connected')).toBe(true);
    expect(watchStripShows(undefined, 'offline')).toBe(true);
  });
});

describe('createWatchStrip', () => {
  it('absent: hidden, nothing inside shows (no watch = today’s screen)', () => {
    const s = createWatchStrip();
    const el = asFake(s.el);
    expect(el.hasAttribute('data-watch-strip')).toBe(true);
    expect(shown(el)).toBe(false);
    expect(shown(one(el, 'data-hr-now'))).toBe(false);
    expect(shown(one(el, 'data-watch-chip'))).toBe(false);
    expect(one(el, 'data-hr-ready').textContent).toBe('');
  });

  it('heart rate: an original heart glyph (decorative), the words "Heart rate", the number, bpm', () => {
    const el = asFake(createWatchStrip({ hrLine: { bpm: 131 } }).el);
    expect(shown(el)).toBe(true);
    const now = one(el, 'data-hr-now');
    expect(shown(now)).toBe(true);
    expect(now.textContent).toBe(`${HR_LINE_LABEL}131bpm`);
    expect(one(el, 'data-hr-bpm').textContent).toBe('131');
    const glyph = now.byTag('svg')[0];
    expect(glyph?.getAttribute('aria-hidden')).toBe('true');
    expect(glyph?.classes).toContain('hr-heart');
    // Not a live region: a number changing every second must not chatter.
    expect(now.hasAttribute('aria-live')).toBe(false);
    expect(now.getAttribute('role')).toBeNull();
    // No chip, no ready line yet.
    expect(shown(one(el, 'data-watch-chip'))).toBe(false);
    expect(one(el, 'data-hr-ready').textContent).toBe('');
  });

  it('ready line: the core text as text, one polite status message; no number in it', () => {
    const el = asFake(createWatchStrip({ hrLine: { bpm: 104, recovery: RECOVERY_LINE } }).el);
    const ready = one(el, 'data-hr-ready');
    expect(ready.textContent).toBe(RECOVERY_LINE);
    expect(ready.getAttribute('role')).toBe('status');
    expect(ready.getAttribute('aria-atomic')).toBe('true');
    expect(ready.textContent).not.toMatch(/\d/);
  });

  it('the ready line alone (no fresh reading): the line shows, the heart-rate row does not', () => {
    const el = asFake(createWatchStrip({ hrLine: { recovery: RECOVERY_LINE } }).el);
    expect(shown(el)).toBe(true);
    expect(shown(one(el, 'data-hr-now'))).toBe(false);
    expect(one(el, 'data-hr-ready').textContent).toBe(RECOVERY_LINE);
  });

  it('watch chip: words, not colour alone ("Watch" / "Watch offline"), state on data-watch-chip', () => {
    const s = createWatchStrip({ watch: 'connected' });
    const chip = one(asFake(s.el), 'data-watch-chip');
    expect(shown(chip)).toBe(true);
    expect(chip.getAttribute('data-watch-chip')).toBe('connected');
    expect(chip.textContent).toBe('Watch');
    s.set({ watch: 'offline' });
    expect(chip.getAttribute('data-watch-chip')).toBe('offline');
    expect(chip.textContent).toBe('Watch offline');
    expect(chip.find((e) => e.tag === 'button')).toEqual([]);
  });

  it('set(): undefined leaves a part, null clears it; empty → hidden again', () => {
    const s = createWatchStrip({ hrLine: { bpm: 120 }, watch: 'connected' });
    const el = asFake(s.el);
    s.set({ hrLine: { bpm: 118, recovery: RECOVERY_LINE } });
    expect(one(el, 'data-hr-bpm').textContent).toBe('118');
    expect(one(el, 'data-watch-chip').textContent).toBe('Watch');
    s.set({});
    expect(one(el, 'data-hr-bpm').textContent).toBe('118');
    s.set({ watch: null });
    expect(shown(one(el, 'data-watch-chip'))).toBe(false);
    expect(shown(el)).toBe(true);
    s.set({ hrLine: null });
    expect(shown(el)).toBe(false);
    expect(one(el, 'data-hr-ready').textContent).toBe('');
  });

  it('a repeat set() with the same values writes nothing (ticks every frame are cheap)', () => {
    const s = createWatchStrip({ hrLine: { bpm: 120, recovery: RECOVERY_LINE }, watch: 'offline' });
    const el = asFake(s.el);
    const bpmNode = one(el, 'data-hr-bpm').children[0];
    const readyNode = one(el, 'data-hr-ready').children[0];
    const chipText = one(el, 'data-watch-chip').children.at(-1);
    s.set({ hrLine: { bpm: 120, recovery: RECOVERY_LINE }, watch: 'offline' });
    expect(one(el, 'data-hr-bpm').children[0]).toBe(bpmNode);
    expect(one(el, 'data-hr-ready').children[0]).toBe(readyNode);
    expect(one(el, 'data-watch-chip').children.at(-1)).toBe(chipText);
  });

  it('copy: passes checkCopy, the health copy scan, and says no zones / max / safe words', () => {
    const NO_HR_JUDGEMENT =
      /\b(zones?|max|maximum|peak|target heart|safe|unsafe|too high|dangerous|normal)\b/i;
    for (const s of [...Object.values(WATCH_CHIP_TEXT), `${HR_LINE_LABEL} 120 bpm`]) {
      expect(checkCopy(s).hits, s).toEqual([]);
      expect(checkHealthCopy(s).hits, s).toEqual([]);
      expect(s).not.toMatch(NO_HR_JUDGEMENT);
    }
  });
});

describe('watch.css', () => {
  const css = readFileSync(join(__dirname, 'watch.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('text ≥ 20px from the type tokens; hidden really hides', () => {
    for (const m of css.matchAll(/font-size:\s*([^;]+);/g)) {
      expect(m[1]).toMatch(/^var\(--fs-(body|cue|lead|head)\)$/);
    }
    expect(css).toMatch(/\.watch-strip\[hidden\][^{]*\{[^}]*display:\s*none/);
  });
});
