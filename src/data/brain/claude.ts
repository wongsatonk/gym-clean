/**
 * M12 slice 3 task 10: the Claude brain behind the `CoachBrain` seam (the user's own key; SPEC
 * M12 "Claude brain (slice 3)", Decision "M12 slice 3 answers").
 *
 * - `status()`: unavailable `notNative` (the PWA bridge, or `hasKey` rejecting notNative; checked
 *   first so the PWA never reads as "not set up"), `off` (switch off or the What is sent explainer
 *   not accepted), `noKey`, `offline` (injected `isOnline`; nothing is sent), `capReached` (the
 *   daily limit, usage.ts), else available. A failed `hasKey` (throw, junk) rejects: the router
 *   treats it as a failed check and stores no note.
 * - `ask(text, ctx, { prefer })`: `routeFirst` first (red flags, empty text, rule-read changes,
 *   Thai and own-number questions with saved data are answered on the phone: **no request,
 *   nothing counted**); `prefer: 'claude'` (Ask Claude instead) skips the action/facts routing but
 *   never a red flag. Then it re-checks the switch, the network and the limit, builds the body
 *   (request.ts + the Claude instructions; `refusalFallback` from the model's data), hands it to
 *   `bridge.send` (the plugin adds the key and posts to its one fixed URL), parses (response.ts),
 *   records usage (also for errors that came back, and `{ requests: 1 }` when a sent request got
 *   nothing back) and maps the reply with `modelReplyFor` (`source: 'claude'`, never `usedHealth`).
 * - Errors reject with `ClaudeAskError` (a `BrainError` with the billed usage when there was any).
 *   Never sent (no count): offline, no key / a key the plugin refused, not native.
 * - `askClaude` is the same turn without the switch / limit checks (the owner eval confirms its
 *   cost first) and returns the trace: ids, numbers, tokens and an estimated cost, never text, the
 *   request id, a header or the key.
 *
 * This file makes no request itself and knows no URL; the GymClaude plugin (src/native/claude.ts)
 * does the one call from Swift.
 */
import { brainInstructions } from '../../core/trainer/brain/instructions';
import { buildClaudeRequest } from '../../core/trainer/claude/request';
import { parseClaudeResponse, type ClaudeParseResult } from '../../core/trainer/claude/response';
import {
  DEFAULT_CLAUDE_MODEL,
  claudeModel,
  isClaudeModelId,
  pricedModel,
  replyCost,
} from '../../core/trainer/claude/models';
import { capState, usageDay } from '../../core/trainer/claude/usage';
import type { ClaudeOfferState } from '../../core/trainer/claude/offer';
import type {
  BrainContext,
  BrainErrorCode,
  BrainReply,
  ClaudeModelId,
  ClaudeSettings,
  ClaudeUnavailableReason,
  ClaudeUsageDay,
  CoachBrain,
  GymClaudeBridge,
} from '../../core/types';
import { BrainError, CLAUDE_STATUS, brainErrorCode } from './notes';
import {
  inputLoader,
  modelReplyFor,
  routeFirst,
  type InputDeps,
  type ModelTrace,
} from './modelReply';
import type { ClaudeUsageStore } from './claudeUsageStore';

/** JS's wait for one answer: inside the plugin's 5–30 s clamp, under the router's 25 s. */
export const CLAUDE_SEND_TIMEOUT_MS = 20_000;

/** The bridge; `native: false` is the PWA (src/native/claude.ts `GymClaude`). */
export type ClaudeBridge = GymClaudeBridge & { readonly native?: boolean };

export type ClaudeStatus =
  { available: true } | { available: false; reason: string; reasonId: ClaudeUnavailableReason };

export type ClaudeAskOpts = {
  /** Ask Claude instead: past the action/facts routing (a red flag is still answered here). */
  prefer?: 'claude';
};

/** For the dev log: ids and numbers only, never text, the key or a request id. */
export type ClaudeLog =
  | { ok: true; trace: ClaudeTrace }
  | {
      ok: false;
      code: BrainErrorCode;
      latencyMs: number;
      httpStatus?: number;
      usage?: ClaudeUsageDay;
      sent: boolean;
    };

/** What both `askClaude` and the brain need. */
export type ClaudeTurnDeps = InputDeps & {
  usage: ClaudeUsageStore;
  now?: () => number;
  timeoutMs?: number;
  onLog?: (log: ClaudeLog) => void;
};

export type ClaudeDeps = ClaudeTurnDeps & {
  /** settings 'coach'.claude, read on every status/ask (parsed defensively here). */
  settings: () => unknown;
  isOnline: () => boolean;
};

