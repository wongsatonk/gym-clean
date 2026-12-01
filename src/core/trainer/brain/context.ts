/**
 * M12 slice 2 / M10 phase B2: the compact context block a model brain reads (SPEC M12 "Brains").
 * Pure: `serializeContext(input, opts)` → `{ text, usedHealth }`.
 *
 * Holds: today's plan (exercise ids, sets x reps, weight), the next 7 days, active overrides, the
 * focus block, the go-easy list, the plan line (M13c: rotation day names + weekly working sets per
 * body area, so the coach can say "your plan has no abs"), week/month scores + streak (the rule
 * answer's own text), today's Fuel totals vs targets, the goal text + lift-goal progress, 4 weeks of top sets (warm-ups
 * excluded), and the last ≤ 8 chat turns. For Apple only, and only while
 * `appleCardReasons !== false` (M12-q1, read at runtime), the "Lighter today?" card's reasons as
 * number-free sentences; then `usedHealth` is true.
 *
 * Never: Health numbers, weekly load, cardio minutes, body fat / lean mass, measurements,
 * weigh-ins (weight and measurement goals are left out too), progress photos, check-in answers
 * (check-in turns dropped, "You rated …" sentences cut), notes, the dev log. Every value is
 * picked field by field, so anything else a caller passes along is ignored (tested). Earlier
 * turns marked `usedHealth` are dropped when reasons are off; when kept, every sentence with a
 * digit, a number word or a Health unit (bpm, HRV, %, …) is cut, so no Health number rides
 * along in chat history (tested).
 *
 * Budget: Apple's on-device model has 4,096 tokens per session for the instructions, all 15 tool
 * schemas, the context, the message, tool outputs and the reply (docs/ios-setup.md "Slice 2 API
 * notes"). At a conservative 3 characters per token (Apple: 3–4 for English), with ~600 tokens
 * kept for the reply, ~1,000 characters of instructions, ~4,900 of tool schemas (tools.contract.json,
 * compact), a 400-character message and two read-tool outputs (2 × 600), about 2,960 characters
 * are left: CONTEXT_BUDGET_CHARS = 2,900 (context.test.ts recomputes this from the real texts).
 * It was 3,200 until Checkpoint J (1.15.0) added the doDayToday tool and the partner voice.
 * Over budget, older top sets go first, then older turns, then the plan line, then a hard cut.
 * The plan line (~110–130 characters for a six-day rotation) lives inside this budget: it takes
 * room from the top sets, so the budget arithmetic above is unchanged.
 *
 * 1.15.2 (lever 3): when the bridge reports a window of ≥ 8,192 tokens (his iOS does), the
 * context gets 6,000 characters (`contextBudgetChars`): the same sum is then ~4,870 tokens, well
 * under 8,192, and under BIG_WINDOW.maxPromptTokens so prefill stays fast; we don't fill the
 * window just because it's there. An unknown window keeps the 4,096 arithmetic.
 *
 * M12 slice 3 (Claude request builder, claude/request.ts): `budgetChars` sets the budget outright
 * (wins over `windowTokens`), `turns: false` leaves the chat turns out (Claude gets them as
 * messages), and `brain: 'claude'` never carries the intake's own-words goal (M12-s3-q5: goal
 * kind + lift goals only). `sections` tags every line of `text` with what it is (the
 * CLAUDE_SENDS ids, plus `health` for Apple's card reasons), in order; joined with "\n" they
 * are exactly `text`.
 */
import type {
  BodyArea,
  ChatMessage,
  Goal,
  GoalKind,
  PlannedExercise,
  ReadinessSignal,
  SetLog,
} from '../../types';
import { handle, type CoachContext } from '../coach';
import { addDate, blockAt, effectiveDays, localDate, weekdayOf } from '../plan';
import { blockEnd, groupSetsOf } from '../focusBlock';
import { formatWeight } from '../../units';
import { goalProgress, goalProgressText } from '../../trainerKit/goals';

/** The token arithmetic behind CONTEXT_BUDGET_CHARS (checked in context.test.ts). */
export const BUDGET = {
  windowTokens: 4096,
  charsPerToken: 3,
  replyTokens: 350, // = GymBrainCore SystemBrainModel.maximumResponseTokens (600 before 1.15.0)
  /** The new user message (the app caps what it sends). */
  messageChars: 400,
  /** Read-tool outputs in one session: two results of ≤ 600 chars (readTools.ts). */
  toolOutputChars: 1200,
} as const;

