import { describe, expect, it } from 'vitest';
import type { ClaudeModelId } from '../../types';
import { checkCopy } from '../replies';
import { TRAINER_TOOLS } from '../tools';
import {
  CLAUDE_MODELS,
  CLAUDE_PRICES_CHECKED_ON,
  DEFAULT_CLAUDE_MODEL,
  HAIKU_LOW_TIER_MAX_TOKENS,
  HEAVY_REQUEST_CHARS,
  TYPICAL_QUESTION,
  aboutUsd,
  claudeModel,
  costEstimate,
  isClaudeModelId,
  perHundredQuestions,
  pricedModel,
  replyCost,
} from './models';

const ZERO = {
  requests: 0,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

describe('CLAUDE_MODELS (docs/ios-setup.md "Slice 3 API notes", checked 2026-12-01)', () => {
  it('has the three ids in cheapest → best order, with labels', () => {
    expect(CLAUDE_MODELS.map((m) => [m.id, m.label])).toEqual([
      ['claude-haiku-5-5', 'Fast and cheapest'],
      ['claude-sonnet-5-5', 'Natural, mid cost'],
      ['claude-opus-5-5', 'Best, most expensive'],
    ]);
  });

  it('prices are US$ per million tokens: input / output / cache read / cache write 5 min', () => {
    const p = Object.fromEntries(CLAUDE_MODELS.map((m) => [m.id, m.price]));
    expect(p['claude-haiku-5-5']).toEqual({
      input: 0.1,
      output: 0.5,
      cacheRead: 0.01,
      cacheWrite: 0.125,
    });
    expect(p['claude-sonnet-5-5']).toEqual({
      input: 2,
      output: 10,
      cacheRead: 0.1,
      cacheWrite: 2.5,
    });
    expect(p['claude-opus-5-5']).toEqual({ input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 });
  });

  it('cache write (5 min) is 1.25× input on every model', () => {
    for (const m of CLAUDE_MODELS) expect(m.price.cacheWrite).toBeCloseTo(m.price.input * 1.25, 9);
  });

  it('carries the check date', () => {
    expect(CLAUDE_PRICES_CHECKED_ON).toBe('2026-12-01');
    for (const m of CLAUDE_MODELS) expect(m.checkedOn).toBe('2026-12-01');
  });

  it('refusalFallback: Sonnet and Opus yes, Haiku no (no server-side fallback)', () => {
    expect(claudeModel('claude-haiku-5-5').refusalFallback).toBe(false);
    expect(claudeModel('claude-sonnet-5-5').refusalFallback).toBe(true);
    expect(claudeModel('claude-opus-5-5').refusalFallback).toBe(true);
  });

  it('the default is Sonnet (M12-s3-q3)', () => {
    expect(DEFAULT_CLAUDE_MODEL).toBe('claude-sonnet-5-5');
  });

  it('is frozen data', () => {
    expect(Object.isFrozen(CLAUDE_MODELS)).toBe(true);
    for (const m of CLAUDE_MODELS) {
      expect(Object.isFrozen(m)).toBe(true);
      expect(Object.isFrozen(m.price)).toBe(true);
    }
  });

  it('labels pass checkCopy', () => {
    for (const m of CLAUDE_MODELS) expect(checkCopy(m.label).hits, m.label).toEqual([]);
  });

  it('isClaudeModelId accepts exactly the three ids', () => {
    for (const m of CLAUDE_MODELS) expect(isClaudeModelId(m.id)).toBe(true);
    for (const v of ['claude-sonnet-5-5-20261201', 'claude-sonnet-4-5', '', 7, undefined])
      expect(isClaudeModelId(v)).toBe(false);
  });
});

describe('pricing an unknown or missing model', () => {
  it('claudeModel: an unknown id is priced as the most expensive (never under-reports)', () => {
    expect(claudeModel('claude-mystery-9').price).toEqual(claudeModel('claude-opus-5-5').price);
    expect(claudeModel('').id).toBe('claude-opus-5-5');
  });

  it('pricedModel: the model that answered wins, else the one asked for', () => {
    expect(pricedModel('claude-opus-5-5', 'claude-sonnet-5-5')).toBe('claude-opus-5-5');
    expect(pricedModel(undefined, 'claude-haiku-5-5')).toBe('claude-haiku-5-5');
    expect(pricedModel('claude-unknown', 'claude-haiku-5-5')).toBe('claude-opus-5-5');
  });
});

describe('costEstimate (US$, rounded up to the cent)', () => {
  it('prices each token kind separately on known numbers', () => {
    // Sonnet: 1M input = 2.00; 100K output = 1.00; 1M cache read = 0.10; 200K cache write = 0.50.
    const t = {
      requests: 3,
      inputTokens: 1_000_000,
      outputTokens: 100_000,
      cacheReadTokens: 1_000_000,
      cacheWriteTokens: 200_000,
    };
    expect(costEstimate(t, 'claude-sonnet-5-5')).toBe(3.6);
    // Haiku: 0.10 + 0.05 + 0.01 + 0.025 = 0.185 → 0.19 (rounded up).
    expect(costEstimate(t, 'claude-haiku-5-5')).toBe(0.19);
    // Opus: 4 + 2 + 0.2 + 1 = 7.20.
    expect(costEstimate(t, 'claude-opus-5-5')).toBe(7.2);
  });

  it('cache reads and writes are not priced as input', () => {
    const reads = { ...ZERO, cacheReadTokens: 1_000_000 };
    const writes = { ...ZERO, cacheWriteTokens: 1_000_000 };
    const input = { ...ZERO, inputTokens: 1_000_000 };
    expect(costEstimate(reads, 'claude-sonnet-5-5')).toBe(0.1);
    expect(costEstimate(writes, 'claude-sonnet-5-5')).toBe(2.5);
    expect(costEstimate(input, 'claude-sonnet-5-5')).toBe(2);
  });

  it('any spend rounds up to at least one cent; nothing costs 0', () => {
    expect(costEstimate({ ...ZERO, inputTokens: 1 }, 'claude-haiku-5-5')).toBe(0.01);
    expect(costEstimate(ZERO, 'claude-opus-5-5')).toBe(0);
  });

  it('exact cents are not bumped by float noise', () => {
    // 0.1 + 0.2 style sums: Haiku 1.1M input = 0.11 exactly.
    expect(costEstimate({ ...ZERO, inputTokens: 1_100_000 }, 'claude-haiku-5-5')).toBe(0.11);
    expect(costEstimate({ ...ZERO, outputTokens: 70_000 }, 'claude-sonnet-5-5')).toBe(0.7);
  });

  it('an unknown model id is priced as Opus', () => {
    const t = { ...ZERO, inputTokens: 10_000, outputTokens: 1_000 };
    expect(costEstimate(t, 'claude-future-6')).toBe(costEstimate(t, 'claude-opus-5-5'));
  });

  it('junk token counts count as 0', () => {
    const t = { ...ZERO, inputTokens: Number.NaN, outputTokens: -5 };
    expect(costEstimate(t, 'claude-opus-5-5')).toBe(0);
  });
});

describe('aboutUsd', () => {
  it('formats as "about US$x.xx"', () => {
    expect(aboutUsd(0.12)).toBe('about US$0.12');
    expect(aboutUsd(3.6)).toBe('about US$3.60');
    expect(aboutUsd(12)).toBe('about US$12.00');
    expect(aboutUsd(0)).toBe('US$0.00');
  });
});

describe('perHundredQuestions (the picker line)', () => {
  it('is built from the provisional typical question kept as data', () => {
    const per = (id: ClaudeModelId) =>
      costEstimate(
        {
          requests: 100,
          inputTokens: TYPICAL_QUESTION.inputTokens * 100,
          outputTokens: TYPICAL_QUESTION.outputTokens * 100,
          cacheReadTokens: TYPICAL_QUESTION.cacheReadTokens * 100,
          cacheWriteTokens: TYPICAL_QUESTION.cacheWriteTokens * 100,
        },
        id,
      );
    for (const m of CLAUDE_MODELS) expect(perHundredQuestions(m.id)).toBe(per(m.id));
  });

  it('ranks Haiku < Sonnet < Opus, all above zero', () => {
    const [h, s, o] = CLAUDE_MODELS.map((m) => perHundredQuestions(m.id));
    expect(h).toBeGreaterThan(0);
    expect(h).toBeLessThan(s as number);
    expect(s).toBeLessThan(o as number);
  });

  it('known numbers for the current typical question', () => {
    expect(TYPICAL_QUESTION).toEqual({
      inputTokens: 2500,
      outputTokens: 300,
      cacheReadTokens: 2000,
      cacheWriteTokens: 1000,
    });
    // Sonnet per question: 2500×2 + 300×10 + 2000×0.1 + 1000×2.5 = 10,700 µ$ → ×100 = 1.07.
    expect(perHundredQuestions('claude-sonnet-5-5')).toBe(1.07);
    // Haiku: 250 + 150 + 20 + 125 = 545 µ$ → 0.0545 → 0.06.
    expect(perHundredQuestions('claude-haiku-5-5')).toBe(0.06);
    expect(perHundredQuestions('claude-opus-5-5')).toBe(2.14);
  });
});

describe("Haiku's > 100K-token price tier is not modelled", () => {
  it('a heavy request stays well under 100K tokens (even at 2 chars per token)', () => {
    const toolsChars = JSON.stringify(TRAINER_TOOLS).length;
    const chars = toolsChars + HEAVY_REQUEST_CHARS;
    expect(HAIKU_LOW_TIER_MAX_TOKENS).toBe(100_000);
    expect(Math.ceil(chars / 2)).toBeLessThan(HAIKU_LOW_TIER_MAX_TOKENS / 2);
  });
});

describe('replyCost (M12 slice 3 task 10: price a reply by the model(s) that answered)', () => {
  const u = (inputTokens: number, outputTokens: number) => ({
    requests: 1,
    inputTokens,
    outputTokens,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  });

  it('no attempts: the usage priced by the answering model, else the asked one', () => {
    expect(replyCost({ usage: u(1e6, 0), model: 'claude-opus-5-5' }, 'claude-haiku-5-5')).toBe(4);
    expect(replyCost({ usage: u(1e6, 0) }, 'claude-haiku-5-5')).toBe(0.1);
  });

  it('attempts: each priced by its own model and added (unknown → the most expensive)', () => {
    const cost = replyCost(
      {
        usage: u(3e6, 1e6),
        model: 'claude-opus-5-5',
        attempts: [
          { model: 'claude-sonnet-5-5', usage: u(1e6, 0) },
          { model: 'claude-opus-5-5', usage: u(1e6, 1e6) },
          { usage: u(1e6, 0) },
        ],
      },
      'claude-sonnet-5-5',
    );
    // Sonnet 2 + Opus (4 + 20) + the unnamed attempt at the asked model (Sonnet 2).
    expect(cost).toBe(28);
    expect(
      replyCost(
        { usage: u(0, 0), attempts: [{ model: 'claude-future-9', usage: u(1e6, 0) }] },
        'claude-haiku-5-5',
      ),
    ).toBe(4);
  });
});