export type ClaudeTrace = ModelTrace & {
  /** Present when the model was asked: the model that answered (priced by it). */
  model?: ClaudeModelId;
  usage?: ClaudeUsageDay;
  /** Estimated US$, rounded up to the cent. */
  costUsd?: number;
  httpStatus?: number;
};

export type ClaudeAnswer = {
  reply: BrainReply;
  trace: ClaudeTrace;
  call?: { name: string; args: Record<string, unknown> };
};

/** A failed Claude turn. `usage` = what the API billed (or `{ requests: 1 }`), when it was sent. */
export class ClaudeAskError extends BrainError {
  readonly usage: ClaudeUsageDay | undefined;
  constructor(code: BrainErrorCode, usage?: ClaudeUsageDay) {
    super(code);
    this.name = 'ClaudeAskError';
    this.usage = usage;
  }
}

export interface ClaudeBrain extends CoachBrain {
  id: 'claude';
  status(): Promise<ClaudeStatus>;
  ask(text: string, ctx: BrainContext, opts?: ClaudeAskOpts): Promise<BrainReply>;
}

// ---------- settings ----------

const CAPS: readonly ClaudeSettings['dailyCap'][] = [10, 30, 60];
export const DEFAULT_CLAUDE_SETTINGS: ClaudeSettings = Object.freeze({
  on: false,
  model: DEFAULT_CLAUDE_MODEL,
  dailyCap: 30,
  order: 'claudeFirst',
});

/** settings 'coach'.claude read defensively: defaults for junk, never anything else kept. */
export function parseClaudeSettings(raw: unknown): ClaudeSettings {
  const o =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const cap = CAPS.find((c) => c === o.dailyCap);
  const at = o.explainerOkAt;
  return {
    on: o.on === true,
    model: isClaudeModelId(o.model) ? o.model : DEFAULT_CLAUDE_SETTINGS.model,
    dailyCap: cap ?? DEFAULT_CLAUDE_SETTINGS.dailyCap,
    order: o.order === 'appleFirst' ? 'appleFirst' : 'claudeFirst',
    ...(typeof at === 'number' && Number.isFinite(at) && at > 0 && { explainerOkAt: at }),
  };
}

/** The explain card's Claude state (offer.ts) from the brain's status. */
export function claudeOfferState(s: ClaudeStatus): ClaudeOfferState {
  if (s.available) return 'available';
  switch (s.reasonId) {
    case 'off':
    case 'noKey':
      return 'notSetUp';
    case 'notNative':
      return 'notNative';
    case 'offline':
    case 'capReached':
      return 'unavailable';
  }
}

// ---------- the turn ----------

const unavailable = (reasonId: ClaudeUnavailableReason): ClaudeStatus => ({
  available: false,
  reason: CLAUDE_STATUS[reasonId],
  reasonId,
});

const rawCode = (err: unknown): unknown =>
  typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : undefined;

/** Plugin rejections that mean nothing left the phone. */
const NOT_SENT: ReadonlySet<unknown> = new Set(['offline', 'noKey', 'invalidKey', 'notNative']);

/** A plugin rejection → our code (the key codes become `auth`, so the note says check the key). */
function rejectionCode(err: unknown): BrainErrorCode {
  const raw = rawCode(err);
  if (raw === 'noKey' || raw === 'invalidKey') return 'auth';
  return brainErrorCode(err) ?? 'other';
}

function sendResult(r: unknown): { status: number; body: string } | null {
  if (typeof r !== 'object' || r === null) return null;
  const { status, body } = r as { status?: unknown; body?: unknown };
  return typeof status === 'number' && Number.isInteger(status) && typeof body === 'string'
    ? { status, body }
    : null;
}

/**
 * One Claude turn without the switch / limit checks (the brain does those; the eval's confirm
 * covers its run). Routed answers make no request. Rejects with `ClaudeAskError`.
 */
export function askClaude(
  bridge: GymClaudeBridge,
  text: string,
  ctx: BrainContext,
  deps: ClaudeTurnDeps & { model: ClaudeModelId },
  opts: ClaudeAskOpts = {},
): Promise<ClaudeAnswer> {
  return turn(bridge, text, ctx, deps, opts, () => Promise.resolve(deps.model));
}

