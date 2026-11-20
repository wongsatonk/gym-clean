// M14 task 25a: the camera view takes an outside hint (AirPods head hints) through its own
// coach-speech policy, so head hints and camera hints share one cooldown and never talk over a
// count. Rendered on a small fake DOM (vitest runs in node); voice.speak is spied.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRepCounter } from '../core/repCounter';
import { ruleFor } from '../core/exercises';
import {
  createCameraView,
  createRepPanel,
  outsideHintOpen,
  type CameraView,
  type CameraViewOptions,
  type OutsideHintState,
  type SpeechReport,
} from './cameraView';
import { voice } from './voice';

// ---- Fake DOM: enough of Element for h(), icon(), the rep panel and the camera sheet ----

class El {
  children: El[] = [];
  attrs = new Map<string, string>();
  listeners = new Map<string, ((ev?: unknown) => void)[]>();
  dataset: Record<string, string> = {};
  style = {
    props: {} as Record<string, string>,
    transform: '',
    setProperty(k: string, v: string) {
      this.props[k] = v;
    },
  };
  hidden = false;
  text = '';
  html = '';
  isConnected = true;
  offsetWidth = 0;
  offsetHeight = 0;
  parent: El | null = null;
  private cls = new Set<string>();
  classList = {
    add: (...c: string[]) => c.forEach((x) => this.cls.add(x)),
    remove: (...c: string[]) => c.forEach((x) => this.cls.delete(x)),
    contains: (c: string) => this.cls.has(c),
    toggle: (c: string, force?: boolean) => {
      const on = force ?? !this.cls.has(c);
      if (on) this.cls.add(c);
      else this.cls.delete(c);
      return on;
    },
  };
  constructor(public tag: string) {}
  setAttribute(k: string, v: string) {
    this.attrs.set(k, v);
    if (k === 'class') v.split(/\s+/).filter(Boolean).forEach((c) => this.cls.add(c));
    if (k === 'hidden') this.hidden = true;
    if (k.startsWith('data-'))
      this.dataset[k.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = v;
  }
  getAttribute(k: string) {
    return this.attrs.get(k) ?? null;
  }
  removeAttribute(k: string) {
    this.attrs.delete(k);
  }
  hasAttribute(k: string) {
    return this.attrs.has(k);
  }
  toggleAttribute(k: string, force?: boolean) {
    const on = force ?? !this.attrs.has(k);
    if (on) this.attrs.set(k, '');
    else this.attrs.delete(k);
    return on;
  }
  set innerHTML(v: string) {
    this.html = v;
  }
  get innerHTML() {
    return this.html;
  }
  addEventListener(type: string, cb: (ev?: unknown) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), cb]);
  }
  removeEventListener() {}
  click() {
    for (const cb of this.listeners.get('click') ?? []) cb();
  }
  focus() {}
  contains(other: unknown): boolean {
    return other === this || this.children.some((c) => c.contains(other));
  }
  querySelector(): null {
    return null;
  }
  querySelectorAll(): El[] {
    return [];
  }
  getContext(): null {
    return null;
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  append(...nodes: (El | string)[]) {
    for (const n of nodes) {
      const node = typeof n === 'string' ? Object.assign(new El('#text'), { text: n }) : n;
      node.parent = this;
      this.children.push(node);
    }
  }
  prepend(...nodes: (El | string)[]) {
    const kept = this.children;
    this.children = [];
    this.append(...nodes);
    this.children.push(...kept);
  }
  before(...nodes: (El | string)[]) {
    this.parent?.append(...nodes);
  }
  after(...nodes: (El | string)[]) {
    this.parent?.append(...nodes);
  }
  replaceChildren(...nodes: (El | string)[]) {
    this.children = [];
    this.append(...nodes);
  }
  replaceWith(...nodes: (El | string)[]) {
    this.parent?.append(...nodes);
    this.remove();
  }
  set textContent(v: string) {
    this.children = [];
    this.append(v);
  }
  get textContent(): string {
    return this.tag === '#text' ? this.text : this.children.map((c) => c.textContent).join('');
  }
  find(pred: (e: El) => boolean): El[] {
    const out: El[] = [];
    for (const c of this.children) {
      if (pred(c)) out.push(c);
      out.push(...c.find(pred));
    }
    return out;
  }
  byClass(c: string): El | undefined {
    return this.find((e) => e.classList.contains(c))[0];
  }
}

