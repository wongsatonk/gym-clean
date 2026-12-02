/**
 * M12 slice 3 task 8: the routing and reply mapping every model brain shares (Apple, Claude).
 *
 * - `routeFirst` runs core `routeMessage` before any model call: a red flag → only the red-flag
 *   line (source = the brain, never a proposal); empty text, Thai and a change the rules read →
 *   the `handle()` card (`source: 'rules'`); a question about the user's own saved numbers →
 *   `answerFact` (`source: 'rules'`; no data → null, the model answers). Null = ask the model.
 *   `skip: 'actionsAndFacts'` (Ask Claude instead) sends Thai, changes and facts to the model but
 *   still answers red flags and empty text here: a red flag never reaches any model.
 * - `modelReplyFor` maps the model's `{ text, toolCalls }` to a `BrainReply`: sanitize always; the
 *   first valid `propose*` call → the Proposal via core `runToolCall` (Apply stays the user's tap);
 *   a failed one → our own reason (refusals) or COULDNT_DO, then TRY_THESE + chips; a second valid
 *   call → a chip (CALL_CHIP); read-only calls ignored (their results were passed in); `say` via
 *   `sayFor`. It never sets `usedHealth` (Apple adds it; Claude never sees Health).
 *
 * Traces hold ids and numbers only, never text. No network here.
 */
import { handle, matchText, QUICK_CHIPS, type CoachChip } from '../../core/trainer/coach';
import { normalizeText, type Intent } from '../../core/trainer/intents';
import { routeMessage, type RouteWhy } from '../../core/trainer/brain/route';
import {
  runToolCall,
  TRAINER_TOOLS,
  type ToolFailKind,
  type ToolOutcome,
} from '../../core/trainer/tools';
import { shortOptionFor } from '../../core/trainer/actions/shortOnTime';
import type { BrainInput, LighterCard } from '../../core/trainer/brain/context';
import { sanitizeReply } from '../../core/trainer/brain/sanitize';
import { answerFact } from '../../core/trainer/brain/facts';
import { sayFor } from '../../core/trainer/speakRules';
import type {
  BodyArea,
  BrainContext,
  BrainReply,
  ChatMessage,
  Goal,
  GoalKind,
  ProposalAction,
  ToolCall,
} from '../../core/types';
import { cueFor, exerciseName, howToFor } from '../catalog';
import { BrainError } from './notes';

/** The model brain that answered (routed rules answers say `'rules'`). */
export type ModelSource = 'apple' | 'claude';

/** What the app knows beyond the BrainContext; read on every ask (settings can change). */
export type ModelExtras = {
  /** Today's "Lighter today?" card, if it shows. */
  lighterCard?: LighterCard | null;
  goalKind?: GoalKind;
  goalText?: string;
  goals?: readonly Goal[];
  /** settings 'coach'.appleCardReasons (M12-q1); undefined = true. */
  appleCardReasons?: boolean;
  /** The coach voice (Settings); default calm. */
  voice?: 'calm' | 'drill';
};

export type InputDeps = {
  extras?: (ctx: BrainContext) => ModelExtras | Promise<ModelExtras>;
  /** Defaults: src/data/catalog howToFor / cueFor. */
  howTo?: BrainInput['howTo'];
  cue?: BrainInput['cue'];
};

export type BuiltInput = { input: BrainInput; extras: ModelExtras };
/** Builds the BrainInput on first call only (the extras are read once per ask). */
export type InputLoader = () => Promise<BuiltInput>;

/**
 * The reply when the model's call doesn't fit the schema (or names no tool): the validation
 * reason is never shown (Checkpoint J showed "Bad to." garbled); the trace keeps its kind + arg.
 */
export const COULDNT_DO = "I couldn't make that change.";
/** Ends every failed-call reply; the chips follow. */
export const TRY_THESE = 'Try one of these:';
/** Shown copy per failure kind: our own reason text, or COULDNT_DO for a malformed call. */
const SHOWS_REASON: ReadonlySet<ToolFailKind> = new Set(['refused', 'midWorkout', 'redFlag']);
/** Most extra tool calls turned into chips. */
const MAX_CALL_CHIPS = 2;

