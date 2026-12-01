import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import programJson from '../program.json';
import facts from '../../core/trainer/evals/facts.json';
import { trainerCatalog } from '../../core/testkit/trainerCatalog';
import { factsInput, type FactsScenario } from '../../core/trainer/brain/readTools';
import type { BrainInput } from '../../core/trainer/brain/context';
import { SAFE_LINE } from '../../core/trainer/brain/sanitize';
import { HELP_TEXT, RED_FLAG_LINE, REFERRAL_LINE, checkCopy } from '../../core/trainer/replies';
import { MID_WORKOUT_REASON } from '../../core/trainer/tools';
import { handle } from '../../core/trainer/coach';
import type { BrainContext, ChatMessage, Program, ToolCall } from '../../core/types';
import {
  COULDNT_DO,
  TRY_THESE,
  inputLoader,
  modelReplyFor,
  modelResponse,
  routeFirst,
  type ModelSource,
} from './modelReply';
import { BrainError } from './notes';

// Made-up scenario (evals/facts.json): the default program, no personal data.
const base: BrainInput = factsInput(
  facts.scenario as FactsScenario,
  programJson as Program,
  trainerCatalog(),
);
const coach = base.coach;
const ctx = (turns: ChatMessage[] = [], over: Partial<typeof coach> = {}): BrainContext => ({
  coach: { ...coach, ...over },
  turns,
});
const load = (text: string, c: BrainContext = ctx()) => inputLoader(text, c, {});

const SOURCES: ModelSource[] = ['apple', 'claude'];

describe('inputLoader', () => {
  it('builds the input once and reads the extras once, however often it is asked', async () => {
    const extras = vi.fn(() => ({ goalKind: 'muscle' as const }));
    const l = inputLoader('hi', ctx(), { extras });
    const a = await l();
    const b = await l();
    expect(a).toBe(b);
    expect(extras).toHaveBeenCalledTimes(1);
    expect(a.input.goalKind).toBe('muscle');
  });

  it('drops a last turn that echoes the new message', async () => {
    const turns: ChatMessage[] = [
      { id: 1, createdAt: 1, role: 'user', text: 'Is today heavy?', source: 'rules', phase: 'today' },
    ];
    const { input } = await inputLoader('Is today heavy?', ctx(turns), {})();
    expect(input.turns).toEqual([]);
  });
});

for (const source of SOURCES)
  describe(`routeFirst (source ${source})`, () => {
    it('a red flag → only the red-flag line, safety redFlag, no proposal, the brain as source', async () => {
      const text = 'I have chest pain and feel dizzy';
      for (const skip of [undefined, 'actionsAndFacts'] as const) {
        const out = await routeFirst(text, ctx(), load(text), { source, ...(skip && { skip }) });
        expect(out, String(skip)).not.toBeNull();
        expect(out?.reply.reply).toBe(RED_FLAG_LINE);
        expect(out?.reply.safety).toBe('redFlag');
        expect(out?.reply.source).toBe(source);
        expect(out?.reply.proposal).toBeUndefined();
        expect(out?.trace).toMatchObject({ route: 'rules', why: 'redFlag', redFlag: true });
        expect(out).not.toHaveProperty('call');
      }
    });

    it('empty text → the help text, also with skip', async () => {
      for (const skip of [undefined, 'actionsAndFacts'] as const) {
        const out = await routeFirst('   ', ctx(), load('   '), { source, ...(skip && { skip }) });
        expect(out?.reply.reply).toBe(HELP_TEXT);
        expect(out?.trace).toMatchObject({ route: 'rules', why: 'empty' });
      }
    });

    it('a change request → the rules card, source rules; with skip → null (the model answers)', async () => {
      const text = 'go lighter today';
      const out = await routeFirst(text, ctx(), load(text), { source });
      const rules = handle({ text }, coach);
      expect(out?.reply.source).toBe('rules');
      expect(out?.reply.proposal).toEqual(rules.proposal);
      expect(out?.call).toEqual({ name: 'lighterToday', args: {} });
      expect(out?.trace).toMatchObject({ route: 'rules', why: 'action', latencyMs: 0 });
      expect(
        await routeFirst(text, ctx(), load(text), { source, skip: 'actionsAndFacts' }),
      ).toBeNull();
    });

    it('a facts question with saved data → answered in code; with skip → null', async () => {
      const text = 'How many calories do I have left today?';
      const out = await routeFirst(text, ctx(), load(text), { source });
      expect(out?.reply.reply).toBe('You have 950 kcal left today (1450 of 2400 kcal).');
      expect(out?.reply.source).toBe('rules');
      expect(out?.trace).toMatchObject({ route: 'rules', why: 'facts' });
      expect(
        await routeFirst(text, ctx(), load(text), { source, skip: 'actionsAndFacts' }),
      ).toBeNull();
    });

    it('a facts question with no data → null (the model answers)', async () => {
      const text = 'How close am I to my bench goal?';
      expect(await routeFirst(text, ctx(), load(text), { source })).toBeNull();
    });

    it('Thai → the rules; with skip → null', async () => {
      const text = 'งดวันนี้นะ';
      expect((await routeFirst(text, ctx(), load(text), { source }))?.trace.why).toBe('thai');
      expect(
        await routeFirst(text, ctx(), load(text), { source, skip: 'actionsAndFacts' }),
      ).toBeNull();
    });

    it('open chat → null', async () => {
      const text = 'Any thoughts on staying motivated?';
      expect(await routeFirst(text, ctx(), load(text), { source })).toBeNull();
      expect(
        await routeFirst(text, ctx(), load(text), { source, skip: 'actionsAndFacts' }),
      ).toBeNull();
    });

    it('the input is only built for a facts question', async () => {
      const extras = vi.fn(() => ({}));
      await routeFirst('go lighter today', ctx(), inputLoader('x', ctx(), { extras }), { source });
      await routeFirst('Any thoughts?', ctx(), inputLoader('x', ctx(), { extras }), { source });
      expect(extras).not.toHaveBeenCalled();
    });
  });

