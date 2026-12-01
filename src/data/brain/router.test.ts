import { afterEach, describe, expect, it, vi } from 'vitest';
import programJson from '../../data/program.json';
import { trainerCatalog } from '../../core/testkit/trainerCatalog';
import { handle, type CoachContext } from '../../core/trainer/coach';
import { RED_FLAG_LINE, checkCopy } from '../../core/trainer/replies';
import { seedPlan } from '../../core/trainer/plan';
import type {
  BrainContext,
  BrainErrorCode,
  BrainReply,
  BrainSource,
  BrainUnavailableReason,
  ChatMessage,
  ClaudeUnavailableReason,
  CoachBrain,
  Program,
} from '../../core/types';
import {
  BRAIN_ORDERS,
  DEFAULT_BRAIN_ORDER,
  MAX_TURNS,
  brainOrderFor,
  createRouter,
  turnsFor,
  type BrainOrder,
} from './router';
import { rulesBrain } from './rules';
import { appleBrain, type GymBrainBridge } from './apple';
import {
  BrainError,
  CLAUDE_STATUS,
  UNAVAILABLE_COPY,
  claudeNote,
  errorNote,
  memoryClaudeNoteStore,
  memoryNoteStore,
} from './notes';
import { claudeBrain } from './claude';
import { memoryClaudeUsageStore } from './claudeUsageStore';

// Made-up context: the repo's default program, no history, no personal numbers.
const coach: CoachContext = {
  phase: 'today',
  state: { ...seedPlan(programJson as Program), version: 1 },
  sessions: [],
  today: '2030-01-09',
  unit: 'kg',
  lastWeightKg: {},
  logged: [],
  catalog: trainerCatalog(),
  m7Available: false,
};

const turn = (i: number, over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: i,
  createdAt: 1000 + i,
  role: i % 2 ? 'coach' : 'user',
  text: `made-up turn ${i}`,
  source: 'rules',
  phase: 'today',
  ...over,
});

const ctx = (turns: ChatMessage[] = []): BrainContext => ({ coach, turns });

type Fake = CoachBrain & { asked: { text: string; ctx: BrainContext }[]; checked: number };