/** Routing, then `gate` (checks; resolves the model or rejects), then the one send. */
async function turn(
  bridge: GymClaudeBridge,
  text: string,
  ctx: BrainContext,
  deps: ClaudeTurnDeps,
  opts: ClaudeAskOpts,
  gate: () => Promise<ClaudeModelId>,
): Promise<ClaudeAnswer> {
  const load = inputLoader(text, ctx, deps);
  const routed = await routeFirst(text, ctx, load, {
    source: 'claude',
    ...(opts.prefer === 'claude' && { skip: 'actionsAndFacts' as const }),
  });
  if (routed) return routed;

  const model = await gate();
  const { input, extras } = await load();
  const { body } = buildClaudeRequest(input, {
    model,
    refusalFallback: claudeModel(model).refusalFallback,
    instructions: brainInstructions({
      phase: ctx.coach.phase,
      voice: extras.voice ?? 'calm',
      brain: 'claude',
    }),
    message: text,
  });

  const now = deps.now ?? Date.now;
  const started = now();
  const latency = () => Math.max(0, now() - started);
  const record = async (usage: ClaudeUsageDay) => {
    await deps.usage.record(now(), usage).catch(() => undefined);
  };
  const fail = async (
    code: BrainErrorCode,
    usage: ClaudeUsageDay | undefined,
    httpStatus?: number,
  ): Promise<never> => {
    if (usage) await record(usage);
    deps.onLog?.({
      ok: false,
      code,
      latencyMs: latency(),
      ...(httpStatus !== undefined && { httpStatus }),
      ...(usage && { usage }),
      sent: usage !== undefined,
    });
    throw new ClaudeAskError(code, usage);
  };

  let raw: unknown;
  try {
    raw = await bridge.send({
      body: JSON.stringify(body),
      timeoutMs: deps.timeoutMs ?? CLAUDE_SEND_TIMEOUT_MS,
      refusalFallback: 'fallbacks' in body,
    });
  } catch (err) {
    return fail(rejectionCode(err), NOT_SENT.has(rawCode(err)) ? undefined : { ...SENT_ONLY });
  }

  const res = sendResult(raw);
  if (!res) return fail('other', { ...SENT_ONLY });
  const parsed: ClaudeParseResult = parseClaudeResponse(res.status, res.body);
  if ('code' in parsed) return fail(parsed.code, parsed.usage ?? { ...SENT_ONLY }, res.status);

  await record(parsed.usage);
  const out = modelReplyFor(parsed, ctx, { source: 'claude', text });
  delete out.reply.usedHealth;
  const trace: ClaudeTrace = {
    latencyMs: latency(),
    ...out.trace,
    usedHealth: false,
    redFlag: false,
    route: 'model',
    model: pricedModel(parsed.model, model),
    usage: parsed.usage,
    costUsd: replyCost(parsed, model),
    httpStatus: res.status,
  };
  deps.onLog?.({ ok: true, trace });
  return { reply: out.reply, trace, ...(out.call ? { call: out.call } : {}) };
}

/** A sent request that got no usable usage back still counts against the limit. */
const SENT_ONLY: ClaudeUsageDay = Object.freeze({
  requests: 1,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
});

/** The Claude brain for the router (register it in the native build only). */
export function claudeBrain(bridge: ClaudeBridge, deps: ClaudeDeps): ClaudeBrain {
  const now = deps.now ?? Date.now;

  async function check(withKey: boolean): Promise<{ status: ClaudeStatus; s: ClaudeSettings }> {
    const s = parseClaudeSettings(await deps.settings());
    if (bridge.native === false) return { status: unavailable('notNative'), s };
    if (!s.on || s.explainerOkAt === undefined) return { status: unavailable('off'), s };
    if (withKey) {
      let k: unknown;
      try {
        k = await bridge.hasKey();
      } catch (err) {
        if (rawCode(err) === 'notNative') return { status: unavailable('notNative'), s };
        throw err;
      }
      const has =
        typeof k === 'object' && k !== null ? (k as { hasKey?: unknown }).hasKey : undefined;
      if (typeof has !== 'boolean') throw new Error('GymClaude: junk hasKey reply');
      if (!has) return { status: unavailable('noKey'), s };
    }
    if (!deps.isOnline()) return { status: unavailable('offline'), s };
    const usage = await deps.usage.load();
    if (capState(usage, usageDay(now()), s.dailyCap).reached)
      return { status: unavailable('capReached'), s };
    return { status: { available: true }, s };
  }

  return {
    id: 'claude',
    async status() {
      return (await check(true)).status;
    },
    async ask(text, ctx, opts = {}) {
      // Routed answers need no checks. Before a send, the router has checked status (incl. the
      // key); the switch, the network and the limit are re-checked right before sending.
      const gate = async () => {
        const { status, s } = await check(false);
        if (!status.available)
          throw new ClaudeAskError(status.reasonId === 'offline' ? 'offline' : 'other');
        return s.model;
      };
      return (await turn(bridge, text, ctx, deps, opts, gate)).reply;
    },
  };
}