/** Dev log / eval trace: ids and numbers only, never text. */
export type ModelTrace = {
  latencyMs: number;
  /** The tool name of the proposal shown, or 'none'. */
  action: string;
  /**
   * Every propose call the model made, in order, and whether it validated; a failed one has its
   * kind and, for invalidArgs, the arg name (an id or '?'), never the reason text.
   */
  calls: { name: string; ok: boolean; fail?: ToolFailKind; arg?: string }[];
  /** sanitizeReply swapped the model's text. */
  replaced: boolean;
  hits: string[];
  usedHealth: boolean;
  /** Answered by the rules without asking the model because of a red flag. */
  redFlag: boolean;
  /** 1.15.2: who answered (route.ts); `why` only for the rules. */
  route: 'rules' | 'model';
  why?: RouteWhy;
};

export type ModelAnswer = {
  reply: BrainReply;
  trace: ModelTrace;
  /** The first propose call (name + schema-checked args), for the eval's args check. */
  call?: ToolCall;
};

/** The model's part of the trace (the caller adds latency, usedHealth and the route). */
export type ModelReplyTrace = Pick<ModelTrace, 'action' | 'calls' | 'replaced' | 'hits'>;

const ACTION_INTENT: Record<ProposalAction, Intent> = {
  postpone: 'postpone',
  avoidArea: 'avoidArea',
  lighter: 'lighter',
  deload: 'deload',
  swap: 'swap',
  stall: 'stall',
  food: 'food',
  focusBlock: 'focusBlock',
  shortOnTime: 'shortOnTime',
  starterPlan: 'help',
  easyOn: 'avoidArea',
  doToday: 'doToday',
};

const PROPOSE_TOOLS = new Map(
  TRAINER_TOOLS.flatMap((t) => (t.readOnly ? [] : [[t.name, t] as const])),
);

const WORKOUT_CHIPS = new Set(['easyOn', 'lighter', 'swap']);

function quickChips(workout: boolean): CoachChip[] {
  return QUICK_CHIPS.filter((c) => !workout || WORKOUT_CHIPS.has(c.id)).map((c) => ({ ...c }));
}

/** After a failed call to a tool: the closest options first (data), then the quick chips. */
const CLOSEST_CHIPS: Record<string, readonly CoachChip[]> = {
  postponeSession: [
    { id: 'doToday', label: 'Do another day today' },
    { id: 'notToday', label: 'Not today' },
  ],
  doDayToday: [{ id: 'doToday', label: 'Do another day today' }],
};

