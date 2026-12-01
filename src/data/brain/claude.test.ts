/**
 * M12 slice 3 task 10: the Claude brain adapter with a fake GymClaude bridge. Made-up data only
 * (the repo is public); the only key-like strings are `sk-ant-test-…` fakes. Every network API is
 * stubbed to throw and counted: the adapter itself never makes a request (the plugin does).
 */
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import programJson from '../program.json';
import facts from '../../core/trainer/evals/facts.json';
import { trainerCatalog } from '../../core/testkit/trainerCatalog';
import { factsInput, type FactsScenario } from '../../core/trainer/brain/readTools';
import { RED_FLAG_LINE, checkCopy } from '../../core/trainer/replies';
import { costEstimate } from '../../core/trainer/claude/models';
import type {
  BrainContext,
  ChatMessage,
  ClaudeSettings,
  ClaudeUsage,
  GymClaudeBridge,
  Program,
  SetLog,
} from '../../core/types';
import { BrainError } from './notes';
import { COULDNT_DO, TRY_THESE } from './modelReply';
import { memoryClaudeUsageStore, type ClaudeUsageStore } from './claudeUsageStore';
import {
  CLAUDE_SEND_TIMEOUT_MS,
  ClaudeAskError,
  askClaude,
  claudeBrain,
  claudeOfferState,
  parseClaudeSettings,
  type ClaudeBridge,
  type ClaudeDeps,
} from './claude';

// ---------- no network anywhere ----------

const net = {
  fetch: vi.fn(() => {
    throw new Error('fetch is not allowed');
  }),
  xhr: vi.fn(),
  ws: vi.fn(),
  beacon: vi.fn(() => {
    throw new Error('sendBeacon is not allowed');
  }),
};

beforeAll(() => {
  vi.stubGlobal('fetch', net.fetch);
  // Constructors that throw (a `new` on them fails and is counted).
  vi.stubGlobal(
    'XMLHttpRequest',
    vi.fn(function xhr() {
      net.xhr();
      throw new Error('XMLHttpRequest is not allowed');
    }),
  );
  vi.stubGlobal(
    'WebSocket',
    vi.fn(function ws() {
      net.ws();
      throw new Error('WebSocket is not allowed');
    }),
  );
  vi.stubGlobal('navigator', { onLine: true, sendBeacon: net.beacon });
});

afterEach(() => {
  expect(net.fetch).not.toHaveBeenCalled();
  expect(net.xhr).not.toHaveBeenCalled();
  expect(net.ws).not.toHaveBeenCalled();
  expect(net.beacon).not.toHaveBeenCalled();
});

afterAll(() => {
  vi.unstubAllGlobals();
});

// ---------- made-up scenario ----------

const FAKE_KEY = 'sk-ant-test-000000000000000000ZZKEY';
const base = factsInput(facts.scenario as FactsScenario, programJson as Program, trainerCatalog());
const ctx = (turns: ChatMessage[] = [], over: Partial<typeof base.coach> = {}): BrainContext => ({
  coach: { ...base.coach, ...over },
  turns,
});

const NOW = new Date(2026, 10, 20, 9, 30).getTime();
const ON: ClaudeSettings = {
  on: true,
  model: 'claude-sonnet-5-5',
  dailyCap: 30,
  order: 'claudeFirst',
  explainerOkAt: NOW - 1000,
};

const OPEN = 'Any thoughts on staying motivated?';
const FACTS_Q = 'How many calories do I have left today?';
const CHANGE = 'go lighter today';

type Usage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
};
const USAGE: Usage = {
  input_tokens: 2100,
  output_tokens: 90,
  cache_read_input_tokens: 1800,
  cache_creation_input_tokens: 0,
};

type Block = Record<string, unknown>;
const text = (t: string): Block => ({ type: 'text', text: t });
const tool = (name: string, input: unknown): Block => ({
  type: 'tool_use',
  id: 'toolu_x',
  name,
  input,
});
const message = (content: Block[], over: Record<string, unknown> = {}) =>
  JSON.stringify({
    id: 'msg_made_up',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-5-5',
    content,
    stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn',
    usage: USAGE,
    ...over,
  });

type SendReq = Parameters<GymClaudeBridge['send']>[0];
type Reply = { status: number; body: string; requestId?: string } | { reject: unknown };

