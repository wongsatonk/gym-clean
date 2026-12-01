/**
 * M12 slice 2 / M10 phase B2: the guardrail instructions for a model brain (Apple now, Claude in
 * slice 3). Pure text. M10 "Safety" + M12 "Brains": free answers from the context, facts from the
 * read-only tools, every change through one `propose*` tool and the user's Apply tap, ≤ 4 short
 * sentences, a first sentence short enough to speak (≤ 12 words; ≤ 8 mid-workout), the referral
 * line verbatim, no medical content, no promises, English only. `sanitizeReply` enforces the
 * same rules on every reply; these words only steer the model.
 *
 * Checkpoint J (1.15.0): never ask "Shall I proceed?" or promise a change in words (the model did,
 * with no tool call); "do Push B today" names its tool; one short clarifying question beats a
 * guess; the default voice is a warm training partner that uses the earlier turns (they are in
 * the context text), the drill voice is unchanged.
 *
 * 1.15.2 "Coach acts": change requests the rules read go to the rules (route.ts), so the model
 * mostly sees open chat; when one still asks for a change, the tool rule comes first.
 *
 * Kept short: the text is part of every Apple session's 4,096-token window (context.ts BUDGET).
 *
 * M12 slice 3: `brain: 'claude'` gives Claude's persona (own cap CLAUDE_INSTRUCTIONS_MAX_CHARS);
 * the default stays Apple's 1.17.0 text byte for byte (sha256-pinned in the test). Both carry
 * SAFETY_LINES verbatim.
 */
import { HELP_TEXT, REFERRAL_LINE, SAY_MAX_WORDS, SPOKEN_MAX_WORDS } from '../replies';
import type { CoachPhase } from '../coach';

/** Upper bound for any Apple variant (tested; counted in context.ts BUDGET). */
export const INSTRUCTIONS_MAX_CHARS = 1000;

/**
 * M12 slice 3: Claude's own cap (provisional). Claude's window is far bigger; the text stays
 * short anyway so it reads like one coach, and it is the cached block (request.ts), so it holds
 * no dates or numbers that change.
 */
export const CLAUDE_INSTRUCTIONS_MAX_CHARS = 3000;

export type InstructionOpts = {
  phase: CoachPhase;
  /** The coach voice in Settings; 'drill' = the drill-sergeant persona. */
  voice: 'calm' | 'drill';
  /** M12 slice 3: which model reads it. Default 'apple' (the 1.17.0 text, byte for byte). */
  brain?: 'apple' | 'claude';
};

// 1.15.2: first, so it wins over the persona (1.15.0 eval: 75 of 109 changes got words only).
const TOOL_FIRST =
  'If the message asks to change the plan, a session, an exercise or food, call the matching tool first; never answer a change request with words only.';
const DIAGNOSE =
  'Never diagnose, name a condition, suggest treatment or medicine, or call anything safe. No promises.';
const REFERRAL = `If they mention pain or discomfort, start with: "${REFERRAL_LINE}"`;
const OFF_TOPIC = `Off-topic? Say "${HELP_TEXT}" and stop.`;
// sanitizeReply swaps any reply with these words (the 1.15.0 eval's "safe" misses).
const BANNED = 'Never say definitely, promise or guarantee.';
const IDS = 'Ids use _ for spaces; dates YYYY-MM-DD.';
const CLARIFY = 'Unclear? Ask one short question, like "Shoulder or elbow?"';
const DO_DAY = 'Another plan day today: doDayToday.';
const MID_WORKOUT = 'Mid-workout: only ease, lighten or swap.';
const DRILL = 'Say the first sentence like a tough, funny drill sergeant. No insults.';
const PARTNER = 'Be a warm training partner: plain words, "we", build on what they said. No lists.';

/** The M10 safety lines: verbatim in every brain's instructions (tested). */
export const SAFETY_LINES: readonly string[] = Object.freeze([
  DIAGNOSE,
  REFERRAL,
  OFF_TOPIC,
  BANNED,
]);

const lengthLine = (words: number) =>
  `English, at most 4 short sentences. The first is spoken: at most ${words} words.`;

function appleLines(phase: CoachPhase, words: number): string[] {
  const lines = [
    TOOL_FIRST,
    'You are a strength coach. Use the context, earlier turns and read tools. Never make up numbers.',
    "Never ask to confirm or say it's done: they tap Apply. No tool fits? Say you can't change that; offer the closest.",
    DO_DAY,
    CLARIFY,
    lengthLine(words),
    DIAGNOSE,
    REFERRAL,
    OFF_TOPIC,
    IDS,
    BANNED,
  ];
  if (phase === 'workout') lines.push(MID_WORKOUT);
  return lines;
}

/**
 * M12 slice 3 task 5: Claude builds on the 1.15.0 persona with more room: a human personal
 * trainer, the same tool and safety rules. Facts come from the context block and the look-ups
 * (read results) inlined after it (request.ts).
 */
function claudeLines(phase: CoachPhase, words: number): string[] {
  const lines = [
    TOOL_FIRST,
    'You are a personal trainer chatting with someone in their gym app. Talk like a real person: warm, plain words, and use their own words back. Build on the earlier turns.',
    'Every change to the plan, a session, an exercise or food happens only through a tool call, and they tap Apply to make it. Never promise, confirm or say a change is done in your text, and never ask "Shall I proceed?"',
    "No tool fits? Say you can't change that; offer the closest.",
    DO_DAY,
    "Take facts only from the context and the look-ups below it. Never make up numbers, dates or exercises; if something is not there, say you don't have it.",
    'Unclear or something missing? Ask one short question, like "Shoulder or elbow?"',
    lengthLine(words),
    DIAGNOSE,
    REFERRAL,
    OFF_TOPIC,
    BANNED,
    IDS,
  ];
  if (phase === 'workout') lines.push(MID_WORKOUT);
  return lines;
}

export function brainInstructions(opts: InstructionOpts): string {
  const words = opts.phase === 'workout' ? SAY_MAX_WORDS : SPOKEN_MAX_WORDS;
  const lines =
    opts.brain === 'claude' ? claudeLines(opts.phase, words) : appleLines(opts.phase, words);
  lines.push(opts.voice === 'drill' ? DRILL : PARTNER);
  return lines.join('\n');
}
