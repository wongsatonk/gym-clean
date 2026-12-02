import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CLAUDE_BACKSTOP_EXTRA_MS,
  CLAUDE_DEFAULT_TIMEOUT_MS,
  CLAUDE_LOCAL_CALL_TIMEOUT_MS,
  CLAUDE_MAX_RESPONSE_CHARS,
  CLAUDE_MAX_TIMEOUT_MS,
  GymClaudeError,
  clampClaudeTimeoutMs,
  createGymClaude,
  loadGymClaude,
  makeQuiet,
  mapClaudeRejection,
  mapHasKey,
  mapSendReply,
  mapTestKey,
  normalizeClaudeKey,
  type GymClaudeNativeBridge,
} from './claude';
import type { CapacitorGlobal } from './health';

// Fake keys and made-up bodies only (the repo is public). The bridge is a fake of the Swift plugin.
const FAKE_KEY = 'sk-ant-test-0000000000000000';
const BODY = JSON.stringify({
  model: 'claude-sonnet-5-5',
  max_tokens: 2048,
  messages: [{ role: 'user', content: 'Can I skip legs today?' }],
});
const OK_REPLY = {
  status: 200,
  body: '{"type":"message","content":[{"type":"text","text":"Rest is fine."}]}',
  requestId: 'req_011CSHoEeqs5C35K2UUqR7Fy',
};

function fake(over: Partial<GymClaudeNativeBridge> = {}) {
  const bridge: GymClaudeNativeBridge = {
    hasKey: vi.fn(async () => ({ hasKey: true, savedAt: 1_764_547_200_000 })),
    setKey: vi.fn(async () => undefined),
    removeKey: vi.fn(async () => undefined),
    testKey: vi.fn(async () => ({ ok: true })),
    send: vi.fn(async () => OK_REPLY),
    ...over,
  };
  return bridge;
}

const nativeError = (code: string) =>
  Object.assign(new Error('Claude request failed'), { code, data: { code } });

afterEach(() => vi.useRealTimers());

describe('PWA (no native plugin)', () => {
  it('every call rejects notNative and native is false', async () => {
    const c = createGymClaude(null);
    expect(c.native).toBe(false);
    for (const p of [
      c.hasKey(),
      c.setKey(FAKE_KEY),
      c.removeKey(),
      c.testKey(),
      c.send({ body: BODY, timeoutMs: 15_000, refusalFallback: false }),
    ]) {
      await expect(p).rejects.toMatchObject({ name: 'GymClaudeError', code: 'notNative' });
    }
  });

  it('loadGymClaude on the web never touches a plugin', async () => {
    expect(loadGymClaude({ cap: undefined }).native).toBe(false);
    const web: CapacitorGlobal = { isNativePlatform: () => false, Plugins: { GymClaude: fake() } };
    const c = loadGymClaude({ cap: web });
    expect(c.native).toBe(false);
    await expect(c.hasKey()).rejects.toMatchObject({ code: 'notNative' });
  });
});

describe('key shape', () => {
  it('accepts fake keys, trims pasted whitespace', () => {
    expect(normalizeClaudeKey(FAKE_KEY)).toBe(FAKE_KEY);
    expect(normalizeClaudeKey(`  ${FAKE_KEY}\n`)).toBe(FAKE_KEY);
    expect(normalizeClaudeKey('sk-ant-' + 'a'.repeat(13))).not.toBeNull(); // 20
    expect(normalizeClaudeKey('sk-ant-' + 'a'.repeat(293))).not.toBeNull(); // 300
  });

  it.each([
    ['empty', ''],
    ['too short', 'sk-ant-short'],
    ['wrong prefix', 'sk-test-0000000000000000000000'],
    ['upper-case prefix', 'SK-ANT-test-0000000000000000'],
    ['inner space', 'sk-ant-test-0000 000000000000'],
    ['tab', 'sk-ant-test-0000\t000000000000'],
    ['control character', 'sk-ant-test-0000\u0007000000000000'],
    ['non-ASCII', 'sk-ant-test-0000é00000000000000'],
    ['too long', 'sk-ant-' + 'a'.repeat(294)],
    ['not a string', 42],
  ])('rejects %s', (_label, raw) => {
    expect(normalizeClaudeKey(raw)).toBeNull();
  });
});

