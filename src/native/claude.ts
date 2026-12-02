// M12 slice 3 task 9: TypeScript side of the GymClaude plugin (ios/App/App/Plugins/GymClaude):
// the opt-in Claude coach with the user's own Anthropic key.
//
// - Web first: on the PWA (no native Capacitor) every call rejects `GymClaudeError('notNative')`
//   and `native` is false. No `@capacitor/core` import at all: native calls go through
//   `Capacitor.nativePromise`, which the iOS bridge injects before the page runs.
// - The key goes one way only: `setKey` hands it to Swift, which keeps it in the iPhone Keychain.
//   Nothing here stores it, returns it or puts it in an error; `hasKey` gives a boolean + a time.
// - `send` hands Swift the request body; Swift adds the key and the fixed headers and posts it to
//   the one fixed URL. This file makes no request itself (no fetch / XHR / WebSocket / beacon).
// - Capacitor's Debug logging prints every call's options and result to the web console; it is
//   switched off while `setKey` and `send` are in flight, so neither the key nor the prompt or
//   reply land there (docs/ios-setup.md "Slice 3 API notes", "Debug builds and logs").
// - Junk replies are guarded: a reply that isn't the documented shape rejects `other`.
import type { BrainErrorCode, GymClaudeBridge } from '../core/types';
import { isNative, type CapacitorGlobal } from './health';

export const GYM_CLAUDE_PLUGIN = 'GymClaude';

/** Mirrors Swift's ClaudeConstants (ours): JS's timeout is clamped to 5–30 s, 15 s by default. */
export const CLAUDE_DEFAULT_TIMEOUT_MS = 15_000;
export const CLAUDE_MIN_TIMEOUT_MS = 5_000;
export const CLAUDE_MAX_TIMEOUT_MS = 30_000;
/** Extra wait past Swift's deadline before JS gives up on a native call that never settles. */
export const CLAUDE_BACKSTOP_EXTRA_MS = 5_000;
/** `hasKey` / `setKey` / `removeKey` are local Keychain calls. */
export const CLAUDE_LOCAL_CALL_TIMEOUT_MS = 3_000;
/** Mirrors Swift's ClaudeConstants.maxResponseBytes: a longer body is junk. */
export const CLAUDE_MAX_RESPONSE_CHARS = 64 * 1024;

/** What a GymClaude call can fail with: `BrainErrorCode` plus the plugin-level reasons. */
export type GymClaudeErrorCode = BrainErrorCode | 'notNative' | 'noKey' | 'invalidKey';

export class GymClaudeError extends Error {
  readonly code: GymClaudeErrorCode;
  constructor(code: GymClaudeErrorCode) {
    // Fixed text: never the key, the body or the API's message.
    super(`GymClaude: ${code}`);
    this.name = 'GymClaudeError';
    this.code = code;
  }
}

/** The bridge plus whether a native plugin is behind it (false on the PWA). */
export type GymClaude = GymClaudeBridge & { readonly native: boolean };

/** Raw shape of the Swift plugin (or an e2e fake on `Capacitor.Plugins.GymClaude`). */
export interface GymClaudeNativeBridge {
  hasKey(): Promise<unknown>;
  setKey(options: { key: string }): Promise<unknown>;
  removeKey(): Promise<unknown>;
  testKey(): Promise<unknown>;
  send(options: { body: string; timeoutMs: number; refusalFallback: boolean }): Promise<unknown>;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

const KNOWN_CODES: readonly GymClaudeErrorCode[] = [
  'guardrail',
  'contextTooLong',
  'unsupportedLanguage',
  'timeout',
  'other',
  'auth',
  'rateLimited',
  'busy',
  'offline',
  'notNative',
  'noKey',
  'invalidKey',
];
/** What `testKey` may report (Swift maps statuses to these). */
const TEST_KEY_CODES: readonly BrainErrorCode[] = [
  'auth',
  'rateLimited',
  'busy',
  'offline',
  'timeout',
  'other',
];

/**
 * The same shape check Swift does before saving (KeyShape.normalized): `sk-ant-` prefix, printable
 * ASCII with no spaces, 20–300 characters after trimming. Our own bounds, not Anthropic's format.
 * Returns the trimmed key or null. Useful for the Settings field; Swift checks again.
 */
export function normalizeClaudeKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim();
  if (!key.startsWith('sk-ant-') || key.length < 20 || key.length > 300) return null;
  return /^[\x21-\x7e]+$/.test(key) ? key : null;
}

