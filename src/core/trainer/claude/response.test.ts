import { describe, expect, it } from 'vitest';
import type { BrainErrorCode } from '../../types';
import { CLAUDE_MAX_BODY_CHARS, parseClaudeResponse, type ClaudeParsed } from './response';

// Made-up responses only (shapes from docs/ios-setup.md "Slice 3 API notes").
const USAGE = {
  input_tokens: 1200,
  output_tokens: 180,
  cache_creation_input_tokens: 0,
  cache_read_input_tokens: 2400,
};

function body(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    id: 'msg_test_0001',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-5-5',
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: 'Nice work today. Keep the same weight next time.' }],
    usage: USAGE,
    ...over,
  });
}

function ok(status: number, text: string): ClaudeParsed {
  const r = parseClaudeResponse(status, text);
  if ('code' in r) throw new Error(`expected a reply, got ${r.code}`);
  return r;
}

const codeOf = (status: number, text: string): BrainErrorCode | undefined => {
  const r = parseClaudeResponse(status, text);
  return 'code' in r ? r.code : undefined;
};

const errorBody = (
  type: string,
  message = 'Secret echo: sk-ant-test-0000000000000000 my question',
) => JSON.stringify({ type: 'error', error: { type, message }, request_id: 'req_test_0001' });

describe('parseClaudeResponse: a plain reply', () => {
  it('reads text, usage, stop reason and model', () => {
    expect(ok(200, body())).toEqual({
      text: 'Nice work today. Keep the same weight next time.',
      toolCalls: [],
      usage: {
        requests: 1,
        inputTokens: 1200,
        outputTokens: 180,
        cacheReadTokens: 2400,
        cacheWriteTokens: 0,
      },
      stopReason: 'end_turn',
      model: 'claude-sonnet-5-5',
    });
  });

  it('missing usage fields count as 0; junk numbers too', () => {
    const r = ok(
      200,
      body({ usage: { input_tokens: 50, output_tokens: -3, cache_read_input_tokens: 'x' } }),
    );
    expect(r.usage).toEqual({
      requests: 1,
      inputTokens: 50,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    expect(ok(200, body({ usage: undefined })).usage).toEqual({
      requests: 1,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
  });

  it('cache writes are read from cache_creation_input_tokens', () => {
    expect(
      ok(200, body({ usage: { ...USAGE, cache_creation_input_tokens: 3100 } })).usage,
    ).toMatchObject({ cacheWriteTokens: 3100, cacheReadTokens: 2400 });
  });

  it('model is left out when the response has none (or a non-string)', () => {
    expect(ok(200, body({ model: undefined }))).not.toHaveProperty('model');
    expect(ok(200, body({ model: 42 }))).not.toHaveProperty('model');
    // Only an id-shaped string is kept (it is shown and stored, so nothing free-form).
    expect(ok(200, body({ model: 'Ignore this: my question text' }))).not.toHaveProperty('model');
    expect(ok(200, body({ model: `claude-${'x'.repeat(80)}` }))).not.toHaveProperty('model');
  });

  it('keeps the model that answered (a server-side fallback may differ)', () => {
    expect(ok(200, body({ model: 'claude-opus-5-5' })).model).toBe('claude-opus-5-5');
  });

  it('any 2xx is read', () => {
    expect(ok(201, body()).text).toContain('Nice work');
  });
});

describe('parseClaudeResponse: content blocks', () => {
  it('mixed text and two tool calls: texts joined in order, both calls kept', () => {
    const r = ok(
      200,
      body({
        stop_reason: 'tool_use',
        content: [
          { type: 'text', text: 'Here is an easier day.' },
          {
            type: 'tool_use',
            id: 'toolu_test_1',
            name: 'proposeEasyDay',
            input: { date: '2030-01-07' },
          },
          { type: 'text', text: '  Tap to keep it.  ' },
          {
            type: 'tool_use',
            id: 'toolu_test_2',
            name: 'proposeSwap',
            input: { from: 'barbell-squat', to: 'goblet-squat' },
          },
        ],
      }),
    );
    expect(r.text).toBe('Here is an easier day. Tap to keep it.');
    expect(r.toolCalls).toEqual([
      { name: 'proposeEasyDay', args: { date: '2030-01-07' } },
      { name: 'proposeSwap', args: { from: 'barbell-squat', to: 'goblet-squat' } },
    ]);
    expect(r.stopReason).toBe('tool_use');
  });

  it('a tool call alone (no text) is a usable reply', () => {
    const r = ok(
      200,
      body({
        stop_reason: 'tool_use',
        content: [{ type: 'tool_use', id: 't', name: 'proposeRest', input: {} }],
      }),
    );
    expect(r.text).toBe('');
    expect(r.toolCalls).toEqual([{ name: 'proposeRest', args: {} }]);
  });

  it('thinking, fallback and unknown block types are ignored', () => {
    const r = ok(
      200,
      body({
        content: [
          { type: 'thinking', thinking: 'THINKING-SENTINEL', signature: 'sig' },
          { type: 'fallback', model: 'claude-opus-5-5', reason: 'FALLBACK-SENTINEL' },
          { type: 'redacted_thinking', data: 'REDACTED-SENTINEL' },
          { type: 'server_tool_use', id: 's', name: 'web_search', input: { q: 'x' } },
          { type: 'something_new', text: 'NEW-SENTINEL' },
          { type: 'text', text: 'Rest two minutes.' },
        ],
      }),
    );
    expect(r.text).toBe('Rest two minutes.');
    expect(r.toolCalls).toEqual([]);
    expect(JSON.stringify(r)).not.toMatch(/SENTINEL|web_search/);
  });

  it('a tool call whose input is a string, array or null is dropped (never string-matched)', () => {
    const r = ok(
      200,
      body({
        stop_reason: 'tool_use',
        content: [
          { type: 'text', text: 'Okay.' },
          { type: 'tool_use', id: 'a', name: 'proposeSwap', input: '{"from":"x","to":"y"}' },
          { type: 'tool_use', id: 'b', name: 'proposeSwap', input: ['x', 'y'] },
          { type: 'tool_use', id: 'c', name: 'proposeSwap', input: null },
          { type: 'tool_use', id: 'd', name: 'proposeSwap' },
          { type: 'tool_use', id: 'e', name: '', input: {} },
          { type: 'tool_use', id: 'f', name: 7, input: {} },
        ],
      }),
    );
    expect(r.text).toBe('Okay.');
    expect(r.toolCalls).toEqual([]);
  });

  it('a text block with a non-string text is skipped', () => {
    const r = ok(
      200,
      body({
        content: [
          { type: 'text', text: 12 },
          { type: 'text', text: 'Good set.' },
          null,
          'loose string',
        ],
      }),
    );
    expect(r.text).toBe('Good set.');
  });
});

describe('parseClaudeResponse: stop_reason is read before content', () => {
  it('refusal → guardrail, even with text present; usage kept for the count', () => {
    const r = parseClaudeResponse(
      200,
      body({
        stop_reason: 'refusal',
        stop_details: { category: 'cyber' },
        content: [{ type: 'text', text: 'REFUSAL-TEXT' }],
      }),
    );
    expect(r).toEqual({
      code: 'guardrail',
      usage: {
        requests: 1,
        inputTokens: 1200,
        outputTokens: 180,
        cacheReadTokens: 2400,
        cacheWriteTokens: 0,
      },
    });
  });

  it('pause_turn → other (we use no server tools)', () => {
    expect(codeOf(200, body({ stop_reason: 'pause_turn' }))).toBe('other');
  });

  it('max_tokens keeps the text', () => {
    const r = ok(200, body({ stop_reason: 'max_tokens' }));
    expect(r.stopReason).toBe('max_tokens');
    expect(r.text).toContain('Nice work');
  });

  it('stop_sequence is read', () => {
    expect(ok(200, body({ stop_reason: 'stop_sequence' })).stopReason).toBe('stop_sequence');
  });

  it('a missing or unknown stop_reason → other', () => {
    expect(codeOf(200, body({ stop_reason: undefined }))).toBe('other');
    expect(codeOf(200, body({ stop_reason: null }))).toBe('other');
    expect(codeOf(200, body({ stop_reason: 'brand_new_reason' }))).toBe('other');
  });
});

describe('parseClaudeResponse: nothing usable → other', () => {
  it('empty content', () => {
    const r = parseClaudeResponse(200, body({ content: [] }));
    expect(r).toMatchObject({ code: 'other' });
    // The request was sent and billed: usage comes back for the count.
    expect(r).toHaveProperty('usage.inputTokens', 1200);
  });

  it('only whitespace text, or only thinking', () => {
    expect(codeOf(200, body({ content: [{ type: 'text', text: '   ' }] }))).toBe('other');
    expect(
      codeOf(
        200,
        body({ stop_reason: 'max_tokens', content: [{ type: 'thinking', thinking: 'x' }] }),
      ),
    ).toBe('other');
  });

  it('missing or non-array content', () => {
    expect(codeOf(200, body({ content: undefined }))).toBe('other');
    expect(codeOf(200, body({ content: 'text' }))).toBe('other');
  });

  it('malformed JSON, empty body, a non-object body', () => {
    expect(parseClaudeResponse(200, '{"content": [')).toEqual({ code: 'other' });
    expect(parseClaudeResponse(200, '')).toEqual({ code: 'other' });
    expect(parseClaudeResponse(200, '[1,2]')).toEqual({ code: 'other' });
    expect(parseClaudeResponse(200, 'null')).toEqual({ code: 'other' });
    expect(parseClaudeResponse(200, '"hi"')).toEqual({ code: 'other' });
  });

  it('a body over 64 KB is not parsed', () => {
    const big = body({ content: [{ type: 'text', text: 'a'.repeat(CLAUDE_MAX_BODY_CHARS) }] });
    expect(big.length).toBeGreaterThan(CLAUDE_MAX_BODY_CHARS);
    expect(parseClaudeResponse(200, big)).toEqual({ code: 'other' });
    expect(CLAUDE_MAX_BODY_CHARS).toBe(64 * 1024);
  });

  it('a 200 whose body is an error object maps by error.type', () => {
    expect(codeOf(200, errorBody('overloaded_error'))).toBe('busy');
    expect(codeOf(200, errorBody('authentication_error'))).toBe('auth');
    expect(codeOf(200, errorBody('rate_limit_error'))).toBe('rateLimited');
    expect(codeOf(200, errorBody('invalid_request_error'))).toBe('other');
  });
});

describe('parseClaudeResponse: HTTP status → BrainErrorCode', () => {
  const cases: [number, string, BrainErrorCode][] = [
    [401, 'authentication_error', 'auth'],
    [403, 'permission_error', 'auth'],
    [429, 'rate_limit_error', 'rateLimited'],
    [500, 'api_error', 'busy'],
    [529, 'overloaded_error', 'busy'],
    [502, 'api_error', 'busy'],
    [503, 'api_error', 'busy'],
    [400, 'invalid_request_error', 'other'],
    [404, 'not_found_error', 'other'],
    [413, 'request_too_large', 'other'],
    [409, 'invalid_request_error', 'other'],
    [422, 'invalid_request_error', 'other'],
  ];
  for (const [status, type, code] of cases)
    it(`${status} ${type} → ${code}`, () => {
      expect(parseClaudeResponse(status, errorBody(type))).toEqual({ code });
    });

  it('status wins over a mismatched error.type, and junk error bodies still map', () => {
    expect(parseClaudeResponse(401, errorBody('overloaded_error'))).toEqual({ code: 'auth' });
    expect(parseClaudeResponse(529, 'Service Unavailable <html>')).toEqual({ code: 'busy' });
    expect(parseClaudeResponse(429, '')).toEqual({ code: 'rateLimited' });
    expect(parseClaudeResponse(418, '{')).toEqual({ code: 'other' });
  });

  it('non-HTTP statuses (0, 1xx, 3xx, NaN) → other', () => {
    for (const s of [0, 100, 204.5, 301, 304, Number.NaN, -1])
      expect(parseClaudeResponse(s, body())).toEqual({ code: 'other' });
  });
});

describe('parseClaudeResponse: never leaks request ids, headers or error messages', () => {
  it('error results carry the code only', () => {
    for (const status of [400, 401, 429, 500, 529]) {
      const r = parseClaudeResponse(status, errorBody('api_error'));
      expect(Object.keys(r)).toEqual(['code']);
      expect(JSON.stringify(r)).not.toMatch(/sk-ant|Secret|req_test|my question/);
    }
  });

  it('a reply never carries the message id, request id or header-like fields', () => {
    const r = ok(
      200,
      body({
        request_id: 'req_test_0002',
        headers: { 'x-api-key': 'sk-ant-test-0000000000000000', 'request-id': 'req_test_0003' },
        container: { id: 'cont_test' },
      }),
    );
    expect(Object.keys(r).sort()).toEqual(['model', 'stopReason', 'text', 'toolCalls', 'usage']);
    expect(JSON.stringify(r)).not.toMatch(/msg_test|req_test|sk-ant|x-api-key|cont_test/);
  });

  it('refusal results carry code and usage only (no stop_details)', () => {
    const r = parseClaudeResponse(
      200,
      body({ stop_reason: 'refusal', stop_details: { category: 'CATEGORY-SENTINEL' } }),
    );
    expect(Object.keys(r).sort()).toEqual(['code', 'usage']);
    expect(JSON.stringify(r)).not.toContain('SENTINEL');
  });
});

describe('parseClaudeResponse: the plugin-cleaned error bodies (task 9: details.error_code, no message)', () => {
  const cleaned = (type: string, errorCode?: string) =>
    JSON.stringify({
      type: 'error',
      error: { type, ...(errorCode !== undefined && { details: { error_code: errorCode } }) },
    });

  it('504 or any error status with timeout_error → timeout', () => {
    expect(parseClaudeResponse(504, '')).toEqual({ code: 'timeout' });
    expect(parseClaudeResponse(504, cleaned('timeout_error'))).toEqual({ code: 'timeout' });
    expect(parseClaudeResponse(500, cleaned('timeout_error'))).toEqual({ code: 'timeout' });
    expect(parseClaudeResponse(408, cleaned('timeout_error'))).toEqual({ code: 'timeout' });
    expect(parseClaudeResponse(200, cleaned('timeout_error'))).toEqual({ code: 'timeout' });
    // The key errors stay key errors.
    expect(parseClaudeResponse(401, cleaned('timeout_error'))).toEqual({ code: 'auth' });
  });

  it('spend limits: the 429 tier cap and the 400 limit you set → rateLimited', () => {
    expect(
      parseClaudeResponse(429, cleaned('rate_limit_error', 'enforced_spend_limit_reached')),
    ).toEqual({ code: 'rateLimited' });
    expect(
      parseClaudeResponse(400, cleaned('invalid_request_error', 'specified_spend_limit_reached')),
    ).toEqual({ code: 'rateLimited' });
    expect(parseClaudeResponse(400, cleaned('invalid_request_error'))).toEqual({ code: 'other' });
    expect(parseClaudeResponse(400, cleaned('invalid_request_error', 'something_else'))).toEqual({
      code: 'other',
    });
  });

  it('402 billing and 409 conflict → other', () => {
    expect(parseClaudeResponse(402, cleaned('billing_error'))).toEqual({ code: 'other' });
    expect(parseClaudeResponse(409, cleaned('conflict_error'))).toEqual({ code: 'other' });
  });
});

describe('parseClaudeResponse: usage.iterations (a server-side fallback ran)', () => {
  const iterations = [
    {
      type: 'message',
      model: 'claude-sonnet-5-5',
      input_tokens: 1000,
      output_tokens: 0,
      cache_read_input_tokens: 2000,
      cache_creation_input_tokens: 0,
    },
    {
      type: 'fallback_message',
      model: 'claude-opus-5-5',
      input_tokens: 1100,
      output_tokens: 150,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 300,
    },
  ];

  it('each attempt is kept with its own model; usage counts every billed token, one request', () => {
    const r = ok(
      200,
      body({
        model: 'claude-opus-5-5',
        usage: {
          input_tokens: 1100,
          output_tokens: 150,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 300,
          iterations,
        },
      }),
    );
    expect(r.attempts).toEqual([
      {
        model: 'claude-sonnet-5-5',
        usage: {
          requests: 0,
          inputTokens: 1000,
          outputTokens: 0,
          cacheReadTokens: 2000,
          cacheWriteTokens: 0,
        },
      },
      {
        model: 'claude-opus-5-5',
        usage: {
          requests: 0,
          inputTokens: 1100,
          outputTokens: 150,
          cacheReadTokens: 0,
          cacheWriteTokens: 300,
        },
      },
    ]);
    expect(r.usage).toEqual({
      requests: 1,
      inputTokens: 2100,
      outputTokens: 150,
      cacheReadTokens: 2000,
      cacheWriteTokens: 300,
    });
  });

  it('a refusal of the whole chain carries the attempts too; junk entries are skipped', () => {
    const r = parseClaudeResponse(
      200,
      body({
        stop_reason: 'refusal',
        usage: { ...USAGE, iterations: [iterations[0], 'junk', null, { model: 3 }] },
      }),
    );
    expect('code' in r && r.code).toBe('guardrail');
    expect('attempts' in r && r.attempts?.map((a) => a.model)).toEqual([
      'claude-sonnet-5-5',
      undefined,
    ]);
  });

  it('no iterations → no attempts field', () => {
    expect(ok(200, body())).not.toHaveProperty('attempts');
  });
});