describe('setKey / hasKey / removeKey', () => {
  it('passes the trimmed key to the plugin with logging switched off, and resolves void', async () => {
    const cap = { isLoggingEnabled: true };
    const seen: boolean[] = [];
    const bridge = fake({
      setKey: vi.fn(async () => {
        seen.push(cap.isLoggingEnabled);
        return undefined;
      }),
    });
    const c = createGymClaude(bridge, { quiet: makeQuiet(cap) });
    await expect(c.setKey(` ${FAKE_KEY} `)).resolves.toBeUndefined();
    expect(bridge.setKey).toHaveBeenCalledWith({ key: FAKE_KEY });
    expect(seen).toEqual([false]);
    expect(cap.isLoggingEnabled).toBe(true);
  });

  it('a badly shaped key never reaches the plugin', async () => {
    const bridge = fake();
    await expect(createGymClaude(bridge).setKey('hello')).rejects.toMatchObject({
      code: 'invalidKey',
    });
    expect(bridge.setKey).not.toHaveBeenCalled();
  });

  it('maps a native invalidKey / Keychain failure', async () => {
    const c1 = createGymClaude(
      fake({ setKey: async () => Promise.reject(nativeError('invalidKey')) }),
    );
    await expect(c1.setKey(FAKE_KEY)).rejects.toMatchObject({ code: 'invalidKey' });
    const c2 = createGymClaude(
      fake({ removeKey: async () => Promise.reject(nativeError('other')) }),
    );
    await expect(c2.removeKey()).rejects.toMatchObject({ code: 'other' });
  });

  it('hasKey gives a boolean and a time, never anything else', async () => {
    const c = createGymClaude(
      fake({ hasKey: async () => ({ hasKey: true, savedAt: 1_764_547_200_000.4, key: FAKE_KEY }) }),
    );
    const r = await c.hasKey();
    expect(r).toEqual({ hasKey: true, savedAt: 1_764_547_200_000 });
    expect(JSON.stringify(r)).not.toContain('sk-ant');
    expect(
      await createGymClaude(fake({ hasKey: async () => ({ hasKey: false }) })).hasKey(),
    ).toEqual({ hasKey: false });
  });

  it.each([
    ['null', null],
    ['a string', 'yes'],
    ['hasKey as a string', { hasKey: 'true' }],
    ['an array', [true]],
  ])('hasKey rejects other on a junk reply (%s)', async (_l, reply) => {
    await expect(
      createGymClaude(fake({ hasKey: async () => reply })).hasKey(),
    ).rejects.toMatchObject({ code: 'other' });
  });

  it('a junk savedAt is dropped', () => {
    expect(mapHasKey({ hasKey: true, savedAt: -5 })).toEqual({ hasKey: true });
    expect(mapHasKey({ hasKey: true, savedAt: Number.NaN })).toEqual({ hasKey: true });
    expect(mapHasKey({ hasKey: true, savedAt: '1' })).toEqual({ hasKey: true });
  });

  it('a Keychain call that never settles rejects other after the local timeout', async () => {
    vi.useFakeTimers();
    const c = createGymClaude(fake({ hasKey: () => new Promise(() => undefined) }));
    const p = c.hasKey();
    const check = expect(p).rejects.toMatchObject({ code: 'other' });
    await vi.advanceTimersByTimeAsync(CLAUDE_LOCAL_CALL_TIMEOUT_MS + 1);
    await check;
  });
});

describe('testKey', () => {
  it('ok and each code', async () => {
    expect(await createGymClaude(fake()).testKey()).toEqual({ ok: true });
    for (const code of ['auth', 'rateLimited', 'busy', 'offline', 'timeout', 'other']) {
      const c = createGymClaude(fake({ testKey: async () => ({ ok: false, code }) }));
      expect(await c.testKey()).toEqual({ ok: false, code });
    }
  });

  it('junk replies and unknown codes become other', () => {
    expect(mapTestKey(null)).toBeNull();
    expect(mapTestKey({ ok: 'yes' })).toBeNull();
    expect(mapTestKey({ ok: false, code: 'sleepy' })).toEqual({ ok: false, code: 'other' });
    expect(mapTestKey({ ok: false, code: 'guardrail' })).toEqual({ ok: false, code: 'other' });
  });

  it('noKey rejects; other rejections resolve as a failed test', async () => {
    const noKey = createGymClaude(
      fake({ testKey: async () => Promise.reject(nativeError('noKey')) }),
    );
    await expect(noKey.testKey()).rejects.toMatchObject({ code: 'noKey' });
    const offline = createGymClaude(
      fake({ testKey: async () => Promise.reject(nativeError('offline')) }),
    );
    expect(await offline.testKey()).toEqual({ ok: false, code: 'offline' });
    const junk = createGymClaude(fake({ testKey: async () => 42 }));
    expect(await junk.testKey()).toEqual({ ok: false, code: 'other' });
  });

  it('a call that never settles ends as timeout', async () => {
    vi.useFakeTimers();
    const c = createGymClaude(fake({ testKey: () => new Promise(() => undefined) }));
    const p = c.testKey();
    await vi.advanceTimersByTimeAsync(CLAUDE_MAX_TIMEOUT_MS + CLAUDE_BACKSTOP_EXTRA_MS + 1);
    expect(await p).toEqual({ ok: false, code: 'timeout' });
  });
});

