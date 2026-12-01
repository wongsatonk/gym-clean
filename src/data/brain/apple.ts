/**
 * M12 slice 2 (task 8, M10 B5): the Apple on-device brain behind the `CoachBrain` seam.
 *
 * - `status()` maps the bridge's `availability()` to `{ available, reason, reasonId }`; the
 *   router shows the plain note for `reasonId` once (notes.ts). A junk answer has no `reasonId`
 *   (a failed check must not store a note forever); a throw/hang is the router's generic note.
 * - `ask()` builds one request: the guardrail instructions, the context text (the last 8 turns
 *   live inside it), **only the new message** (≤ MESSAGE_MAX_CHARS) and the read-only tool
 *   results; then `sanitizeReply` on every reply. The first valid `propose*` call becomes the
 *   Proposal (via core `runToolCall`, so Apply stays his tap); a failed one → our own reason
 *   (refusals) or COULDNT_DO (malformed calls), then TRY_THESE + the closest chips + quick chips;
 *   a second valid one → a chip. Read-only calls are ignored (their text
 *   was passed in).
 * - Red flags never reach the model: the rules answer (only the red-flag line).
 * - 1.15.2 "Coach acts" (core brain/route.ts): a message the rules read as a change, an empty
 *   one or Thai is answered by `handle()` (the chips' proposals: clarifying questions, kit-aware
 *   swaps, the mid-workout block), sanitized, `source: 'rules'`, no model call. The 1.15.0 phone
 *   eval: the model made the right call for 28 of 109 change requests, the rules for 103.
 * - 1.16.2 "Coach facts" (core brain/facts.ts): a question about the user's own saved numbers
 *   (route `why: 'facts'`) is answered in code from the same BrainInput the model would get,
 *   sanitized, `source: 'rules'`, latency 0, no tool call; the trace has route/why only, never the
 *   text. No data for it (the answerer returns null) → the model, as before. His 1.16.1 phone
 *   eval: all six facts misses were the model quoting wrong numbers from a correct context.
 * - Errors: rejects with `BrainError(code)`; the router falls back to the rules with a note.
 *
 * M12 slice 3 task 8: the routing (`routeFirst`) and the reply mapping (`modelReplyFor`) live in
 * modelReply.ts, shared with the Claude brain; this file keeps Apple's request and its trace.
 *
 * The bridge is injected (task 7's src/native/gymBrain.ts fits `GymBrainBridge`). Its
 * convention: `respond` rejects with an Error/object carrying `code: BrainErrorCode`; anything
 * else is treated as `'other'`. No network: Apple's model runs on the phone.
 */
import { readToolResults } from '../../core/trainer/brain/readTools';
import { brainInstructions } from '../../core/trainer/brain/instructions';
import { BUDGET, serializeContext, type BrainInput } from '../../core/trainer/brain/context';
import type {
  BrainContext,
  BrainUnavailableReason,
  CoachBrain,
  GymBrainRequest,
  GymBrainResponse,
} from '../../core/types';
import { BrainError, UNAVAILABLE_COPY, brainErrorCode, isUnavailableReason } from './notes';
import {
  inputLoader,
  modelReplyFor,
  modelResponse,
  routeFirst,
  type BuiltInput,
  type InputDeps,
  type ModelAnswer,
  type ModelExtras,
  type ModelTrace,
} from './modelReply';

// Shared with the Claude brain since M12 slice 3 task 8 (modelReply.ts); re-exported for callers.
export { COULDNT_DO, TRY_THESE } from './modelReply';

/** The minimal native bridge this adapter needs (task 7 implements it). */
export type GymBrainBridge = {
  /**
   * Rejects when the check itself fails (plugin error, junk reply, timeout); the router then shows
   * a generic one-off note and stores nothing. Only a real native answer resolves a reason.
   */
  availability(): Promise<
    { available: true } | { available: false; reason: BrainUnavailableReason }
  >;
  /** Rejects with `{ code: BrainErrorCode }` (an Error with a `code` field) on failure. */
  respond(req: GymBrainRequest): Promise<GymBrainResponse>;
};

/** `reasonId` only when the bridge gave a real reason (a failed/junk check has none). */
export type AppleStatus =
  { available: true } | { available: false; reason: string; reasonId?: BrainUnavailableReason };

