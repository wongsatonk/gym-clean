import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createCameraRestPanel } from './cameraRestPanel';
import { FakeEl, asFake, useFakeDom } from './screens/testDom';

useFakeDom();

const READY = 'Heart rate back down. Ready when you are.';
const shown = (e: FakeEl) => !e.hasAttribute('hidden');
const attr = (el: FakeEl, name: string) => {
  const hit = el.find((e) => e.hasAttribute(name))[0];
  if (!hit) throw new Error(`no [${name}]`);
  return hit;
};
const camRest = (el: FakeEl, part: string) => {
  const hit = el.find((e) => e.getAttribute('data-cam-rest') === part)[0];
  if (!hit) throw new Error(`no [data-cam-rest=${part}]`);
  return hit;
};

function panel() {
  const calls = { start: 0, close: 0 };
  const p = createCameraRestPanel({
    onStartSet: () => calls.start++,
    onClose: () => calls.close++,
  });
  return { p, el: asFake(p.el), calls };
}

describe('camera rest panel: heart rate + ready line + watch chip (M14 task 20)', () => {
  it('absent (no watch): the strip is hidden; the card keeps label, clock, next, slots, actions', () => {
    const { el } = panel();
    const s = attr(el, 'data-watch-strip');
    expect(shown(s)).toBe(false);
    const card = el.oneByClass('cam-rest-card');
    const kinds = card.children.map((c) =>
      c === s
        ? 'strip'
        : c.classes.includes('cam-rest-clock')
          ? 'clock'
          : (c.getAttribute('data-cam-rest') ?? c.classes[0] ?? ''),
    );
    expect(kinds).toEqual([
      'cam-rest-label',
      'clock',
      'next',
      'strip',
      'coach',
      'fix',
      'cam-rest-actions',
    ]);
  });

  it('update({ hrLine, watch }) shows "Heart rate 126 bpm", the ready line and the chip', () => {
    const { p, el } = panel();
    p.update({ hrLine: { bpm: 126 }, watch: 'connected' });
    const s = attr(el, 'data-watch-strip');
    expect(shown(s)).toBe(true);
    expect(attr(s, 'data-hr-now').textContent).toBe('Heart rate126bpm');
    expect(attr(s, 'data-watch-chip').textContent).toBe('Watch');
    expect(attr(s, 'data-hr-ready').textContent).toBe('');
    p.update({ hrLine: { bpm: 104, recovery: READY } });
    expect(attr(s, 'data-hr-bpm').textContent).toBe('104');
    expect(attr(s, 'data-hr-ready').textContent).toBe(READY);
    expect(attr(s, 'data-watch-chip').textContent).toBe('Watch');
  });

  it('offline: "Watch offline" in words', () => {
    const { p, el } = panel();
    p.update({ watch: 'offline' });
    expect(attr(el, 'data-watch-chip').textContent).toBe('Watch offline');
    expect(shown(attr(el, 'data-hr-now'))).toBe(false);
  });

  it('an update without the fields leaves them; null clears them', () => {
    const { p, el } = panel();
    p.update({ hrLine: { bpm: 120 }, watch: 'connected' });
    p.update({ nextLine: 'Next: Set 2 of 3 · 10 reps × 20 kg' });
    expect(attr(el, 'data-hr-bpm').textContent).toBe('120');
    p.update({ hrLine: null, watch: null });
    expect(shown(attr(el, 'data-watch-strip'))).toBe(false);
  });

  it('Start set and Close still work; the strip adds no button', () => {
    const { p, el, calls } = panel();
    p.update({ hrLine: { bpm: 120, recovery: READY }, watch: 'connected' });
    expect(attr(el, 'data-watch-strip').byTag('button')).toEqual([]);
    camRest(el, 'start').click();
    camRest(el, 'close').click();
    expect(calls).toEqual({ start: 1, close: 1 });
  });

  it('handsfree.css: the strip is centred in the card', () => {
    const css = readFileSync(join(__dirname, 'handsfree.css'), 'utf8');
    expect(css).toMatch(/\.cam-rest-card \.watch-strip \{[^}]*justify-content: center;/);
  });
});