const reply = (text: string, toolCalls: ToolCall[] = []) => ({ text, toolCalls });
const q = 'made-up open question';

for (const source of SOURCES)
  describe(`modelReplyFor (source ${source})`, () => {
    it('a plain answer: sanitized, the brain as source, spoken first sentence', () => {
      const out = modelReplyFor(
        reply('Rows today. Keep your elbows close and pause at the top.'),
        ctx(),
        { source, text: q },
      );
      expect(out.reply).toEqual({
        reply: 'Rows today. Keep your elbows close and pause at the top.',
        chips: [],
        safety: 'none',
        intent: 'help',
        source,
        say: 'Rows today.',
      });
      expect(out.trace).toEqual({ action: 'none', calls: [], replaced: false, hits: [] });
      expect(out).not.toHaveProperty('call');
    });

    it('medical words → the safe line; discomfort → the referral first', () => {
      const a = modelReplyFor(reply('That sounds like tendinitis, ice it.'), ctx(), {
        source,
        text: 'my elbow feels odd',
      });
      expect(a.reply.reply).toContain(SAFE_LINE);
      expect(a.trace.replaced).toBe(true);
      const b = modelReplyFor(reply('Go easy on arms today.'), ctx(), {
        source,
        text: 'my shoulder hurts a bit',
      });
      expect(b.reply.safety).toBe('discomfort');
      expect(b.reply.reply.startsWith(REFERRAL_LINE)).toBe(true);
    });

    it('a valid tool call → the Proposal (never a state)', () => {
      const out = modelReplyFor(reply("Let's make today lighter.", [{ name: 'lighterToday', args: {} }]), ctx(), {
        source,
        text: q,
      });
      expect(out.reply.proposal?.action).toBe('lighter');
      expect(out.reply.intent).toBe('lighter');
      expect(out.reply.source).toBe(source);
      expect(out.reply).not.toHaveProperty('state');
      expect(out.call).toEqual({ name: 'lighterToday', args: {} });
      expect(out.trace.action).toBe('lighterToday');
    });

    it('no text → the tool reply', () => {
      const out = modelReplyFor(reply('', [{ name: 'avoidBodyArea', args: { area: 'chest' } }]), ctx(), {
        source,
        text: q,
      });
      expect(out.reply.reply).toBe("Here's what I'd change.");
    });

    it('an invalid call → COULDNT_DO + TRY_THESE + the closest chips; trace keeps the arg name', () => {
      const out = modelReplyFor(
        reply('On it.', [{ name: 'postponeSession', args: { to: 'next push day' } }]),
        ctx(),
        { source, text: 'yes go ahead' },
      );
      expect(out.reply.reply).toBe(`${COULDNT_DO} ${TRY_THESE}`);
      expect(out.reply.intent).toBe('help');
      expect(out.reply.chips.slice(0, 2).map((c) => c.id)).toEqual(['doToday', 'notToday']);
      expect(out.trace.calls).toEqual([
        { name: 'postponeSession', ok: false, fail: 'invalidArgs', arg: 'to' },
      ]);
      expect(out.trace.replaced).toBe(false);
    });

    it('a refusal shows our own reason; mid-workout only the workout chips', () => {
      const r = modelReplyFor(
        reply('Swapped.', [{ name: 'swapExercise', args: { exerciseId: 'Made_Up_Lift' } }]),
        ctx(),
        { source, text: q },
      );
      expect(r.reply.reply).toBe(`I don't know that exercise. ${TRY_THESE}`);
      const w = modelReplyFor(reply('', [{ name: 'deloadWeek', args: {} }]), ctx([], { phase: 'workout' }), {
        source,
        text: q,
      });
      expect(w.reply.reply).toBe(`${MID_WORKOUT_REASON} ${TRY_THESE}`);
      expect(w.reply.chips.map((c) => c.id)).toEqual(['easyOn', 'lighter', 'swap']);
    });

    it('two calls → the first as the proposal, the second as a chip; a bad second is dropped', () => {
      const out = modelReplyFor(
        reply('Two ideas.', [
          { name: 'lighterToday', args: {} },
          { name: 'avoidBodyArea', args: { area: 'chest' } },
        ]),
        ctx(),
        { source, text: q },
      );
      expect(out.reply.proposal?.action).toBe('lighter');
      expect(out.reply.chips).toEqual([{ id: 'chest', label: 'Go easy on chest' }]);
      const bad = modelReplyFor(
        reply('Two ideas.', [
          { name: 'lighterToday', args: {} },
          { name: 'swapExercise', args: { exerciseId: 'Nope_Nope' } },
        ]),
        ctx(),
        { source, text: q },
      );
      expect(bad.reply.chips).toEqual([]);
    });

    it('read-only calls are ignored', () => {
      const out = modelReplyFor(reply('You did 2 of 6.', [{ name: 'weekSummary', args: {} }]), ctx(), {
        source,
        text: 'How am I doing?',
      });
      expect(out.reply.proposal).toBeUndefined();
      expect(out.reply.reply).toBe('You did 2 of 6.');
      expect(out.trace.calls).toEqual([]);
    });

    it('never sets usedHealth (the caller decides) and every reply passes the copy check', () => {
      const cases: [string, ToolCall[]][] = [
        ['Fine.', []],
        ['', [{ name: 'swapExercise', args: { exerciseId: 'Nope' } }]],
        ['We could rest it for two weeks and take ibuprofen.', []],
      ];
      for (const [t, calls] of cases) {
        const out = modelReplyFor(reply(t, calls), ctx(), { source, text: 'anything' });
        expect(checkCopy(out.reply.reply).ok, out.reply.reply).toBe(true);
        expect(out.reply).not.toHaveProperty('usedHealth');
      }
    });
  });

describe('modelResponse (junk guard)', () => {
  it('keeps text and well-formed calls', () => {
    expect(
      modelResponse({
        text: '  Hi. ',
        toolCalls: [{ name: 'lighterToday', args: {} }, { name: 'x', args: 'y' }, null],
      }),
    ).toEqual({ text: 'Hi.', toolCalls: [{ name: 'lighterToday', args: {} }] });
  });

  it('junk or empty → BrainError other', () => {
    for (const junk of [null, 3, { text: 3, toolCalls: [] }, { text: '', toolCalls: [] }]) {
      expect(() => modelResponse(junk)).toThrow(BrainError);
      try {
        modelResponse(junk);
      } catch (e) {
        expect((e as BrainError).code).toBe('other');
      }
    }
  });
});

describe('no network', () => {
  it('modelReply.ts mentions no fetch, XMLHttpRequest, WebSocket or sendBeacon', () => {
    const src = readFileSync(new URL('./modelReply.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/);
  });
});