export const CONTEXT_BUDGET_CHARS = 2900;

/** 1.15.2: the bigger budget and the window it needs (checked in context.test.ts). */
export const BIG_WINDOW = {
  minWindowTokens: 8192,
  contextChars: 6000,
  /** The whole prompt + reply stays under this, so a bigger window doesn't slow prefill much. */
  maxPromptTokens: 5000,
} as const;

/** The context's character budget for a model window of `windowTokens` (undefined = unknown). */
export function contextBudgetChars(windowTokens?: number): number {
  return windowTokens !== undefined && windowTokens >= BIG_WINDOW.minWindowTokens
    ? BIG_WINDOW.contextChars
    : CONTEXT_BUDGET_CHARS;
}

export const MAX_TURNS = 8;
/** One chat turn in the context is cut to this many characters. */
export const TURN_MAX_CHARS = 140;
const TOP_SET_DAYS = 28;
const MAX_TOP_PER_EXERCISE = 4;

export type BrainInput = {
  coach: CoachContext;
  /** The chat thread, oldest first; the last ≤ 8 are used. */
  turns: readonly ChatMessage[];
  /** Today's "Lighter today?" card, if it shows (the app's card fits this shape). */
  lighterCard?: LighterCard | null;
  /** The intake's goal kind and own words (settings 'intake'). */
  goalKind?: GoalKind;
  goalText?: string;
  /** Goals (Dexie `goals`); only lift goals reach the context. */
  goals?: readonly Goal[];
  /** For `exerciseInfo` (src/data `howToFor`, `cueFor`); readTools.ts. */
  howTo?: (exerciseId: string) => { lines: readonly string[]; focus?: string } | undefined;
  cue?: (exerciseId: string) => string | undefined;
};

/** The "Lighter today?" card as a brain may see it: signal ids and reason sentences only. */
export type LighterCard = { signals: readonly ReadinessSignal[]; reasons: readonly string[] };

export type ContextOpts = {
  brain: 'apple' | 'claude';
  appleCardReasons?: boolean | undefined;
  /** The model's context window in tokens, as the bridge reports it (1.15.2). */
  windowTokens?: number | undefined;
  /** Slice 3: the budget in characters; wins over `windowTokens`. */
  budgetChars?: number | undefined;
  /** Slice 3: false = no chat turns in the text (Claude sends them as messages). */
  turns?: boolean | undefined;
};

/** What a context line is (claude/sends.ts CLAUDE_SENDS ids, plus Apple's card reasons). */
export type ContextSectionId =
  'plan' | 'planChanges' | 'scores' | 'food' | 'goals' | 'topSets' | 'messages' | 'health';

export type ContextSection = { id: ContextSectionId; text: string };

type Line = { id: ContextSectionId; text: string | null };

const SHORT_DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const dayText = (date: string) =>
  `${SHORT_DAY[weekdayOf(date)] ?? ''} ${Number(date.slice(8, 10))}`;
const GOAL_KIND: Record<GoalKind, string> = {
  muscle: 'build muscle',
  fat: 'lose fat',
  strength: 'get stronger',
  general: 'general fitness',
};

/** Number-free versions of the M11 reasons (M12-q1: reason sentences, never numbers). */
const REASON: Record<ReadinessSignal, string> = {
  sleepShort: 'Sleep was shorter than usual.',
  hrvLow: 'Heart rate variability is lower than usual.',
  restingHrHigh: 'Resting heart rate is higher than usual.',
  hardOutsideWorkout: 'There was hard activity outside the gym in the last day.',
  whoopLow: 'The WHOOP score today is in its lowest band.',
  feltLow: 'You said your energy is low today.',
  sore: 'You said some areas are sore.',
};

/** "You rated energy 4, sleep 3, soreness 2." (the check-in recap line) and the like. */
const CHECK_IN_SENTENCE =
  /[^.!?]*\b(rated|rating)\b[^.!?]*\b(energy|sleep|soreness)\b[^.!?]*[.!?]?\s*/gi;

function reasonLines(card: LighterCard): string[] {
  const out: string[] = [];
  for (const s of card.signals) {
    if (s === 'sore') {
      const own = card.reasons.find((r) => /\bsore\.$/.test(r) && !/\d/.test(r));
      out.push(own ?? REASON.sore);
    } else out.push(REASON[s]);
  }
  return [...new Set(out)];
}

