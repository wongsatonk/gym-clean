import { describe, expect, it } from 'vitest';
import { HELP_TEXT, checkCopy } from '../replies';
import {
  CLAUDE_OFFER,
  claudeOfferFor,
  claudeOfferShown,
  claudeOutcomeOf,
  type ClaudeOfferInput,
  type ClaudeOfferOutcome,
  type ClaudeOfferState,
} from './offer';

const TODAY = '2026-11-18';
const base = (over: Partial<ClaudeOfferInput> = {}): ClaudeOfferInput => ({
  outcome: 'helpFallback',
  claudeWanted: undefined,
  offer: undefined,
  today: TODAY,
  phase: 'today',
  claude: 'notSetUp',
  ...over,
});
const GENDERED = /\b(he|she|his|her|him|hers)\b/i;

describe('claudeOfferFor (M13c task 6c: when the explain card shows)', () => {
  for (const outcome of ['helpFallback', 'couldntDo', 'unavailable'] as const)
    it(`shows after a can't-answer outcome: ${outcome}`, () => {
      expect(claudeOfferFor(base({ outcome }))).toEqual({ show: true });
    });

  it('never after a real answer', () => {
    expect(claudeOfferFor(base({ outcome: 'answered' }))).toEqual({
      show: false,
      why: 'answered',
    });
  });

  it('never after a red flag, even when everything else would show it', () => {
    expect(claudeOfferFor(base({ outcome: 'redFlag' }))).toEqual({ show: false, why: 'redFlag' });
    expect(claudeOfferFor(base({ outcome: 'redFlag', phase: 'workout' }))).toEqual({
      show: false,
      why: 'redFlag',
    });
  });

  it('never mid-workout', () => {
    expect(claudeOfferFor(base({ phase: 'workout' }))).toEqual({
      show: false,
      why: 'midWorkout',
    });
    expect(claudeOfferFor(base({ phase: 'preview' }))).toEqual({ show: true });
  });

  it("never when the answer is 'no'; 'yes', 'later' and unanswered still see it", () => {
    expect(claudeOfferFor(base({ claudeWanted: 'no' }))).toEqual({
      show: false,
      why: 'declined',
    });
    for (const claudeWanted of ['yes', 'later', undefined] as const)
      expect(claudeOfferFor(base({ claudeWanted })), String(claudeWanted)).toEqual({
        show: true,
      });
  });

  it('once a day: not again on the day it last showed, again the next day', () => {
    const offer = claudeOfferShown(TODAY);
    expect(offer).toEqual({ lastShownDate: TODAY });
    expect(claudeOfferFor(base({ offer }))).toEqual({ show: false, why: 'shownToday' });
    expect(claudeOfferFor(base({ offer, today: '2026-11-19' }))).toEqual({ show: true });
    // A date from the future (clock change) also counts as shown: never twice in a row.
    expect(claudeOfferFor(base({ offer: { lastShownDate: '2026-11-20' } }))).toEqual({
      show: false,
      why: 'shownToday',
    });
    expect(claudeOfferFor(base({ offer: {} }))).toEqual({ show: true });
  });

  it('rejects a malformed day', () => {
    expect(() => claudeOfferFor(base({ today: '18/11/2026' }))).toThrow(RangeError);
    expect(() => claudeOfferShown('2026-11-1')).toThrow(RangeError);
  });

  it('red flag beats every other reason, then the answer, then mid-workout, then no, then today', () => {
    const all = base({
      outcome: 'answered',
      phase: 'workout',
      claudeWanted: 'no',
      offer: { lastShownDate: TODAY },
    });
    expect(claudeOfferFor(all)).toEqual({ show: false, why: 'answered' });
    expect(claudeOfferFor({ ...all, outcome: 'couldntDo' })).toEqual({
      show: false,
      why: 'midWorkout',
    });
    expect(claudeOfferFor({ ...all, outcome: 'couldntDo', phase: 'today' })).toEqual({
      show: false,
      why: 'declined',
    });
    expect(
      claudeOfferFor({ ...all, outcome: 'couldntDo', phase: 'today', claudeWanted: 'later' }),
    ).toEqual({ show: false, why: 'shownToday' });
  });
});

