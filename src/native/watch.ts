// M14 task 18a: TypeScript side of the GymWatch plugin (ios/App/App/Plugins/GymWatch, task 18b):
// the iPhone end of the Apple Watch link (WatchConnectivity, Apple's paired-device link; there is
// no server and no network request).
//
// - Web first: on the PWA (no native Capacitor) the watch is "noWatch" and every call is a quiet
//   no-op.
// - Never throws: a missing plugin, no paired watch, junk replies and plugin errors all end in
//   "noWatch" / `false` / a dropped message.
// - Nothing here asks for a permission. Health access is asked on the watch (task 17); there is no
//   `requestHealthWrite()`. The watch reports its state in `hello.healthAccess`, passed through.
// - Swift stays thin: it only carries dictionaries. Validation happens here (`parseWatchMessage`);
//   protocol rules (dedupe by id, stale `basedOnRev`, clock offset, replay) are in
//   src/core/watch/protocol.ts. This file delivers every valid message in arrival order,
//   duplicates included; the caller acks ids once it has handled them.
// - Heart rate is passed on, never stored here.
// - No `@capacitor/core` import at module level (same reason as src/native/health.ts).
import {
  type HrSample,
  type WatchEvent,
  type WatchEventType,
  type WatchMessage,
  type WatchSnapshot,
} from '../core/types';
import { isNative, type CapacitorGlobal } from './health';

export const GYM_WATCH_PLUGIN = 'GymWatch';

/**
 * `noWatch`: no paired watch, WatchConnectivity unsupported or not activated yet, the PWA, or any
 * error. `notInstalled`: a watch is paired but the Gym Clean watch app isn't on it.
 * `reachable`: the watch app is running and in reach (live messages). `notReachable`: installed
 * but asleep / out of reach (snapshots still queue as application context).
 */
export type WatchStatus = 'noWatch' | 'notInstalled' | 'reachable' | 'notReachable';

export const WATCH_EVENT_TYPES: readonly WatchEventType[] = [
  'SET_DONE',
  'START_SET',
  'EXTEND_REST',
  'PAUSE',
  'RESUME',
  'SKIP_EXERCISE',
  'NEXT_SIDE',
];

const HEALTH_ACCESS = ['notAsked', 'granted', 'denied'] as const;
/** Same plausibility range as src/native/health.ts: a data-quality filter only. */
const BPM_RANGE = [20, 250] as const;
const MAX_ID_CHARS = 64;
const MAX_VERSION_CHARS = 32;

type ListenerHandle = { remove?: () => unknown };

/**
 * Raw shape of the Swift plugin (task 18b), as registered with `registerPlugin('GymWatch')`.
 * - `status()` → `{ supported, activated, paired, installed, reachable }` (WCSession.isSupported,
 *   activationState == .activated, isPaired, isWatchAppInstalled, isReachable).
 * - `sendSnapshot({ snapshot })` → `{ sent }`: `updateApplicationContext` always, plus
 *   `sendMessage` when reachable; `sent` true when WatchConnectivity accepted it.
 * - `ack({ ids })` → `{ sent }`: tells the watch it may drop these queued events.
 * - Events: `'message'` with the watch's dictionary as-is (from `didReceiveMessage`,
 *   `didReceiveUserInfo`), in arrival order, retained until a listener is attached;
 *   `'status'` with the `status()` shape whenever reachability / pairing / install changes.
 */
export interface WatchBridge {
  status(): Promise<unknown>;
  sendSnapshot(options: { snapshot: unknown }): Promise<unknown>;
  ack(options: { ids: string[] }): Promise<unknown>;
  addListener(
    event: 'message' | 'status',
    listener: (data: unknown) => void,
  ): Promise<ListenerHandle> | ListenerHandle;
}

