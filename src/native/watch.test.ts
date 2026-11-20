import { describe, expect, it, vi } from 'vitest';
import type { WatchMessage, WatchSnapshot } from '../core/types';
import { WATCH_EXTEND_REST_SEC } from '../core/watch/protocol';
import WIRE from '../../fixtures/watch/wire-v1.json';
import { createFakeWatch, installFakeWatch } from './fakeWatch';
import {
  DIRECT_WATCH_TIMEOUT_MS,
  GYM_WATCH_PLUGIN,
  createWatch,
  loadWatch,
  mapWatchStatus,
  parseWatchMessage,
  toWire,
  type WatchBridge,
  type WatchStatus,
} from './watch';

// Made-up data only. The bridge is a fake of the GymWatch Swift plugin (task 18b).

type Listener = (data: unknown) => void;

function fakeBridge(over: Partial<WatchBridge> = {}) {
  const listeners = new Map<string, Listener[]>();
  const bridge: WatchBridge = {
    status: vi.fn(async () => ({
      supported: true,
      activated: true,
      paired: true,
      installed: true,
      reachable: true,
    })),
    sendSnapshot: vi.fn(async () => ({ sent: true })),
    ack: vi.fn(async () => ({ sent: true })),
    addListener: vi.fn(async (event: string, listener: Listener) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return { remove: async () => undefined };
    }),
    ...over,
  };
  const emit = (event: string, data: unknown): void => {
    for (const l of listeners.get(event) ?? []) l(data);
  };
  return { bridge, emit, listeners };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

// Loose overrides on purpose: tests also pass `undefined` keys, as a careless caller might.
const snapshot = (over: { [K in keyof WatchSnapshot]?: WatchSnapshot[K] | undefined } = {}) =>
  ({
    v: 1,
    rev: 7,
    sentAt: 1_000_000,
    sessionId: 's-1',
    phase: 'exercise',
    paused: false,
    dayName: 'Push A',
    current: {
      name: 'Bench press',
      setNo: 2,
      setCount: 4,
      repsText: '8 reps',
      weightText: '40 kg',
    },
    settings: { hrInApp: true, recoveryHint: true, saveToHealth: false },
    ...over,
  }) as WatchSnapshot;

const ev = (id: string, type = 'SET_DONE', basedOnRev = 7, watchT = 500) => ({
  kind: 'event',
  event: { id, type, basedOnRev, watchT },
});

describe('mapWatchStatus', () => {
  const all = { supported: true, activated: true, paired: true, installed: true, reachable: true };
  const cases: [string, unknown, WatchStatus][] = [
    ['all good', all, 'reachable'],
    ['installed, out of reach', { ...all, reachable: false }, 'notReachable'],
    ['paired, app missing', { ...all, installed: false, reachable: false }, 'notInstalled'],
    ['not paired', { ...all, paired: false, installed: false, reachable: false }, 'noWatch'],
    ['WatchConnectivity unsupported', { ...all, supported: false }, 'noWatch'],
    ['session not activated yet', { ...all, activated: false }, 'noWatch'],
    ['junk', 'yes', 'noWatch'],
    ['null', null, 'noWatch'],
    ['missing fields', {}, 'noWatch'],
    ['truthy non-booleans', { supported: 1, activated: 1, paired: 1, installed: 1 }, 'noWatch'],
  ];
  for (const [name, raw, want] of cases) {
    it(`${name} → ${want}`, () => expect(mapWatchStatus(raw)).toBe(want));
  }
});