function fakeBridge(
  replies: Reply[] = [
    { status: 200, body: message([text('Small wins add up. Keep the streak.')]) },
  ],
  over: Partial<ClaudeBridge> = {},
) {
  const sent: SendReq[] = [];
  let i = 0;
  const bridge: ClaudeBridge = {
    native: true,
    hasKey: vi.fn(() => Promise.resolve({ hasKey: true, savedAt: 1 })),
    setKey: vi.fn(() => Promise.resolve()),
    removeKey: vi.fn(() => Promise.resolve()),
    testKey: vi.fn(() => Promise.resolve({ ok: true as const })),
    send: vi.fn((req: SendReq) => {
      sent.push(req);
      const r = replies[Math.min(i++, replies.length - 1)] as Reply;
      return 'reject' in r ? Promise.reject(r.reject) : Promise.resolve(r);
    }),
    ...over,
  };
  return { bridge, sent };
}

function deps(over: Partial<ClaudeDeps> = {}, usage: ClaudeUsageStore = memoryClaudeUsageStore()) {
  let online = true;
  let settings: unknown = ON;
  const d: ClaudeDeps = {
    settings: () => settings as ClaudeSettings,
    isOnline: () => online,
    usage,
    now: () => NOW,
    ...over,
  };
  return {
    d,
    usage,
    setOnline: (v: boolean) => (online = v),
    setSettings: (v: unknown) => (settings = v),
  };
}

const today = (u: ClaudeUsage) => u.days['2026-11-20'];

async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
    return undefined;
  } catch (e) {
    expect(e).toBeInstanceOf(BrainError);
    return (e as BrainError).code;
  }
}

// ---------- settings ----------

describe('parseClaudeSettings', () => {
  it('fills defaults (Sonnet, 30 a day, Claude first, off) and drops junk', () => {
    expect(parseClaudeSettings(undefined)).toEqual({
      on: false,
      model: 'claude-sonnet-5-5',
      dailyCap: 30,
      order: 'claudeFirst',
    });
    expect(
      parseClaudeSettings({
        on: true,
        model: 'claude-made-up',
        dailyCap: 45,
        order: 'sideways',
        explainerOkAt: -1,
        apiKey: FAKE_KEY,
      }),
    ).toEqual({ on: true, model: 'claude-sonnet-5-5', dailyCap: 30, order: 'claudeFirst' });
    expect(
      parseClaudeSettings({ ...ON, model: 'claude-haiku-5-5', dailyCap: 10, order: 'appleFirst' }),
    ).toEqual({ ...ON, model: 'claude-haiku-5-5', dailyCap: 10, order: 'appleFirst' });
  });
});

// ---------- status ----------

