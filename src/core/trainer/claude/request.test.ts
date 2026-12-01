/**
 * M12 slice 3 task 4: the Claude request body. Made-up data only (the repo is public); the only
 * key-like strings are `sk-ant-test-…` fakes.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import programJson from '../../../data/program.json';
import { trainerCatalog } from '../../testkit/trainerCatalog';
import type { ChatMessage, Goal, Program, SetLog, TrainerState } from '../../types';
import type { StallSession } from '../actions/stall';
import type { CoachContext } from '../coach';
import { seedPlan } from '../plan';
import { TRAINER_TOOLS, toolContractJson } from '../tools';
import type { BrainInput } from '../brain/context';
import { brainInstructions } from '../brain/instructions';
import { CLAUDE_SENDS } from './sends';
import {
  buildClaudeRequest,
  CLAUDE_CONTEXT_BUDGET_CHARS,
  CLAUDE_LOOKUPS_MAX_CHARS,
  CLAUDE_MESSAGE_MAX_CHARS,
  CLAUDE_TURN_MAX_CHARS,
  type ClaudeRequestOpts,
} from './request';

const program = programJson as Program;
const CATALOG = trainerCatalog();
const TODAY = '2026-11-11'; // Wednesday
const at = (m: number, d: number, h = 18) => new Date(2026, m - 1, d, h, 0).getTime();
const FAKE_KEY = 'sk-ant-test-0000000000000000ZZKEY';

function state(): TrainerState {
  const s = seedPlan(program);
  return {
    ...s,
    version: 3,
    schedule: { ...s.schedule, restWeekdays: [0] },
    easyOn: ['shoulders'],
  };
}

/** Four weeks, six sessions a week, every planned exercise, 4 working sets + a warm-up each. */
function heavyHistory(extra: Partial<SetLog> = {}): { sessions: StallSession[]; sets: SetLog[] } {
  const sessions: StallSession[] = [];
  const sets: SetLog[] = [];
  let n = 0;
  for (let back = 28; back >= 1; back--) {
    const d = new Date(2026, 10, 11 - back, 18);
    if (d.getDay() === 0) continue;
    const day = program.days[n % program.days.length];
    if (!day) continue;
    const sessionId = `h${n++}`;
    sessions.push({
      sessionId,
      dayId: day.id,
      startedAt: d.getTime(),
      endedAt: d.getTime() + 3.6e6,
    });
    for (const p of day.exercises)
      for (let k = 0; k < 5; k++)
        sets.push({
          sessionId,
          exerciseId: p.exerciseId,
          setIndex: k,
          reps: 8 + (k % 3),
          weightKg: k === 0 ? 5 : 12.5 + (n % 4) * 2.5,
          restTakenSec: 90,
          startedAt: d.getTime() + k * 1e5,
          endedAt: d.getTime() + k * 1e5 + 3e4,
          ...(k === 0 ? { warmup: true as const } : {}),
          ...extra,
        });
  }
  return { sessions, sets };
}

function coach(over: Partial<CoachContext> = {}, extra: Partial<SetLog> = {}): CoachContext {
  const h = heavyHistory(extra);
  return {
    phase: 'today',
    state: state(),
    sessions: h.sessions,
    sets: h.sets,
    today: TODAY,
    unit: 'kg',
    lastWeightKg: { Dumbbell_Bench_Press: 22.5 },
    logged: [],
    catalog: CATALOG,
    m7Available: true,
    fuel: {
      totals: { kcal: 1234, proteinG: 87, carbsG: 150, fatG: 40 },
      targets: {
        kcal: { value: 2500, estimate: true },
        proteinG: { value: 130, estimate: true },
        carbsG: { value: 300, estimate: true },
        fatG: { value: 70, estimate: true },
      },
      favorites: [],
      foods: [],
      recipes: [],
      thaiDishes: [],
    },
    ...over,
  };
}

const turn = (i: number, over: Partial<ChatMessage> = {}): ChatMessage => ({
  createdAt: at(11, 11, 8) + i,
  role: i % 2 === 0 ? 'user' : 'coach',
  text: `${i % 2 === 0 ? 'Question' : 'Answer'} number ${i} about the plan.`,
  source: i % 2 === 0 ? 'chip' : 'rules',
  phase: 'today',
  ...over,
});