describe('parseWatchMessage', () => {
  it('passes a valid event through', () => {
    expect(parseWatchMessage(ev('e1', 'NEXT_SIDE', 3, 1234))).toEqual({
      kind: 'event',
      event: { id: 'e1', type: 'NEXT_SIDE', basedOnRev: 3, watchT: 1234 },
    });
  });

  it('accepts every watch event type', () => {
    for (const type of [
      'SET_DONE',
      'START_SET',
      'EXTEND_REST',
      'PAUSE',
      'RESUME',
      'SKIP_EXERCISE',
      'NEXT_SIDE',
    ]) {
      expect(parseWatchMessage(ev('x', type))).not.toBeNull();
    }
  });

  it('drops events with an unknown type, a missing id or bad numbers', () => {
    expect(parseWatchMessage(ev('e1', 'FINISH'))).toBeNull();
    expect(parseWatchMessage(ev('', 'SET_DONE'))).toBeNull();
    expect(parseWatchMessage(ev('e1', 'SET_DONE', -1))).toBeNull();
    expect(parseWatchMessage(ev('e1', 'SET_DONE', 1.5))).toBeNull();
    expect(parseWatchMessage(ev('e1', 'SET_DONE', 1, Number.NaN))).toBeNull();
    expect(parseWatchMessage(ev('x'.repeat(200)))).toBeNull();
    expect(parseWatchMessage({ kind: 'event' })).toBeNull();
    expect(parseWatchMessage({ kind: 'event', event: 'SET_DONE' })).toBeNull();
  });

  it('keeps only the known fields of an event', () => {
    const raw = {
      kind: 'event',
      event: { id: 'e1', type: 'PAUSE', basedOnRev: 1, watchT: 2, x: 1 },
    };
    expect(parseWatchMessage(raw)).toEqual({
      kind: 'event',
      event: { id: 'e1', type: 'PAUSE', basedOnRev: 1, watchT: 2 },
    });
  });

  it('heart rate: keeps plausible samples in order, drops the rest', () => {
    const raw = {
      kind: 'hr',
      samples: [
        { t: 1, bpm: 80 },
        { t: 2, bpm: 0 },
        { t: 3, bpm: 400 },
        { t: Number.POSITIVE_INFINITY, bpm: 90 },
        'junk',
        { t: 5, bpm: 95.5 },
      ],
    };
    expect(parseWatchMessage(raw)).toEqual({
      kind: 'hr',
      samples: [
        { t: 1, bpm: 80 },
        { t: 5, bpm: 95.5 },
      ],
    });
  });

  it('heart rate: nothing usable → null', () => {
    expect(parseWatchMessage({ kind: 'hr', samples: [{ t: 1, bpm: 5 }] })).toBeNull();
    expect(parseWatchMessage({ kind: 'hr', samples: [] })).toBeNull();
    expect(parseWatchMessage({ kind: 'hr' })).toBeNull();
  });

  it('hello passes healthAccess through', () => {
    for (const healthAccess of ['notAsked', 'granted', 'denied'] as const) {
      expect(
        parseWatchMessage({ kind: 'hello', watchNow: 10, appVersion: '1.17.0', healthAccess }),
      ).toEqual({ kind: 'hello', watchNow: 10, appVersion: '1.17.0', healthAccess });
    }
  });

  it('hello without (or with an unknown) healthAccess leaves it out', () => {
    expect(parseWatchMessage({ kind: 'hello', watchNow: 10, appVersion: '1.17.0' })).toEqual({
      kind: 'hello',
      watchNow: 10,
      appVersion: '1.17.0',
    });
    expect(
      parseWatchMessage({ kind: 'hello', watchNow: 10, appVersion: '1.17.0', healthAccess: 'yes' }),
    ).toEqual({ kind: 'hello', watchNow: 10, appVersion: '1.17.0' });
  });

  it('hello needs a watch time and a version', () => {
    expect(parseWatchMessage({ kind: 'hello', appVersion: '1.17.0' })).toBeNull();
    expect(parseWatchMessage({ kind: 'hello', watchNow: 10 })).toBeNull();
  });

  it('ack keeps string ids', () => {
    expect(parseWatchMessage({ kind: 'ack', ids: ['a', 3, '', 'b'] })).toEqual({
      kind: 'ack',
      ids: ['a', 'b'],
    });
    expect(parseWatchMessage({ kind: 'ack', ids: [] })).toBeNull();
    expect(parseWatchMessage({ kind: 'ack' })).toBeNull();
  });

  it('anything else → null', () => {
    for (const raw of [null, undefined, 'hello', 3, [], { kind: 'snapshot' }, {}]) {
      expect(parseWatchMessage(raw)).toBeNull();
    }
  });
});