export interface AppleBrain extends CoachBrain {
  id: 'apple';
  status(): Promise<AppleStatus>;
}

/** What the app knows beyond the BrainContext; read on every ask (settings can change). */
export type AppleExtras = ModelExtras;

export type AppleDeps = InputDeps & {
  /** Clock for latency when the bridge reports none. */
  now?: () => number;
  /** The model's context window in tokens (GymBrain `measure().contextSize`); read on every ask. */
  windowTokens?: () => number | undefined;
};

/** The new message's cap (context.ts BUDGET counts 400 characters for it). */
export const MESSAGE_MAX_CHARS = BUDGET.messageChars;

export function capMessage(text: string): string {
  const t = text.trim().replace(/\s+/g, ' ');
  if (t.length <= MESSAGE_MAX_CHARS) return t;
  const cut = t.slice(0, MESSAGE_MAX_CHARS - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > MESSAGE_MAX_CHARS / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Dev log / eval trace: ids and numbers only, never text. */
export type AppleTrace = ModelTrace;
export type AppleAnswer = ModelAnswer;

/** Builds the request for `text` (exported for the eval runner and main's tests). */
export async function buildAppleRequest(
  text: string,
  ctx: BrainContext,
  deps: AppleDeps = {},
  built?: BuiltInput,
): Promise<{ request: GymBrainRequest; usedHealth: boolean; input: BrainInput }> {
  const { input, extras } = built ?? (await inputLoader(text, ctx, deps)());
  const context = serializeContext(input, {
    brain: 'apple',
    appleCardReasons: extras.appleCardReasons,
    windowTokens: deps.windowTokens?.(),
  });
  return {
    request: {
      instructions: brainInstructions({ phase: ctx.coach.phase, voice: extras.voice ?? 'calm' }),
      context: context.text,
      messages: [{ role: 'user', text: capMessage(text) }],
      toolResults: readToolResults(input),
    },
    usedHealth: context.usedHealth,
    input,
  };
}

/** One Apple turn with its trace. Rejects with BrainError on a bridge failure. */
export async function askApple(
  bridge: GymBrainBridge,
  text: string,
  ctx: BrainContext,
  deps: AppleDeps = {},
): Promise<AppleAnswer> {
  const load = inputLoader(text, ctx, deps);
  const routed = await routeFirst(text, ctx, load, { source: 'apple' });
  if (routed) return routed;

  const { request, usedHealth } = await buildAppleRequest(text, ctx, deps, await load());
  const now = deps.now ?? Date.now;
  const started = now();
  let raw: unknown;
  try {
    raw = await bridge.respond(request);
  } catch (err) {
    throw new BrainError(brainErrorCode(err) ?? 'other');
  }
  const response = modelResponse(raw);
  const reported = (raw as Partial<GymBrainResponse>).latencyMs;
  const latencyMs =
    typeof reported === 'number' && Number.isFinite(reported) && reported >= 0
      ? Math.round(reported)
      : Math.max(0, now() - started);

  const out = modelReplyFor(response, ctx, { source: 'apple', text });
  if (usedHealth) out.reply.usedHealth = true;
  return {
    reply: out.reply,
    trace: {
      latencyMs,
      ...out.trace,
      usedHealth,
      redFlag: false,
      route: 'model',
    },
    ...(out.call ? { call: out.call } : {}),
  };
}

/** The Apple brain for the router (register it in the native build only). */
export function appleBrain(bridge: GymBrainBridge, deps: AppleDeps = {}): AppleBrain {
  return {
    id: 'apple',
    async status() {
      const s: unknown = await bridge.availability();
      if (typeof s === 'object' && s !== null) {
        const o = s as { available?: unknown; reason?: unknown };
        if (o.available === true) return { available: true };
        if (o.available === false && isUnavailableReason(o.reason))
          return {
            available: false,
            reason: UNAVAILABLE_COPY[o.reason].status,
            reasonId: o.reason,
          };
      }
      // A junk answer is a failed check, not a reason: no reasonId, so the router shows a
      // one-off generic note and remembers nothing (a later real reason is still noted).
      return { available: false, reason: "Apple Intelligence isn't available" };
    },
    async ask(text, ctx) {
      return (await askApple(bridge, text, ctx, deps)).reply;
    },
  };
}