const LIFT_GOAL: Goal = {
  id: 'g1',
  text: 'Dumbbell bench 30 kg for 5',
  target: { kind: 'lift', ref: 'Dumbbell_Bench_Press', value: 30, reps: 5 },
  due: '2027-02-01',
  createdAt: at(10, 20),
};

function input(over: Partial<BrainInput> = {}): BrainInput {
  return {
    coach: coach(),
    turns: Array.from({ length: 12 }, (_, i) => turn(i)),
    goalKind: 'strength',
    goals: [LIFT_GOAL],
    ...over,
  };
}

const MESSAGE = 'What should I focus on this week?';
const opts = (over: Partial<ClaudeRequestOpts> = {}): ClaudeRequestOpts => ({
  model: 'claude-sonnet-5-5',
  refusalFallback: true,
  instructions: brainInstructions({ phase: 'today', voice: 'calm', brain: 'claude' }),
  message: MESSAGE,
  ...over,
});

const build = (i: BrainInput = input(), o: ClaudeRequestOpts = opts()) => buildClaudeRequest(i, o);

describe('body shape', () => {
  const ALLOWED = [
    'model',
    'max_tokens',
    'system',
    'tools',
    'tool_choice',
    'output_config',
    'messages',
  ];

  it('top-level keys are exactly the allow-list, with fallbacks on Sonnet/Opus when asked', () => {
    expect(Object.keys(build().body)).toEqual([...ALLOWED, 'fallbacks']);
    expect(build().body.fallbacks).toBe('default');
    expect(Object.keys(build(input(), opts({ model: 'claude-opus-5-5' })).body)).toEqual([
      ...ALLOWED,
      'fallbacks',
    ]);
    expect(Object.keys(build(input(), opts({ refusalFallback: false })).body)).toEqual(ALLOWED);
  });

  it('never fallbacks on Haiku, even when asked (it has no server-side fallback)', () => {
    const b = build(input(), opts({ model: 'claude-haiku-5-5', refusalFallback: true })).body;
    expect(Object.keys(b)).toEqual(ALLOWED);
    expect(b.model).toBe('claude-haiku-5-5');
  });

  it('model, max_tokens 2048 by default, tool_choice auto, effort low', () => {
    const b = build().body;
    expect(b.model).toBe('claude-sonnet-5-5');
    expect(b.max_tokens).toBe(2048);
    expect(b.tool_choice).toEqual({ type: 'auto' });
    expect(b.output_config).toEqual({ effort: 'low' });
    expect(build(input(), opts({ maxTokens: 1000 })).body.max_tokens).toBe(1000);
  });

  it('none of the banned fields anywhere in the JSON', () => {
    for (const o of [
      opts(),
      opts({ model: 'claude-haiku-5-5' }),
      opts({ refusalFallback: false }),
    ]) {
      const json = JSON.stringify(build(input(), o).body);
      for (const banned of ['"temperature"', '"top_p"', '"top_k"', '"thinking"', '"strict"'])
        expect(json, banned).not.toContain(banned);
      expect(json).not.toMatch(/"tool_choice":\{"type":"(any|tool|none)"/);
    }
  });

  it('system: the instructions block (one cache breakpoint), then the context block', () => {
    const b = build().body;
    expect(b.system).toHaveLength(2);
    expect(b.system[0]).toEqual({
      type: 'text',
      text: opts().instructions,
      cache_control: { type: 'ephemeral' },
    });
    expect(Object.keys(b.system[1])).toEqual(['type', 'text']);
    expect(b.system[1].type).toBe('text');
    expect(JSON.stringify(b).match(/cache_control/g)).toHaveLength(1);
  });

  it('deterministic: the same input gives a byte-identical body (so caching holds)', () => {
    expect(JSON.stringify(build().body)).toBe(JSON.stringify(build().body));
    // The cached prefix (tools + instructions) does not depend on the day's data.
    const a = build().body;
    const other = build(input({ coach: coach({ today: '2026-11-12' }) }), opts()).body;
    expect(JSON.stringify(other.tools)).toBe(JSON.stringify(a.tools));
    expect(other.system[0]).toEqual(a.system[0]);
    expect(other.system[1].text).not.toBe(a.system[1].text);
  });
});

describe('tools', () => {
  it('the propose tools 1:1 in contract order, as {name, description, input_schema}', () => {
    const propose = TRAINER_TOOLS.filter((t) => !t.readOnly);
    const { tools } = build().body;
    expect(tools.map((t) => t.name)).toEqual(propose.map((t) => t.name));
    for (const [i, t] of tools.entries()) {
      const src = propose[i];
      expect(Object.keys(t)).toEqual(['name', 'description', 'input_schema']);
      expect(t.description).toBe(src?.description);
      expect(t.input_schema).toEqual(src?.parameters);
    }
    for (const read of ['weekSummary', 'progressSummary', 'exerciseInfo', 'foodIdeas'])
      expect(tools.map((t) => t.name)).not.toContain(read);
  });

  it('tools.contract.json stays byte-identical', () => {
    build();
    const file = readFileSync(new URL('../tools.contract.json', import.meta.url), 'utf8');
    expect(toolContractJson()).toBe(file);
  });
});

describe('messages', () => {
  const roles = (b = build().body) => b.messages.map((m) => m.role);

  it('first and last are user, roles alternate, the new message is last', () => {
    for (const turns of [
      [],
      [turn(1)],
      [turn(1), turn(3)],
      Array.from({ length: 12 }, (_, i) => turn(i)),
      [turn(0), turn(2), turn(1)],
    ]) {
      const b = build(input({ turns })).body;
      const r = roles(b);
      expect(r[0]).toBe('user');
      expect(r.at(-1)).toBe('user');
      for (let i = 1; i < r.length; i++) expect(r[i]).not.toBe(r[i - 1]);
      expect(b.messages.at(-1)?.content.endsWith(MESSAGE)).toBe(true);
    }
  });

  it('only the new message when there is no history', () => {
    expect(build(input({ turns: [] })).body.messages).toEqual([{ role: 'user', content: MESSAGE }]);
  });

  it('at most the last 8 turns; coach → assistant; leading assistant turns dropped', () => {
    const b = build().body;
    // Turns 4..11 (8): 4 is a user turn, 11 a coach turn, then the new message.
    expect(b.messages.map((m) => m.content)).toEqual([
      ...[4, 5, 6, 7, 8, 9, 10, 11].map((i) => turn(i).text),
      MESSAGE,
    ]);
    expect(roles(b)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
      'user',
      'assistant',
      'user',
      'assistant',
      'user',
    ]);
    const leading = build(input({ turns: [turn(1), turn(2), turn(3)] })).body;
    expect(leading.messages.map((m) => m.content)).toEqual([turn(2).text, turn(3).text, MESSAGE]);
  });

  it('drops the echo of the new message (the chat saved it first)', () => {
    const turns = [turn(0), turn(1), turn(2, { text: `  ${MESSAGE} ` })];
    const b = build(input({ turns })).body;
    expect(b.messages.map((m) => m.content)).toEqual([turn(0).text, turn(1).text, MESSAGE]);
  });

  it('same-role neighbours are joined (two user turns, or a user turn before the new message)', () => {
    const turns = [turn(0), turn(2), turn(1), turn(4)];
    const b = build(input({ turns })).body;
    expect(b.messages).toEqual([
      { role: 'user', content: `${turn(0).text}\n\n${turn(2).text}` },
      { role: 'assistant', content: turn(1).text },
      { role: 'user', content: `${turn(4).text}\n\n${MESSAGE}` },
    ]);
  });

  it('each turn ≤ 600 chars, the new message ≤ 1,000', () => {
    const long = 'Plan '.repeat(400);
    const b = build(
      input({ turns: [turn(0, { text: long }), turn(1, { text: long })] }),
      opts({
        message: `Why ${'really '.repeat(400)}?`,
      }),
    ).body;
    expect(CLAUDE_TURN_MAX_CHARS).toBe(600);
    expect(CLAUDE_MESSAGE_MAX_CHARS).toBe(1000);
    expect(b.messages[0]?.content.length).toBeLessThanOrEqual(600);
    expect(b.messages[1]?.content.length).toBeLessThanOrEqual(600);
    expect(b.messages[2]?.content.length).toBeLessThanOrEqual(1000);
  });

  it('drops usedHealth, check-in and card-only turns; cuts check-in recap sentences', () => {
    const turns = [
      turn(0),
      turn(1, { text: 'Sleep was shorter than usual, so lighter today?', usedHealth: true }),
      turn(3, {
        text: 'Check-in saved.',
        card: { kind: 'checkIn', weekStart: '2026-11-08', status: 'done' },
      }),
      turn(5, {
        text: '   ',
        card: { kind: 'recap', period: 'week', from: '2026-11-02', to: '2026-11-08' },
      }),
      turn(7, {
        text: 'Last week: 5 of 6 sessions. You rated energy 4, sleep 3, soreness 2. Nice work.',
      }),
    ];
    const b = build(input({ turns })).body;
    expect(b.messages).toEqual([
      { role: 'user', content: turn(0).text },
      { role: 'assistant', content: 'Last week: 5 of 6 sessions. Nice work.' },
      { role: 'user', content: MESSAGE },
    ]);
  });

  it('rejects an empty message', () => {
    expect(() => build(input(), opts({ message: '   ' }))).toThrow(RangeError);
  });
});

