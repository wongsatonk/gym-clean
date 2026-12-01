/**
 * M12 slice 3 task 6: read a Claude Messages API reply (status + body text handed back by the
 * GymClaude plugin) into text, tool calls and usage, or a `BrainErrorCode`.
 *
 * Pure: no network, no native code. Facts from docs/ios-setup.md "Slice 3 API notes"
 * (checked 2026-12-01): `stop_reason` is read before `content`; `thinking` and `fallback` blocks are
 * ignored; tool `input` is a JSON object (used as is, never string-matched). From error bodies only
 * `error.type` is read, never `error.message` (it could echo the request). The result never carries
 * the message id, a request id or header values.
 */
import type { BrainErrorCode, ClaudeUsageDay, ToolCall } from '../../types';

/** Bodies longer than this (UTF-16 chars, 64 KB) are not parsed: a reply is ≤ 2,048 tokens. */
export const CLAUDE_MAX_BODY_CHARS = 64 * 1024;

/** The stop reasons that leave a reply to read. */
export type ClaudeStopReason = 'end_turn' | 'max_tokens' | 'stop_sequence' | 'tool_use';

export type ClaudeParsed = {
  /** Text blocks in order, each trimmed, joined with one space ('' when only tool calls). */
  text: string;
  toolCalls: ToolCall[];
  /** This one response (`requests: 1`), ready for `recordUsage`. */
  usage: ClaudeUsageDay;
  stopReason: ClaudeStopReason;
  /** The model that answered (a server-side fallback may differ from the one asked); price by it. */
  model?: string;
  /**
   * `usage.iterations` when a server-side fallback ran: every billed attempt with its own model
   * (`requests: 0` each; price each by its model, models.ts `replyCost`). `usage` then sums them.
   */
  attempts?: ClaudeAttempt[];
};

export type ClaudeAttempt = { model?: string; usage: ClaudeUsageDay };

/**
 * An error. `usage` is present when the API billed a reply that we can't use (refusal,
 * pause_turn, no usable content), so the caller can still record it.
 */
export type ClaudeParseError = {
  code: BrainErrorCode;
  usage?: ClaudeUsageDay;
  attempts?: ClaudeAttempt[];
};

export type ClaudeParseResult = ClaudeParsed | ClaudeParseError;

const READ_STOPS: ReadonlySet<string> = new Set<ClaudeStopReason>([
  'end_turn',
  'max_tokens',
  'stop_sequence',
  'tool_use',
]);

/** Error `error.type` → code, used only when a 2xx body is an error object. */
const ERROR_TYPE_CODE: Readonly<Record<string, BrainErrorCode>> = {
  authentication_error: 'auth',
  permission_error: 'auth',
  rate_limit_error: 'rateLimited',
  api_error: 'busy',
  overloaded_error: 'busy',
  timeout_error: 'timeout',
};

/**
 * `error.details.error_code` values that change the code. The plugin (task 9) writes the second
 * one itself for the 400 of a spend limit you set in the Console (that 400 has no code of its own).
 */
const SPEND_LIMIT_CODES: ReadonlySet<string> = new Set([
  'enforced_spend_limit_reached',
  'specified_spend_limit_reached',
]);

/** An id-shaped model string (kept, stored and shown, so nothing free-form). */
const MODEL_ID = /^[a-z0-9][a-z0-9.-]{0,63}$/;

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Status → code for anything that isn't a 2xx. The status decides, refined only by the plugin's
 * cleaned body (`error.type`, `error.details.error_code`; never `error.message`): a
 * `timeout_error` (or 504) → timeout, a spend limit → rateLimited. Key errors stay key errors.
 */
function statusCode(status: number, bodyText: string): BrainErrorCode {
  if (status === 401 || status === 403) return 'auth';
  const { type, errorCode } = errorFields(bodyText);
  if (status === 504 || type === 'timeout_error') return 'timeout';
  if (status === 429) return 'rateLimited';
  if (errorCode !== undefined && SPEND_LIMIT_CODES.has(errorCode)) return 'rateLimited';
  if (status >= 500 && status <= 599) return 'busy';
  return 'other';
}