describe('status()', () => {
  it('available when on, explainer accepted, key saved, online and under the limit', async () => {
    const { bridge } = fakeBridge();
    expect(await claudeBrain(bridge, deps().d).status()).toEqual({ available: true });
  });

  it('off: switch off, explainer not accepted, or no settings', async () => {
    const { bridge } = fakeBridge();
    for (const s of [undefined, { ...ON, on: false }, { ...ON, explainerOkAt: undefined }]) {
      const x = deps();
      x.setSettings(s);
      expect(await claudeBrain(bridge, x.d).status()).toMatchObject({
        available: false,
        reasonId: 'off',
      });
    }
    expect(bridge.hasKey).not.toHaveBeenCalled();
  });

  it('notNative: a PWA bridge (native false) or hasKey rejecting notNative; checked before off', async () => {
    const pwa = fakeBridge([], { native: false });
    const x = deps();
    x.setSettings(undefined);
    expect(await claudeBrain(pwa.bridge, x.d).status()).toMatchObject({ reasonId: 'notNative' });
    expect(pwa.bridge.hasKey).not.toHaveBeenCalled();
    const rej = fakeBridge([], {
      native: true,
      hasKey: () =>
        Promise.reject(Object.assign(new Error('GymClaude: notNative'), { code: 'notNative' })),
    });
    expect(await claudeBrain(rej.bridge, deps().d).status()).toMatchObject({
      reasonId: 'notNative',
    });
  });

  it('noKey; a hasKey failure is a failed check (rejects, no reason stored)', async () => {
    const none = fakeBridge([], { hasKey: () => Promise.resolve({ hasKey: false }) });
    expect(await claudeBrain(none.bridge, deps().d).status()).toMatchObject({ reasonId: 'noKey' });
    const junk = fakeBridge([], { hasKey: () => Promise.resolve('junk' as never) });
    await expect(claudeBrain(junk.bridge, deps().d).status()).rejects.toThrow();
    const broken = fakeBridge([], { hasKey: () => Promise.reject(new Error('boom')) });
    await expect(claudeBrain(broken.bridge, deps().d).status()).rejects.toThrow();
  });

  it('offline (no request) and capReached', async () => {
    const { bridge } = fakeBridge();
    const x = deps();
    x.setOnline(false);
    expect(await claudeBrain(bridge, x.d).status()).toMatchObject({ reasonId: 'offline' });
    const full = deps(
      {},
      memoryClaudeUsageStore({
        days: {
          '2026-11-20': {
            requests: 30,
            inputTokens: 0,
            outputTokens: 0,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
        },
      }),
    );
    expect(await claudeBrain(bridge, full.d).status()).toMatchObject({ reasonId: 'capReached' });
    expect(bridge.send).not.toHaveBeenCalled();
  });

  it('every reason has a short status line that passes the copy check', async () => {
    const { bridge } = fakeBridge([], { hasKey: () => Promise.resolve({ hasKey: false }) });
    const s = await claudeBrain(bridge, deps().d).status();
    expect(s.available).toBe(false);
    if (!s.available) expect(checkCopy(s.reason).ok).toBe(true);
  });
});

describe('claudeOfferState', () => {
  it('maps the status to the explain card state', () => {
    expect(claudeOfferState({ available: true })).toBe('available');
    const off = (
      reasonId: Parameters<typeof claudeOfferState>[0] extends infer S
        ? S extends { reasonId: infer R }
          ? R
          : never
        : never,
    ) => claudeOfferState({ available: false, reason: 'x', reasonId });
    expect(off('off')).toBe('notSetUp');
    expect(off('noKey')).toBe('notSetUp');
    expect(off('notNative')).toBe('notNative');
    expect(off('offline')).toBe('unavailable');
    expect(off('capReached')).toBe('unavailable');
  });
});

// ---------- ask ----------

describe('ask()', () => {
  it('a 200 text reply → a Claude reply, usage recorded with requests 1', async () => {
    const { bridge, sent } = fakeBridge();
    const x = deps();
    const r = await claudeBrain(bridge, x.d).ask(OPEN, ctx());
    expect(r.source).toBe('claude');
    expect(r.reply).toBe('Small wins add up. Keep the streak.');
    expect(r).not.toHaveProperty('usedHealth');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.timeoutMs).toBe(CLAUDE_SEND_TIMEOUT_MS);
    expect(today(await x.usage.load())).toEqual({
      requests: 1,
      inputTokens: 2100,
      outputTokens: 90,
      cacheReadTokens: 1800,
      cacheWriteTokens: 0,
    });
  });

  it('the body: the chosen model, Claude instructions, refusalFallback flag = fallbacks in body', async () => {
    for (const model of ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'] as const) {
      const { bridge, sent } = fakeBridge();
      const x = deps();
      x.setSettings({ ...ON, model });
      await claudeBrain(bridge, x.d).ask(OPEN, ctx());
      const req = sent[0] as SendReq;
      const body = JSON.parse(req.body) as Record<string, unknown>;
      expect(body.model).toBe(model);
      expect(req.refusalFallback).toBe('fallbacks' in body);
      expect(req.refusalFallback).toBe(model !== 'claude-haiku-5-5');
      expect(body.tool_choice).toEqual({ type: 'auto' });
      const messages = body.messages as { role: string; content: string }[];
      expect(messages.at(-1)).toEqual({ role: 'user', content: OPEN });
    }
  });

  it('the coach voice reaches the instructions', async () => {
    const calm = fakeBridge();
    const drill = fakeBridge();
    await claudeBrain(calm.bridge, deps().d).ask(OPEN, ctx());
    await claudeBrain(drill.bridge, deps({ extras: () => ({ voice: 'drill' }) }).d).ask(
      OPEN,
      ctx(),
    );
    const sys = (r: SendReq) =>
      (JSON.parse(r.body) as { system: { text: string }[] }).system[0]?.text;
    expect(sys(calm.sent[0] as SendReq)).not.toBe(sys(drill.sent[0] as SendReq));
  });

  it('a tool call → a Proposal (never applied)', async () => {
    const { bridge } = fakeBridge([
      { status: 200, body: message([text("Let's make today lighter."), tool('lighterToday', {})]) },
    ]);
    const r = await claudeBrain(bridge, deps().d).ask(OPEN, ctx());
    expect(r.proposal?.action).toBe('lighter');
    expect(r.source).toBe('claude');
    expect(r).not.toHaveProperty('state');
  });

  it('two calls → the first as the proposal, the second as a chip', async () => {
    const { bridge } = fakeBridge([
      {
        status: 200,
        body: message([
          text('Two ideas.'),
          tool('lighterToday', {}),
          tool('avoidBodyArea', { area: 'chest' }),
        ]),
      },
    ]);
    const r = await claudeBrain(bridge, deps().d).ask(OPEN, ctx());
    expect(r.proposal?.action).toBe('lighter');
    expect(r.chips).toEqual([{ id: 'chest', label: 'Go easy on chest' }]);
  });

  it('an invalid call → COULDNT_DO + TRY_THESE + chips', async () => {
    const { bridge } = fakeBridge([
      {
        status: 200,
        body: message([text('On it.'), tool('postponeSession', { to: 'next push day' })]),
      },
    ]);
    const r = await claudeBrain(bridge, deps().d).ask(OPEN, ctx());
    expect(r.reply).toBe(`${COULDNT_DO} ${TRY_THESE}`);
    expect(r.chips.length).toBeGreaterThan(0);
  });

  it('a facts question with saved data and a rule-read change → no send, nothing counted', async () => {
    const { bridge, sent } = fakeBridge();
    const x = deps();
    const f = await claudeBrain(bridge, x.d).ask(FACTS_Q, ctx());
    expect(f.reply).toBe('You have 950 kcal left today (1450 of 2400 kcal).');
    expect(f.source).toBe('rules');
    const c = await claudeBrain(bridge, x.d).ask(CHANGE, ctx());
    expect(c.source).toBe('rules');
    expect(c.proposal?.action).toBe('lighter');
    expect(sent).toHaveLength(0);
    expect(await x.usage.load()).toEqual({ days: {} });
  });

  it('prefer: claude → the facts question and the change request are sent', async () => {
    const { bridge, sent } = fakeBridge();
    const x = deps();
    const brain = claudeBrain(bridge, x.d);
    expect((await brain.ask(FACTS_Q, ctx(), { prefer: 'claude' })).source).toBe('claude');
    expect((await brain.ask(CHANGE, ctx(), { prefer: 'claude' })).source).toBe('claude');
    expect(sent).toHaveLength(2);
    expect(today(await x.usage.load())?.requests).toBe(2);
  });

  it('a red flag never reaches Claude, even with prefer', async () => {
    const { bridge, sent } = fakeBridge();
    const r = await claudeBrain(bridge, deps().d).ask('I have chest pain and feel dizzy', ctx(), {
      prefer: 'claude',
    });
    expect(r.reply).toBe(RED_FLAG_LINE);
    expect(r.safety).toBe('redFlag');
    expect(sent).toHaveLength(0);
  });

  it('each HTTP error → BrainError(code), still counted (with any usage it carried)', async () => {
    const cases: [Reply, string][] = [
      [
        {
          status: 401,
          body: '{"type":"error","error":{"type":"authentication_error","message":"x"}}',
        },
        'auth',
      ],
      [{ status: 403, body: '' }, 'auth'],
      [{ status: 429, body: '' }, 'rateLimited'],
      [{ status: 500, body: '' }, 'busy'],
      [{ status: 529, body: '' }, 'busy'],
      [{ status: 400, body: '' }, 'other'],
      [{ status: 200, body: 'not json' }, 'other'],
      [{ status: 200, body: message([], { stop_reason: 'refusal' }) }, 'guardrail'],
      [{ status: 200, body: message([text('x')], { stop_reason: 'pause_turn' }) }, 'other'],
    ];
    for (const [reply, code] of cases) {
      const { bridge } = fakeBridge([reply]);
      const x = deps();
      expect(await codeOf(claudeBrain(bridge, x.d).ask(OPEN, ctx())), code).toBe(code);
      expect(today(await x.usage.load())?.requests, code).toBe(1);
    }
    // The refusal was billed: its tokens are recorded too.
    const { bridge } = fakeBridge([{ status: 200, body: message([], { stop_reason: 'refusal' }) }]);
    const x = deps();
    await codeOf(claudeBrain(bridge, x.d).ask(OPEN, ctx()));
    expect(today(await x.usage.load())?.inputTokens).toBe(2100);
  });

  it('send rejections: timeout counted; offline and key/native errors never left the phone', async () => {
    const cases: [unknown, string, number | undefined][] = [
      [{ code: 'timeout' }, 'timeout', 1],
      [new Error('weird'), 'other', 1],
      [{ code: 'busy' }, 'busy', 1],
      [{ code: 'offline' }, 'offline', undefined],
      [Object.assign(new Error('GymClaude: noKey'), { code: 'noKey' }), 'auth', undefined],
      [
        Object.assign(new Error('GymClaude: invalidKey'), { code: 'invalidKey' }),
        'auth',
        undefined,
      ],
      [Object.assign(new Error('GymClaude: notNative'), { code: 'notNative' }), 'other', undefined],
    ];
    for (const [err, code, counted] of cases) {
      const { bridge } = fakeBridge([{ reject: err }]);
      const x = deps();
      expect(await codeOf(claudeBrain(bridge, x.d).ask(OPEN, ctx())), code).toBe(code);
      expect(today(await x.usage.load())?.requests, code).toBe(counted);
    }
  });

  it('a junk bridge answer → other, counted', async () => {
    const { bridge } = fakeBridge([{ status: 'x' as never, body: 3 as never }]);
    const x = deps();
    expect(await codeOf(claudeBrain(bridge, x.d).ask(OPEN, ctx()))).toBe('other');
    expect(today(await x.usage.load())?.requests).toBe(1);
  });

  it('ask re-checks: off, offline or the limit reached → no send', async () => {
    const { bridge, sent } = fakeBridge();
    const off = deps();
    off.setSettings({ ...ON, on: false });
    expect(await codeOf(claudeBrain(bridge, off.d).ask(OPEN, ctx()))).toBe('other');
    const offline = deps();
    offline.setOnline(false);
    expect(await codeOf(claudeBrain(bridge, offline.d).ask(OPEN, ctx()))).toBe('offline');
    expect(sent).toHaveLength(0);
  });

  it('the daily limit: reached after N sent questions, routed answers never count', async () => {
    const { bridge, sent } = fakeBridge();
    const x = deps();
    x.setSettings({ ...ON, dailyCap: 10 });
    const brain = claudeBrain(bridge, x.d);
    for (let i = 0; i < 9; i++) await brain.ask(OPEN, ctx());
    await brain.ask(FACTS_Q, ctx());
    expect(await brain.status()).toEqual({ available: true });
    await brain.ask(OPEN, ctx());
    expect(await brain.status()).toMatchObject({ available: false, reasonId: 'capReached' });
    expect(await codeOf(brain.ask(OPEN, ctx()))).toBe('other');
    expect(sent).toHaveLength(10);
  });

  it('a usedHealth turn never reaches the body and the reply never carries usedHealth', async () => {
    const { bridge, sent } = fakeBridge();
    const turns: ChatMessage[] = [
      { createdAt: 1, role: 'user', text: 'How did I sleep?', source: 'rules', phase: 'today' },
      {
        createdAt: 2,
        role: 'coach',
        text: 'ZZ-HEALTH-TURN sleep was shorter',
        source: 'apple',
        phase: 'today',
        usedHealth: true,
      },
    ];
    const r = await claudeBrain(bridge, deps().d).ask(OPEN, ctx(turns));
    expect(sent[0]?.body).not.toContain('ZZ-HEALTH-TURN');
    expect(r).not.toHaveProperty('usedHealth');
  });
});

