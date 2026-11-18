// M14 task 12: TypeScript side of the GymHeadMotion plugin (ios/App/App/Plugins/GymHeadMotion):
// AirPods head motion from `CMHeadphoneMotionManager`, as `HeadFrame`s for src/core/headmotion.
//
// - Web first: on the PWA (no native Capacitor) availability is "notNative" and every call is a
//   quiet no-op. Head motion only exists in the iPhone app.
// - Never throws: no plugin, no AirPods, a denied permission, a disconnect mid-set and plugin
//   errors all end in "no frames", never an error screen.
// - Only a start-type call can show the iOS motion prompt: `start()` (the first set) or
//   `requestAccess()` (the Settings why page, SPEC M14 Goal 7). `loadHeadMotion`,
//   `availability()`, `authorization()` and the `on…` subscriptions never prompt.
// - Frames are passed through and never kept: nothing here stores, logs or sends a frame. Every
//   update the AirPods deliver is forwarded with its own timestamp (Core Motion's sample time on
//   the phone's epoch clock, ms), whatever the rate; the Swift side batches them (~10 batches a
//   second) to keep bridge calls down. Rules, thresholds and counting are src/core/headmotion's.
// - No `@capacitor/core` import at module level (same reason as src/native/health.ts).
import type { HeadFrame } from '../core/types';
import { isNative, type CapacitorGlobal } from './health';
import type { NativePermissionState } from './permissions';

export const GYM_HEAD_MOTION_PLUGIN = 'GymHeadMotion';

/**
 * `notNative`: not the iPhone app. `unsupported`: this iPhone has no headphone motion.
 * `noAirPods`: no headphones that could send head motion are connected right now.
 * `available`: AirPods (or other head-tracking headphones) look connected.
 */
export type HeadMotionAvailability = 'notNative' | 'unsupported' | 'noAirPods' | 'available';
/** The motion permission as iOS has it: `prompt` = not asked yet. */
export type HeadMotionAuthorization = NativePermissionState;
export type HeadMotionConnection = 'connected' | 'disconnected';
/** Why a running stream ended by itself (not by `stop()`). */
export type HeadMotionStopReason = 'denied' | 'failed';
export type HeadMotionStartCode = 'notNative' | 'unsupported' | 'denied' | 'failed';
export type HeadMotionStartResult = { ok: true } | { ok: false; code: HeadMotionStartCode };

type ListenerHandle = { remove?: () => unknown };
export type HeadMotionEvent = 'frames' | 'connection' | 'state';

/**
 * Raw shape of the Swift plugin, as registered with `registerPlugin('GymHeadMotion')`.
 * Replies: availability `{ status }`, authorization / requestAccess `{ authorization }`.
 * Events: `frames { frames: number[][] }` (rows of FRAME_ROW_LENGTH numbers),
 * `connection { connected }`, `state { state: 'streaming' | 'stopped' | 'denied' | 'failed' }`.
 * start() rejects with code `DENIED` or `UNSUPPORTED` (anything else is a failure).
 */
export interface HeadMotionBridge {
  availability(): Promise<unknown>;
  authorization(): Promise<unknown>;
  requestAccess(): Promise<unknown>;
  start(): Promise<unknown>;
  stop(): Promise<unknown>;
  addListener(
    event: HeadMotionEvent,
    listener: (data: unknown) => void,
  ): Promise<ListenerHandle> | ListenerHandle;
}

export interface HeadMotion {
  /** Device support + whether AirPods look connected. Never prompts. */
  availability(): Promise<HeadMotionAvailability>;
  /** The stored motion permission. Never prompts. Null on the web / without the plugin. */
  authorization(): Promise<HeadMotionAuthorization | null>;
  /**
   * Shows the iOS motion prompt if it was never answered (the Settings why page) and returns the
   * answer. Null on the web / without the plugin.
   */
  requestAccess(): Promise<HeadMotionAuthorization | null>;
  /** Starts the stream for one set. The very first start may show the iOS motion prompt. */
  start(): Promise<HeadMotionStartResult>;
  /** Ends the stream; frames that arrive afterwards are dropped. */
  stop(): Promise<void>;
  /** True between a successful start() and stop() (or the stream ending by itself). */
  running(): boolean;
  /** Every frame, oldest first, while running. Returns an unsubscribe function. */
  onFrame(cb: (frame: HeadFrame) => void): () => void;
  /** AirPods connected / disconnected (also outside a set when iOS reports it). */
  onConnection(cb: (state: HeadMotionConnection) => void): () => void;
  /** The stream ended by itself: permission denied at the prompt, or a plugin failure. */
  onStopped(cb: (reason: HeadMotionStopReason) => void): () => void;
}