function weight(kg: number | undefined, ctx: CoachContext): string {
  return kg === undefined || kg <= 0 ? '' : ` @${formatWeight(kg, ctx.unit)}`;
}

const repsText = ([lo, hi]: readonly [number, number]) => (lo === hi ? `${lo}` : `${lo}-${hi}`);

function planLines(ctx: CoachContext): string[] {
  const days = effectiveDays(ctx.state, ctx.sessions, ctx.today, 8);
  const [today, ...next] = days;
  const lines: string[] = [];
  if (!today || today.rest || !today.day) lines.push("Today's plan: rest day.");
  else {
    const rows = today.day.exercises
      .map(
        (p) =>
          `${p.exerciseId} ${p.sets}x${repsText(p.targetReps)}${weight(p.weightKgToday ?? ctx.lastWeightKg[p.exerciseId] ?? p.startWeightKg, ctx)}`,
      )
      .join('; ');
    const tags = [today.done ? 'done' : '', today.adjusted ? `adjusted: ${today.adjusted}` : '']
      .filter(Boolean)
      .join(', ');
    lines.push(`Today's plan: ${today.day.name}${tags ? ` (${tags})` : ''}: ${rows}.`);
  }
  if (ctx.phase === 'workout')
    lines.push(`Mid-workout. Sets logged for: ${ctx.logged.join(', ') || 'none yet'}.`);
  lines.push(
    `Next 7 days: ${next
      .map((e) => `${dayText(e.date)} ${e.rest || !e.day ? 'rest' : e.day.name}`)
      .join('; ')}.`,
  );
  return lines;
}

function stateLines(ctx: CoachContext): string[] {
  const lines: string[] = [];
  const changes = ctx.state.overrides
    .filter((o) => o.date >= ctx.today)
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .map((o) => {
      const what = o.rest
        ? 'rest'
        : (o.adjust?.kind ??
          (o.dayId
            ? (ctx.state.plan.days.find((d) => d.id === o.dayId)?.name ?? o.dayId)
            : 'changed'));
      return `${dayText(o.date)} ${what}`;
    });
  if (changes.length > 0) lines.push(`Changes: ${changes.join('; ')}.`);
  for (const b of ctx.state.blocks ?? []) {
    const end = blockEnd(b);
    if (end >= ctx.today)
      lines.push(`Focus block: ${b.group}, ${b.weeks} weeks from ${b.startDate} to ${end}.`);
  }
  const easy = ctx.state.easyOn ?? [];
  if (easy.length > 0) lines.push(`Go easy on: ${easy.join(', ')}.`);
  return lines;
}

/** The plan line's body areas, in the order the line lists them (core always, so "core 0" shows). */
const PLAN_AREAS: readonly BodyArea[] = ['chest', 'back', 'legs', 'shoulders', 'arms', 'core'];

const dayIndex = (date: string) =>
  Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) /
  86_400_000;

/**
 * M13c task 6b: "Plan: Push A, Pull A, …. Weekly sets: chest 16, back 18, …, core 0." Weekly
 * working sets per area (a row counts for each area of its primary muscles, focusBlock.ts
 * `groupSetsOf`) = the rotation's sets × training days a week / rotation length, rounded; during a
 * focus block, the sets of this block week's rows. null when the rotation is empty.
 */
function planLine(ctx: CoachContext): string | null {
  const { plan, schedule } = ctx.state;
  const rotation = schedule.rotation
    .map((id) => plan.days.find((d) => d.id === id))
    .filter((d) => d !== undefined);
  if (rotation.length === 0) return null;
  const names = rotation.map((d) => d.name).join(', ');

  let rows: PlannedExercise[];
  let scale: number;
  let head = 'Weekly sets';
  const hit = blockAt(ctx.state, ctx.today);
  if (hit) {
    const b = hit.block;
    const week = Math.floor((dayIndex(ctx.today) - dayIndex(b.startDate)) / 7);
    const from = addDate(b.startDate, week * 7);
    const to = addDate(from, 6);
    rows = b.days
      .filter((d) => d.date >= from && d.date <= to)
      .flatMap((d) => d.day?.exercises ?? []);
    scale = 1;
    head = `Weekly sets (focus block week ${week + 1} of ${b.weeks})`;
  } else {
    rows = rotation.flatMap((d) => d.exercises);
    const rest = new Set(
      schedule.restWeekdays.filter((w) => Number.isInteger(w) && w >= 0 && w <= 6),
    );
    scale = (7 - rest.size) / rotation.length;
  }
  const sets = PLAN_AREAS.map(
    (a) => `${a} ${Math.round(groupSetsOf(rows, a, ctx.catalog) * scale)}`,
  ).join(', ');
  return `Plan: ${names}. ${head}: ${sets}.`;
}