describe('askClaude (eval / trace)', () => {
  it('the trace has ids, numbers, tokens and cost, never text or a request id', async () => {
    const { bridge } = fakeBridge([
      {
        status: 200,
        body: message([text('ZZ-REPLY-TEXT.'), tool('lighterToday', {})]),
        requestId: 'req_ZZID',
      },
    ]);
    const x = deps();
    const out = await askClaude(bridge, 'ZZ-QUESTION-TEXT about the plan', ctx(), {
      ...x.d,
      model: 'claude-sonnet-5-5',
    });
    expect(out.trace).toMatchObject({
      route: 'model',
      action: 'lighterToday',
      model: 'claude-sonnet-5-5',
      usage: { requests: 1, inputTokens: 2100, outputTokens: 90, cacheReadTokens: 1800 },
    });
    expect(out.trace.costUsd).toBe(
      costEstimate(
        {
          requests: 1,
          inputTokens: 2100,
          outputTokens: 90,
          cacheReadTokens: 1800,
          cacheWriteTokens: 0,
        },
        'claude-sonnet-5-5',
      ),
    );
    expect(out.call).toEqual({ name: 'lighterToday', args: {} });
    const json = JSON.stringify(out.trace);
    for (const bad of ['ZZ-REPLY', 'ZZ-QUESTION', 'ZZID', 'req_']) expect(json).not.toContain(bad);
  });

  it('priced by the model that answered (a server-side fallback); unknown → the most expensive', async () => {
    const opus = fakeBridge([
      { status: 200, body: message([text('Hi.')], { model: 'claude-opus-5-5' }) },
    ]);
    const a = await askClaude(opus.bridge, OPEN, ctx(), {
      ...deps().d,
      model: 'claude-sonnet-5-5',
    });
    expect(a.trace.model).toBe('claude-opus-5-5');
    const odd = fakeBridge([
      { status: 200, body: message([text('Hi.')], { model: 'claude-future-9' }) },
    ]);
    const b = await askClaude(odd.bridge, OPEN, ctx(), { ...deps().d, model: 'claude-haiku-5-5' });
    expect(b.trace.model).toBe('claude-opus-5-5');
  });

  it('does not check the switch or the limit (the eval confirm covers the run), still records', async () => {
    const { bridge, sent } = fakeBridge();
    const x = deps();
    x.setSettings(undefined);
    const full = memoryClaudeUsageStore({
      days: {
        '2026-11-20': {
          requests: 99,
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      },
    });
    await askClaude(bridge, OPEN, ctx(), { ...x.d, usage: full, model: 'claude-haiku-5-5' });
    expect(sent).toHaveLength(1);
    expect(today(await full.load())?.requests).toBe(100);
  });

  it('an error carries its usage for the eval totals', async () => {
    const { bridge } = fakeBridge([{ status: 200, body: message([], { stop_reason: 'refusal' }) }]);
    try {
      await askClaude(bridge, OPEN, ctx(), { ...deps().d, model: 'claude-sonnet-5-5' });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ClaudeAskError);
      expect((e as ClaudeAskError).code).toBe('guardrail');
      expect((e as ClaudeAskError).usage?.inputTokens).toBe(2100);
      expect(String((e as Error).message)).not.toMatch(/sk-ant|refusal text/);
    }
  });
});