describe('context block', () => {
  it('has no chat turns (they travel as messages) and fits the Claude budget', () => {
    const { body } = build();
    const ctx = body.system[1].text;
    expect(ctx).not.toContain('Chat so far:');
    expect(ctx).not.toMatch(/Question number|Answer number/);
    expect(CLAUDE_CONTEXT_BUDGET_CHARS).toBe(8000);
    const [context, lookups = ''] = ctx.split('\nLook-ups:\n');
    expect(context?.length).toBeLessThanOrEqual(CLAUDE_CONTEXT_BUDGET_CHARS);
    expect(lookups.length).toBeLessThanOrEqual(CLAUDE_LOOKUPS_MAX_CHARS);
  });

  it('the heavy history keeps the essentials and the read results inline', () => {
    const ctx = build().body.system[1].text;
    expect(ctx).toContain('Today 2026-11-11');
    expect(ctx).toMatch(/Today's plan: /);
    expect(ctx).toMatch(/Top sets \(4 weeks, oldest first\)/);
    expect(ctx).toMatch(/Fuel today: 1234 of 2500 kcal/);
    expect(ctx).toContain('Goal: get stronger.');
    expect(ctx).toContain('Dumbbell bench 30 kg for 5');
    expect(ctx).toMatch(/^weekSummary: /m);
    expect(ctx).toMatch(/^progressSummary: /m);
    expect(ctx).toMatch(/^foodIdeas: /m);
    expect(ctx).toMatch(/^exerciseInfo:[A-Za-z_]+: /m);
  });

  it('every emitted section maps to one CLAUDE_SENDS id, and covers the text', () => {
    const ids = CLAUDE_SENDS.map((s) => s.id);
    const r = build();
    expect(r.sends.length).toBeGreaterThan(0);
    for (const id of r.sends) expect(ids).toContain(id);
    expect(new Set(r.sends)).toEqual(
      new Set(['messages', 'plan', 'planChanges', 'topSets', 'scores', 'food', 'goals', 'lookups']),
    );
    // No history and nothing to look up beyond the summaries still says what goes.
    expect(build(input({ turns: [] })).sends).toContain('messages');
  });
});

describe('never contains', () => {
  it('Health, card reasons, body data, photos, check-ins, notes, own-words goal, dev log, hr/head, a key', () => {
    const base = input();
    const withHr = coach(
      {},
      {
        hr: { avgBpm: 147, maxBpm: 173, samples: 31 },
        head: { stillPct: 87, hints: 2, counted: 12 },
      },
    );
    const seeded = {
      ...base,
      coach: {
        ...withHr,
        sessions: withHr.sessions.map((s) => ({ ...s, note: 'ZZ-SESSION-NOTE' })),
        sets: (withHr.sets ?? []).map((s) => ({ ...s, note: 'ZZ-SET-NOTE' })),
        settings: { claudeApiKey: FAKE_KEY },
        apiKey: FAKE_KEY,
        healthToday: { restingHr: 57.3 },
        readinessCard: { reasons: ['Resting heart rate is about 9 bpm higher than usual.'] },
      },
      turns: [
        turn(0),
        turn(1, {
          text: 'Sleep was about 1 h 47 min shorter, so lighter today?',
          usedHealth: true,
        }),
        turn(2, { text: 'Thanks.', note: 'ZZ-MESSAGE-NOTE' }),
        turn(3, {
          text: 'Check-in saved.',
          card: { kind: 'checkIn', weekStart: '2026-11-08', status: 'done' },
        }),
        turn(5, { text: 'Recap. You rated energy 4, sleep 3, soreness 2.' }),
      ],
      lighterCard: {
        signals: ['sleepShort', 'restingHrHigh', 'feltLow', 'sore'],
        reasons: ['You said your shoulders are sore.'],
      },
      goalText: 'ZZ-OWN-WORDS lean for the beach',
      goals: [
        LIFT_GOAL,
        {
          id: 'g2',
          text: 'Reach 69.37 kg',
          target: { kind: 'weight', value: 69.37 },
          due: '2027-02-01',
          createdAt: 1,
        },
        {
          id: 'g3',
          text: 'Waist down to 77.13 cm',
          target: { kind: 'measurement', ref: 'waist', value: 77.13 },
          due: '2027-02-01',
          createdAt: 1,
        },
      ],
      healthDays: [
        {
          date: TODAY,
          sleepMin: 401.7,
          restingHr: 57.3,
          hrvMs: 61.9,
          bodyFatPct: 17.37,
          leanMassKg: 61.83,
        },
      ],
      measurements: [{ date: TODAY, site: 'waist', cm: 81.77 }],
      weighIns: [{ date: TODAY, kg: 73.41 }],
      progressPhotos: [{ id: 'ZZ-PHOTO', date: TODAY, createdAt: 1, blob: 'ZZ-BLOB' }],
      checkIns: [{ weekStart: '2026-11-08', energy: 4, sleep: 3, soreness: 2, at: 1 }],
      dayFeel: { date: TODAY, energy: 'low', sore: ['shoulders'], note: 'ZZ-FEEL' },
      notes: ['ZZ-FREE-NOTE'],
      devlog: [{ kind: 'ZZ-DEVLOG', text: 'ZZ-DEVLOG-TEXT' }],
      settings: { claudeApiKey: FAKE_KEY },
    } as unknown as BrainInput;
    const json = JSON.stringify(build(seeded).body);
    for (const bad of [
      'sk-ant',
      'ZZKEY',
      'ZZ-',
      '401.7',
      '57.3',
      '61.9',
      '17.37',
      '61.83',
      '81.77',
      '73.41',
      '69.37',
      '77.13',
      '147',
      '173',
      'bpm',
      'Sleep was',
      'heart rate',
      'Lighter today? card',
      'shoulders are sore',
      'lighter today?',
      'rated energy',
      'soreness 2',
      'Check-in saved.',
      'body fat',
      'lean mass',
      'waist',
      'for the beach',
      'AirPods',
    ])
      expect(json, bad).not.toContain(bad);
  });
});

describe('budget on a heavy made-up history', () => {
  it('the whole body stays well under 100K tokens (models.ts HEAVY_REQUEST_CHARS)', () => {
    const turns = Array.from({ length: 40 }, (_, i) =>
      turn(i, { text: 'Long turn. '.repeat(100) }),
    );
    const json = JSON.stringify(build(input({ turns }), opts({ message: 'x'.repeat(5000) })).body);
    // Instructions 3,000 + context 8,000 + look-ups 4,000 + 8 × 600 + 1,000 + tools + JSON overhead.
    expect(json.length).toBeLessThan(30_000);
  });
});