/** One wire row: t, q.x, q.y, q.z, q.w, acc.x, acc.y, acc.z, grav.x, grav.y, grav.z. */
export const FRAME_ROW_LENGTH = 11;
/** How long a direct availability()/authorization() call may take before giving up. */
export const DIRECT_HEAD_MOTION_TIMEOUT_MS = 4000;
/** Upper bound on the motion prompt (requestAccess); the person may read it for a while. */
export const REQUEST_ACCESS_TIMEOUT_MS = 120_000;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const finiteTuple = (v: unknown, n: number): boolean =>
  Array.isArray(v) && v.length === n && v.every(finite);

/** True for a well-formed `HeadFrame` (finite numbers, right tuple sizes). */
export function isHeadFrame(v: unknown): v is HeadFrame {
  return (
    isObj(v) &&
    finite(v.t) &&
    finiteTuple(v.q, 4) &&
    finiteTuple(v.acc, 3) &&
    finiteTuple(v.grav, 3)
  );
}

/** Wire row → HeadFrame, or null for anything that isn't exactly 11 finite numbers. */
export function frameFromRow(row: unknown): HeadFrame | null {
  if (!Array.isArray(row) || row.length !== FRAME_ROW_LENGTH || !row.every(finite)) return null;
  const n = row as number[];
  return {
    t: n[0] as number,
    q: [n[1] as number, n[2] as number, n[3] as number, n[4] as number],
    acc: [n[5] as number, n[6] as number, n[7] as number],
    grav: [n[8] as number, n[9] as number, n[10] as number],
  };
}

/** Pure mapping of the plugin's availability() reply. Anything unclear is "unsupported". */
export function mapHeadAvailability(reply: unknown): HeadMotionAvailability {
  const s = isObj(reply) ? reply.status : undefined;
  return s === 'available' || s === 'noAirPods' ? s : 'unsupported';
}

/** Pure mapping of an `{ authorization }` reply. Unknown answers are "denied" (never claimed). */
export function mapHeadAuthorization(reply: unknown): HeadMotionAuthorization {
  const a = isObj(reply) ? reply.authorization : undefined;
  return a === 'granted' || a === 'prompt' ? a : 'denied';
}

function startCode(e: unknown): HeadMotionStartCode {
  const code = isObj(e) || e instanceof Error ? (e as Obj).code : undefined;
  if (code === 'DENIED') return 'denied';
  if (code === 'UNSUPPORTED') return 'unsupported';
  return 'failed';
}

/** Calls every subscriber; one throwing never stops the others or the plugin's events. */
function fanOut<T>(subs: Set<(v: T) => void>, v: T): void {
  for (const cb of [...subs]) {
    try {
      cb(v);
    } catch {
      // A subscriber's bug must not break frame delivery.
    }
  }
}

function subscribe<T>(subs: Set<(v: T) => void>, cb: (v: T) => void): () => void {
  subs.add(cb);
  return () => {
    subs.delete(cb);
  };
}

const NOOP = (): void => undefined;

/** Wraps a plugin (or `null` on the web) into the never-throwing `HeadMotion` API. */
export function createHeadMotion(bridge: HeadMotionBridge | null): HeadMotion {
  const frameSubs = new Set<(f: HeadFrame) => void>();
  const connectionSubs = new Set<(c: HeadMotionConnection) => void>();
  const stoppedSubs = new Set<(r: HeadMotionStopReason) => void>();
  let isRunning = false;
  let lastT = -Infinity;
  let listening: Promise<boolean> | null = null;

  const onEvent: Record<HeadMotionEvent, (data: unknown) => void> = {
    frames(data) {
      if (!isRunning || !isObj(data) || !Array.isArray(data.frames)) return;
      for (const row of data.frames) {
        const f = frameFromRow(row);
        // Strictly increasing time only: a repeated or late sample is dropped, not reordered.
        if (!f || f.t <= lastT) continue;
        lastT = f.t;
        fanOut(frameSubs, f);
      }
    },
    connection(data) {
      const c = isObj(data) ? data.connected : undefined;
      if (typeof c !== 'boolean') return;
      fanOut(connectionSubs, c ? 'connected' : 'disconnected');
    },
    state(data) {
      const s = isObj(data) ? data.state : undefined;
      if (s !== 'denied' && s !== 'failed') return;
      if (!isRunning) return;
      isRunning = false;
      fanOut(stoppedSubs, s);
    },
  };

  /** Attaches the three listeners once; they stay for the life of the page. */
  const listen = (b: HeadMotionBridge): Promise<boolean> => {
    listening ??= (async () => {
      try {
        for (const event of ['frames', 'connection', 'state'] as const) {
          await b.addListener(event, (data) => onEvent[event](data));
        }
        return true;
      } catch {
        listening = null;
        return false;
      }
    })();
    return listening;
  };

  if (!bridge) {
    return {
      availability: async () => 'notNative',
      authorization: async () => null,
      requestAccess: async () => null,
      start: async () => ({ ok: false, code: 'notNative' }),
      stop: async () => undefined,
      running: () => false,
      onFrame: () => NOOP,
      onConnection: () => NOOP,
      onStopped: () => NOOP,
    };
  }

  return {
    async availability() {
      try {
        return mapHeadAvailability(await bridge.availability());
      } catch {
        return 'unsupported';
      }
    },

    async authorization() {
      try {
        return mapHeadAuthorization(await bridge.authorization());
      } catch {
        return 'denied';
      }
    },

    async requestAccess() {
      try {
        return mapHeadAuthorization(await bridge.requestAccess());
      } catch {
        return 'denied';
      }
    },

    async start() {
      if (isRunning) return { ok: true };
      if (!(await listen(bridge))) return { ok: false, code: 'failed' };
      // Frames can arrive before start() resolves: accept them from now on.
      isRunning = true;
      lastT = -Infinity;
      try {
        await bridge.start();
        return { ok: true };
      } catch (e) {
        isRunning = false;
        return { ok: false, code: startCode(e) };
      }
    },

    async stop() {
      isRunning = false;
      try {
        await bridge.stop();
      } catch {
        // Already stopped or the plugin is gone: nothing to do.
      }
    },

    running: () => isRunning,

    onFrame: (cb) => subscribe(frameSubs, cb),

    onConnection(cb) {
      void listen(bridge);
      return subscribe(connectionSubs, cb);
    },

    onStopped: (cb) => subscribe(stoppedSubs, cb),
  };
}

