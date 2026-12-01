/**
 * M12 slice 3 task 4: the Claude Messages API request body (docs/ios-setup.md "Slice 3 API
 * notes"). Pure: `buildClaudeRequest(input, opts)` → `{ body, sends }`. The GymClaude plugin posts
 * `JSON.stringify(body)` and adds the key and headers itself; nothing here knows a URL or a key.
 *
 * Body: `{ model, max_tokens, system, tools, tool_choice: auto, output_config: { effort: 'low' },
 * messages, fallbacks? }`, keys in that order, nothing else. Never `temperature` / `top_p` /
 * `top_k`, `thinking`, a forced `tool_choice` or an assistant-last message. `fallbacks:
 * 'default'` only when asked and the model has a server-side refusal fallback (never Haiku).
 *
 * Caching: render order is tools → system → messages, and the one breakpoint sits on the
 * instructions block, so the stable tools + instructions prefix caches; the daily context block
 * comes after it. Same input → byte-identical body.
 *
 * Tools: the propose tools of TRAINER_TOOLS in contract order, `{ name, description,
 * input_schema }`; the 4 read-only tools are not offered: their results are inline in the context
 * block ("Look-ups:"). No `strict` (our schemas have optional args; docs/ios-setup.md task 1 (c)
 * is open; validateArgs stays the guard).
 *
 * Messages: the last ≤ 8 turns (no `usedHealth`, no check-in or card-only turns, the echo of the
 * new message dropped), coach → assistant, each ≤ 600 chars, leading assistant turns dropped,
 * same-role neighbours joined, the new message (≤ 1,000 chars) last as `user`.
 *
 * Context: serializeContext with `brain: 'claude'`, `budgetChars` 8,000 and `turns: false`
 * (field by field: never Health, card reasons, body data, measurements, photos, check-ins, notes,
 * the dev log, SetLog.hr / .head). The intake's own-words goal and the "Lighter today?" card are
 * also stripped here before serializing (M12-s3-q5; belt and braces). `sends` lists the
 * CLAUDE_SENDS ids the body carries (sends.ts), so the explain card stays honest (tested).
 */
import type { ChatMessage, ClaudeModelId } from '../../types';
import { TRAINER_TOOLS, type ToolParams } from '../tools';
import { cleanTurnText, serializeContext, type BrainInput } from '../brain/context';
import { readToolResults } from '../brain/readTools';
import { claudeModel } from './models';

/** Provisional: Claude's context block budget in characters (models.ts HEAVY_REQUEST_CHARS). */
export const CLAUDE_CONTEXT_BUDGET_CHARS = 8000;
/** The inline read-tool results ("Look-ups:"), whole results only, in a fixed order. */
export const CLAUDE_LOOKUPS_MAX_CHARS = 4000;
export const CLAUDE_MAX_TURNS = 8;
export const CLAUDE_TURN_MAX_CHARS = 600;
export const CLAUDE_MESSAGE_MAX_CHARS = 1000;
/** Four short sentences + one tool call + room for adaptive thinking (Decision 2026-12-01). */
export const CLAUDE_MAX_TOKENS = 2048;

export type ClaudeRequestOpts = {
  model: ClaudeModelId;
  maxTokens?: number;
  /** Ask for the server-side refusal fallback (ignored for a model without one). */
  refusalFallback: boolean;
  /** brainInstructions({ …, brain: 'claude' }). */
  instructions: string;
  /** The new user message. */
  message: string;
};

export type ClaudeTool = { name: string; description: string; input_schema: ToolParams };
export type ClaudeMessage = { role: 'user' | 'assistant'; content: string };

export type ClaudeRequestBody = {
  model: ClaudeModelId;
  max_tokens: number;
  system: [
    { type: 'text'; text: string; cache_control: { type: 'ephemeral' } },
    { type: 'text'; text: string },
  ];
  tools: ClaudeTool[];
  tool_choice: { type: 'auto' };
  output_config: { effort: 'low' };
  messages: ClaudeMessage[];
  fallbacks?: 'default';
};

/** A sends.ts CLAUDE_SENDS id. */
export type ClaudeSendId =
  'messages' | 'plan' | 'planChanges' | 'topSets' | 'scores' | 'food' | 'goals' | 'lookups';