/** The rule brain's own "How am I doing?" answer: week + month scores, streak, block. */
function scoreLine(ctx: CoachContext): string {
  return handle({ chip: 'progress' }, { ...ctx, phase: 'today' }).reply;
}

function fuelLine(ctx: CoachContext): string | null {
  const f = ctx.fuel;
  if (!ctx.m7Available || !f) return null;
  const k = Math.round(f.totals.kcal);
  const p = Math.round(f.totals.proteinG);
  if (!f.targets) return `Fuel today: ${k} kcal, ${p} g protein (no targets set).`;
  return `Fuel today: ${k} of ${Math.round(f.targets.kcal.value)} kcal, ${p} of ${Math.round(f.targets.proteinG.value)} g protein.`;
}

function finishedSets(ctx: CoachContext): SetLog[] {
  const done = new Set(ctx.sessions.filter((s) => s.endedAt !== undefined).map((s) => s.sessionId));
  return (ctx.sets ?? []).filter((s) => done.has(s.sessionId) && s.warmup !== true);
}

function goalLines(input: BrainInput, ownWords: boolean): string[] {
  const lines: string[] = [];
  const own = ownWords ? input.goalText?.trim() : undefined;
  const kind = input.goalKind ? GOAL_KIND[input.goalKind] : '';
  if (own || kind) lines.push(`Goal: ${[kind, own].filter(Boolean).join(': ')}.`);
  const ctx = input.coach;
  const lifts = (input.goals ?? []).filter((g) => g.target.kind === 'lift');
  if (lifts.length > 0) {
    const sets = finishedSets(ctx);
    lines.push(
      `Lift goals: ${lifts
        .map(
          (g) =>
            `${g.text} by ${g.due}: ${goalProgressText(goalProgress(g, sets, [], [], ctx.today))}`,
        )
        .join('; ')}`,
    );
  }
  return lines;
}

/** Per exercise, each session's top set (heaviest, then most reps), oldest first. */
function topSets(ctx: CoachContext): Map<string, string[]> {
  const from = addDate(ctx.today, -TOP_SET_DAYS);
  const sessions = new Map(
    ctx.sessions.filter((s) => s.endedAt !== undefined).map((s) => [s.sessionId, s] as const),
  );
  const best = new Map<string, { at: number; kg: number; reps: number }>();
  for (const set of finishedSets(ctx)) {
    const s = sessions.get(set.sessionId);
    if (!s) continue;
    const date = localDate(s.startedAt);
    if (date < from || date > ctx.today) continue;
    const key = `${set.exerciseId}|${set.sessionId}`;
    const kg = set.weightKg ?? 0;
    const cur = best.get(key);
    if (!cur || kg > cur.kg || (kg === cur.kg && set.reps > cur.reps))
      best.set(key, { at: s.startedAt, kg, reps: set.reps });
  }
  const out = new Map<string, { at: number; text: string }[]>();
  for (const [key, b] of best) {
    const id = key.slice(0, key.indexOf('|'));
    const d = localDate(b.at);
    const text = `${d.slice(5)} ${b.kg > 0 ? formatWeight(b.kg, ctx.unit) : 'BW'}x${b.reps}`;
    const list = out.get(id) ?? [];
    list.push({ at: b.at, text });
    out.set(id, list);
  }
  return new Map(
    [...out].map(([id, list]) => [id, list.sort((a, b) => a.at - b.at).map((x) => x.text)]),
  );
}

function topLine(tops: Map<string, string[]>, perExercise: number): string | null {
  if (perExercise <= 0 || tops.size === 0) return null;
  const parts = [...tops].map(([id, list]) => `${id} ${list.slice(-perExercise).join(', ')}`);
  return `Top sets (4 weeks, ${perExercise === 1 ? 'latest' : 'oldest first'}): ${parts.join('; ')}.`;
}

/** A digit, a number word or a Health unit: such a sentence in a usedHealth turn is cut. */
const NUMBER_SENTENCE =
  /\d|\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|half|dozen|bpm|hrv|ms|percent)\b/i;