describe('toWire (WatchConnectivity takes property-list values only)', () => {
  it('drops null and undefined keys at every level and keeps the rest', () => {
    const s = snapshot({ sessionId: null, rest: undefined, phase: 'idle' });
    const wire = toWire(s) as Record<string, unknown>;
    expect('sessionId' in wire).toBe(false);
    expect('rest' in wire).toBe(false);
    expect(wire.phase).toBe('idle');
    expect(wire.settings).toEqual({ hrInApp: true, recoveryHint: true, saveToHealth: false });
    expect(wire.current).toEqual(s.current);
  });

  it('drops non-finite numbers and keeps arrays', () => {
    expect(toWire({ a: Number.NaN, b: [1, null, 2], c: { d: Infinity, e: 'x' } })).toEqual({
      b: [1, 2],
      c: { e: 'x' },
    });
  });

  it('a full one-sided snapshot survives unchanged (no nulls in it)', () => {
    const s = snapshot({
      phase: 'rest',
      current: {
        name: 'One-arm row',
        setNo: 1,
        setCount: 3,
        warmup: true,
        repsText: '10 reps',
        weightText: '20 kg',
        side: { now: 'right', label: 'Right arm', nextButton: 'Next arm', first: true },
      },
      rest: { endsAt: 2_000_000, targetSec: 90 },
      next: {
        name: 'One-arm row',
        setNo: 1,
        setCount: 3,
        repsText: '10 reps',
        weightText: '20 kg',
        restSec: 0,
      },
    });
    expect(toWire(s)).toEqual(s);
  });
});

describe('createWatch: no plugin (web / PWA)', () => {
  it('is "noWatch", sends nothing, never throws', async () => {
    const w = createWatch(null);
    expect(await w.status()).toBe('noWatch');
    expect(await w.sendSnapshot(snapshot())).toBe(false);
    expect(await w.ack(['a'])).toBe(false);
    const cb = vi.fn();
    const off = w.onMessage(cb);
    const offS = w.onStatus(cb);
    off();
    offS();
    expect(cb).not.toHaveBeenCalled();
  });
});

describe('createWatch: nothing happens on create', () => {
  it('creating it calls nothing and attaches no listener', () => {
    const { bridge } = fakeBridge();
    createWatch(bridge);
    expect(bridge.status).not.toHaveBeenCalled();
    expect(bridge.addListener).not.toHaveBeenCalled();
  });
});

describe('createWatch: status', () => {
  it('maps the plugin reply', async () => {
    const { bridge } = fakeBridge({
      status: vi.fn(async () => ({
        supported: true,
        activated: true,
        paired: true,
        installed: false,
        reachable: false,
      })),
    });
    expect(await createWatch(bridge).status()).toBe('notInstalled');
  });

  it('a rejection or junk reply → noWatch', async () => {
    const rejecting = fakeBridge({ status: vi.fn(async () => Promise.reject(new Error('x'))) });
    expect(await createWatch(rejecting.bridge).status()).toBe('noWatch');
    const junk = fakeBridge({ status: vi.fn(async () => 'ok') });
    expect(await createWatch(junk.bridge).status()).toBe('noWatch');
  });

  it('onStatus reports changes from the plugin, in order, and stops after unsubscribe', async () => {
    const { bridge, emit } = fakeBridge();
    const w = createWatch(bridge);
    const seen: WatchStatus[] = [];
    const off = w.onStatus((s) => seen.push(s));
    await flush();
    const base = { supported: true, activated: true, paired: true, installed: true };
    emit('status', { ...base, reachable: true });
    emit('status', { ...base, reachable: false });
    emit('status', { ...base, installed: false, reachable: false });
    emit('status', 'junk');
    off();
    emit('status', { ...base, reachable: true });
    expect(seen).toEqual(['reachable', 'notReachable', 'notInstalled', 'noWatch']);
  });
});

