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
};

/**
 * An error. `usage` is present when the API billed a reply that we can't use (refusal,
 * pause_turn, no usable content), so the caller can still record it.
 */
export type ClaudeParseError = { code: BrainErrorCode; usage?: ClaudeUsageDay };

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
};

/** An id-shaped model string (kept, stored and shown, so nothing free-form). */
const MODEL_ID = /^[a-z0-9][a-z0-9.-]{0,63}$/;

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Status → code for anything that isn't a 2xx (status decides; the body is not read). */
function statusCode(status: number): BrainErrorCode {
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rateLimited';
  if (status >= 500 && status <= 599) return 'busy';
  return 'other';
}

const count = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;

function usageOf(raw: unknown): ClaudeUsageDay {
  const u = isObj(raw) ? raw : {};
  return {
    requests: 1,
    inputTokens: count(u['input_tokens']),
    outputTokens: count(u['output_tokens']),
    cacheReadTokens: count(u['cache_read_input_tokens']),
    cacheWriteTokens: count(u['cache_creation_input_tokens']),
  };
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
  if (status >= 300) return { code: statusCode(status) };
  if (typeof bodyText !== 'string' || bodyText.length > CLAUDE_MAX_BODY_CHARS)
    return { code: 'other' };

  const msg = parseJson(bodyText);
  if (!isObj(msg)) return { code: 'other' };
  if (msg['type'] === 'error') {
    const type = isObj(msg['error']) ? msg['error']['type'] : undefined;
    return { code: (typeof type === 'string' && ERROR_TYPE_CODE[type]) || 'other' };
  }

  const usage = usageOf(msg['usage']);
  const stop = msg['stop_reason'];
  if (stop === 'refusal') return { code: 'guardrail', usage };
  if (typeof stop !== 'string' || !READ_STOPS.has(stop)) return { code: 'other', usage };

  const content = msg['content'];
  if (!Array.isArray(content)) return { code: 'other', usage };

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
  if (texts.length === 0 && toolCalls.length === 0) return { code: 'other', usage };

  const out: ClaudeParsed = {
    text: texts.join(' '),
    toolCalls,
    usage,
    stopReason: stop as ClaudeStopReason,
  };
  const model = msg['model'];
  if (typeof model === 'string' && MODEL_ID.test(model)) out.model = model;
  return out;
}