export interface Watch {
  /** Reads the link state. Never prompts. */
  status(): Promise<WatchStatus>;
  /** Hands the snapshot to WatchConnectivity. True when it was accepted (queued or delivered). */
  sendSnapshot(snapshot: WatchSnapshot): Promise<boolean>;
  /** Every valid watch message, in arrival order. Returns an unsubscribe function. */
  onMessage(cb: (message: WatchMessage) => void): () => void;
  /** Link state changes reported by the phone. Returns an unsubscribe function. */
  onStatus(cb: (status: WatchStatus) => void): () => void;
  /** Tells the watch these event ids are handled. True when sent (or nothing to send). */
  ack(ids: readonly string[]): Promise<boolean>;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const shortStr = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max;

/** Pure mapping of the plugin's status reply. Anything unclear is "noWatch". */
export function mapWatchStatus(reply: unknown): WatchStatus {
  if (!isObj(reply)) return 'noWatch';
  if (reply.supported !== true || reply.activated !== true || reply.paired !== true)
    return 'noWatch';
  if (reply.installed !== true) return 'notInstalled';
  return reply.reachable === true ? 'reachable' : 'notReachable';
}

function parseEvent(v: unknown): WatchEvent | null {
  if (!isObj(v)) return null;
  const { id, type, basedOnRev, watchT } = v;
  if (!shortStr(id, MAX_ID_CHARS)) return null;
  if (!(WATCH_EVENT_TYPES as readonly unknown[]).includes(type)) return null;
  if (!finite(basedOnRev) || !Number.isInteger(basedOnRev) || basedOnRev < 0) return null;
  if (!finite(watchT)) return null;
  return { id, type: type as WatchEventType, basedOnRev, watchT };
}

function parseSamples(v: unknown): HrSample[] {
  if (!Array.isArray(v)) return [];
  const out: HrSample[] = [];
  for (const s of v) {
    if (!isObj(s) || !finite(s.t) || !finite(s.bpm)) continue;
    if (s.bpm < BPM_RANGE[0] || s.bpm > BPM_RANGE[1]) continue;
    out.push({ t: s.t, bpm: s.bpm });
  }
  return out;
}

/** Validates one dictionary from the watch. Unknown kinds or bad fields → null (dropped). */
export function parseWatchMessage(raw: unknown): WatchMessage | null {
  if (!isObj(raw)) return null;
  switch (raw.kind) {
    case 'event': {
      const event = parseEvent(raw.event);
      return event ? { kind: 'event', event } : null;
    }
    case 'hr': {
      const samples = parseSamples(raw.samples);
      return samples.length > 0 ? { kind: 'hr', samples } : null;
    }
    case 'hello': {
      if (!finite(raw.watchNow) || !shortStr(raw.appVersion, MAX_VERSION_CHARS)) return null;
      const msg: Extract<WatchMessage, { kind: 'hello' }> = {
        kind: 'hello',
        watchNow: raw.watchNow,
        appVersion: raw.appVersion,
      };
      if ((HEALTH_ACCESS as readonly unknown[]).includes(raw.healthAccess)) {
        msg.healthAccess = raw.healthAccess as (typeof HEALTH_ACCESS)[number];
      }
      return msg;
    }
    case 'ack': {
      const ids = Array.isArray(raw.ids)
        ? raw.ids.filter((id): id is string => shortStr(id, MAX_ID_CHARS))
        : [];
      return ids.length > 0 ? { kind: 'ack', ids } : null;
    }
    default:
      return null;
  }
}

/**
 * WatchConnectivity accepts property-list values only (no NSNull): drop `null` / `undefined`
 * keys and array items and non-finite numbers, at every level. The watch decodes a missing
 * `sessionId` as null (GymWatchCore, task 15).
 */
export function toWire(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(toWire).filter((v) => v !== undefined);
  }
  if (isObj(value)) {
    const out: Obj = {};
    for (const [k, v] of Object.entries(value)) {
      const w = toWire(v);
      if (w !== undefined) out[k] = w;
    }
    return out;
  }
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'number' && !Number.isFinite(value)) return undefined;
  return value;
}

const sentOk = (reply: unknown): boolean => isObj(reply) && reply.sent === true;

/** Wraps a plugin (or `null` on the web) into the never-throwing `Watch` API. */
export function createWatch(bridge: WatchBridge | null): Watch {
  const messageSubs = new Set<(m: WatchMessage) => void>();
  const statusSubs = new Set<(s: WatchStatus) => void>();
  const attached: Record<'message' | 'status', Promise<boolean> | null> = {
    message: null,
    status: null,
  };

  const fanOut = <T>(subs: Set<(v: T) => void>, value: T): void => {
    for (const cb of [...subs]) {
      try {
        cb(value);
      } catch {
        // A throwing subscriber must not stop the others or the plugin's event delivery.
      }
    }
  };

  const handlers: Record<'message' | 'status', (data: unknown) => void> = {
    message(data) {
      const m = parseWatchMessage(data);
      if (m) fanOut(messageSubs, m);
    },
    status: (data) => fanOut(statusSubs, mapWatchStatus(data)),
  };

  /**
   * Attaches one plugin listener the first time someone subscribes to it; it stays for the life
   * of the page (so a message is never handed over twice). A failed attach is retried on the
   * next subscribe.
   */
  const listen = (b: WatchBridge, event: 'message' | 'status'): Promise<boolean> => {
    const p = (attached[event] ??= (async () => {
      try {
        await b.addListener(event, handlers[event]);
        return true;
      } catch {
        attached[event] = null;
        return false;
      }
    })());
    return p;
  };

  const subscribe = <T>(
    event: 'message' | 'status',
    subs: Set<(v: T) => void>,
    cb: (v: T) => void,
  ): (() => void) => {
    if (!bridge) return () => undefined;
    subs.add(cb);
    void listen(bridge, event);
    return () => {
      subs.delete(cb);
    };
  };

  return {
    async status() {
      if (!bridge) return 'noWatch';
      try {
        return mapWatchStatus(await bridge.status());
      } catch {
        return 'noWatch';
      }
    },

    async sendSnapshot(snapshot) {
      if (!bridge || !isObj(snapshot) || snapshot.v !== 1) return false;
      try {
        return sentOk(await bridge.sendSnapshot({ snapshot: toWire(snapshot) }));
      } catch {
        return false;
      }
    },

    onMessage: (cb) => subscribe('message', messageSubs, cb),
    onStatus: (cb) => subscribe('status', statusSubs, cb),

    async ack(ids) {
      if (!bridge) return false;
      const list = [...new Set(ids.filter((id) => shortStr(id, MAX_ID_CHARS)))];
      if (list.length === 0) return true;
      try {
        return sentOk(await bridge.ack({ ids: list }));
      } catch {
        return false;
      }
    },
  };
}