/** `error.type` and `error.details.error_code` of an error body (short strings only). */
function errorFields(bodyText: string): { type?: string; errorCode?: string } {
  if (typeof bodyText !== 'string' || bodyText.length > 4096) return {};
  const msg = parseJson(bodyText);
  const err = isObj(msg) && isObj(msg['error']) ? msg['error'] : undefined;
  if (!err) return {};
  const type = err['type'];
  const details = err['details'];
  const code = isObj(details) ? details['error_code'] : undefined;
  return {
    ...(typeof type === 'string' && { type }),
    ...(typeof code === 'string' && { errorCode: code }),
  };
}

const count = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;

function tokensOf(raw: unknown, requests: number): ClaudeUsageDay {
  const u = isObj(raw) ? raw : {};
  return {
    requests,
    inputTokens: count(u['input_tokens']),
    outputTokens: count(u['output_tokens']),
    cacheReadTokens: count(u['cache_read_input_tokens']),
    cacheWriteTokens: count(u['cache_creation_input_tokens']),
  };
}

/** The attempts of `usage.iterations` (objects only), or undefined when there are none. */
function attemptsOf(raw: unknown): ClaudeAttempt[] | undefined {
  const it = isObj(raw) ? raw['iterations'] : undefined;
  if (!Array.isArray(it)) return undefined;
  const out: ClaudeAttempt[] = [];
  for (const a of it) {
    if (!isObj(a)) continue;
    const model = a['model'];
    out.push({
      ...(typeof model === 'string' && MODEL_ID.test(model) && { model }),
      usage: tokensOf(a, 0),
    });
  }
  return out.length > 0 ? out : undefined;
}

/** One request: the top-level counts, or the sum of every billed attempt when a fallback ran. */
function usageOf(raw: unknown, attempts: readonly ClaudeAttempt[] | undefined): ClaudeUsageDay {
  if (!attempts) return tokensOf(raw, 1);
  const sum = tokensOf({}, 1);
  for (const a of attempts) {
    sum.inputTokens += a.usage.inputTokens;
    sum.outputTokens += a.usage.outputTokens;
    sum.cacheReadTokens += a.usage.cacheReadTokens;
    sum.cacheWriteTokens += a.usage.cacheWriteTokens;
  }
  return sum;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

export function parseClaudeResponse(status: number, bodyText: string): ClaudeParseResult {
  if (!Number.isInteger(status) || status < 200) return { code: 'other' };
  if (status >= 300) return { code: statusCode(status, bodyText) };
  if (typeof bodyText !== 'string' || bodyText.length > CLAUDE_MAX_BODY_CHARS)
    return { code: 'other' };

  const msg = parseJson(bodyText);
  if (!isObj(msg)) return { code: 'other' };
  if (msg['type'] === 'error') {
    const type = isObj(msg['error']) ? msg['error']['type'] : undefined;
    return { code: (typeof type === 'string' && ERROR_TYPE_CODE[type]) || 'other' };
  }

  const attempts = attemptsOf(msg['usage']);
  const usage = usageOf(msg['usage'], attempts);
  const fail = (code: BrainErrorCode): ClaudeParseError => ({
    code,
    usage,
    ...(attempts && { attempts }),
  });
  const stop = msg['stop_reason'];
  if (stop === 'refusal') return fail('guardrail');
  if (typeof stop !== 'string' || !READ_STOPS.has(stop)) return fail('other');

  const content = msg['content'];
  if (!Array.isArray(content)) return fail('other');

  const texts: string[] = [];
  const toolCalls: ToolCall[] = [];
  for (const block of content) {
    if (!isObj(block)) continue;
    if (block['type'] === 'text') {
      const t = block['text'];
      if (typeof t === 'string' && t.trim() !== '') texts.push(t.trim());
    } else if (block['type'] === 'tool_use') {
      const name = block['name'];
      const input = block['input'];
      if (typeof name === 'string' && name !== '' && isObj(input))
        toolCalls.push({ name, args: { ...input } });
    }
    // thinking, redacted_thinking, fallback, server tool blocks and unknown types: ignored.
  }
  if (texts.length === 0 && toolCalls.length === 0) return fail('other');

  const out: ClaudeParsed = {
    text: texts.join(' '),
    toolCalls,
    usage,
    stopReason: stop as ClaudeStopReason,
  };
  const model = msg['model'];
  if (typeof model === 'string' && MODEL_ID.test(model)) out.model = model;
  if (attempts) out.attempts = attempts;
  return out;
}