describe('createWatch: sendSnapshot', () => {
  it('sends the plist-safe snapshot and reports whether WatchConnectivity took it', async () => {
    const { bridge } = fakeBridge();
    const w = createWatch(bridge);
    const s = snapshot({ sessionId: null, phase: 'idle', current: undefined });
    expect(await w.sendSnapshot(s)).toBe(true);
    expect(bridge.sendSnapshot).toHaveBeenCalledWith({ snapshot: toWire(s) });
  });

  it('a plugin "not sent", rejection or junk → false', async () => {
    const no = fakeBridge({ sendSnapshot: vi.fn(async () => ({ sent: false })) });
    expect(await createWatch(no.bridge).sendSnapshot(snapshot())).toBe(false);
    const rej = fakeBridge({
      sendSnapshot: vi.fn(async () => Promise.reject(new Error('not paired'))),
    });
    expect(await createWatch(rej.bridge).sendSnapshot(snapshot())).toBe(false);
    const junk = fakeBridge({ sendSnapshot: vi.fn(async () => undefined) });
    expect(await createWatch(junk.bridge).sendSnapshot(snapshot())).toBe(false);
  });

  it('refuses a snapshot that is not v1 without calling the plugin', async () => {
    const { bridge } = fakeBridge();
    const bad = { ...snapshot(), v: 2 } as unknown as WatchSnapshot;
    expect(await createWatch(bridge).sendSnapshot(bad)).toBe(false);
    expect(bridge.sendSnapshot).not.toHaveBeenCalled();
  });
});

describe('createWatch: onMessage', () => {
  it('delivers messages in arrival order to every subscriber', async () => {
    const { bridge, emit } = fakeBridge();
    const w = createWatch(bridge);
    const a: WatchMessage[] = [];
    const b: WatchMessage[] = [];
    w.onMessage((m) => a.push(m));
    w.onMessage((m) => b.push(m));
    await flush();
    emit('message', { kind: 'hello', watchNow: 1, appVersion: '1.17.0', healthAccess: 'denied' });
    emit('message', ev('e1'));
    emit('message', { kind: 'hr', samples: [{ t: 3, bpm: 120 }] });
    emit('message', ev('e2', 'START_SET'));
    const kinds = a.map((m) => (m.kind === 'event' ? m.event.id : m.kind));
    expect(kinds).toEqual(['hello', 'e1', 'hr', 'e2']);
    expect(b).toEqual(a);
    expect(a[0]).toEqual({
      kind: 'hello',
      watchNow: 1,
      appVersion: '1.17.0',
      healthAccess: 'denied',
    });
  });

  it('passes duplicates through (dedupe by id is src/core/watch/protocol.ts)', async () => {
    const { bridge, emit } = fakeBridge();
    const w = createWatch(bridge);
    const got: WatchMessage[] = [];
    w.onMessage((m) => got.push(m));
    await flush();
    emit('message', ev('e1'));
    emit('message', ev('e1'));
    expect(got).toHaveLength(2);
  });

  it('drops junk messages without calling back', async () => {
    const { bridge, emit } = fakeBridge();
    const w = createWatch(bridge);
    const cb = vi.fn();
    w.onMessage(cb);
    await flush();
    emit('message', { kind: 'event', event: { id: 'e1', type: 'NOPE' } });
    emit('message', null);
    expect(cb).not.toHaveBeenCalled();
  });

  it('attaches the plugin listeners once, however many subscribers', async () => {
    const { bridge } = fakeBridge();
    const w = createWatch(bridge);
    w.onMessage(() => undefined);
    w.onMessage(() => undefined);
    w.onStatus(() => undefined);
    await flush();
    const events = vi.mocked(bridge.addListener).mock.calls.map((c) => c[0]);
    expect(events.sort()).toEqual(['message', 'status']);
  });

  it('a throwing subscriber does not stop the others', async () => {
    const { bridge, emit } = fakeBridge();
    const w = createWatch(bridge);
    const ok = vi.fn();
    w.onMessage(() => {
      throw new Error('boom');
    });
    w.onMessage(ok);
    await flush();
    emit('message', ev('e1'));
    expect(ok).toHaveBeenCalledTimes(1);
  });

  it('unsubscribe stops that subscriber only', async () => {
    const { bridge, emit } = fakeBridge();
    const w = createWatch(bridge);
    const a = vi.fn();
    const b = vi.fn();
    const offA = w.onMessage(a);
    w.onMessage(b);
    await flush();
    offA();
    emit('message', ev('e1'));
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledTimes(1);
  });

  it('a failing addListener means no messages, no throw, and a later subscribe retries', async () => {
    let fail = true;
    const { bridge, emit } = fakeBridge();
    const real = bridge.addListener;
    bridge.addListener = vi.fn((event: 'message' | 'status', l: Listener) =>
      fail ? Promise.reject(new Error('x')) : real(event, l),
    );
    const w = createWatch(bridge);
    const first = vi.fn();
    const second = vi.fn();
    expect(() => w.onMessage(first)).not.toThrow();
    await flush();
    fail = false;
    w.onMessage(second);
    await flush();
    emit('message', ev('e1'));
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });
});