// ---------- end to end: the body never contains ----------

describe('never contains (a fully seeded made-up profile)', () => {
  it('Health, card reasons, body data, check-ins, notes, own words, hr/head, a key: none in the body', async () => {
    const sets = (base.coach.sets ?? []).map(
      (s) =>
        ({
          ...s,
          hr: { avgBpm: 147, maxBpm: 173, samples: 31 },
          head: { stillPct: 87, hints: 2, counted: 12 },
          note: 'ZZ-SET-NOTE',
        }) as SetLog,
    );
    const seededCoach = {
      ...base.coach,
      sets,
      sessions: base.coach.sessions.map((s) => ({ ...s, note: 'ZZ-SESSION-NOTE' })),
      settings: { claudeApiKey: FAKE_KEY },
      apiKey: FAKE_KEY,
      healthToday: { restingHr: 57.3, sleepMin: 401.7 },
      readinessCard: { reasons: ['Resting heart rate is about 9 bpm higher than usual.'] },
      healthDays: [{ date: '2026-11-20', bodyFatPct: 17.37, leanMassKg: 61.83, hrvMs: 61.9 }],
      measurements: [{ date: '2026-11-20', site: 'waist', cm: 81.77 }],
      weighIns: [{ date: '2026-11-20', kg: 73.41 }],
      progressPhotos: [{ id: 'ZZ-PHOTO', blob: 'ZZ-BLOB' }],
      checkIns: [{ weekStart: '2026-11-16', energy: 4, sleep: 3, soreness: 2 }],
      dayFeel: { date: '2026-11-20', energy: 'low', note: 'ZZ-FEEL' },
      devlog: [{ kind: 'ZZ-DEVLOG' }],
    } as unknown as BrainContext['coach'];
    const turns: ChatMessage[] = [
      { createdAt: 1, role: 'user', text: 'Hello coach', source: 'rules', phase: 'today' },
      {
        createdAt: 2,
        role: 'coach',
        text: 'Sleep was about 1 h 47 min shorter, so lighter today?',
        source: 'apple',
        phase: 'today',
        usedHealth: true,
      },
      {
        createdAt: 3,
        role: 'coach',
        text: 'Check-in saved.',
        source: 'rules',
        phase: 'today',
        card: { kind: 'checkIn', weekStart: '2026-11-16', status: 'done' },
      },
    ];
    const { bridge, sent } = fakeBridge();
    const x = deps({
      extras: () => ({
        goalText: 'ZZ-OWN-WORDS lean for the beach',
        appleCardReasons: true,
        lighterCard: {
          signals: ['sleepShort', 'restingHrHigh'],
          reasons: ['You said your shoulders are sore.'],
        },
      }),
    });
    await claudeBrain(bridge, x.d).ask(OPEN, { coach: seededCoach, turns });
    expect(sent).toHaveLength(1);
    const json = sent[0]?.body ?? '';
    for (const bad of [
      'sk-ant',
      'ZZKEY',
      'ZZ-',
      '57.3',
      '401.7',
      '17.37',
      '61.83',
      '61.9',
      '81.77',
      '73.41',
      '147',
      '173',
      'bpm',
      'Sleep was',
      'heart rate',
      'shoulders are sore',
      'Check-in saved.',
      'waist',
      'for the beach',
      'AirPods',
    ])
      expect(json, bad).not.toContain(bad);
    // What the plugin gets is the body, the timeout and the flag; never a URL, header or key.
    expect(Object.keys(sent[0] ?? {}).sort()).toEqual(['body', 'refusalFallback', 'timeoutMs']);
  });
});

