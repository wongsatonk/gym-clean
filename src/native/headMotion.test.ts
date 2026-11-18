import { describe, expect, it, vi } from 'vitest';
import type { HeadFrame } from '../core/types';
import {
  DIRECT_HEAD_MOTION_TIMEOUT_MS,
  FRAME_ROW_LENGTH,
  GYM_HEAD_MOTION_PLUGIN,
  createHeadMotion,
  frameFromRow,
  isHeadFrame,
  loadHeadMotion,
  mapHeadAuthorization,
  mapHeadAvailability,
  type HeadMotionBridge,
} from './headMotion';
import { createFakeHeadMotion, installFakeHeadMotion } from './fakeHeadMotion';

// Made-up numbers only. The bridge is a fake of the GymHeadMotion Swift plugin.

type Listener = (data: unknown) => void;

function fakeBridge(over: Partial<HeadMotionBridge> = {}) {
  const listeners = new Map<string, Listener[]>();
  const bridge: HeadMotionBridge = {
    availability: vi.fn(async () => ({ status: 'available' })),
    authorization: vi.fn(async () => ({ authorization: 'granted' })),
    requestAccess: vi.fn(async () => ({ authorization: 'granted' })),
    start: vi.fn(async () => undefined),
    stop: vi.fn(async () => undefined),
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

/** One wire row: t, q(x,y,z,w), acc(x,y,z), grav(x,y,z). */
const row = (t: number): number[] => [t, 0, 0, 0.3, 0.95, 0.01, 0, -0.02, 0, 0.05, -0.99];
const frame = (t: number): HeadFrame => ({
  t,
  q: [0, 0, 0.3, 0.95],
  acc: [0.01, 0, -0.02],
  grav: [0, 0.05, -0.99],
});

const rejection = (code: string) => Object.assign(new Error('Head motion did not start'), { code });

describe('wire format', () => {
  it('maps an 11-number row to a HeadFrame', () => {
    expect(FRAME_ROW_LENGTH).toBe(11);
    expect(frameFromRow(row(1000))).toEqual(frame(1000));
  });

  it('drops rows that are not 11 finite numbers', () => {
    expect(frameFromRow(row(1).slice(0, 10))).toBeNull();
    expect(frameFromRow([...row(1), 0])).toBeNull();
    expect(frameFromRow(row(1).map((v, i) => (i === 4 ? Number.NaN : v)))).toBeNull();
    expect(frameFromRow(row(1).map((v, i) => (i === 7 ? Infinity : v)))).toBeNull();
    expect(frameFromRow(row(1).map((v, i) => (i === 2 ? '0' : v)))).toBeNull();
    expect(frameFromRow('nope')).toBeNull();
    expect(frameFromRow(null)).toBeNull();
  });

  it('isHeadFrame checks the shared type', () => {
    expect(isHeadFrame(frame(5))).toBe(true);
    expect(isHeadFrame({ ...frame(5), q: [0, 0, 1] })).toBe(false);
    expect(isHeadFrame({ ...frame(5), t: Number.NaN })).toBe(false);
    expect(isHeadFrame({ t: 1, q: [0, 0, 0, 1], acc: [0, 0, 0] })).toBe(false);
    expect(isHeadFrame([1, 2, 3])).toBe(false);
  });

  it('maps availability and authorization replies; anything unclear is the safe answer', () => {
    expect(mapHeadAvailability({ status: 'available' })).toBe('available');
    expect(mapHeadAvailability({ status: 'noAirPods' })).toBe('noAirPods');
    expect(mapHeadAvailability({ status: 'unsupported' })).toBe('unsupported');
    expect(mapHeadAvailability({ status: 'notNative' })).toBe('unsupported');
    expect(mapHeadAvailability({ status: 'weird' })).toBe('unsupported');
    expect(mapHeadAvailability(null)).toBe('unsupported');
    expect(mapHeadAuthorization({ authorization: 'granted' })).toBe('granted');
    expect(mapHeadAuthorization({ authorization: 'prompt' })).toBe('prompt');
    expect(mapHeadAuthorization({ authorization: 'denied' })).toBe('denied');
    expect(mapHeadAuthorization({ authorization: 'restricted' })).toBe('denied');
    expect(mapHeadAuthorization(undefined)).toBe('denied');
  });
});

describe('createHeadMotion: no plugin (web / PWA)', () => {
  it('is a quiet no-op that never throws', async () => {
    const h = createHeadMotion(null);
    expect(await h.availability()).toBe('notNative');
    expect(await h.authorization()).toBeNull();
    expect(await h.requestAccess()).toBeNull();
    expect(await h.start()).toEqual({ ok: false, code: 'notNative' });
    await expect(h.stop()).resolves.toBeUndefined();
    const off = h.onFrame(() => undefined);
    off();
    h.onConnection(() => undefined)();
    h.onStopped(() => undefined)();
    expect(h.running()).toBe(false);
  });
});

describe('createHeadMotion: reads never prompt', () => {
  it('creating it, availability() and authorization() never call start or requestAccess', async () => {
    const { bridge } = fakeBridge();
    const h = createHeadMotion(bridge);
    expect(await h.availability()).toBe('available');
    expect(await h.authorization()).toBe('granted');
    expect(bridge.start).not.toHaveBeenCalled();
    expect(bridge.requestAccess).not.toHaveBeenCalled();
  });

  it('plugin errors read as unsupported / denied', async () => {
    const { bridge } = fakeBridge({
      availability: vi.fn(async () => Promise.reject(new Error('x'))),
      authorization: vi.fn(async () => Promise.reject(new Error('x'))),
    });
    const h = createHeadMotion(bridge);
    expect(await h.availability()).toBe('unsupported');
    expect(await h.authorization()).toBe('denied');
  });

  it('requestAccess() returns the new state; an error falls back to denied', async () => {
    const ok = createHeadMotion(fakeBridge().bridge);
    expect(await ok.requestAccess()).toBe('granted');
    const bad = createHeadMotion(
      fakeBridge({ requestAccess: vi.fn(async () => Promise.reject(new Error('x'))) }).bridge,
    );
    expect(await bad.requestAccess()).toBe('denied');
  });
});

describe('createHeadMotion: streaming', () => {
  it('forwards every frame in order with its own timestamp, unpacking batches', async () => {
    const { bridge, emit } = fakeBridge();
    const h = createHeadMotion(bridge);
    const got: HeadFrame[] = [];
    h.onFrame((f) => got.push(f));
    expect(await h.start()).toEqual({ ok: true });
    expect(h.running()).toBe(true);
    emit('frames', { frames: [row(1000), row(1037.5)] });
    emit('frames', { frames: [row(1090.2)] });
    expect(got).toEqual([frame(1000), frame(1037.5), frame(1090.2)]);
  });

  it('drops junk rows and frames that go back in time, keeps the rest', async () => {
    const { bridge, emit } = fakeBridge();
    const h = createHeadMotion(bridge);
    const got: number[] = [];
    h.onFrame((f) => got.push(f.t));
    await h.start();
    emit('frames', { frames: [row(100), [1, 2], row(100), row(90), row(140)] });
    emit('frames', 'junk');
    emit('frames', { frames: 'junk' });
    expect(got).toEqual([100, 140]);
  });

  it('delivers nothing before start or after stop', async () => {
    const { bridge, emit } = fakeBridge();
    const h = createHeadMotion(bridge);
    const got: number[] = [];
    h.onFrame((f) => got.push(f.t));
    await h.start();
    await h.stop();
    expect(bridge.stop).toHaveBeenCalledTimes(1);
    expect(h.running()).toBe(false);
    emit('frames', { frames: [row(500)] });
    expect(got).toEqual([]);
  });

  it('a new start accepts timestamps from before the last set (new reference)', async () => {
    const { bridge, emit } = fakeBridge();
    const h = createHeadMotion(bridge);
    const got: number[] = [];
    h.onFrame((f) => got.push(f.t));
    await h.start();
    emit('frames', { frames: [row(5000)] });
    await h.stop();
    await h.start();
    emit('frames', { frames: [row(10)] });
    expect(got).toEqual([5000, 10]);
  });

  it('start() twice attaches listeners once and starts the plugin once', async () => {
    const { bridge } = fakeBridge();
    const h = createHeadMotion(bridge);
    await h.start();
    await h.start();
    expect(bridge.start).toHaveBeenCalledTimes(1);
    expect(bridge.addListener).toHaveBeenCalledTimes(3);
  });

  it('a throwing subscriber does not stop the others', async () => {
    const { bridge, emit } = fakeBridge();
    const h = createHeadMotion(bridge);
    const got: number[] = [];
    h.onFrame(() => {
      throw new Error('boom');
    });
    h.onFrame((f) => got.push(f.t));
    await h.start();
    emit('frames', { frames: [row(1)] });
    expect(got).toEqual([1]);
  });

  it('unsubscribing stops delivery to that callback only', async () => {
    const { bridge, emit } = fakeBridge();
    const h = createHeadMotion(bridge);
    const a: number[] = [];
    const b: number[] = [];
    const offA = h.onFrame((f) => a.push(f.t));
    h.onFrame((f) => b.push(f.t));
    await h.start();
    emit('frames', { frames: [row(1)] });
    offA();
    emit('frames', { frames: [row(2)] });
    expect(a).toEqual([1]);
    expect(b).toEqual([1, 2]);
  });
});

describe('createHeadMotion: start failures end in a plain result', () => {
  it.each([
    ['DENIED', 'denied'],
    ['UNSUPPORTED', 'unsupported'],
    ['SOMETHING_ELSE', 'failed'],
  ])('rejection %s → %s, not running', async (code, mapped) => {
    const { bridge } = fakeBridge({ start: vi.fn(async () => Promise.reject(rejection(code))) });
    const h = createHeadMotion(bridge);
    expect(await h.start()).toEqual({ ok: false, code: mapped });
    expect(h.running()).toBe(false);
  });

  it('listeners that fail to attach → failed, start never called', async () => {
    const { bridge } = fakeBridge({
      addListener: vi.fn(async () => Promise.reject(new Error('no'))),
    });
    const h = createHeadMotion(bridge);
    expect(await h.start()).toEqual({ ok: false, code: 'failed' });
    expect(bridge.start).not.toHaveBeenCalled();
  });

  it('stop() swallows plugin errors', async () => {
    const { bridge } = fakeBridge({ stop: vi.fn(async () => Promise.reject(new Error('x'))) });
    const h = createHeadMotion(bridge);
    await h.start();
    await expect(h.stop()).resolves.toBeUndefined();
    expect(h.running()).toBe(false);
  });
});

describe('createHeadMotion: connection and stream end', () => {
  it('disconnect mid-stream: frames simply stop, the callback hears it, no error', async () => {
    const { bridge, emit } = fakeBridge();
    const h = createHeadMotion(bridge);
    const states: string[] = [];
    const got: number[] = [];
    h.onConnection((c) => states.push(c));
    h.onFrame((f) => got.push(f.t));
    await h.start();
    emit('frames', { frames: [row(100)] });
    emit('connection', { connected: false });
    emit('connection', { connected: true });
    emit('frames', { frames: [row(4000)] });
    emit('connection', { connected: 'maybe' });
    expect(states).toEqual(['disconnected', 'connected']);
    expect(got).toEqual([100, 4000]);
    expect(h.running()).toBe(true);
  });

  it('onConnection alone attaches the listeners (Settings can show the state)', async () => {
    const { bridge, emit } = fakeBridge();
    const h = createHeadMotion(bridge);
    const states: string[] = [];
    h.onConnection((c) => states.push(c));
    await vi.waitFor(() => expect(bridge.addListener).toHaveBeenCalledTimes(3));
    emit('connection', { connected: true });
    expect(states).toEqual(['connected']);
    expect(bridge.start).not.toHaveBeenCalled();
  });

  it('denied at the iOS prompt: the stream ends, onStopped hears why, frames are dropped', async () => {
    const { bridge, emit } = fakeBridge();
    const h = createHeadMotion(bridge);
    const why: string[] = [];
    const got: number[] = [];
    h.onStopped((r) => why.push(r));
    h.onFrame((f) => got.push(f.t));
    await h.start();
    emit('state', { state: 'denied' });
    emit('frames', { frames: [row(1)] });
    emit('state', { state: 'streaming' });
    emit('state', { state: 'odd' });
    expect(why).toEqual(['denied']);
    expect(got).toEqual([]);
    expect(h.running()).toBe(false);
  });

  it('a plugin failure ends the stream as failed', async () => {
    const { bridge, emit } = fakeBridge();
    const h = createHeadMotion(bridge);
    const why: string[] = [];
    h.onStopped((r) => why.push(r));
    await h.start();
    emit('state', { state: 'failed' });
    expect(why).toEqual(['failed']);
    expect(h.running()).toBe(false);
  });
});

describe('loadHeadMotion', () => {
  it('web (not native) → no-op without importing @capacitor/core', async () => {
    const importCore = vi.fn();
    const h = await loadHeadMotion({ cap: undefined, importCore });
    expect(await h.availability()).toBe('notNative');
    expect(importCore).not.toHaveBeenCalled();
    const web = await loadHeadMotion({ cap: { isNativePlatform: () => false }, importCore });
    expect(await web.availability()).toBe('notNative');
  });

  it('uses an already-registered plugin object', async () => {
    const { bridge } = fakeBridge();
    const h = await loadHeadMotion({
      cap: { isNativePlatform: () => true, Plugins: { [GYM_HEAD_MOTION_PLUGIN]: bridge } },
    });
    expect(await h.availability()).toBe('available');
  });

  it('registers through @capacitor/core when the header is there', async () => {
    const { bridge } = fakeBridge();
    const registerPlugin = vi.fn(() => bridge);
    const h = await loadHeadMotion({
      cap: { isNativePlatform: () => true, PluginHeaders: [{ name: GYM_HEAD_MOTION_PLUGIN }] },
      importCore: async () => ({ registerPlugin }),
    });
    expect(registerPlugin).toHaveBeenCalledWith(GYM_HEAD_MOTION_PLUGIN);
    expect(await h.authorization()).toBe('granted');
  });

  it('calls the native side directly when the header landed late', async () => {
    const nativePromise = vi.fn(async (_p: string, method: string) =>
      method === 'availability' ? { status: 'noAirPods' } : { authorization: 'prompt' },
    );
    const addListener = vi.fn(() => ({ remove: () => undefined }));
    const h = await loadHeadMotion({
      cap: { isNativePlatform: () => true, PluginHeaders: [], nativePromise, addListener },
    });
    expect(await h.availability()).toBe('noAirPods');
    expect(await h.authorization()).toBe('prompt');
    expect(nativePromise).toHaveBeenCalledWith(GYM_HEAD_MOTION_PLUGIN, 'availability', {});
    await h.start();
    expect(addListener).toHaveBeenCalledWith(
      GYM_HEAD_MOTION_PLUGIN,
      'frames',
      expect.any(Function),
    );
    expect(nativePromise).toHaveBeenCalledWith(GYM_HEAD_MOTION_PLUGIN, 'start', {});
  });

  it('direct reads give up quietly when the plugin never answers', async () => {
    vi.useFakeTimers();
    try {
      const nativePromise = vi.fn(() => new Promise<unknown>(() => undefined));
      const h = await loadHeadMotion({
        cap: {
          isNativePlatform: () => true,
          nativePromise,
          addListener: () => ({ remove: () => undefined }),
        },
      });
      const a = h.availability();
      const b = h.authorization();
      await vi.advanceTimersByTimeAsync(DIRECT_HEAD_MOTION_TIMEOUT_MS + 1);
      expect(await a).toBe('unsupported');
      expect(await b).toBe('denied');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a native shell without nativePromise → no-op', async () => {
    const h = await loadHeadMotion({ cap: { isNativePlatform: () => true } });
    expect(await h.availability()).toBe('notNative');
  });

  it('a failing @capacitor/core import → no-op', async () => {
    const h = await loadHeadMotion({
      cap: { isNativePlatform: () => true, PluginHeaders: [{ name: GYM_HEAD_MOTION_PLUGIN }] },
      importCore: async () => Promise.reject(new Error('x')),
    });
    expect(await h.availability()).toBe('notNative');
  });
});

describe('fake GymHeadMotion (e2e helper) behaves like the plugin', () => {
  it('prompts once at the first start, then streams emitted frames', async () => {
    const fake = createFakeHeadMotion({ authorization: 'prompt' });
    const h = createHeadMotion(fake.plugin);
    expect(await h.authorization()).toBe('prompt');
    expect(fake.state.prompts).toBe(0);
    const got: HeadFrame[] = [];
    h.onFrame((f) => got.push(f));
    expect(await h.start()).toEqual({ ok: true });
    expect(fake.state.prompts).toBe(1);
    expect(fake.state.authorization).toBe('granted');
    fake.state.emit([frame(1), frame(2)]);
    expect(got).toEqual([frame(1), frame(2)]);
    await h.stop();
    await h.start();
    expect(fake.state.prompts).toBe(1);
  });

  it('denied at the prompt → stream ends, no frames', async () => {
    const fake = createFakeHeadMotion({ authorization: 'prompt', grantOnRequest: false });
    const h = createHeadMotion(fake.plugin);
    const why: string[] = [];
    h.onStopped((r) => why.push(r));
    await h.start();
    await vi.waitFor(() => expect(why).toEqual(['denied']));
    expect(fake.state.emit([frame(1)])).toBe(0);
  });

  it('already denied → start says denied; unavailable / no AirPods are reported', async () => {
    const denied = createHeadMotion(createFakeHeadMotion({ authorization: 'denied' }).plugin);
    expect(await denied.start()).toEqual({ ok: false, code: 'denied' });
    const none = createHeadMotion(createFakeHeadMotion({ availability: 'unsupported' }).plugin);
    expect(await none.availability()).toBe('unsupported');
    expect(await none.start()).toEqual({ ok: false, code: 'unsupported' });
    const out = createFakeHeadMotion({ availability: 'noAirPods' });
    expect(await createHeadMotion(out.plugin).availability()).toBe('noAirPods');
  });

  it('requestAccess() prompts only while undecided', async () => {
    const fake = createFakeHeadMotion({ authorization: 'prompt' });
    const h = createHeadMotion(fake.plugin);
    expect(await h.requestAccess()).toBe('granted');
    expect(await h.requestAccess()).toBe('granted');
    expect(fake.state.prompts).toBe(1);
  });

  it('disconnect mid-stream drops frames until reconnected', async () => {
    const fake = createFakeHeadMotion();
    const h = createHeadMotion(fake.plugin);
    const states: string[] = [];
    const got: number[] = [];
    h.onConnection((c) => states.push(c));
    h.onFrame((f) => got.push(f.t));
    await h.start();
    fake.state.emit([frame(1)]);
    fake.state.setConnected(false);
    expect(fake.state.emit([frame(2)])).toBe(0);
    fake.state.setConnected(true);
    fake.state.emit([frame(3)]);
    expect(states).toEqual(['disconnected', 'connected']);
    expect(got).toEqual([1, 3]);
  });

  it('installs on a target as a native-looking Capacitor, keeping other plugins', async () => {
    const other = { x: 1 };
    const target: { Capacitor?: { Plugins?: Record<string, unknown> } } = {
      Capacitor: { Plugins: { Other: other } },
    };
    const state = installFakeHeadMotion({ target });
    expect(target.Capacitor?.Plugins?.Other).toBe(other);
    const h = await loadHeadMotion({ cap: target.Capacitor as never });
    expect(await h.availability()).toBe('available');
    await h.start();
    expect(state.calls).toEqual(['availability', 'start']);
  });
});