/** JS's timeout as Swift will use it. */
export function clampClaudeTimeoutMs(ms: unknown): number {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return CLAUDE_DEFAULT_TIMEOUT_MS;
  return Math.min(Math.max(ms, CLAUDE_MIN_TIMEOUT_MS), CLAUDE_MAX_TIMEOUT_MS);
}

export function mapHasKey(reply: unknown): { hasKey: boolean; savedAt?: number } | null {
  if (!isObj(reply) || typeof reply.hasKey !== 'boolean') return null;
  if (!reply.hasKey) return { hasKey: false };
  const at = reply.savedAt;
  return typeof at === 'number' && Number.isFinite(at) && at >= 0
    ? { hasKey: true, savedAt: Math.round(at) }
    : { hasKey: true };
}

export function mapTestKey(
  reply: unknown,
): { ok: true } | { ok: false; code: BrainErrorCode } | null {
  if (!isObj(reply)) return null;
  if (reply.ok === true) return { ok: true };
  if (reply.ok !== false) return null;
  const code = (TEST_KEY_CODES as readonly unknown[]).includes(reply.code)
    ? (reply.code as BrainErrorCode)
    : 'other';
  return { ok: false, code };
}

const REQUEST_ID = /^[A-Za-z0-9_-]{1,128}$/;

export function mapSendReply(
  reply: unknown,
): { status: number; body: string; requestId?: string } | null {
  if (!isObj(reply)) return null;
  const { status, body, requestId } = reply;
  if (typeof status !== 'number' || !Number.isInteger(status) || status < 100 || status > 599) {
    return null;
  }
  if (typeof body !== 'string' || body.length > CLAUDE_MAX_RESPONSE_CHARS) return null;
  return typeof requestId === 'string' && REQUEST_ID.test(requestId)
    ? { status, body, requestId }
    : { status, body };
}

/** A plugin rejection → `GymClaudeError`. Swift's `invalidRequest` and unknown codes → `other`. */
export function mapClaudeRejection(e: unknown): GymClaudeError {
  if (e instanceof GymClaudeError) return e;
  const o = isObj(e) || e instanceof Error ? (e as unknown as Obj) : {};
  const data = isObj(o.data) ? o.data : {};
  const raw = (KNOWN_CODES as readonly unknown[]).includes(o.code) ? o.code : data.code;
  const code = (KNOWN_CODES as readonly unknown[]).includes(raw)
    ? (raw as GymClaudeErrorCode)
    : 'other';
  return new GymClaudeError(code);
}