/** Keeps only the number-free sentences of a turn whose context had card reasons. */
function numberFree(text: string): string {
  return text
    .split(/(?<=[.!?])\s+/)
    .filter((s) => !NUMBER_SENTENCE.test(s))
    .join(' ');
}

/** A chat turn's text with check-in recap sentences cut and spaces squeezed (also request.ts). */
export function cleanTurnText(text: string): string {
  // ' ', not '': the match eats the space after it ("sessions. You rated …. Nice" → "sessions. Nice").
  return text.replace(CHECK_IN_SENTENCE, ' ').replace(/\s+/g, ' ').trim();
}

function turnLines(turns: readonly ChatMessage[], healthOk: boolean, n: number): string[] {
  const kept = turns.filter(
    (t) => t.card?.kind !== 'checkIn' && (healthOk || t.usedHealth !== true),
  );
  return kept.slice(-n).flatMap((t) => {
    const raw = t.usedHealth === true ? numberFree(t.text) : t.text;
    const text = cleanTurnText(raw);
    if (text === '') return [];
    const cut = text.length > TURN_MAX_CHARS ? `${text.slice(0, TURN_MAX_CHARS - 1)}…` : text;
    return [`${t.role === 'user' ? 'User' : 'Coach'}: ${cut}`];
  });
}

export function serializeContext(
  input: BrainInput,
  opts: ContextOpts,
): { text: string; usedHealth: boolean; sections: ContextSection[] } {
  const ctx = input.coach;
  const healthOk = opts.brain === 'apple' && opts.appleCardReasons !== false;
  const budget = opts.budgetChars ?? contextBudgetChars(opts.windowTokens);
  const withTurns = opts.turns !== false;
  const reasons = healthOk && input.lighterCard ? reasonLines(input.lighterCard) : [];
  const plan = planLine(ctx);
  const tag = (id: ContextSectionId) => (text: string | null) => ({ id, text });
  const all: Line[] = [
    tag('plan')(
      `Today ${ctx.today} ${SHORT_DAY[weekdayOf(ctx.today)] ?? ''}. Weights in ${ctx.unit}.`,
    ),
    ...planLines(ctx).map(tag('plan')),
    ...stateLines(ctx).map(tag('planChanges')),
    tag('plan')(plan),
    tag('scores')(scoreLine(ctx)),
    tag('food')(fuelLine(ctx)),
    ...goalLines(input, opts.brain !== 'claude').map(tag('goals')),
    tag('health')(reasons.length > 0 ? `Lighter today? card: ${reasons.join(' ')}` : null),
  ];
  const fixed = (withPlan: boolean) =>
    withPlan ? all : all.filter((l) => !(l.id === 'plan' && l.text === plan));
  const tops = topSets(ctx);

  const build = (perExercise: number, turns: number, withPlan = true): ContextSection[] => {
    const chat = withTurns ? turnLines(input.turns, healthOk, turns) : [];
    return [
      ...fixed(withPlan),
      tag('topSets')(topLine(tops, perExercise)),
      ...(chat.length > 0 ? ['Chat so far:', ...chat] : []).map(tag('messages')),
    ].filter((l): l is ContextSection => l.text !== null && l.text !== '');
  };
  const join = (lines: readonly ContextSection[]) => lines.map((l) => l.text).join('\n');

  const tries: [number, number, boolean?][] = [];
  for (let k = MAX_TOP_PER_EXERCISE; k >= 2; k--) tries.push([k, MAX_TURNS]);
  for (let t = MAX_TURNS - 2; t >= 2; t -= 2) tries.push([2, t]);
  tries.push([1, 2], [1, 0], [0, 0], [0, 0, false]);
  let lines: ContextSection[] = [];
  let text = '';
  for (const [k, t, withPlan] of tries) {
    lines = build(k, t, withPlan);
    text = join(lines);
    if (text.length <= budget) break;
  }
  if (text.length > budget) {
    const cut = text.slice(0, budget);
    text = cut.slice(0, Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf('; '), 0)) || cut;
  }
  // The sections of what is left (a hard cut may end inside a line).
  const sections: ContextSection[] = [];
  let at = 0;
  for (const l of lines) {
    if (at >= text.length && sections.length > 0) break;
    sections.push({ id: l.id, text: text.slice(at, at + l.text.length) });
    at += l.text.length + 1;
  }
  return {
    text,
    usedHealth: reasons.length > 0 && text.includes('Lighter today? card:'),
    sections,
  };
}