export type ClaudeRequest = { body: ClaudeRequestBody; sends: ClaudeSendId[] };

const cut = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1)}…`);

function claudeTools(): ClaudeTool[] {
  return TRAINER_TOOLS.flatMap((t) =>
    t.readOnly ? [] : [{ name: t.name, description: t.description, input_schema: t.parameters }],
  );
}

function withoutEcho(turns: readonly ChatMessage[], text: string): readonly ChatMessage[] {
  const last = turns.at(-1);
  return last && last.role === 'user' && last.text.trim() === text.trim()
    ? turns.slice(0, -1)
    : turns;
}

function claudeMessages(turns: readonly ChatMessage[], message: string): ClaudeMessage[] {
  const kept = withoutEcho(turns, message)
    .filter((t) => t.usedHealth !== true && t.card?.kind !== 'checkIn')
    .flatMap((t) => {
      const text = cleanTurnText(t.text);
      return text === '' ? [] : [{ role: t.role === 'user' ? 'user' : 'assistant', text }];
    })
    .slice(-CLAUDE_MAX_TURNS);
  const first = kept.findIndex((t) => t.role === 'user');
  const out: ClaudeMessage[] = [];
  const push = (role: ClaudeMessage['role'], content: string) => {
    const prev = out.at(-1);
    if (prev && prev.role === role) prev.content = `${prev.content}\n\n${content}`;
    else out.push({ role, content });
  };
  if (first >= 0)
    for (const t of kept.slice(first))
      push(t.role as ClaudeMessage['role'], cut(t.text, CLAUDE_TURN_MAX_CHARS));
  push('user', cut(message.trim(), CLAUDE_MESSAGE_MAX_CHARS));
  return out;
}

/** The read results, whole ones only, in a fixed order, within CLAUDE_LOOKUPS_MAX_CHARS. */
function lookups(input: BrainInput): string[] {
  const results = readToolResults(input);
  const order = [
    'weekSummary',
    'progressSummary',
    'foodIdeas',
    ...Object.keys(results).filter((k) => k.startsWith('exerciseInfo:')),
  ];
  const lines: string[] = [];
  let used = 0;
  for (const key of order) {
    const value = results[key];
    if (value === undefined) continue;
    const line = `${key}: ${value}`;
    if (used + line.length + 1 > CLAUDE_LOOKUPS_MAX_CHARS) continue;
    lines.push(line);
    used += line.length + 1;
  }
  return lines;
}

export function buildClaudeRequest(input: BrainInput, opts: ClaudeRequestOpts): ClaudeRequest {
  if (opts.message.trim() === '') throw new RangeError('message must not be empty');
  // Field by field: only what the Claude context reads (no own-words goal, no card).
  const safe: BrainInput = {
    coach: input.coach,
    turns: [],
    ...(input.goalKind ? { goalKind: input.goalKind } : {}),
    ...(input.goals ? { goals: input.goals } : {}),
    ...(input.howTo ? { howTo: input.howTo } : {}),
    ...(input.cue ? { cue: input.cue } : {}),
  };
  const context = serializeContext(safe, {
    brain: 'claude',
    budgetChars: CLAUDE_CONTEXT_BUDGET_CHARS,
    turns: false,
  });
  const looked = lookups(safe);
  const contextText = [context.text, ...(looked.length > 0 ? ['Look-ups:', ...looked] : [])]
    .filter((l) => l !== '')
    .join('\n');
  const messages = claudeMessages(input.turns, opts.message);

  const sends = new Set<ClaudeSendId>(['messages']);
  for (const s of context.sections) if (s.id !== 'health') sends.add(s.id);
  if (looked.length > 0) sends.add('lookups');

  const body: ClaudeRequestBody = {
    model: opts.model,
    max_tokens: opts.maxTokens ?? CLAUDE_MAX_TOKENS,
    system: [
      { type: 'text', text: opts.instructions, cache_control: { type: 'ephemeral' } },
      { type: 'text', text: contextText },
    ],
    tools: claudeTools(),
    tool_choice: { type: 'auto' },
    output_config: { effort: 'low' },
    messages,
  };
  if (opts.refusalFallback && claudeModel(opts.model).refusalFallback) body.fallbacks = 'default';
  return { body, sends: [...sends] };
}