describe('createWatch: listener attach failures', () => {
  it('a failed status attach never attaches message twice (no double delivery)', async () => {
    let failStatus = true;
    const { bridge, emit } = fakeBridge();
    const real = bridge.addListener;
    bridge.addListener = vi.fn((event: 'message' | 'status', l: Listener) =>
      event === 'status' && failStatus ? Promise.reject(new Error('x')) : real(event, l),
    );
    const w = createWatch(bridge);
    const got: WatchMessage[] = [];
    const seen: WatchStatus[] = [];
    w.onMessage((m) => got.push(m));
    w.onStatus((s) => seen.push(s));
    await flush();
    failStatus = false;
    w.onStatus((s) => seen.push(s));
    await flush();
    emit('message', ev('e1'));
    emit('status', { supported: true, activated: true, paired: false });
    expect(got).toHaveLength(1);
    expect(seen).toEqual(['noWatch', 'noWatch']);
    const events = vi.mocked(bridge.addListener).mock.calls.map((c) => c[0]);
    expect(events.filter((e) => e === 'message')).toHaveLength(1);
  });
});

describe('createWatch: ack', () => {
  it('sends unique non-empty ids', async () => {
    const { bridge } = fakeBridge();
    expect(await createWatch(bridge).ack(['e1', 'e2', 'e1', ''])).toBe(true);
    expect(bridge.ack).toHaveBeenCalledWith({ ids: ['e1', 'e2'] });
  });

  it('nothing to ack → true without a call', async () => {
    const { bridge } = fakeBridge();
    expect(await createWatch(bridge).ack([])).toBe(true);
    expect(bridge.ack).not.toHaveBeenCalled();
  });

  it('a rejection or "not sent" → false', async () => {
    const rej = fakeBridge({ ack: vi.fn(async () => Promise.reject(new Error('x'))) });
    expect(await createWatch(rej.bridge).ack(['e1'])).toBe(false);
    const no = fakeBridge({ ack: vi.fn(async () => ({ sent: false })) });
    expect(await createWatch(no.bridge).ack(['e1'])).toBe(false);
  });
});

