// Fake of the GymWatch plugin (src/native/watch.ts) for unit tests, Playwright e2e and the manual
// 390×844 run of M14 wiring A (task 24). Never part of the app bundle: nothing in src/ imports
// this file except tests. All data is made up; nothing here makes a request.
//
// `installFakeWatch` is self-contained (no imports, no module-level references), so a spec can
// pass it straight to Playwright:
//
//   await page.addInitScript(installFakeWatch, { status: 'reachable' });
//   // the watch says hello, then taps Set done:
//   await page.evaluate(() => window.__gymCleanFakeWatchDeliver({ kind: 'hello', watchNow: Date.now(),
//     appVersion: '1.17.0', healthAccess: 'notAsked' }));
//   await page.evaluate((rev) => window.__gymCleanFakeWatchDeliver({ kind: 'event',
//     event: { id: 'w1', type: 'SET_DONE', basedOnRev: rev, watchT: Date.now() } }), rev);
//   await page.evaluate(() => window.__gymCleanFakeWatchSetStatus('notReachable'));
//   const { snapshots, acks, calls } = await page.evaluate(() => window.__gymCleanFakeWatch);
//
// It makes `window.Capacitor` look native (keeping any other fake plugins already there).
// Like the real plugin (Capacitor `retainUntilConsumed`), messages delivered before the app
// listens are kept and handed over, in order, when it starts listening.

export type FakeWatchStatus = 'noWatch' | 'notInstalled' | 'reachable' | 'notReachable';

export type FakeWatchOptions = {
  /** Link state at start. Default 'reachable'. */
  status?: FakeWatchStatus;
  /** false = a Capacitor object that says "not native" (the PWA path). Default true. */
  native?: boolean;
};

export type FakeWatchState = {
  status: FakeWatchStatus;
  /** Every plugin call in order, e.g. 'status', 'sendSnapshot', 'ack', 'addListener:message'. */
  calls: string[];
  /** Snapshots the watch accepted (as sent over the wire), oldest first. */
  snapshots: unknown[];
  /** Each ack call's ids. */
  acks: string[][];
  /** Messages waiting for the app to listen. */
  pending: unknown[];
};

type FakeCap = {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: Record<string, unknown>;
};

export type FakeWatch = {
  cap: FakeCap;
  state: FakeWatchState;
  /** The watch sends a dictionary (a `WatchMessage`, or junk to test the filter). */
  deliver(message: unknown): void;
  setStatus(status: FakeWatchStatus): void;
};

/** Builds the fake plugin + its controls without touching `window`. */
export function createFakeWatch(options: FakeWatchOptions = {}): FakeWatch {
  const target: {
    Capacitor?: FakeCap;
    __gymCleanFakeWatchDeliver?: (m: unknown) => void;
    __gymCleanFakeWatchSetStatus?: (s: FakeWatchStatus) => void;
  } = {};
  const state = installFakeWatch({ ...options, target });
  return {
    cap: target.Capacitor as FakeCap,
    state,
    deliver: (m) => target.__gymCleanFakeWatchDeliver?.(m),
    setStatus: (s) => target.__gymCleanFakeWatchSetStatus?.(s),
  };
}

/**
 * Installs the fake as `window.Capacitor.Plugins.GymWatch` and returns its state. Controls:
 * `window.__gymCleanFakeWatchDeliver(message)` and `window.__gymCleanFakeWatchSetStatus(status)`.
 * `target` (unit tests only) installs onto another object instead of `globalThis`.
 */
export function installFakeWatch(
  options: FakeWatchOptions & { target?: object } = {},
): FakeWatchState {
  const state: FakeWatchState = {
    status: options.status ?? 'reachable',
    calls: [],
    snapshots: [],
    acks: [],
    pending: [],
  };
  const native = options.native ?? true;
  const listeners: Record<string, ((data: unknown) => void)[]> = { message: [], status: [] };

  const raw = () => {
    const s = state.status;
    return {
      supported: true,
      activated: true,
      paired: s !== 'noWatch',
      installed: s === 'reachable' || s === 'notReachable',
      reachable: s === 'reachable',
    };
  };
  // Like WCSession: application context needs a paired watch with the app installed.
  const canSend = () => state.status === 'reachable' || state.status === 'notReachable';

  const plugin = {
    status() {
      state.calls.push('status');
      return Promise.resolve(raw());
    },
    sendSnapshot(o: { snapshot: unknown }) {
      state.calls.push('sendSnapshot');
      if (!canSend()) return Promise.resolve({ sent: false });
      state.snapshots.push(JSON.parse(JSON.stringify(o.snapshot)) as unknown);
      return Promise.resolve({ sent: true });
    },
    ack(o: { ids: string[] }) {
      state.calls.push('ack');
      if (!canSend()) return Promise.resolve({ sent: false });
      state.acks.push([...o.ids]);
      return Promise.resolve({ sent: true });
    },
    addListener(event: string, cb: (data: unknown) => void) {
      state.calls.push(`addListener:${event}`);
      (listeners[event] ??= []).push(cb);
      if (event === 'message') {
        const queued = state.pending.splice(0);
        for (const m of queued) cb(m);
      }
      return Promise.resolve({
        remove: () => {
          listeners[event] = (listeners[event] ?? []).filter((l) => l !== cb);
          return Promise.resolve();
        },
      });
    },
  };

  const w = (options.target ?? globalThis) as {
    Capacitor?: FakeCap;
    __gymCleanFakeWatch?: FakeWatchState;
    __gymCleanFakeWatchDeliver?: (m: unknown) => void;
    __gymCleanFakeWatchSetStatus?: (s: FakeWatchStatus) => void;
  };
  w.__gymCleanFakeWatch = state;
  w.__gymCleanFakeWatchDeliver = (m) => {
    const ls = listeners.message ?? [];
    if (ls.length === 0) {
      state.pending.push(m);
      return;
    }
    for (const cb of [...ls]) cb(m);
  };
  w.__gymCleanFakeWatchSetStatus = (s) => {
    state.status = s;
    for (const cb of [...(listeners.status ?? [])]) cb(raw());
  };
  const cap: FakeCap = w.Capacitor ?? {};
  cap.isNativePlatform = () => native;
  cap.getPlatform = () => (native ? 'ios' : 'web');
  cap.Plugins = { ...(cap.Plugins ?? {}), GymWatch: plugin };
  w.Capacitor = cap;
  return state;
}
