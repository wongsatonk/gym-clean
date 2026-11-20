// Fake of the GymHeadMotion Swift plugin (M14 task 12) for unit tests and Playwright e2e.
// Never part of the app bundle: nothing in src/ imports this file except tests.
//
// `installFakeHeadMotion` is self-contained (no imports, no module-level references), so a spec
// can pass it straight to Playwright:
//
//   await page.addInitScript(installFakeHeadMotion, { authorization: 'prompt' });
//   // later, play a clip's frames into the app (only delivered while a set is streaming):
//   await page.evaluate((frames) => window.__gymCleanFakeHeadMotion.emit(frames), clip.frames);
//   await page.evaluate(() => window.__gymCleanFakeHeadMotion.setConnected(false));
//
// It makes `window.Capacitor` look native (keeping any other fake plugins already there) and
// exposes the fake's state and controls on `window.__gymCleanFakeHeadMotion`. It behaves like the
// Swift plugin: reads never prompt, the first start (or requestAccess) while undecided "shows the
// prompt" once, a denial at the prompt ends the stream with a `state: denied` event, frames flow
// only while started and connected.

/** Same shape as `HeadFrame` in src/core/types.ts (kept local: the installer is self-contained). */
export type FakeHeadFrame = {
  t: number;
  q: [number, number, number, number];
  acc: [number, number, number];
  grav: [number, number, number];
};

export type FakeHeadMotionOptions = {
  /** What availability() says. Default 'available'. */
  availability?: 'unsupported' | 'noAirPods' | 'available';
  /** The stored motion permission before any prompt. Default 'granted'. */
  authorization?: 'prompt' | 'granted' | 'denied';
  /** What the prompt turns 'prompt' into. Default true (→ 'granted'). */
  grantOnRequest?: boolean;
  /** AirPods connected at the start. Default true. */
  connected?: boolean;
};

export type FakeHeadMotionState = {
  availability: 'unsupported' | 'noAirPods' | 'available';
  authorization: 'prompt' | 'granted' | 'denied';
  connected: boolean;
  streaming: boolean;
  /** How many times the iOS motion prompt would have been shown. */
  prompts: number;
  /** Every plugin method call in order, e.g. 'availability', 'start'. */
  calls: string[];
  /** Frames handed to the app so far (count only: frames are never kept). */
  delivered: number;
  /** Sends frames to the app as one batch; returns how many were delivered (0 when not streaming). */
  emit(frames: FakeHeadFrame[]): number;
  /** AirPods in / out: sends a `connection` event. */
  setConnected(connected: boolean): void;
};

type Listener = (data: unknown) => void;

export type FakeHeadMotionPlugin = {
  availability(): Promise<{ status: string; connected: boolean }>;
  authorization(): Promise<{ authorization: string }>;
  requestAccess(): Promise<{ authorization: string }>;
  start(): Promise<void>;
  stop(): Promise<void>;
  addListener(event: string, listener: Listener): Promise<{ remove: () => Promise<void> }>;
};

/** Builds the fake plugin + its state without touching `window`. */
export function createFakeHeadMotion(options: FakeHeadMotionOptions = {}): {
  plugin: FakeHeadMotionPlugin;
  state: FakeHeadMotionState;
} {
  const target: { Capacitor?: { Plugins?: Record<string, unknown> } } = {};
  const state = installFakeHeadMotion({ ...options, target });
  const plugin = target.Capacitor?.Plugins?.GymHeadMotion as FakeHeadMotionPlugin;
  return { plugin, state };
}

/**
 * Installs the fake as `window.Capacitor.Plugins.GymHeadMotion` (native look) and returns its
 * state. Self-contained so Playwright can serialize it for `page.addInitScript(fn, options)`;
 * `target` (unit tests only) installs onto another object instead of `globalThis`.
 */
export function installFakeHeadMotion(
  options: FakeHeadMotionOptions & { target?: object } = {},
): FakeHeadMotionState {
  const listeners = new Map<string, Listener[]>();
  const notify = (event: string, data: unknown): void => {
    for (const l of listeners.get(event) ?? []) l(data);
  };
  const grant = options.grantOnRequest ?? true;
  /** Shows the "prompt" while undecided; returns the stored answer afterwards. */
  const ask = (): FakeHeadMotionState['authorization'] => {
    if (state.authorization !== 'prompt') return state.authorization;
    state.prompts += 1;
    state.authorization = grant ? 'granted' : 'denied';
    return state.authorization;
  };
  const rejectWith = (code: string): Promise<never> =>
    Promise.reject(Object.assign(new Error('Head motion did not start'), { code }));

  const state: FakeHeadMotionState = {
    availability: options.availability ?? 'available',
    authorization: options.authorization ?? 'granted',
    connected: options.connected ?? true,
    streaming: false,
    prompts: 0,
    calls: [],
    delivered: 0,
    emit(frames) {
      if (!state.streaming || !state.connected) return 0;
      const rows = frames.map((f) => [f.t, ...f.q, ...f.acc, ...f.grav]);
      notify('frames', { frames: rows });
      state.delivered += rows.length;
      return rows.length;
    },
    setConnected(connected) {
      state.connected = connected;
      notify('connection', { connected });
    },
  };

  const plugin: FakeHeadMotionPlugin = {
    availability() {
      state.calls.push('availability');
      const status =
        state.availability === 'available' && !state.connected ? 'noAirPods' : state.availability;
      return Promise.resolve({ status, connected: state.connected });
    },
    authorization() {
      state.calls.push('authorization');
      return Promise.resolve({ authorization: state.authorization });
    },
    requestAccess() {
      state.calls.push('requestAccess');
      ask();
      return Promise.resolve({ authorization: state.authorization });
    },
    start() {
      state.calls.push('start');
      if (state.availability === 'unsupported') return rejectWith('UNSUPPORTED');
      if (state.authorization === 'denied') return rejectWith('DENIED');
      state.streaming = true;
      // Like iOS: start() returns at once; the prompt's answer arrives afterwards.
      if (ask() === 'denied') {
        setTimeout(() => {
          state.streaming = false;
          notify('state', { state: 'denied' });
        }, 0);
      }
      return Promise.resolve();
    },
    stop() {
      state.calls.push('stop');
      state.streaming = false;
      return Promise.resolve();
    },
    addListener(event, listener) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return Promise.resolve({
        remove: () => {
          listeners.set(
            event,
            (listeners.get(event) ?? []).filter((l) => l !== listener),
          );
          return Promise.resolve();
        },
      });
    },
  };

  type Cap = { isNativePlatform?: () => boolean; Plugins?: Record<string, unknown> };
  const w = (options.target ?? globalThis) as {
    Capacitor?: Cap;
    __gymCleanFakeHeadMotion?: unknown;
  };
  const cap: Cap = w.Capacitor ?? {};
  cap.isNativePlatform ??= () => true;
  cap.Plugins = { ...(cap.Plugins ?? {}), GymHeadMotion: plugin };
  w.Capacitor = cap;
  w.__gymCleanFakeHeadMotion = state;
  return state;
}