describe('no network code', () => {
  it('claude.ts and claudeUsageStore.ts mention no fetch, XHR, WebSocket, sendBeacon or a URL', () => {
    for (const f of ['./claude.ts', './claudeUsageStore.ts']) {
      const src = readFileSync(new URL(f, import.meta.url), 'utf8');
      expect(src, f).not.toMatch(
        /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|https?:\/\/|@capacitor/,
      );
    }
  });
});

describe('onLog (dev log: ids and numbers only)', () => {
  it('logs a reply with tokens and status, an error with its code and whether it was sent', async () => {
    const logs: unknown[] = [];
    const onLog = (l: unknown) => logs.push(l);
    const ok = fakeBridge([
      { status: 200, body: message([text('ZZ-REPLY.')]), requestId: 'req_ZZ' },
    ]);
    await claudeBrain(ok.bridge, deps({ onLog }).d).ask(OPEN, ctx());
    const offline = fakeBridge([{ reject: { code: 'offline' } }]);
    await codeOf(claudeBrain(offline.bridge, deps({ onLog }).d).ask(OPEN, ctx()));
    const busy = fakeBridge([{ status: 529, body: '' }]);
    await codeOf(claudeBrain(busy.bridge, deps({ onLog }).d).ask(OPEN, ctx()));
    // A routed answer logs nothing (nothing was sent).
    await claudeBrain(ok.bridge, deps({ onLog }).d).ask(FACTS_Q, ctx());
    expect(logs).toHaveLength(3);
    expect(logs[0]).toMatchObject({
      ok: true,
      trace: { httpStatus: 200, model: 'claude-sonnet-5-5' },
    });
    expect(logs[1]).toMatchObject({ ok: false, code: 'offline', sent: false });
    expect(logs[1]).not.toHaveProperty('usage');
    expect(logs[2]).toMatchObject({ ok: false, code: 'busy', sent: true, httpStatus: 529 });
    const json = JSON.stringify(logs);
    for (const bad of ['ZZ-REPLY', 'req_', 'motivated', 'sk-ant']) expect(json).not.toContain(bad);
  });
});