describe('send', () => {
  it('passes only body, clamped timeout and the flag; returns status, body, request id', async () => {
    const bridge = fake();
    const c = createGymClaude(bridge);
    expect(await c.send({ body: BODY, timeoutMs: 12_000, refusalFallback: true })).toEqual(
      OK_REPLY,
    );
    expect(bridge.send).toHaveBeenCalledWith({
      body: BODY,
      timeoutMs: 12_000,
      refusalFallback: true,
    });
    const arg = vi.mocked(bridge.send).mock.calls[0]?.[0] ?? {};
    expect(Object.keys(arg).sort()).toEqual(['body', 'refusalFallback', 'timeoutMs']);
  });

  it('clamps the timeout like Swift does', async () => {
    expect(clampClaudeTimeoutMs(undefined)).toBe(CLAUDE_DEFAULT_TIMEOUT_MS);
    expect(clampClaudeTimeoutMs(Number.NaN)).toBe(CLAUDE_DEFAULT_TIMEOUT_MS);
    expect(clampClaudeTimeoutMs(1)).toBe(5_000);
    expect(clampClaudeTimeoutMs(600_000)).toBe(30_000);
    const bridge = fake();
    await createGymClaude(bridge).send({ body: BODY, timeoutMs: 999_999, refusalFallback: false });
    expect(vi.mocked(bridge.send).mock.calls[0]?.[0].timeoutMs).toBe(30_000);
  });

  it('switches Capacitor logging off until the reply arrives, then restores it', async () => {
    const cap = { isLoggingEnabled: true };
    let release: (v: unknown) => void = () => undefined;
    const bridge = fake({ send: () => new Promise((r) => (release = r)) });
    const c = createGymClaude(bridge, { quiet: makeQuiet(cap) });
    const p = c.send({ body: BODY, timeoutMs: 15_000, refusalFallback: false });
    expect(cap.isLoggingEnabled).toBe(false);
    release(OK_REPLY);
    await p;
    expect(cap.isLoggingEnabled).toBe(true);
  });

  it('overlapping quiet calls restore logging only after the last one', async () => {
    const cap = { isLoggingEnabled: true };
    const quiet = makeQuiet(cap);
    let r1: () => void = () => undefined;
    let r2: () => void = () => undefined;
    const a = quiet(() => new Promise<void>((r) => (r1 = r)));
    const b = quiet(() => new Promise<void>((r) => (r2 = r)));
    r1();
    await a;
    expect(cap.isLoggingEnabled).toBe(false);
    r2();
    await b;
    expect(cap.isLoggingEnabled).toBe(true);
  });

  it.each(['offline', 'timeout', 'noKey', 'other'] as const)(
    'maps the native rejection %s',
    async (code) => {
      const c = createGymClaude(fake({ send: async () => Promise.reject(nativeError(code)) }));
      await expect(
        c.send({ body: BODY, timeoutMs: 15_000, refusalFallback: false }),
      ).rejects.toMatchObject({ code });
    },
  );

  it('invalidRequest and unknown codes become other', () => {
    expect(mapClaudeRejection(nativeError('invalidRequest')).code).toBe('other');
    expect(mapClaudeRejection(nativeError('sleepy')).code).toBe('other');
    expect(mapClaudeRejection('boom').code).toBe('other');
    expect(mapClaudeRejection({ data: { code: 'offline' } }).code).toBe('offline');
  });

  it('HTTP errors resolve (the adapter maps them)', async () => {
    const err = {
      status: 429,
      body: '{"error":{"details":{"error_code":"enforced_spend_limit_reached"},"type":"rate_limit_error"},"type":"error"}',
    };
    const c = createGymClaude(fake({ send: async () => err }));
    expect(await c.send({ body: BODY, timeoutMs: 15_000, refusalFallback: false })).toEqual(err);
  });

  it.each([
    ['null', null],
    ['no status', { body: '{}' }],
    ['status as a string', { status: '200', body: '{}' }],
    ['status out of range', { status: 42, body: '{}' }],
    ['body not a string', { status: 200, body: { type: 'message' } }],
    ['body too long', { status: 200, body: 'a'.repeat(CLAUDE_MAX_RESPONSE_CHARS + 1) }],
  ])('a junk reply rejects other (%s)', async (_l, reply) => {
    const c = createGymClaude(fake({ send: async () => reply }));
    await expect(
      c.send({ body: BODY, timeoutMs: 15_000, refusalFallback: false }),
    ).rejects.toMatchObject({ code: 'other' });
  });

  it('a junk request id is dropped', () => {
    expect(mapSendReply({ status: 200, body: '{}', requestId: 'not an id!' })).toEqual({
      status: 200,
      body: '{}',
    });
  });

  it('a bad request never reaches the plugin', async () => {
    const bridge = fake();
    const c = createGymClaude(bridge);
    await expect(
      c.send({ body: '', timeoutMs: 15_000, refusalFallback: false }),
    ).rejects.toMatchObject({ code: 'other' });
    await expect(
      c.send({ body: BODY, timeoutMs: 15_000, refusalFallback: 'yes' as unknown as boolean }),
    ).rejects.toMatchObject({ code: 'other' });
    expect(bridge.send).not.toHaveBeenCalled();
  });

  it('a call that never settles rejects timeout after Swift deadline + backstop', async () => {
    vi.useFakeTimers();
    const c = createGymClaude(fake({ send: () => new Promise(() => undefined) }));
    const p = c.send({ body: BODY, timeoutMs: 10_000, refusalFallback: false });
    const check = expect(p).rejects.toMatchObject({ code: 'timeout' });
    await vi.advanceTimersByTimeAsync(10_000 + CLAUDE_BACKSTOP_EXTRA_MS + 1);
    await check;
  });

  it('errors never carry the key', async () => {
    const c = createGymClaude(
      fake({
        setKey: async () => Promise.reject(Object.assign(new Error(FAKE_KEY), { code: 'other' })),
      }),
    );
    const e = await c.setKey(FAKE_KEY).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(GymClaudeError);
    expect(String((e as Error).message)).not.toContain('sk-ant');
  });
});

