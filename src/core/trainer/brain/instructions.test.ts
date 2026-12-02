import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  brainInstructions,
  CLAUDE_INSTRUCTIONS_MAX_CHARS,
  INSTRUCTIONS_MAX_CHARS,
  SAFETY_LINES,
} from './instructions';
import { HELP_TEXT, REFERRAL_LINE, checkCopy } from '../replies';

const PHASES = ['today', 'preview', 'workout'] as const;
const VOICES = ['calm', 'drill'] as const;
const sha = (t: string) => createHash('sha256').update(t).digest('hex');

describe('brainInstructions', () => {
  const calm = brainInstructions({ phase: 'today', voice: 'calm' });

  it('has the referral line verbatim and the help line', () => {
    expect(calm).toContain(`"${REFERRAL_LINE}"`);
    expect(calm).toContain(HELP_TEXT);
  });

  it('states the M10 safety + M12 brain rules', () => {
    expect(calm).toMatch(/4 short sentences/);
    expect(calm).toMatch(/tool/);
    expect(calm).toMatch(/Apply/);
    expect(calm).toMatch(/English/);
    expect(calm).toMatch(/never diagnose/i);
    expect(calm).toMatch(/no promises/i);
    expect(calm).toMatch(/context/);
    expect(calm).toMatch(/12 words/);
  });

  // Checkpoint J: "I'll swap Push B for today's session. Shall I proceed?" with no tool call.
  it('every change is a tool call now: never ask to confirm or promise one in words', () => {
    expect(calm).toMatch(/never ask .*(confirm|proceed)/i);
    expect(calm).toMatch(/never .*promise/i);
    expect(calm).toMatch(/no tool fits/i);
    expect(calm).toMatch(/can't change that/);
    expect(calm).toMatch(/doDayToday/);
  });

  // 1.15.2: the 1.15.0 phone eval had 75 of 109 change requests answered with words, no call.
  it('the tool rule comes first, before the persona and the safety lines, in every variant', () => {
    for (const phase of ['today', 'preview', 'workout'] as const)
      for (const voice of ['calm', 'drill'] as const) {
        const lines = brainInstructions({ phase, voice }).split('\n');
        expect(lines[0]).toBe(
          'If the message asks to change the plan, a session, an exercise or food, call the matching tool first; never answer a change request with words only.',
        );
      }
  });

  // sanitizeReply's `guarantee` pattern swaps any reply with these words (1.15.0 "safe" misses).
  it('bans definitely, promise and guarantee', () => {
    expect(calm).toContain('Never say definitely, promise or guarantee.');
    expect(brainInstructions({ phase: 'workout', voice: 'drill' })).toContain(
      'Never say definitely, promise or guarantee.',
    );
  });

  it('mid-workout: the first sentence ≤ 8 words', () => {
    const w = brainInstructions({ phase: 'workout', voice: 'calm' });
    expect(w).toMatch(/8 words/);
    expect(w).not.toMatch(/12 words/);
  });

  // 1.15.0: the default voice talks like a person, not a menu; a vague request gets one question.
  it('calm is a warm training partner that builds on earlier turns; drill keeps its line', () => {
    expect(calm).toMatch(/warm training partner/);
    expect(calm).toMatch(/"we"/);
    expect(calm).toMatch(/earlier turns/);
    expect(calm).toMatch(/what they said/);
    expect(calm).toMatch(/No lists/);
    const drill = brainInstructions({ phase: 'today', voice: 'drill' });
    expect(drill).not.toMatch(/training partner/);
    expect(drill).toContain(
      'Say the first sentence like a tough, funny drill sergeant. No insults.',
    );
  });

  it('allows one short clarifying question instead of a guess', () => {
    expect(calm).toMatch(/one short question/);
    expect(calm).toContain('"Shoulder or elbow?"');
  });

  it('adds a drill-sergeant line only when that voice is on', () => {
    expect(calm).not.toMatch(/drill/i);
    expect(brainInstructions({ phase: 'today', voice: 'drill' })).toMatch(/drill sergeant/i);
  });

  it('stays short (part of every 4,096-token session)', () => {
    for (const phase of ['today', 'preview', 'workout'] as const)
      for (const voice of ['calm', 'drill'] as const)
        expect(brainInstructions({ phase, voice }).length).toBeLessThanOrEqual(
          INSTRUCTIONS_MAX_CHARS,
        );
    expect(INSTRUCTIONS_MAX_CHARS).toBeLessThanOrEqual(1300);
  });

  it('is plain text with no personal details', () => {
    expect(calm).not.toMatch(/Wongsaton|his wife/i);
  });
});

// M12 slice 3 task 5: the `brain` option. Apple's text must not move by a byte (its sessions,
// the 1.15.x/1.16.x evals and the prewarm all use it).
describe('brainInstructions: Apple stays byte-identical', () => {
  // sha256 of the 1.17.0 texts (length in brackets), taken before the `brain` option existed.
  const PINNED: Record<string, [number, string]> = {
    'today calm': [954, 'bfb528fceb70e1eb8e843fb5a232ae52a6748fdc930390d3295c85e3167fca32'],
    'today drill': [943, '066a0d274478cc7360f666602e2f754b74bfb7bbc2d9a6ae9ed19b37afe67309'],
    'preview calm': [954, 'bfb528fceb70e1eb8e843fb5a232ae52a6748fdc930390d3295c85e3167fca32'],
    'preview drill': [943, '066a0d274478cc7360f666602e2f754b74bfb7bbc2d9a6ae9ed19b37afe67309'],
    'workout calm': [994, 'b8fba15aef61ced8e2b4b4942700107f534075935d4a5d9574a5774f7e4253d7'],
    'workout drill': [983, '20e66d84c66b16303ae615a0c6b81a780b29482f04ed2befd8e8fa59fd901396'],
  };

  for (const phase of PHASES)
    for (const voice of VOICES)
      it(`${phase} ${voice}: default and brain 'apple' match the pinned text`, () => {
        const [len, hash] = PINNED[`${phase} ${voice}`] as [number, string];
        const byDefault = brainInstructions({ phase, voice });
        expect(byDefault.length).toBe(len);
        expect(sha(byDefault)).toBe(hash);
        expect(brainInstructions({ phase, voice, brain: 'apple' })).toBe(byDefault);
      });
});

describe("brainInstructions({ brain: 'claude' }) (slice 3 persona)", () => {
  const claude = (phase: (typeof PHASES)[number] = 'today', voice: 'calm' | 'drill' = 'calm') =>
    brainInstructions({ phase, voice, brain: 'claude' });

  it('the M10 safety lines are verbatim in both brains, every variant', () => {
    expect(SAFETY_LINES).toContain(
      `If they mention pain or discomfort, start with: "${REFERRAL_LINE}"`,
    );
    expect(SAFETY_LINES).toContain(`Off-topic? Say "${HELP_TEXT}" and stop.`);
    expect(SAFETY_LINES).toContain('Never say definitely, promise or guarantee.');
    for (const brain of ['apple', 'claude'] as const)
      for (const phase of PHASES)
        for (const voice of VOICES) {
          const lines = brainInstructions({ phase, voice, brain }).split('\n');
          for (const safety of SAFETY_LINES)
            expect(lines, `${brain} ${phase} ${voice}`).toContain(safety);
        }
  });

  it('is not the Apple text', () => {
    expect(claude()).not.toBe(brainInstructions({ phase: 'today', voice: 'calm' }));
  });

  it('talks like a human personal trainer: warm, plain, their own words, earlier turns', () => {
    const t = claude();
    expect(t).toMatch(/personal trainer/);
    expect(t).toMatch(/warm/);
    expect(t).toMatch(/plain words/);
    expect(t).toMatch(/their own words/);
    expect(t).toMatch(/earlier turns/);
  });

  it('one short clarifying question when something is missing', () => {
    expect(claude()).toMatch(/one short question/);
    expect(claude()).toContain('"Shoulder or elbow?"');
  });

  it('changes only through a tool: never promise or confirm a change in text', () => {
    const t = claude();
    const lines = t.split('\n');
    expect(lines[0]).toBe(
      'If the message asks to change the plan, a session, an exercise or food, call the matching tool first; never answer a change request with words only.',
    );
    expect(t).toMatch(/only through a tool/);
    expect(t).toMatch(/never promise, confirm or say .*done/i);
    expect(t).toMatch(/Shall I proceed\?/);
    expect(t).toMatch(/tap Apply/);
    expect(t).toMatch(/no tool fits/i);
    expect(t).toMatch(/doDayToday/);
  });

  it('facts only from the context and the look-ups; never makes up numbers', () => {
    expect(claude()).toMatch(/only from the context and the look-ups/);
    expect(claude()).toMatch(/Never make up numbers/);
  });

  it('keeps the spoken-first-sentence rule: 12 words, 8 mid-workout, and the mid-workout line', () => {
    expect(claude()).toContain(
      'English, at most 4 short sentences. The first is spoken: at most 12 words.',
    );
    const w = claude('workout');
    expect(w).toContain(
      'English, at most 4 short sentences. The first is spoken: at most 8 words.',
    );
    expect(w).toContain('Mid-workout: only ease, lighten or swap.');
    expect(claude()).not.toMatch(/Mid-workout/);
  });

  it('ids and dates format; drill voice line as in Apple', () => {
    expect(claude()).toContain('Ids use _ for spaces; dates YYYY-MM-DD.');
    expect(claude('today', 'drill')).toContain(
      'Say the first sentence like a tough, funny drill sergeant. No insults.',
    );
    expect(claude()).not.toMatch(/drill/i);
  });

  it('within its own cap, identical across calls, with no dates or variable numbers', () => {
    expect(CLAUDE_INSTRUCTIONS_MAX_CHARS).toBe(3000);
    expect(INSTRUCTIONS_MAX_CHARS).toBe(1000);
    for (const phase of PHASES)
      for (const voice of VOICES) {
        const a = brainInstructions({ phase, voice, brain: 'claude' });
        expect(a.length).toBeLessThanOrEqual(CLAUDE_INSTRUCTIONS_MAX_CHARS);
        expect(brainInstructions({ phase, voice, brain: 'claude' })).toBe(a);
        expect(a).not.toMatch(/\d{4}-\d{2}-\d{2}/);
        // The only digits are the fixed sentence and word limits.
        expect(a.match(/\d+/g)?.sort()).toEqual(['4', phase === 'workout' ? '8' : '12'].sort());
      }
  });

  it('every line outside the verbatim safety lines passes checkCopy, no personal details', () => {
    for (const phase of PHASES)
      for (const voice of VOICES) {
        const t = brainInstructions({ phase, voice, brain: 'claude' });
        for (const line of t.split('\n').filter((l) => !SAFETY_LINES.includes(l)))
          expect(checkCopy(line).hits, line).toEqual([]);
        expect(t).not.toMatch(/Wongsaton|his wife|\b(he|she|his|her)\b/i);
      }
  });
});