describe('claudeOfferFor in slice 3: the Claude state (task 4b)', () => {
  const STATES: readonly ClaudeOfferState[] = ['notSetUp', 'available', 'unavailable', 'notNative'];
  const SKIP: Record<Exclude<ClaudeOfferState, 'notSetUp'>, string> = {
    available: 'claudeReady',
    unavailable: 'claudeUnavailable',
    notNative: 'notNative',
  };

  it('shows only while Claude is not set up (iPhone app, off or no key)', () => {
    for (const outcome of ['helpFallback', 'couldntDo', 'unavailable'] as const)
      for (const claude of STATES) {
        const want = claude === 'notSetUp' ? { show: true } : { show: false, why: SKIP[claude] };
        expect(claudeOfferFor(base({ outcome, claude })), `${outcome} ${claude}`).toEqual(want);
      }
  });

  it('a missing state reads as notSetUp (1.17.0 callers, until main passes it)', () => {
    const old: ClaudeOfferInput = base();
    delete old.claude;
    expect(claudeOfferFor(old)).toEqual({ show: true });
  });

  it('the existing rules still hold in the one state that can show it', () => {
    const c = { claude: 'notSetUp' } as const;
    expect(claudeOfferFor(base({ ...c, phase: 'workout' }))).toEqual({
      show: false,
      why: 'midWorkout',
    });
    expect(claudeOfferFor(base({ ...c, claudeWanted: 'no' }))).toEqual({
      show: false,
      why: 'declined',
    });
    expect(claudeOfferFor(base({ ...c, offer: { lastShownDate: TODAY } }))).toEqual({
      show: false,
      why: 'shownToday',
    });
  });

  it('red flag and a real answer still win over every Claude state', () => {
    for (const claude of STATES) {
      expect(claudeOfferFor(base({ outcome: 'redFlag', claude }))).toEqual({
        show: false,
        why: 'redFlag',
      });
      expect(claudeOfferFor(base({ outcome: 'answered', claude }))).toEqual({
        show: false,
        why: 'answered',
      });
    }
  });

  it('a set-up, unavailable or PWA Claude wins over mid-workout, no and shown today', () => {
    const blocked = base({ phase: 'workout', claudeWanted: 'no', offer: { lastShownDate: TODAY } });
    for (const claude of ['available', 'unavailable', 'notNative'] as const)
      expect(claudeOfferFor({ ...blocked, claude })).toEqual({ show: false, why: SKIP[claude] });
  });
});

describe('claudeOutcomeOf (a coach reply → outcome)', () => {
  const reply = (over: Partial<Parameters<typeof claudeOutcomeOf>[0]> = {}) => ({
    reply: 'Here is your week.',
    source: 'rules' as const,
    safety: 'none' as const,
    ...over,
  });
  const COULDNT = "I couldn't make that change. Try one of these:";

  const cases: [string, Parameters<typeof claudeOutcomeOf>[0], ClaudeOfferOutcome][] = [
    ['a plain answer', reply(), 'answered'],
    ['the rules help fallback', reply({ reply: `${HELP_TEXT}` }), 'helpFallback'],
    [
      'the help fallback after a skipped model brain',
      reply({ reply: HELP_TEXT, note: 'Answered by Quick replies: Apple Intelligence is off.' }),
      'unavailable',
    ],
    ['Apple could not make the change', reply({ reply: COULDNT, source: 'apple' }), 'couldntDo'],
    ['a red flag', reply({ reply: 'Stop.', safety: 'redFlag' }), 'redFlag'],
    ['a red flag that reads like help', reply({ reply: HELP_TEXT, safety: 'redFlag' }), 'redFlag'],
    ['a chip tap, even on the help line', reply({ reply: HELP_TEXT, source: 'chip' }), 'answered'],
    ['a proposal is an answer', reply({ reply: HELP_TEXT, proposal: {} as never }), 'answered'],
    ['food ideas are an answer', reply({ reply: HELP_TEXT, foods: [] }), 'answered'],
  ];
  for (const [name, r, want] of cases)
    it(name, () => {
      expect(claudeOutcomeOf(r, { couldntDo: ["I couldn't make that change."] })).toBe(want);
    });

  it('without the couldntDo lines a failed-call reply reads as an answer (the caller passes them)', () => {
    expect(claudeOutcomeOf(reply({ reply: COULDNT, source: 'apple' }))).toBe('answered');
  });
});

describe('CLAUDE_OFFER copy', () => {
  it('slice 3: the button sets Claude up (Settings → Claude coach), the key note stays', () => {
    expect(CLAUDE_OFFER.setUp).toBe('Set up Claude coach');
    expect(CLAUDE_OFFER.keyNote).toBe("Your key isn't set up yet.");
  });

  it("keeps 1.16.0's wanted line only until the card moves to setUp (task 15b)", () => {
    expect(CLAUDE_OFFER.wanted).toBe("Tell me when it's ready");
  });

  it('has the title, the why line, the key note and the two actions', () => {
    expect(CLAUDE_OFFER.title).toBe('Claude could help with this');
    expect(CLAUDE_OFFER.keyNote).toBe("Your key isn't set up yet.");
    expect(CLAUDE_OFFER.sendsHead).toBe('What would be sent');
    expect(CLAUDE_OFFER.neverHead).toBe('Never sent');
    expect(CLAUDE_OFFER.dismiss).toBe('Not now');
    expect(CLAUDE_OFFER.why).toMatch(/Anthropic/);
    expect(CLAUDE_OFFER.why).toMatch(/Nothing is sent/);
  });

  it('every string passes checkCopy and the anyone-scan', () => {
    for (const [k, v] of Object.entries(CLAUDE_OFFER)) {
      expect(checkCopy(v).hits, k).toEqual([]);
      expect(v, k).not.toMatch(GENDERED);
    }
    expect(Object.isFrozen(CLAUDE_OFFER)).toBe(true);
  });
});