function withTimeout<T>(p: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(onTimeout()), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/** Runs a native call with Capacitor's JS logging off until it settles. */
export type Quiet = <T>(start: () => Promise<T>) => Promise<T>;
const notQuiet: Quiet = (start) => start();

/** Wraps a plugin (or `null` on the web) into the `GymClaudeBridge` API. */
export function createGymClaude(
  bridge: GymClaudeNativeBridge | null,
  deps: { quiet?: Quiet } = {},
): GymClaude {
  const quiet = deps.quiet ?? notQuiet;
  const notNative = () => Promise.reject(new GymClaudeError('notNative'));
  if (!bridge) {
    return {
      native: false,
      hasKey: notNative,
      setKey: notNative,
      removeKey: notNative,
      testKey: notNative,
      send: notNative,
    };
  }

  const local = async (start: () => Promise<unknown>, useQuiet = false): Promise<unknown> => {
    try {
      const run = () =>
        withTimeout(start(), CLAUDE_LOCAL_CALL_TIMEOUT_MS, () => new GymClaudeError('other'));
      return await (useQuiet ? quiet(run) : run());
    } catch (e) {
      throw mapClaudeRejection(e);
    }
  };

  return {
    native: true,

    async hasKey() {
      const mapped = mapHasKey(await local(() => bridge.hasKey()));
      if (!mapped) throw new GymClaudeError('other');
      return mapped;
    },

    async setKey(raw) {
      const key = normalizeClaudeKey(raw);
      // A badly shaped key never crosses the bridge.
      if (!key) throw new GymClaudeError('invalidKey');
      await local(() => bridge.setKey({ key }), true);
    },

    async removeKey() {
      await local(() => bridge.removeKey());
    },

    async testKey() {
      let reply: unknown;
      try {
        reply = await withTimeout(
          bridge.testKey(),
          CLAUDE_MAX_TIMEOUT_MS + CLAUDE_BACKSTOP_EXTRA_MS,
          () => new GymClaudeError('timeout'),
        );
      } catch (e) {
        const err = mapClaudeRejection(e);
        if (err.code === 'notNative' || err.code === 'noKey') throw err;
        const code = (TEST_KEY_CODES as readonly string[]).includes(err.code)
          ? (err.code as BrainErrorCode)
          : 'other';
        return { ok: false, code };
      }
      return mapTestKey(reply) ?? { ok: false, code: 'other' };
    },

    async send(req) {
      if (
        !isObj(req) ||
        typeof req.body !== 'string' ||
        req.body.length === 0 ||
        typeof req.refusalFallback !== 'boolean'
      ) {
        throw new GymClaudeError('other');
      }
      const timeoutMs = clampClaudeTimeoutMs(req.timeoutMs);
      let reply: unknown;
      try {
        reply = await quiet(() =>
          withTimeout(
            bridge.send({ body: req.body, timeoutMs, refusalFallback: req.refusalFallback }),
            timeoutMs + CLAUDE_BACKSTOP_EXTRA_MS,
            () => new GymClaudeError('timeout'),
          ),
        );
      } catch (e) {
        throw mapClaudeRejection(e);
      }
      const mapped = mapSendReply(reply);
      if (!mapped) throw new GymClaudeError('other');
      return mapped;
    },
  };
}

type LoggingCapacitor = CapacitorGlobal & { isLoggingEnabled?: boolean | undefined };

/**
 * Turns `Capacitor.isLoggingEnabled` off while at least one quiet call is in flight. The iOS
 * bridge reads the flag synchronously when a call is posted and again when its result arrives.
 */
export function makeQuiet(cap: LoggingCapacitor): Quiet {
  let inFlight = 0;
  let saved: boolean | undefined;
  return async <T>(start: () => Promise<T>): Promise<T> => {
    if (inFlight === 0) saved = cap.isLoggingEnabled;
    inFlight += 1;
    cap.isLoggingEnabled = false;
    try {
      return await start();
    } finally {
      inFlight -= 1;
      if (inFlight === 0) cap.isLoggingEnabled = saved;
    }
  };
}

export type LoadGymClaudeEnv = { cap?: CapacitorGlobal | undefined };

function globalCapacitor(): CapacitorGlobal | undefined {
  return (globalThis as { Capacitor?: CapacitorGlobal }).Capacitor;
}

function looksLikeBridge(p: unknown): p is GymClaudeNativeBridge {
  if ((typeof p !== 'object' && typeof p !== 'function') || p === null) return false;
  const o = p as Obj;
  return ['hasKey', 'setKey', 'removeKey', 'testKey', 'send'].every(
    (m) => typeof o[m] === 'function',
  );
}

/**
 * Resolves the GymClaude bridge for this runtime. Web → every call rejects `notNative`. Native →
 * an e2e fake on `Capacitor.Plugins.GymClaude` when present, else `Capacitor.nativePromise`
 * (synchronous to the native post, so the quiet logging switch covers the call).
 */
export function loadGymClaude(env: LoadGymClaudeEnv = {}): GymClaude {
  const cap = ('cap' in env ? env.cap : globalCapacitor()) as LoggingCapacitor | undefined;
  if (!cap || !isNative(cap)) return createGymClaude(null);

  const existing = cap.Plugins?.[GYM_CLAUDE_PLUGIN];
  if (looksLikeBridge(existing)) return createGymClaude(existing, { quiet: makeQuiet(cap) });

  const call = cap.nativePromise;
  if (typeof call !== 'function') return createGymClaude(null);
  const invoke = (method: string, options: object = {}) =>
    call.call(cap, GYM_CLAUDE_PLUGIN, method, options);
  return createGymClaude(
    {
      hasKey: () => invoke('hasKey'),
      setKey: (o) => invoke('setKey', o),
      removeKey: () => invoke('removeKey'),
      testKey: () => invoke('testKey'),
      send: (o) => invoke('send', o),
    },
    { quiet: makeQuiet(cap) },
  );
}