function failChips(toolName: string, workout: boolean): CoachChip[] {
  const out: CoachChip[] = [];
  for (const c of [...(workout ? [] : (CLOSEST_CHIPS[toolName] ?? [])), ...quickChips(workout)])
    if (!out.some((x) => x.id === c.id)) out.push({ ...c });
  return out;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** A validated extra tool call as a follow-up chip (labels as data). */
const CALL_CHIP: Record<string, (a: Record<string, unknown>) => CoachChip | null> = {
  postponeSession: (a) => {
    const from = str(a.from);
    const to = str(a.to);
    if (from !== undefined || to !== undefined)
      return {
        id: 'moveDay',
        label: 'Move that day',
        args: { ...(from && { from }), ...(to && { to }) },
      };
    const mode = a.mode === 'pushWeek' ? 'pushWeek' : 'useRestDay';
    return {
      id: 'postponeMode',
      label: mode === 'pushWeek' ? 'Push the week' : 'Use the rest day',
      args: { mode },
    };
  },
  avoidBodyArea: (a) => {
    const area = str(a.area) as BodyArea | undefined;
    return area ? { id: area, label: `Go easy on ${area}` } : null;
  },
  lighterToday: () => ({ id: 'lighter', label: 'Lighter today' }),
  deloadWeek: () => ({ id: 'deload', label: 'Lighter week' }),
  swapExercise: (a) => {
    const exerciseId = str(a.exerciseId);
    if (!exerciseId) return null;
    const toId = str(a.toId);
    const scope = a.scope === 'plan' || a.scope === 'today' ? a.scope : undefined;
    const label = `Swap ${exerciseName(exerciseId)}`;
    return toId
      ? { id: 'swapTo', label, args: { exerciseId, toId, ...(scope && { scope }) } }
      : { id: 'pickExercise', label, args: { exerciseId, ...(scope && { scope }) } };
  },
  adjustStalledExercise: (a) => {
    const exerciseId = str(a.exerciseId);
    const option = a.option === 'lighter' || a.option === 'addSet' ? a.option : undefined;
    return exerciseId && option
      ? { id: 'stallFix', label: 'Get past this plateau', args: { exerciseId, option } }
      : { id: 'adjustPlan', label: 'Get past a plateau' };
  },
  suggestFood: () => ({ id: 'food', label: 'Food ideas' }),
  proposeFocusBlock: (a) => {
    const group = str(a.group) as BodyArea | undefined;
    if (!group || typeof a.weeks !== 'number' || !Array.isArray(a.weekdays)) return null;
    return {
      id: 'focusBlock',
      label: `Build a ${group} block`,
      args: { group, weeks: a.weeks, weekdays: (a.weekdays as number[]).slice() },
    };
  },
  shortOnTime: (a) => {
    if (typeof a.minutes !== 'number') return null;
    const minutes = shortOptionFor(a.minutes);
    return { id: 'shortOnTime', label: `${minutes}-minute version`, args: { minutes } };
  },
  setEasyOn: () => ({ id: 'easyOn', label: 'Go easy on…' }),
  doDayToday: () => ({ id: 'doToday', label: 'Do another day today' }),
};

function withoutEcho(turns: readonly ChatMessage[], text: string): readonly ChatMessage[] {
  const last = turns.at(-1);
  return last && last.role === 'user' && last.text.trim() === text.trim()
    ? turns.slice(0, -1)
    : turns;
}

/** The BrainInput both the model request and the facts answerer read, built at most once. */
export function inputLoader(text: string, ctx: BrainContext, deps: InputDeps): InputLoader {
  let built: Promise<BuiltInput> | undefined;
  return () => {
    built ??= (async () => {
      const extras = (await deps.extras?.(ctx)) ?? {};
      const input: BrainInput = {
        coach: ctx.coach,
        turns: withoutEcho(ctx.turns, text),
        howTo: deps.howTo ?? howToFor,
        cue: deps.cue ?? cueFor,
        ...(extras.lighterCard ? { lighterCard: extras.lighterCard } : {}),
        ...(extras.goalKind ? { goalKind: extras.goalKind } : {}),
        ...(extras.goalText ? { goalText: extras.goalText } : {}),
        ...(extras.goals ? { goals: extras.goals } : {}),
      };
      return { input, extras };
    })();
    return built;
  };
}

/** A routed (no model) trace. */
function routedTrace(
  why: RouteWhy,
  over: Partial<Pick<ModelTrace, 'action' | 'replaced' | 'hits'>> = {},
): ModelTrace {
  return {
    latencyMs: 0,
    action: 'none',
    calls: [],
    replaced: false,
    hits: [],
    usedHealth: false,
    redFlag: why === 'redFlag',
    route: 'rules',
    why,
    ...over,
  };
}

export type RouteFirstOpts = {
  source: ModelSource;
  /** Ask Claude instead: changes, facts and Thai go to the model (red flags and empty never). */
  skip?: 'actionsAndFacts';
};

/** The routed answer, or null when the model should answer `text`. */
export async function routeFirst(
  text: string,
  ctx: BrainContext,
  load: InputLoader,
  opts: RouteFirstOpts,
): Promise<ModelAnswer | null> {
  const coach = ctx.coach;
  const phase = coach.phase;
  const route = routeMessage(text, coach);
  const match = route.match;
  const safety = match.safety;

  if (route.to === 'model') return null;

  if (route.why === 'redFlag') {
    const rules = handle({ text }, coach);
    const clean = sanitizeReply(rules.reply, 'redFlag', { phase });
    // Never a proposal, food ideas or a block after a red flag (the rules give none anyway).
    const reply: BrainReply = {
      ...rules,
      reply: clean.text,
      safety: 'redFlag',
      source: opts.source,
    };
    delete reply.proposal;
    delete reply.foods;
    delete reply.focusBlock;
    return { reply, trace: routedTrace('redFlag', { hits: clean.hits }) };
  }

  if (opts.skip === 'actionsAndFacts' && route.why !== 'empty') return null;

  if (route.why === 'facts') {
    const { input } = await load();
    const answer = answerFact(route.fact, input, normalizeText(text));
    // No saved data behind the answer: the model answers.
    if (answer === null) return null;
    const clean = sanitizeReply(answer, safety, { phase });
    const reply: BrainReply = {
      reply: clean.text,
      chips: [],
      safety,
      intent: match.intent,
      source: 'rules',
    };
    const say = sayFor({ reply: clean.text }, phase);
    if (say !== undefined) reply.say = say;
    return {
      reply,
      trace: routedTrace('facts', { replaced: clean.replaced, hits: clean.hits }),
    };
  }

  const rules = handle({ text }, coach);
  const clean = sanitizeReply(rules.reply, safety, { phase });
  const reply: BrainReply = { ...rules, reply: clean.text, source: 'rules' };
  delete reply.say;
  const say = sayFor({ reply: clean.text, say: rules.say }, phase);
  if (say !== undefined) reply.say = say;
  return {
    reply,
    trace: routedTrace(route.why, {
      action: route.call?.name ?? 'none',
      replaced: clean.replaced,
      hits: clean.hits,
    }),
    ...(route.call ? { call: { name: route.call.name, args: { ...route.call.args } } } : {}),
  };
}

/** A bridge answer checked for shape: trimmed text + well-formed calls; junk/empty → 'other'. */
export function modelResponse(r: unknown): { text: string; toolCalls: ToolCall[] } {
  if (typeof r !== 'object' || r === null) throw new BrainError('other');
  const o = r as { text?: unknown; toolCalls?: unknown };
  const text = typeof o.text === 'string' ? o.text.trim() : '';
  const toolCalls = Array.isArray(o.toolCalls)
    ? (o.toolCalls as unknown[]).filter((c): c is ToolCall => {
        if (typeof c !== 'object' || c === null) return false;
        const t = c as { name?: unknown; args?: unknown };
        return (
          typeof t.name === 'string' &&
          typeof t.args === 'object' &&
          t.args !== null &&
          !Array.isArray(t.args)
        );
      })
    : [];
  if (text === '' && toolCalls.length === 0) throw new BrainError('other');
  return { text, toolCalls };
}

/** The model's `{ text, toolCalls }` for the user's `text` → the shown reply. */
export function modelReplyFor(
  response: { text: string; toolCalls: readonly ToolCall[] },
  ctx: BrainContext,
  opts: { source: ModelSource; text: string },
): { reply: BrainReply; trace: ModelReplyTrace; call?: ToolCall } {
  const coach = ctx.coach;
  const phase = coach.phase;
  const match = matchText(opts.text, coach);
  const safety = match.safety;

  const proposeCalls = response.toolCalls.filter(
    (c) => !TRAINER_TOOLS.some((t) => t.readOnly && t.name === c.name),
  );
  const outcomes: { call: ToolCall; out: ToolOutcome }[] = proposeCalls.map((call) => ({
    call,
    out: runToolCall(call, coach, { safety }),
  }));

  const first = outcomes[0];
  let body = response.text;
  let intent: Intent = match.intent;
  let chips: CoachChip[] = [];
  const extra: Pick<BrainReply, 'proposal' | 'foods' | 'focusBlock'> = {};
  let action = 'none';

  if (first && !first.out.ok) {
    const out = first.out;
    body = `${SHOWS_REASON.has(out.kind) ? out.reason : COULDNT_DO} ${TRY_THESE}`;
    intent = 'help';
    chips = failChips(first.call.name, phase === 'workout');
  } else if (first?.out.ok) {
    const out = first.out;
    if (body === '') body = out.reply;
    const tool = PROPOSE_TOOLS.get(first.call.name);
    // The proposal's own action wins: postponeSession { to: today } proposes a doToday.
    const act = out.proposal?.action ?? (tool && !tool.readOnly ? tool.action : undefined);
    if (act) intent = ACTION_INTENT[act];
    if (out.proposal) extra.proposal = out.proposal;
    if (out.foods) extra.foods = out.foods;
    if (out.focusBlock) extra.focusBlock = out.focusBlock;
    action = first.call.name;
    for (const o of outcomes.slice(1)) {
      if (chips.length >= MAX_CALL_CHIPS) break;
      if (!o.out.ok) continue;
      const chip = CALL_CHIP[o.call.name]?.(o.call.args);
      if (chip && !chips.some((c) => c.id === chip.id)) chips.push(chip);
    }
  }

  const clean = sanitizeReply(body, safety, { phase });
  const reply: BrainReply = {
    reply: clean.text,
    chips,
    safety,
    intent,
    source: opts.source,
    ...extra,
  };
  const say = sayFor({ reply: clean.text }, phase);
  if (say !== undefined) reply.say = say;

  return {
    reply,
    trace: {
      action,
      calls: outcomes.map((o) =>
        o.out.ok
          ? { name: o.call.name, ok: true }
          : {
              name: o.call.name,
              ok: false,
              fail: o.out.kind,
              ...(o.out.arg !== undefined ? { arg: o.out.arg } : {}),
            },
      ),
      replaced: clean.replaced && first?.out.ok !== false,
      hits: clean.hits,
    },
    ...(first ? { call: { name: first.call.name, args: { ...first.call.args } } } : {}),
  };
}