describe('loadWatch', () => {
  it('web (not native) → no plugin, @capacitor/core never imported', async () => {
    const importCore = vi.fn();
    const w = await loadWatch({ cap: { isNativePlatform: () => false }, importCore });
    expect(await w.status()).toBe('noWatch');
    expect(importCore).not.toHaveBeenCalled();
  });

  it('no Capacitor at all → noWatch', async () => {
    const w = await loadWatch({ cap: undefined });
    expect(await w.status()).toBe('noWatch');
  });

  it('native with the plugin on Capacitor.Plugins → uses it', async () => {
    const { bridge } = fakeBridge();
    const w = await loadWatch({
      cap: { isNativePlatform: () => true, Plugins: { [GYM_WATCH_PLUGIN]: bridge } },
    });
    expect(await w.status()).toBe('reachable');
  });

  it('native with a header → registerPlugin', async () => {
    const { bridge } = fakeBridge();
    const importCore = vi.fn(async () => ({ registerPlugin: vi.fn(() => bridge) }));
    const w = await loadWatch({
      cap: { isNativePlatform: () => true, PluginHeaders: [{ name: GYM_WATCH_PLUGIN }] },
      importCore,
    });
    expect(importCore).toHaveBeenCalledTimes(1);
    expect(await w.status()).toBe('reachable');
  });

  it('native, import fails → noWatch', async () => {
    const w = await loadWatch({
      cap: { isNativePlatform: () => true, PluginHeaders: [{ name: GYM_WATCH_PLUGIN }] },
      importCore: () => Promise.reject(new Error('x')),
    });
    expect(await w.status()).toBe('noWatch');
  });

  it('native without a header → calls the native side directly', async () => {
    const nativePromise = vi.fn(async (_p: string, method: string) =>
      method === 'status'
        ? { supported: true, activated: true, paired: true, installed: true, reachable: false }
        : { sent: true },
    );
    const listeners: Record<string, Listener> = {};
    const addListener = vi.fn((_p: string, event: string, l: Listener) => {
      listeners[event] = l;
      return { remove: () => undefined };
    });
    const w = await loadWatch({
      cap: { isNativePlatform: () => true, nativePromise, addListener },
    });
    expect(await w.status()).toBe('notReachable');
    expect(await w.sendSnapshot(snapshot())).toBe(true);
    expect(await w.ack(['e1'])).toBe(true);
    expect(nativePromise).toHaveBeenCalledWith(GYM_WATCH_PLUGIN, 'ack', { ids: ['e1'] });
    const got: WatchMessage[] = [];
    w.onMessage((m) => got.push(m));
    await flush();
    listeners.message?.(ev('e9'));
    expect(got).toHaveLength(1);
  });

  it('native without a header, plugin never answers → noWatch after the timeout', async () => {
    vi.useFakeTimers();
    try {
      const nativePromise = vi.fn(() => new Promise<unknown>(() => undefined));
      const w = await loadWatch({
        cap: { isNativePlatform: () => true, nativePromise, addListener: vi.fn() },
      });
      const p = w.status();
      const s = w.sendSnapshot(snapshot());
      const a = w.ack(['e1']);
      await vi.advanceTimersByTimeAsync(DIRECT_WATCH_TIMEOUT_MS + 1);
      expect(await p).toBe('noWatch');
      expect(await s).toBe(false);
      expect(await a).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('native without a header or nativePromise → noWatch', async () => {
    const w = await loadWatch({ cap: { isNativePlatform: () => true } });
    expect(await w.status()).toBe('noWatch');
  });
});

describe('fake GymWatch (fakeWatch.ts, for e2e and the manual run)', () => {
  it('works end to end through loadWatch', async () => {
    const fake = createFakeWatch({ status: 'reachable' });
    const w = await loadWatch({ cap: fake.cap });
    expect(await w.status()).toBe('reachable');

    const s = snapshot();
    expect(await w.sendSnapshot(s)).toBe(true);
    expect(fake.state.snapshots).toEqual([toWire(s)]);

    const got: WatchMessage[] = [];
    w.onMessage((m) => got.push(m));
    await flush();
    fake.deliver({ kind: 'hello', watchNow: 5, appVersion: '1.17.0', healthAccess: 'notAsked' });
    fake.deliver(ev('e1'));
    expect(got.map((m) => m.kind)).toEqual(['hello', 'event']);

    expect(await w.ack(['e1'])).toBe(true);
    expect(fake.state.acks).toEqual([['e1']]);
  });

  it('keeps messages sent before anyone listens (like retainUntilConsumed) and delivers them in order', async () => {
    const fake = createFakeWatch({ status: 'reachable' });
    fake.deliver({ kind: 'hello', watchNow: 1, appVersion: '1.17.0', healthAccess: 'granted' });
    fake.deliver(ev('e1'));
    const w = await loadWatch({ cap: fake.cap });
    const got: WatchMessage[] = [];
    w.onMessage((m) => got.push(m));
    await flush();
    expect(got.map((m) => m.kind)).toEqual(['hello', 'event']);
  });

  it('status changes reach onStatus; not reachable snapshots still go out (application context)', async () => {
    const fake = createFakeWatch({ status: 'reachable' });
    const w = await loadWatch({ cap: fake.cap });
    const seen: WatchStatus[] = [];
    w.onStatus((s) => seen.push(s));
    await flush();
    fake.setStatus('notReachable');
    fake.setStatus('noWatch');
    expect(seen).toEqual(['notReachable', 'noWatch']);
    expect(await w.status()).toBe('noWatch');
    expect(await w.sendSnapshot(snapshot())).toBe(false);
    fake.setStatus('notReachable');
    expect(await w.sendSnapshot(snapshot())).toBe(true);
  });

  it('records every call by name', async () => {
    const fake = createFakeWatch({ status: 'notInstalled' });
    const w = await loadWatch({ cap: fake.cap });
    await w.status();
    await w.sendSnapshot(snapshot());
    expect(fake.state.calls).toEqual(['status', 'sendSnapshot']);
    expect(fake.state.snapshots).toEqual([]);
  });

  it('installFakeWatch puts GymWatch next to other fake plugins and looks native', () => {
    const target = { Capacitor: { Plugins: { GymSpeech: { a: 1 } } } } as {
      Capacitor?: { isNativePlatform?: () => boolean; Plugins?: Record<string, unknown> };
      __gymCleanFakeWatch?: unknown;
      __gymCleanFakeWatchDeliver?: unknown;
      __gymCleanFakeWatchSetStatus?: unknown;
    };
    const state = installFakeWatch({ status: 'reachable', target });
    expect(target.Capacitor?.isNativePlatform?.()).toBe(true);
    expect(Object.keys(target.Capacitor?.Plugins ?? {}).sort()).toEqual(['GymSpeech', 'GymWatch']);
    expect(target.__gymCleanFakeWatch).toBe(state);
    expect(typeof target.__gymCleanFakeWatchDeliver).toBe('function');
    expect(typeof target.__gymCleanFakeWatchSetStatus).toBe('function');
  });

  it('native: false makes a Capacitor that says "not native" → noWatch', async () => {
    const fake = createFakeWatch({ status: 'reachable', native: false });
    const w = await loadWatch({ cap: fake.cap });
    expect(await w.status()).toBe('noWatch');
  });
});

// M14 task 18b: the shared wire fixture. GymWatchCore (watch) and GymWatchBridgeCore (iPhone
// plugin) XCTests read the same file, so the three sides can't drift apart.
describe('wire format fixture (fixtures/watch/wire-v1.json)', () => {
  it('is format v1 and uses the phone +30 s', () => {
    expect(WIRE.format).toBe('gym-clean-watch-wire');
    expect(WIRE.v).toBe(1);
    expect(WIRE.extendRestSec).toBe(WATCH_EXTEND_REST_SEC);
  });

  it.each(WIRE.snapshots.map((s) => [s.name, s] as const))(
    'toWire(snapshot) gives the wire dictionary: %s',
    (_name, s) => {
      expect(toWire(s.ts)).toEqual(s.wire);
    },
  );

  it('the snapshot envelope carries a fixture snapshot unchanged', () => {
    const { snapshotEnvelope, snapshotEnvelopeOf } = WIRE.phoneToWatch;
    expect(snapshotEnvelope.kind).toBe('snapshot');
    expect(snapshotEnvelope.snapshot).toEqual(WIRE.snapshots[snapshotEnvelopeOf]?.wire);
  });

  it('the ack envelope has the same shape as an ack WatchMessage', () => {
    const { ackEnvelope, ackIds } = WIRE.phoneToWatch;
    expect(parseWatchMessage(ackEnvelope)).toEqual({ kind: 'ack', ids: ackIds });
  });

  it.each(WIRE.watchToPhone.map((m) => [m.name, m] as const))(
    'parseWatchMessage accepts what the watch sends: %s',
    (_name, m) => {
      expect(parseWatchMessage(m.wire)).toEqual(m.parsed);
    },
  );

  it.each(WIRE.status.map((s) => [s.name, s] as const))(
    'mapWatchStatus reads the plugin reply: %s',
    (_name, s) => {
      expect(mapWatchStatus(s.reply)).toBe(s.ts as WatchStatus);
    },
  );
});