const g = globalThis as Record<string, unknown>;
let savedDocument: unknown;
beforeEach(() => {
  savedDocument = g.document;
  // stop() cancels the (never started) frame loop.
  vi.stubGlobal('cancelAnimationFrame', () => {});
  g.document = {
    activeElement: null,
    createElement: (tag: string) => new El(tag),
    createElementNS: (_ns: string, tag: string) => new El(tag),
    createTextNode: (t: string) => Object.assign(new El('#text'), { text: t }),
  };
});
afterEach(() => {
  g.document = savedDocument;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---- Fake voice: every speak() is recorded; utterances end when the test says so ----

type FakeUtt = { text: string; kind?: string; cancel?: boolean; end(): void };

function spyVoice(): FakeUtt[] {
  const said: FakeUtt[] = [];
  vi.spyOn(voice, 'cancel').mockImplementation(() => {});
  vi.spyOn(voice, 'speak').mockImplementation((text, opts) => {
    const listeners: (() => void)[] = [];
    const u = {
      text,
      addEventListener: (_t: string, cb: () => void) => listeners.push(cb),
    };
    said.push({
      text,
      ...(opts?.kind ? { kind: opts.kind } : {}),
      ...(opts?.cancel ? { cancel: true } : {}),
      end: () => listeners.splice(0).forEach((cb) => cb()),
    });
    return u as unknown as SpeechSynthesisUtterance;
  });
  return said;
}

const HEAD = 'Keep your head still.';
const CURL = 'Dumbbell_Bicep_Curl';

// ---- The rep panel's policy: outside hints share it with camera hints and counts ----

describe('rep panel outside hint (shared coach-speech policy)', () => {
  function panel() {
    const rule = ruleFor(CURL);
    if (!rule) throw new Error('curl rule');
    let t = 10_000;
    const reports: SpeechReport[] = [];
    const p = createRepPanel(createRepCounter(rule), rule.limb, {
      clock: () => t,
      onSpeech: (r) => reports.push(r),
    });
    return {
      p,
      reports,
      at(ms: number) {
        t = 10_000 + ms;
      },
    };
  }

  it('nothing recent: spoken once at once as a hint, onSpoken once, no visual change', () => {
    const said = spyVoice();
    const { p, reports } = panel();
    const coach = (p.el as unknown as El).byClass('rep-coach');
    const onSpoken = vi.fn();
    expect(p.hint(HEAD, onSpoken)).toBe('spoken');
    expect(said.map((s) => [s.text, s.kind, s.cancel])).toEqual([[HEAD, 'hint', undefined]]);
    expect(onSpoken).toHaveBeenCalledTimes(1);
    expect(reports).toEqual([{ t: 10_000, text: HEAD, kind: 'hint' }]);
    expect(coach?.textContent).toBe('');
  });

  it('inside the camera hint cooldown: dropped (rate), not spoken', () => {
    const said = spyVoice();
    const { p, reports, at } = panel();
    p.cue('tempo', 'Slow the lowering.');
    said[0]?.end();
    at(3000);
    const onSpoken = vi.fn();
    expect(p.hint(HEAD, onSpoken)).toBe('dropped');
    expect(said.map((s) => s.text)).toEqual(['Slow the lowering.']);
    expect(onSpoken).not.toHaveBeenCalled();
    expect(reports.at(-1)).toEqual({ t: 13_000, text: HEAD, kind: 'hint', dropped: 'rate' });
  });

  it('outside the camera hint cooldown: spoken once', () => {
    const said = spyVoice();
    const { p, at } = panel();
    p.cue('tempo', 'Slow the lowering.');
    said[0]?.end();
    at(6000);
    expect(p.hint(HEAD)).toBe('spoken');
    expect(said.map((s) => s.text)).toEqual(['Slow the lowering.', HEAD]);
  });

  it('the cooldown is shared both ways: a camera hint right after a head hint is dropped', () => {
    const said = spyVoice();
    const { p, reports, at } = panel();
    expect(p.hint(HEAD)).toBe('spoken');
    said[0]?.end();
    at(2000);
    p.cue('tempo', 'Slow the lowering.');
    expect(said.map((s) => s.text)).toEqual([HEAD]);
    expect(reports.at(-1)).toMatchObject({ text: 'Slow the lowering.', dropped: 'rate' });
  });

  it('never during a count: waits for the count word to end, then speaks (no cancel)', () => {
    const said = spyVoice();
    const { p, at } = panel();
    p.announce(3);
    const onSpoken = vi.fn();
    at(100);
    expect(p.hint(HEAD, onSpoken)).toBe('waiting');
    expect(said.map((s) => s.text)).toEqual(['Three']);
    expect(onSpoken).not.toHaveBeenCalled();
    at(600);
    said[0]?.end();
    expect(said.map((s) => [s.text, s.kind, s.cancel])).toEqual([
      ['Three', 'count', undefined],
      [HEAD, 'hint', undefined],
    ]);
    expect(onSpoken).toHaveBeenCalledTimes(1);
  });

  it('a count word that runs too long makes the waiting hint stale: dropped, never spoken', () => {
    const said = spyVoice();
    const { p, reports, at } = panel();
    p.announce(4);
    const onSpoken = vi.fn();
    at(100);
    expect(p.hint(HEAD, onSpoken)).toBe('waiting');
    at(2000);
    said[0]?.end();
    expect(said.map((s) => s.text)).toEqual(['Four']);
    expect(onSpoken).not.toHaveBeenCalled();
    expect(reports.at(-1)).toMatchObject({ text: HEAD, dropped: 'stale' });
  });

  it('a count still cuts a speaking head hint (counts win)', () => {
    const said = spyVoice();
    const { p, at } = panel();
    p.hint(HEAD);
    at(300);
    p.announce(5);
    expect(said.map((s) => [s.text, s.cancel])).toEqual([
      [HEAD, undefined],
      ['Five', true],
    ]);
  });

  it('quiet (hands-free rest): off, nothing spoken', () => {
    const said = spyVoice();
    const { p } = panel();
    p.quiet = true;
    expect(p.hint(HEAD)).toBe('off');
    expect(said).toEqual([]);
  });
});

// ---- The gate: outside hints only mid-set ----

describe('outsideHintOpen', () => {
  const live: OutsideHintState = {
    disposed: false,
    practice: false,
    phase: 'exercise',
    paused: false,
    mode: 'set',
    autoState: 'off',
  };

  it('open mid-set (with or without hands-free)', () => {
    expect(outsideHintOpen(live)).toBe(true);
    expect(outsideHintOpen({ ...live, autoState: 'set' })).toBe(true);
  });

  it('closed in rest, paused, Practice, after close, and while a set is held or stopping', () => {
    expect(outsideHintOpen({ ...live, phase: 'rest' })).toBe(false);
    expect(outsideHintOpen({ ...live, phase: 'other' })).toBe(false);
    expect(outsideHintOpen({ ...live, mode: 'rest' })).toBe(false);
    expect(outsideHintOpen({ ...live, paused: true })).toBe(false);
    expect(outsideHintOpen({ ...live, practice: true })).toBe(false);
    expect(outsideHintOpen({ ...live, disposed: true })).toBe(false);
    expect(outsideHintOpen({ ...live, autoState: 'rest' })).toBe(false);
    expect(outsideHintOpen({ ...live, autoState: 'held' })).toBe(false);
    expect(outsideHintOpen({ ...live, autoState: 'pending' })).toBe(false);
    expect(outsideHintOpen({ ...live, autoState: 'closed' })).toBe(false);
  });
});

// ---- The camera view handle ----

describe('camera view hint()', () => {
  let now = 50_000;
  beforeEach(() => {
    now = 50_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });

  const views: CameraView[] = [];
  afterEach(() => {
    for (const v of views.splice(0)) v.stop();
  });

  function view(over: Partial<CameraViewOptions> = {}): CameraView {
    const v = createCameraView({
      title: 'Curl',
      onClose: () => {},
      exerciseId: CURL,
      speakPlacement: false,
      onSetDone: () => {},
      ...over,
    });
    views.push(v);
    return v;
  }

  it('mid-set in a workout: spoken through the view', () => {
    const said = spyVoice();
    const v = view();
    v.setSession({ phase: 'exercise', paused: false, restElapsedMs: 0 });
    const onSpoken = vi.fn();
    expect(v.hint(HEAD, 'drift', onSpoken)).toBe('spoken');
    expect(said.map((s) => [s.text, s.kind])).toEqual([[HEAD, 'hint']]);
    expect(onSpoken).toHaveBeenCalledTimes(1);
  });

  it('one cooldown per view: a second outside hint 3 s later is dropped', () => {
    const said = spyVoice();
    const v = view();
    expect(v.hint(HEAD, 'drift')).toBe('spoken');
    said[0]?.end();
    now += 3000;
    expect(v.hint('Keep your neck long, eyes ahead.', 'neck')).toBe('dropped');
    now += 3000;
    expect(v.hint('Keep your neck long, eyes ahead.', 'neck')).toBe('spoken');
    expect(said.map((s) => s.text)).toEqual([HEAD, 'Keep your neck long, eyes ahead.']);
  });

  it('paused, rest or between exercises: off, nothing spoken', () => {
    const said = spyVoice();
    const v = view();
    v.setSession({ phase: 'exercise', paused: true, restElapsedMs: 0 });
    expect(v.hint(HEAD, 'drift')).toBe('off');
    v.setSession({ phase: 'rest', paused: false, restElapsedMs: 1000 });
    expect(v.hint(HEAD, 'drift')).toBe('off');
    v.setSession({ phase: 'other', paused: false, restElapsedMs: 0 });
    expect(v.hint(HEAD, 'drift')).toBe('off');
    expect(said).toEqual([]);
  });

  it('Practice (no Set done): off', () => {
    const said = spyVoice();
    const v = createCameraView({
      title: 'Practice: Curl',
      onClose: () => {},
      exerciseId: CURL,
      speakPlacement: false,
    });
    views.push(v);
    expect(v.hint(HEAD, 'drift')).toBe('off');
    expect(said).toEqual([]);
  });

  it('after stop(): off', () => {
    const said = spyVoice();
    const v = view();
    v.stop();
    expect(v.hint(HEAD, 'drift')).toBe('off');
    expect(said).toEqual([]);
  });

  it('a view without a counting rule has no coach speech: none (caller uses its own path)', () => {
    const said = spyVoice();
    const v = view({ exerciseId: 'Not_A_Counted_Exercise' });
    expect(v.hint(HEAD, 'drift')).toBe('none');
    expect(said).toEqual([]);
  });

  it('hands-free rest mode: off; back in a set: spoken', () => {
    const said = spyVoice();
    const v = view({
      handsFree: {
        onAutoStart: () => {},
        onCommit: () => {},
        onIdleClose: () => {},
        onStartSet: () => {},
      },
    });
    v.setSession({ phase: 'rest', paused: false, restElapsedMs: 0 });
    expect(v.mode).toBe('rest');
    expect(v.hint(HEAD, 'drift')).toBe('off');
    v.setSession({ phase: 'exercise', paused: false, restElapsedMs: 0 });
    expect(v.mode).toBe('set');
    expect(v.hint(HEAD, 'drift')).toBe('spoken');
    expect(said.map((s) => s.text)).toEqual([HEAD]);
  });
});