describe('loadGymClaude (native)', () => {
  it('uses an e2e fake on Capacitor.Plugins when present', async () => {
    const bridge = fake();
    const cap: CapacitorGlobal = { isNativePlatform: () => true, Plugins: { GymClaude: bridge } };
    const c = loadGymClaude({ cap });
    expect(c.native).toBe(true);
    expect(await c.hasKey()).toEqual({ hasKey: true, savedAt: 1_764_547_200_000 });
  });

  it('otherwise calls nativePromise directly, with logging off during setKey', async () => {
    const calls: { plugin: string; method: string; options: unknown; logging: unknown }[] = [];
    const cap: CapacitorGlobal & { isLoggingEnabled?: boolean } = {
      isNativePlatform: () => true,
      isLoggingEnabled: true,
      nativePromise: async (plugin, method, options) => {
        calls.push({ plugin, method, options, logging: cap.isLoggingEnabled });
        return method === 'hasKey' ? { hasKey: false } : undefined;
      },
    };
    const c = loadGymClaude({ cap });
    expect(c.native).toBe(true);
    await c.setKey(FAKE_KEY);
    expect(await c.hasKey()).toEqual({ hasKey: false });
    expect(calls).toEqual([
      { plugin: 'GymClaude', method: 'setKey', options: { key: FAKE_KEY }, logging: false },
      { plugin: 'GymClaude', method: 'hasKey', options: {}, logging: true },
    ]);
    expect(cap.isLoggingEnabled).toBe(true);
  });

  it('native without nativePromise or a fake behaves like the web', async () => {
    const c = loadGymClaude({ cap: { isNativePlatform: () => true } });
    expect(c.native).toBe(false);
  });
});

describe('no network code in this file', () => {
  it('never uses fetch, XHR, WebSocket or sendBeacon', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync(new URL('./claude.ts', import.meta.url), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    for (const banned of [
      'fetch(',
      'XMLHttpRequest',
      'WebSocket',
      'sendBeacon',
      'api.anthropic.com',
      '@capacitor/core',
    ]) {
      expect(src).not.toContain(banned);
    }
  });
});