/** A fake model brain (apple / claude) with a scripted status and answer. */
function fake(
  id: BrainSource,
  opts: {
    available?: boolean;
    reason?: string;
    statusThrows?: boolean;
    statusHangs?: boolean;
    answer?: (text: string, ctx: BrainContext) => Promise<BrainReply>;
  } = {},
): Fake {
  const b: Fake = {
    id,
    asked: [],
    checked: 0,
    status: () => {
      b.checked++;
      if (opts.statusThrows) return Promise.reject(new Error('bridge down'));
      if (opts.statusHangs) return new Promise(() => {});
      return Promise.resolve({
        available: opts.available ?? true,
        ...(opts.reason !== undefined && { reason: opts.reason }),
      });
    },
    ask: (text, c) => {
      b.asked.push({ text, ctx: c });
      return (
        opts.answer?.(text, c) ??
        Promise.resolve({
          reply: `${id} says hi`,
          chips: [],
          safety: 'none',
          intent: 'help',
          source: id,
        })
      );
    },
  };
  return b;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('brain router (M12)', () => {
  it('Apple first orders brains apple → claude → rules', () => {
    expect(BRAIN_ORDERS.appleFirst).toEqual(['apple', 'claude', 'rules']);
  });

  it('sends chips straight to the rules, skipping every model brain', async () => {
    const apple = fake('apple');
    const router = createRouter([apple, rulesBrain]);
    const reply = await router.ask({ chip: 'lighter' }, ctx());
    expect(reply).toEqual({ ...handle({ chip: 'lighter' }, coach), source: 'chip' });
    expect(apple.asked).toHaveLength(0);
    expect(apple.checked).toBe(0);
    expect(reply.note).toBeUndefined();
  });

  it('answers free text with the rules when only rules are registered (slice 1), no note', async () => {
    const router = createRouter([rulesBrain]);
    const reply = await router.ask({ text: 'lighter today please' }, ctx());
    expect(reply).toEqual({ ...handle({ text: 'lighter today please' }, coach), source: 'rules' });
    expect(reply.note).toBeUndefined();
  });

  it('always ends at the rules, even when the list leaves them out', async () => {
    const reply = await createRouter([]).ask({ text: 'lighter today' }, ctx());
    expect(reply.source).toBe('rules');
    expect(reply.proposal?.action).toBe('lighter');
  });

  it('asks the first available brain in order, whatever order they were registered in', async () => {
    const apple = fake('apple');
    const claude = fake('claude');
    const reply = await createRouter([rulesBrain, claude, apple], {
      order: () => 'appleFirst',
    }).ask({ text: 'hi' }, ctx());
    expect(reply.source).toBe('apple');
    expect(reply.reply).toBe('apple says hi');
    expect(claude.asked).toHaveLength(0);
  });

  it('skips an unavailable brain, with its reason in a one-line note', async () => {
    const apple = fake('apple', { available: false, reason: 'Apple Intelligence is off' });
    const reply = await createRouter([apple, rulesBrain]).ask({ text: 'lighter today' }, ctx());
    expect(apple.asked).toHaveLength(0);
    expect(reply.source).toBe('rules');
    expect(reply.proposal?.action).toBe('lighter');
    expect(reply.note).toBe('Answered by quick replies: Apple Intelligence is off.');
  });

  it('gives a default reason when an unavailable brain gives none, and when status() throws', async () => {
    const apple = fake('apple', { available: false });
    const claude = fake('claude', { statusThrows: true });
    const reply = await createRouter([apple, claude], { order: () => 'appleFirst' }).ask(
      { text: 'hi' },
      ctx(),
    );
    expect(reply.source).toBe('rules');
    expect(reply.note).toBe(
      "Answered by quick replies: Apple Intelligence isn't available; Claude isn't available.",
    );
  });

  it('falls to the next brain when one fails, with a note, and the reply keeps its source', async () => {
    const apple = fake('apple', { answer: () => Promise.reject(new Error('model crashed')) });
    const claude = fake('claude');
    const reply = await createRouter([apple, claude, rulesBrain], {
      order: () => 'appleFirst',
    }).ask({ text: 'hi' }, ctx());
    expect(apple.asked).toHaveLength(1);
    expect(reply.source).toBe('claude');
    expect(reply.reply).toBe('claude says hi');
    expect(reply.note).toBe("Answered by Claude: Apple Intelligence didn't answer.");
  });

  it('a failing brain → rules + note; never throws', async () => {
    const apple = fake('apple', { answer: () => Promise.reject(new Error('boom')) });
    const reply = await createRouter([apple, rulesBrain]).ask({ text: 'lighter today' }, ctx());
    expect(reply.source).toBe('rules');
    expect(reply.proposal?.action).toBe('lighter');
    expect(reply.note).toBe("Answered by quick replies: Apple Intelligence didn't answer.");
  });

  it('treats a brain that throws synchronously or returns an empty reply as failed', async () => {
    const apple: CoachBrain = {
      id: 'apple',
      status: () => Promise.resolve({ available: true }),
      ask: () => {
        throw new Error('sync boom');
      },
    };
    const claude = fake('claude', {
      answer: () =>
        Promise.resolve({
          reply: '  ',
          chips: [],
          safety: 'none',
          intent: 'help',
          source: 'claude',
        }),
    });
    const reply = await createRouter([apple, claude], { order: () => 'appleFirst' }).ask(
      { text: 'hi' },
      ctx(),
    );
    expect(reply.source).toBe('rules');
    expect(reply.note).toBe(
      "Answered by quick replies: Apple Intelligence didn't answer; Claude didn't answer.",
    );
  });

  it('times out a brain that hangs and moves on', async () => {
    vi.useFakeTimers();
    const apple = fake('apple', { answer: () => new Promise(() => {}) });
    const p = createRouter([apple], { askTimeoutMs: 1000 }).ask({ text: 'hi' }, ctx());
    await vi.advanceTimersByTimeAsync(1001);
    const reply = await p;
    expect(reply.source).toBe('rules');
    expect(reply.note).toBe('Answered by quick replies: Apple Intelligence took too long.');
  });

  it('times out a status check that hangs', async () => {
    vi.useFakeTimers();
    const apple = fake('apple', { statusHangs: true });
    const p = createRouter([apple], { statusTimeoutMs: 500 }).ask({ text: 'hi' }, ctx());
    await vi.advanceTimersByTimeAsync(501);
    const reply = await p;
    expect(apple.asked).toHaveLength(0);
    expect(reply.source).toBe('rules');
    expect(reply.note).toBe("Answered by quick replies: Apple Intelligence isn't available.");
  });

  it('stamps the answering brain as source, whatever the brain claimed', async () => {
    const apple = fake('apple', {
      answer: () =>
        Promise.resolve({
          reply: 'ok',
          chips: [],
          safety: 'none',
          intent: 'help',
          source: 'claude',
        }),
    });
    const reply = await createRouter([apple]).ask({ text: 'hi' }, ctx());
    expect(reply.source).toBe('apple');
  });

  it('keeps usedHealth from Apple’s reply but never on a Claude reply', async () => {
    const reply = (id: BrainSource) => () =>
      Promise.resolve({
        reply: 'ok',
        chips: [],
        safety: 'none' as const,
        intent: 'help' as const,
        source: id,
        usedHealth: true,
      });
    const a = await createRouter([fake('apple', { answer: reply('apple') })]).ask(
      { text: 'hi' },
      ctx(),
    );
    expect(a.usedHealth).toBe(true);
    const c = await createRouter([fake('claude', { answer: reply('claude') })]).ask(
      { text: 'hi' },
      ctx(),
    );
    expect(c.usedHealth).toBeUndefined();
  });

  it('never throws even when the rules themselves throw: a help reply with chips', async () => {
    const bad = { ...coach, state: undefined } as unknown as CoachContext;
    const router = createRouter([]);
    for (const input of [{ text: 'lighter today' }, { chip: 'lighter' as const }]) {
      const reply = await router.ask(input, { coach: bad, turns: [] });
      expect(reply.reply.length).toBeGreaterThan(0);
      expect(reply.chips.length).toBeGreaterThan(0);
      expect(reply.intent).toBe('help');
      expect(reply.source).toBe('chip' in input ? 'chip' : 'rules');
    }
  });

  it('the help fallback mid-workout offers only the workout chips', async () => {
    const bad = { ...coach, phase: 'workout', state: undefined } as unknown as CoachContext;
    const reply = await createRouter([]).ask({ text: 'x' }, { coach: bad, turns: [] });
    expect(reply.chips.map((c) => c.id)).toEqual(['easyOn', 'lighter', 'swap']);
  });
});

describe('turn selection (Health never reaches Claude)', () => {
  const turns = [
    turn(1),
    turn(2, { usedHealth: true }),
    turn(3),
    turn(4, { usedHealth: true }),
    ...Array.from({ length: 9 }, (_, i) => turn(5 + i)),
  ];

  it('keeps the last 8 turns for Apple and the rules, Health turns included', () => {
    expect(MAX_TURNS).toBe(8);
    const few = [turn(1), turn(2, { usedHealth: true })];
    expect(turnsFor('apple', few)).toEqual(few);
    expect(turnsFor('apple', turns).map((t) => t.id)).toEqual([6, 7, 8, 9, 10, 11, 12, 13]);
  });

  it('drops every usedHealth turn for Claude before taking the last 8', () => {
    const got = turnsFor('claude', [turn(1), turn(2, { usedHealth: true }), turn(3)]);
    expect(got.map((t) => t.id)).toEqual([1, 3]);
    expect(turnsFor('claude', turns).every((t) => t.usedHealth !== true)).toBe(true);
  });

  it('the router never sends Claude a usedHealth turn (request check)', async () => {
    const claude = fake('claude');
    const apple = fake('apple');
    await createRouter([claude]).ask({ text: 'hi' }, ctx(turns));
    await createRouter([apple]).ask({ text: 'hi' }, ctx(turns));
    const sent = claude.asked[0]?.ctx;
    expect(sent?.turns.length).toBeGreaterThan(0);
    expect(sent?.turns.some((t) => t.usedHealth)).toBe(false);
    expect(JSON.stringify(sent?.turns)).not.toMatch(/made-up turn (2|4)"/);
    expect(apple.asked[0]?.ctx.turns).toHaveLength(8);
  });

  it('strips Health / readiness fields from the coach context sent to Claude', async () => {
    const claude = fake('claude');
    const withHealth = {
      ...coach,
      health: { sleepMin: 400 },
      readiness: { signals: ['sleepShort'] },
    } as unknown as CoachContext;
    await createRouter([claude]).ask({ text: 'hi' }, { coach: withHealth, turns: [] });
    const sent = claude.asked[0]?.ctx.coach as unknown as Record<string, unknown>;
    expect(sent.health).toBeUndefined();
    expect(sent.readiness).toBeUndefined();
    expect(sent.today).toBe(coach.today);
  });

  it('after Apple fails, Claude still gets only the Health-free turns', async () => {
    const apple = fake('apple', { answer: () => Promise.reject(new Error('x')) });
    const claude = fake('claude');
    const short = [turn(1), turn(2, { usedHealth: true }), turn(3)];
    await createRouter([apple, claude], { order: () => 'appleFirst' }).ask(
      { text: 'hi' },
      ctx(short),
    );
    expect(apple.asked[0]?.ctx.turns.some((t) => t.usedHealth)).toBe(true);
    expect(claude.asked[0]?.ctx.turns.map((t) => t.id)).toEqual([1, 3]);
    expect(claude.asked[0]?.ctx.turns.some((t) => t.usedHealth)).toBe(false);
  });
});

describe('router status (Settings line)', () => {
  it('slice 1: quick replies answer', async () => {
    const s = await createRouter([rulesBrain]).status();
    expect(s).toEqual({
      answering: 'rules',
      line: 'Quick replies answer your messages.',
      brains: [{ id: 'rules', label: 'Quick replies', available: true }],
    });
  });

  it('lists each brain in order with its reason, and who answers', async () => {
    const apple = fake('apple', { available: false, reason: 'Apple Intelligence is off' });
    const claude = fake('claude', { available: false, reason: 'Claude is off in Settings' });
    const s = await createRouter([claude, apple], { order: () => 'appleFirst' }).status();
    expect(s.answering).toBe('rules');
    expect(s.brains).toEqual([
      {
        id: 'apple',
        label: 'Apple Intelligence',
        available: false,
        reason: 'Apple Intelligence is off',
      },
      { id: 'claude', label: 'Claude', available: false, reason: 'Claude is off in Settings' },
      { id: 'rules', label: 'Quick replies', available: true },
    ]);
    expect(s.line).toBe('Quick replies answer your messages: Apple Intelligence is off.');
  });

  it('names the model when one is available', async () => {
    const s = await createRouter([fake('apple'), fake('claude')], {
      order: () => 'appleFirst',
    }).status();
    expect(s.answering).toBe('apple');
    expect(s.line).toBe('Apple Intelligence answers your messages.');
  });

  it('every status line and note passes the copy check', async () => {
    const lines = [
      (await createRouter([]).status()).line,
      (await createRouter([fake('claude')]).status()).line,
      (await createRouter([fake('apple', { available: false })]).status()).line,
      (await createRouter([fake('apple', { statusThrows: true })]).ask({ text: 'hi' }, ctx())).note,
    ];
    for (const l of lines) expect(checkCopy(l ?? '').ok).toBe(true);
  });
});

// ---------- M12 slice 2 (task 8): Apple's plain notes, error notes, red flags ----------

describe('router with the Apple brain (notes once per reason, errors every time)', () => {
  const REASONS: BrainUnavailableReason[] = [
    'deviceNotEligible',
    'appleIntelligenceNotEnabled',
    'modelNotReady',
    'unsupported',
    'notNative',
  ];
  const CODES: BrainErrorCode[] = [
    'guardrail',
    'contextTooLong',
    'unsupportedLanguage',
    'timeout',
    'other',
  ];

  const unavailable = (reason: BrainUnavailableReason): GymBrainBridge => ({
    availability: () => Promise.resolve({ available: false, reason }),
    respond: () => Promise.reject(new Error('must not be asked')),
  });
  const failing = (code: BrainErrorCode): GymBrainBridge & { asked: number } => {
    const b = {
      asked: 0,
      availability: () => Promise.resolve({ available: true as const }),
      respond: () => {
        b.asked++;
        return Promise.reject(Object.assign(new Error('native'), { code }));
      },
    };
    return b;
  };

  for (const reason of REASONS)
    it(`${reason}: rules answer, the plain note once, stored in brainNotes`, async () => {
      const notes = memoryNoteStore();
      const router = createRouter([appleBrain(unavailable(reason)), rulesBrain], {
        notes,
        now: () => 5000,
      });
      const first = await router.ask({ text: 'lighter today' }, ctx());
      expect(first.source).toBe('rules');
      expect(first.proposal?.action).toBe('lighter');
      expect(first.note).toBe(UNAVAILABLE_COPY[reason].note);
      expect(await notes.load()).toEqual({ [reason]: 5000 });
      const second = await router.ask({ text: 'lighter today' }, ctx());
      expect(second.source).toBe('rules');
      expect(second.note).toBeUndefined();
    });

  it('a note shown before (stored) is not shown again; another reason still is', async () => {
    const notes = memoryNoteStore({ modelNotReady: 1 });
    const r1 = await createRouter([appleBrain(unavailable('modelNotReady'))], { notes }).ask(
      { text: 'hi' },
      ctx(),
    );
    expect(r1.note).toBeUndefined();
    const r2 = await createRouter([appleBrain(unavailable('appleIntelligenceNotEnabled'))], {
      notes,
      now: () => 9,
    }).ask({ text: 'hi' }, ctx());
    expect(r2.note).toBe(UNAVAILABLE_COPY.appleIntelligenceNotEnabled.note);
    expect(await notes.load()).toEqual({ modelNotReady: 1, appleIntelligenceNotEnabled: 9 });
  });

  it('a broken note store still answers, and shows the note once per router', async () => {
    const broken = {
      load: () => Promise.reject(new Error('db closed')),
      save: () => Promise.reject(new Error('db closed')),
    };
    const router = createRouter([appleBrain(unavailable('modelNotReady'))], { notes: broken });
    expect((await router.ask({ text: 'hi' }, ctx())).note).toBe(
      UNAVAILABLE_COPY.modelNotReady.note,
    );
    expect((await router.ask({ text: 'hi' }, ctx())).note).toBeUndefined();
  });

  for (const code of CODES)
    it(`error ${code}: rules + a one-line note, every time`, async () => {
      const b = failing(code);
      const router = createRouter([appleBrain(b), rulesBrain], { notes: memoryNoteStore() });
      // Open chat (a change request never reaches the model since 1.15.2).
      for (let i = 0; i < 2; i++) {
        const r = await router.ask({ text: 'what first?' }, ctx());
        expect(r).toMatchObject({ ...handle({ text: 'what first?' }, coach), source: 'rules' });
        expect(r.note).toBe(errorNote(code, 'apple', 'rules'));
      }
      expect(b.asked).toBe(2);
    });

  // 1.15.2: the Apple adapter answers change requests with the rules; the badge says so.
  it('a change request the Apple brain hands to the rules keeps source rules, no note', async () => {
    const b = { ...failing('other') };
    const r = await createRouter([appleBrain(b), rulesBrain], { notes: memoryNoteStore() }).ask(
      { text: 'lighter today' },
      ctx(),
    );
    expect(b.asked).toBe(0);
    expect(r.source).toBe('rules');
    expect(r.proposal?.action).toBe('lighter');
    expect(r.note).toBeUndefined();
  });

  it('a fake Apple brain cannot claim another brain: only rules is kept, else its own id', async () => {
    for (const [claimed, shown] of [
      ['rules', 'rules'],
      ['claude', 'apple'],
      ['chip', 'apple'],
    ] as const) {
      const apple = fake('apple', {
        answer: () =>
          Promise.resolve({
            reply: 'x',
            chips: [],
            safety: 'none',
            intent: 'help',
            source: claimed,
          }),
      });
      const r = await createRouter([apple]).ask({ text: 'what first?' }, ctx());
      expect([claimed, r.source]).toEqual([claimed, shown]);
    }
    // M12 slice 3 task 11: a Claude brain's routed answer (`rules`) keeps the Quick replies badge
    // too (it was always Claude before slice 3); any other claim is badged Claude.
    const claude = fake('claude', {
      answer: () =>
        Promise.resolve({ reply: 'x', chips: [], safety: 'none', intent: 'help', source: 'rules' }),
    });
    expect((await createRouter([claude]).ask({ text: 'what first?' }, ctx())).source).toBe('rules');
  });

  it('an Apple answer carries no note', async () => {
    const b: GymBrainBridge = {
      availability: () => Promise.resolve({ available: true }),
      respond: () => Promise.resolve({ text: 'Rows first today.', toolCalls: [], latencyMs: 5 }),
    };
    const r = await createRouter([appleBrain(b)]).ask({ text: 'what first?' }, ctx());
    expect(r.source).toBe('apple');
    expect(r.reply).toBe('Rows first today.');
    expect(r.note).toBeUndefined();
  });

  it('a red flag goes to the rules: no model is checked or asked, no note', async () => {
    const apple = fake('apple', { available: false, reason: 'off' });
    const notes = memoryNoteStore();
    const r = await createRouter([apple], { notes }).ask(
      { text: 'I have chest pain and feel dizzy' },
      ctx(),
    );
    expect(r.source).toBe('rules');
    expect(r.safety).toBe('redFlag');
    expect(r.reply).toBe(RED_FLAG_LINE);
    expect(r.note).toBeUndefined();
    expect(apple.checked).toBe(0);
    expect(apple.asked).toHaveLength(0);
    expect(await notes.load()).toEqual({});
  });

  describe('a failed availability check stores no note (only a real reason does)', () => {
    const GENERIC = "Answered by quick replies: Apple Intelligence isn't available.";
    const cases: [string, () => GymBrainBridge][] = [
      [
        'hangs (timeout)',
        () => ({
          availability: () => new Promise(() => {}),
          respond: () => Promise.reject(new Error('no')),
        }),
      ],
      [
        'throws',
        () => ({
          availability: () => Promise.reject(new Error('bridge down')),
          respond: () => Promise.reject(new Error('no')),
        }),
      ],
      [
        'throws synchronously',
        () => ({
          availability: () => {
            throw new Error('bridge down');
          },
          respond: () => Promise.reject(new Error('no')),
        }),
      ],
      ...[
        null,
        'yes',
        {},
        { available: 'yes' },
        { available: false },
        { available: false, reason: 'nope' },
      ].map((junk): [string, () => GymBrainBridge] => [
        `answers junk ${JSON.stringify(junk)}`,
        () => ({
          availability: () => Promise.resolve(junk as never),
          respond: () => Promise.reject(new Error('no')),
        }),
      ]),
    ];
    for (const [name, make] of cases)
      it(`${name}: a generic note each time, nothing stored, a real reason later still noted`, async () => {
        vi.useFakeTimers();
        const notes = memoryNoteStore();
        const router = createRouter([appleBrain(make()), rulesBrain], {
          notes,
          statusTimeoutMs: 500,
          now: () => 7,
        });
        for (let i = 0; i < 2; i++) {
          const p = router.ask({ text: 'lighter today' }, ctx());
          await vi.advanceTimersByTimeAsync(501);
          const r = await p;
          expect(r.source).toBe('rules');
          expect(r.proposal?.action).toBe('lighter');
          expect(r.note).toBe(GENERIC);
          expect(checkCopy(r.note ?? '').ok).toBe(true);
        }
        expect(await notes.load()).toEqual({});
        vi.useRealTimers();
        const real = await createRouter([appleBrain(unavailable('unsupported'))], {
          notes,
          now: () => 8,
        }).ask({ text: 'hi' }, ctx());
        expect(real.note).toBe(UNAVAILABLE_COPY.unsupported.note);
        expect(await notes.load()).toEqual({ unsupported: 8 });
      });

    it('the Settings status of a failed check carries no reason id', async () => {
      const s = await createRouter([
        appleBrain({
          availability: () => Promise.resolve({ available: 'maybe' } as never),
          respond: () => Promise.reject(new Error('no')),
        }),
      ]).status();
      expect(s.brains[0]).toEqual({
        id: 'apple',
        label: 'Apple Intelligence',
        available: false,
        reason: "Apple Intelligence isn't available",
      });
    });
  });

  it('the Settings status line uses the short reason', async () => {
    const s = await createRouter([appleBrain(unavailable('appleIntelligenceNotEnabled'))]).status();
    expect(s.line).toBe('Quick replies answer your messages: Apple Intelligence is off.');
    expect(s.brains[0]).toEqual({
      id: 'apple',
      label: 'Apple Intelligence',
      available: false,
      reason: 'Apple Intelligence is off',
      reasonId: 'appleIntelligenceNotEnabled',
    });
  });

  it('every note the router can show passes the copy check', async () => {
    for (const reason of REASONS) {
      const r = await createRouter([appleBrain(unavailable(reason))]).ask({ text: 'hi' }, ctx());
      expect(checkCopy(r.note ?? '').ok).toBe(true);
    }
    for (const code of CODES) {
      const r = await createRouter([appleBrain(failing(code))]).ask({ text: 'hi' }, ctx());
      expect(checkCopy(r.note ?? '').ok).toBe(true);
    }
  });

  it('never calls fetch', async () => {
    const spy = vi.fn(() => {
      throw new Error('no network');
    });
    vi.stubGlobal('fetch', spy);
    await createRouter([appleBrain(unavailable('modelNotReady'))]).ask({ text: 'hi' }, ctx());
    await createRouter([appleBrain(failing('timeout'))]).ask({ text: 'hi' }, ctx());
    await createRouter([appleBrain(failing('timeout'))]).status();
    expect(spy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

// ---------- M12 slice 3 task 11: order setting, Claude notes, Ask Claude instead ----------

type ClaudeFake = CoachBrain & {
  asked: { text: string; opts: unknown }[];
  checked: number;
};

function claudeFake(
  opts: {
    reasonId?: ClaudeUnavailableReason;
    fail?: BrainErrorCode;
    answer?: (text: string) => BrainReply;
  } = {},
): ClaudeFake {
  const b: ClaudeFake = {
    id: 'claude',
    asked: [],
    checked: 0,
    status: () => {
      b.checked++;
      return Promise.resolve(
        opts.reasonId
          ? { available: false, reason: CLAUDE_STATUS[opts.reasonId], reasonId: opts.reasonId }
          : { available: true },
      );
    },
    ask: (text: string, _c: BrainContext, o?: unknown) => {
      b.asked.push({ text, opts: o });
      if (opts.fail) return Promise.reject(new BrainError(opts.fail));
      return Promise.resolve(
        opts.answer?.(text) ?? {
          reply: 'claude says hi',
          chips: [],
          safety: 'none',
          intent: 'help',
          source: 'claude',
        },
      );
    },
  } as ClaudeFake;
  return b;
}

describe('brain order (M12 slice 3)', () => {
  it('the three orders as data; claudeFirst is the default', () => {
    expect(BRAIN_ORDERS).toEqual({
      claudeFirst: ['claude', 'apple', 'rules'],
      appleFirst: ['apple', 'claude', 'rules'],
      claudeOff: ['apple', 'rules'],
    });
    expect(DEFAULT_BRAIN_ORDER).toBe('claudeFirst');
  });

  it('brainOrderFor reads the Claude settings: off or explainer not accepted → claudeOff', () => {
    expect(brainOrderFor(undefined)).toBe('claudeOff');
    expect(brainOrderFor({ on: false, order: 'claudeFirst', explainerOkAt: 1 })).toBe('claudeOff');
    expect(brainOrderFor({ on: true, order: 'claudeFirst' })).toBe('claudeOff');
    expect(brainOrderFor({ on: true, order: 'claudeFirst', explainerOkAt: 1 })).toBe('claudeFirst');
    expect(brainOrderFor({ on: true, order: 'appleFirst', explainerOkAt: 1 })).toBe('appleFirst');
    expect(brainOrderFor({ on: true, order: 'junk', explainerOkAt: 1 })).toBe('claudeFirst');
  });

  it('no getter → Claude first', async () => {
    const claude = claudeFake();
    const apple = fake('apple');
    const r = await createRouter([apple, claude]).ask({ text: 'hi' }, ctx());
    expect(r.source).toBe('claude');
    expect(apple.checked).toBe(0);
  });

  it('read on every ask: claudeFirst, appleFirst, claudeOff (Claude not even checked)', async () => {
    let order: BrainOrder = 'claudeFirst';
    const claude = claudeFake();
    const apple = fake('apple');
    const router = createRouter([apple, claude, rulesBrain], { order: () => order });
    expect((await router.ask({ text: 'hi' }, ctx())).source).toBe('claude');
    order = 'appleFirst';
    expect((await router.ask({ text: 'hi' }, ctx())).source).toBe('apple');
    order = 'claudeOff';
    const checked = claude.checked;
    const apple2 = fake('apple', { available: false, reason: 'Apple Intelligence is off' });
    const off = createRouter([apple2, claude], { order: () => order });
    const r = await off.ask({ text: 'hi' }, ctx());
    expect(r.source).toBe('rules');
    expect(claude.checked).toBe(checked);
    expect(claude.asked).toHaveLength(1);
  });

  it('an async getter works; a getter that fails reads as Claude off (never send when unsure)', async () => {
    const claude = claudeFake();
    const a = await createRouter([fake('apple'), claude], {
      order: () => Promise.resolve('claudeFirst' as const),
    }).ask({ text: 'hi' }, ctx());
    expect(a.source).toBe('claude');
    const b = await createRouter([fake('apple'), claude], {
      order: () => Promise.reject(new Error('db closed')),
    }).ask({ text: 'hi' }, ctx());
    expect(b.source).toBe('apple');
    const c = await createRouter([fake('apple'), claude], {
      order: () => 'sideways' as unknown as BrainOrder,
    }).ask({ text: 'hi' }, ctx());
    expect(c.source).toBe('apple');
    expect(claude.asked).toHaveLength(1);
  });
});

describe('Claude notes (once / once a day / every time)', () => {
  const day = (d: number, h = 9) => new Date(2026, 10, d, h).getTime();

  for (const reasonId of ['off', 'notNative'] as const)
    it(`${reasonId}: no note, the next brain answers quietly`, async () => {
      const r = await createRouter([claudeFake({ reasonId }), fake('apple')]).ask(
        { text: 'hi' },
        ctx(),
      );
      expect(r.source).toBe('apple');
      expect(r.note).toBeUndefined();
    });

  it('noKey: once (stored in claudeNotes.noKey), naming who answered', async () => {
    const claudeNotes = memoryClaudeNoteStore();
    const router = createRouter([claudeFake({ reasonId: 'noKey' }), fake('apple')], {
      claudeNotes,
      now: () => day(20),
    });
    const first = await router.ask({ text: 'hi' }, ctx());
    expect(first.source).toBe('apple');
    expect(first.note).toBe(claudeNote('noKey', 'apple'));
    expect(await claudeNotes.load()).toEqual({ noKey: day(20) });
    expect((await router.ask({ text: 'hi' }, ctx())).note).toBeUndefined();
    // A new router (app restart) reads the store: still not shown again.
    const again = createRouter([claudeFake({ reasonId: 'noKey' })], { claudeNotes });
    const r = await again.ask({ text: 'hi' }, ctx());
    expect(r.source).toBe('rules');
    expect(r.note).toBeUndefined();
  });

  it('capReached: once per local day', async () => {
    const claudeNotes = memoryClaudeNoteStore();
    let now = day(20, 8);
    const router = createRouter([claudeFake({ reasonId: 'capReached' })], {
      claudeNotes,
      now: () => now,
    });
    expect((await router.ask({ text: 'hi' }, ctx())).note).toBe(claudeNote('capReached', 'rules'));
    now = day(20, 23);
    expect((await router.ask({ text: 'hi' }, ctx())).note).toBeUndefined();
    expect(await claudeNotes.load()).toEqual({ capReachedDay: '2026-11-20' });
    now = day(21, 0) + 60_000;
    expect((await router.ask({ text: 'hi' }, ctx())).note).toBe(claudeNote('capReached', 'rules'));
    expect(await claudeNotes.load()).toEqual({ capReachedDay: '2026-11-21' });
  });

  it('offline: the offline note every time', async () => {
    const router = createRouter([claudeFake({ reasonId: 'offline' }), fake('apple')]);
    for (let i = 0; i < 2; i++)
      expect((await router.ask({ text: 'hi' }, ctx())).note).toBe(
        errorNote('offline', 'claude', 'apple'),
      );
  });

  it('a broken Claude note store still answers and notes once per router', async () => {
    const broken = {
      load: () => Promise.reject(new Error('db closed')),
      save: () => Promise.reject(new Error('db closed')),
    };
    const router = createRouter([claudeFake({ reasonId: 'noKey' })], { claudeNotes: broken });
    expect((await router.ask({ text: 'hi' }, ctx())).note).toBe(claudeNote('noKey', 'rules'));
    expect((await router.ask({ text: 'hi' }, ctx())).note).toBeUndefined();
  });

  it("Claude's notNative never shows Apple's notNative note (reason ids are per brain)", async () => {
    const notes = memoryNoteStore();
    const r = await createRouter([claudeFake({ reasonId: 'notNative' })], { notes }).ask(
      { text: 'hi' },
      ctx(),
    );
    expect(r.note).toBeUndefined();
    expect(await notes.load()).toEqual({});
  });

  const CODES: BrainErrorCode[] = [
    'guardrail',
    'contextTooLong',
    'unsupportedLanguage',
    'timeout',
    'other',
    'auth',
    'rateLimited',
    'busy',
    'offline',
  ];
  for (const code of CODES)
    it(`Claude error ${code} → the next brain + its note, every time`, async () => {
      const claude = claudeFake({ fail: code });
      const router = createRouter([claude, fake('apple')]);
      for (let i = 0; i < 2; i++) {
        const r = await router.ask({ text: 'hi' }, ctx());
        expect(r.source).toBe('apple');
        expect(r.note).toBe(errorNote(code, 'claude', 'apple'));
        expect(checkCopy(r.note ?? '').ok).toBe(true);
      }
      expect(claude.asked).toHaveLength(2);
    });

  it('a Claude note and an Apple note together (Claude first, both miss)', async () => {
    const r = await createRouter([
      claudeFake({ reasonId: 'offline' }),
      fake('apple', { available: false, reason: 'Apple Intelligence is off' }),
    ]).ask({ text: 'hi' }, ctx());
    expect(r.source).toBe('rules');
    expect(r.note).toBe(
      `${errorNote('offline', 'claude', 'rules')} Answered by quick replies: Apple Intelligence is off.`,
    );
  });
});

describe('Ask Claude instead (prefer: claude)', () => {
  it('Claude first even with Apple first, and Claude gets prefer', async () => {
    const claude = claudeFake();
    const apple = fake('apple');
    const r = await createRouter([apple, claude], { order: () => 'appleFirst' }).ask(
      { text: 'go lighter today', prefer: 'claude' },
      ctx(),
    );
    expect(r.source).toBe('claude');
    expect(claude.asked).toEqual([{ text: 'go lighter today', opts: { prefer: 'claude' } }]);
    expect(apple.asked).toHaveLength(0);
  });

  it('still falls back on an error, with the note', async () => {
    const r = await createRouter([fake('apple'), claudeFake({ fail: 'busy' })], {
      order: () => 'appleFirst',
    }).ask({ text: 'hi', prefer: 'claude' }, ctx());
    expect(r.source).toBe('apple');
    expect(r.note).toBe(errorNote('busy', 'claude', 'apple'));
  });

  it('a red flag never reaches Claude, even with prefer', async () => {
    const claude = claudeFake();
    const r = await createRouter([claude, fake('apple')]).ask(
      { text: 'I have chest pain and feel dizzy', prefer: 'claude' },
      ctx(),
    );
    expect(r.reply).toContain(RED_FLAG_LINE);
    expect(claude.checked).toBe(0);
    expect(claude.asked).toHaveLength(0);
  });

  it('Claude off: prefer does not turn it on', async () => {
    const claude = claudeFake();
    const r = await createRouter([fake('apple'), claude], { order: () => 'claudeOff' }).ask(
      { text: 'hi', prefer: 'claude' },
      ctx(),
    );
    expect(r.source).toBe('apple');
    expect(claude.checked).toBe(0);
  });

  it('without prefer Claude is asked with two arguments only', async () => {
    const claude = claudeFake();
    await createRouter([claude]).ask({ text: 'hi' }, ctx());
    expect(claude.asked[0]?.opts).toBeUndefined();
  });
});

describe('routed answers from the Claude brain', () => {
  it('a routed answer keeps source rules; any other claim becomes claude', async () => {
    const routed = claudeFake({
      answer: () => ({ reply: 'ok', chips: [], safety: 'none', intent: 'help', source: 'rules' }),
    });
    expect((await createRouter([routed]).ask({ text: 'hi' }, ctx())).source).toBe('rules');
    const claims = claudeFake({
      answer: () => ({ reply: 'ok', chips: [], safety: 'none', intent: 'help', source: 'apple' }),
    });
    expect((await createRouter([claims]).ask({ text: 'hi' }, ctx())).source).toBe('claude');
  });
});

describe('router status with Claude (Settings line)', () => {
  it('lists Claude in the chosen order; Claude off still shows its row (not checked)', async () => {
    const claude = claudeFake();
    const s1 = await createRouter([fake('apple'), claude]).status();
    expect(s1.brains.map((b) => b.id)).toEqual(['claude', 'apple', 'rules']);
    expect(s1.line).toBe('Claude answers your messages.');
    const s2 = await createRouter([fake('apple'), claude], { order: () => 'appleFirst' }).status();
    expect(s2.brains.map((b) => b.id)).toEqual(['apple', 'claude', 'rules']);
    const checked = claude.checked;
    const s3 = await createRouter([fake('apple'), claude], { order: () => 'claudeOff' }).status();
    expect(claude.checked).toBe(checked);
    expect(s3.brains.map((b) => b.id)).toEqual(['apple', 'claude', 'rules']);
    expect(s3.brains[1]).toEqual({
      id: 'claude',
      label: 'Claude',
      available: false,
      reason: CLAUDE_STATUS.off,
      reasonId: 'off',
    });
    expect(s3.answering).toBe('apple');
  });

  it('a Claude reason shows with its id; no Claude registered → no row', async () => {
    const s = await createRouter([claudeFake({ reasonId: 'noKey' }), fake('apple')]).status();
    expect(s.brains[0]).toMatchObject({ id: 'claude', available: false, reasonId: 'noKey' });
    expect(s.answering).toBe('apple');
    const none = await createRouter([fake('apple')]).status();
    expect(none.brains.map((b) => b.id)).toEqual(['apple', 'rules']);
  });
});

describe('router + the real Claude brain (fake bridge)', () => {
  it('no key: the noKey note once, answered on the phone, nothing sent', async () => {
    const sent: unknown[] = [];
    const bridge = {
      native: true,
      hasKey: () => Promise.resolve({ hasKey: false }),
      setKey: () => Promise.resolve(),
      removeKey: () => Promise.resolve(),
      testKey: () => Promise.resolve({ ok: true as const }),
      send: (req: unknown) => {
        sent.push(req);
        return Promise.reject(new Error('must not send'));
      },
    };
    const settings = {
      on: true,
      model: 'claude-sonnet-5-5',
      dailyCap: 30,
      order: 'claudeFirst',
      explainerOkAt: 1,
    };
    const brain = claudeBrain(bridge, {
      settings: () => settings,
      isOnline: () => true,
      usage: memoryClaudeUsageStore(),
    });
    const router = createRouter([brain, fake('apple')], {
      order: () => brainOrderFor(settings),
      claudeNotes: memoryClaudeNoteStore(),
    });
    const a = await router.ask({ text: 'Any thoughts on staying motivated?' }, ctx());
    expect(a.source).toBe('apple');
    expect(a.note).toBe(claudeNote('noKey', 'apple'));
    const b = await router.ask({ text: 'Any thoughts on staying motivated?' }, ctx());
    expect(b.note).toBeUndefined();
    expect(sent).toHaveLength(0);
  });
});