/** `window.Capacitor` plus the event call the iOS bridge injects. */
export type HeadMotionCapacitorGlobal = CapacitorGlobal & {
  addListener?: (
    plugin: string,
    event: string,
    listener: (data: unknown) => void,
  ) => ListenerHandle;
};

type CoreModule = { registerPlugin: (name: string) => unknown };

export type LoadHeadMotionEnv = {
  cap?: HeadMotionCapacitorGlobal | undefined;
  importCore?: () => Promise<CoreModule>;
};

function globalCapacitor(): HeadMotionCapacitorGlobal | undefined {
  return (globalThis as { Capacitor?: HeadMotionCapacitorGlobal }).Capacitor;
}

function looksLikeBridge(p: unknown): p is HeadMotionBridge {
  if ((typeof p !== 'object' && typeof p !== 'function') || p === null) return false;
  const o = p as Obj;
  return (
    typeof o.availability === 'function' &&
    typeof o.authorization === 'function' &&
    typeof o.start === 'function' &&
    typeof o.stop === 'function' &&
    typeof o.addListener === 'function'
  );
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('GymHeadMotion did not answer')), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

/**
 * Resolves the HeadMotion API for this runtime. Web → `createHeadMotion(null)` without importing
 * `@capacitor/core`. Native → the `GymHeadMotion` plugin if the Swift side registered it. Like
 * GymHealth / GymSpeech, an in-app plugin's header can land after the page has started; then the
 * native side is called directly (`nativePromise` + the bridge's `addListener`), and reads that
 * never answer (plugin missing) give up after DIRECT_HEAD_MOTION_TIMEOUT_MS.
 */
export async function loadHeadMotion(env: LoadHeadMotionEnv = {}): Promise<HeadMotion> {
  const cap = 'cap' in env ? env.cap : globalCapacitor();
  if (!isNative(cap)) return createHeadMotion(null);

  const existing = cap?.Plugins?.[GYM_HEAD_MOTION_PLUGIN];
  if (looksLikeBridge(existing)) return createHeadMotion(existing);

  const hasHeader = cap?.PluginHeaders?.some((h) => h.name === GYM_HEAD_MOTION_PLUGIN) === true;
  if (!hasHeader) {
    const call = cap?.nativePromise;
    const listen = cap?.addListener;
    if (typeof call !== 'function' || typeof listen !== 'function') return createHeadMotion(null);
    const invoke = (method: string): Promise<unknown> =>
      call.call(cap, GYM_HEAD_MOTION_PLUGIN, method, {});
    const direct: HeadMotionBridge = {
      availability: () => withTimeout(invoke('availability'), DIRECT_HEAD_MOTION_TIMEOUT_MS),
      authorization: () => withTimeout(invoke('authorization'), DIRECT_HEAD_MOTION_TIMEOUT_MS),
      requestAccess: () => withTimeout(invoke('requestAccess'), REQUEST_ACCESS_TIMEOUT_MS),
      // The Swift start() answers right away (the prompt's answer comes later as a `state`
      // event), so a missing plugin is the only way these time out.
      start: () => withTimeout(invoke('start'), DIRECT_HEAD_MOTION_TIMEOUT_MS),
      stop: () => withTimeout(invoke('stop'), DIRECT_HEAD_MOTION_TIMEOUT_MS),
      addListener: (event, listener) => listen.call(cap, GYM_HEAD_MOTION_PLUGIN, event, listener),
    };
    return createHeadMotion(direct);
  }

  try {
    const importCore = env.importCore ?? (() => import('@capacitor/core'));
    const core = await importCore();
    return createHeadMotion(core.registerPlugin(GYM_HEAD_MOTION_PLUGIN) as HeadMotionBridge);
  } catch {
    return createHeadMotion(null);
  }
}