/** `window.Capacitor` plus the event call the iOS bridge injects. */
export type WatchCapacitorGlobal = CapacitorGlobal & {
  addListener?: (
    plugin: string,
    event: string,
    listener: (data: unknown) => void,
  ) => ListenerHandle;
};

type CoreModule = { registerPlugin: (name: string) => unknown };

export type LoadWatchEnv = {
  cap?: WatchCapacitorGlobal | undefined;
  importCore?: () => Promise<CoreModule>;
};

function globalCapacitor(): WatchCapacitorGlobal | undefined {
  return (globalThis as { Capacitor?: WatchCapacitorGlobal }).Capacitor;
}

function looksLikeBridge(p: unknown): p is WatchBridge {
  if ((typeof p !== 'object' && typeof p !== 'function') || p === null) return false;
  const o = p as Obj;
  return (
    typeof o.status === 'function' &&
    typeof o.sendSnapshot === 'function' &&
    typeof o.ack === 'function' &&
    typeof o.addListener === 'function'
  );
}

/** How long the direct status() call may take before the watch counts as "noWatch". */
export const DIRECT_WATCH_TIMEOUT_MS = 4000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('GymWatch did not answer')), ms);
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
 * Resolves the Watch API for this runtime. Web → `createWatch(null)` without importing
 * `@capacitor/core`. Native → the `GymWatch` plugin if the Swift side registered it. Like
 * GymHealth / GymSpeech, an in-app plugin's header can land after the page has started; then the
 * native side is called directly (`nativePromise` + the bridge's `addListener`).
 */
export async function loadWatch(env: LoadWatchEnv = {}): Promise<Watch> {
  const cap = 'cap' in env ? env.cap : globalCapacitor();
  if (!isNative(cap)) return createWatch(null);

  const existing = cap?.Plugins?.[GYM_WATCH_PLUGIN];
  if (looksLikeBridge(existing)) return createWatch(existing);

  const hasHeader = cap?.PluginHeaders?.some((h) => h.name === GYM_WATCH_PLUGIN) === true;
  if (!hasHeader) {
    const call = cap?.nativePromise;
    const listen = cap?.addListener;
    if (typeof call !== 'function' || typeof listen !== 'function') return createWatch(null);
    const direct: WatchBridge = {
      // If the plugin really isn't there, Capacitor iOS never settles the call: give up quietly.
      // Snapshots go out about once a second, so they time out too (no pile of pending calls).
      status: () =>
        withTimeout(call.call(cap, GYM_WATCH_PLUGIN, 'status', {}), DIRECT_WATCH_TIMEOUT_MS),
      sendSnapshot: (o) =>
        withTimeout(call.call(cap, GYM_WATCH_PLUGIN, 'sendSnapshot', o), DIRECT_WATCH_TIMEOUT_MS),
      ack: (o) => withTimeout(call.call(cap, GYM_WATCH_PLUGIN, 'ack', o), DIRECT_WATCH_TIMEOUT_MS),
      addListener: (event, listener) => listen.call(cap, GYM_WATCH_PLUGIN, event, listener),
    };
    return createWatch(direct);
  }

  try {
    const importCore = env.importCore ?? (() => import('@capacitor/core'));
    const core = await importCore();
    return createWatch(core.registerPlugin(GYM_WATCH_PLUGIN) as WatchBridge);
  } catch {
    return createWatch(null);
  }
}
