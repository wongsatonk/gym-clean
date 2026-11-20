/**
 * M14 task 7 (SPEC M14 Privacy): heart rate (`SetLog.hr`) and head motion (`SetLog.head`) never
 * reach a coach/brain: the rules coach, the Apple on-device context and its read tools, and the
 * Claude context. Proved by equality: the same history with and without both fields gives the
 * same output everywhere, and the distinctive made-up numbers appear nowhere.
 */
import { describe, expect, it } from 'vitest';
import programJson from '../../../data/program.json';
import { trainerCatalog } from '../../testkit/trainerCatalog';
import type { Program, SetLog, TrainerState } from '../../types';
import type { StallSession } from '../actions/stall';
import { handle, QUICK_CHIPS, STARTER_CHIPS, type CoachContext, type CoachInput } from '../coach';
import { seedPlan } from '../plan';
import { serializeContext, type BrainInput } from './context';
import { readToolResults } from './readTools';

// Made-up data only (the repo is public). Distinctive numbers so a leak is easy to spot.
const HR = { avgBpm: 147, maxBpm: 173, samples: 31 };
const HEAD = { stillPct: 87, hints: 2, counted: 12 };
const LEAK = /\bbpm\b|heart|airpods|head movement|\b147\b|\b173\b|\b87\b/i;

const program = programJson as Program;
const CATALOG = trainerCatalog();
const TODAY = '2026-11-11';

function state(): TrainerState {
  const s = seedPlan(program);
  return { ...s, version: 3, schedule: { ...s.schedule, restWeekdays: [0] } };
}

/** Three weeks of made-up sessions; `extra` adds hr/head to every set. */
function history(extra: Partial<SetLog>): { sessions: StallSession[]; sets: SetLog[] } {
  const sessions: StallSession[] = [];
  const sets: SetLog[] = [];
  let n = 0;
  for (let back = 21; back >= 1; back--) {
    const d = new Date(2026, 10, 11 - back, 18);
    if (d.getDay() === 0) continue;
    const day = program.days[n % program.days.length];
    if (!day) continue;
    const sessionId = `p${n++}`;
    sessions.push({ sessionId, dayId: day.id, startedAt: d.getTime(), endedAt: d.getTime() + 3.6e6 });
    for (const p of day.exercises)
      for (let k = 0; k < 4; k++)
        sets.push({
          sessionId,
          exerciseId: p.exerciseId,
          setIndex: k,
          reps: 8 + (k % 3),
          weightKg: k === 0 ? 5 : 10 + (n % 4) * 2.5,
          restTakenSec: 90,
          startedAt: d.getTime() + k * 1e5,
          endedAt: d.getTime() + k * 1e5 + 3e4,
          ...(k === 0 ? { warmup: true as const } : {}),
          ...extra,
        });
  }
  return { sessions, sets };
}

function coach(extra: Partial<SetLog>, over: Partial<CoachContext> = {}): CoachContext {
  const h = history(extra);
  return {
    phase: 'today',
    state: state(),
    sessions: h.sessions,
    sets: h.sets,
    today: TODAY,
    unit: 'kg',
    lastWeightKg: {},
    logged: [],
    catalog: CATALOG,
    m7Available: false,
    ...over,
  };
}

const input = (extra: Partial<SetLog>, over: Partial<CoachContext> = {}): BrainInput => ({
  coach: coach(extra, over),
  turns: [],
});

const PLAIN = input({});
const WITH = input({ hr: HR, head: HEAD });

describe('SetLog.hr / SetLog.head never reach a brain (M14 privacy)', () => {
  it('the test history really carries both fields', () => {
    const sets = WITH.coach.sets ?? [];
    expect(sets.length).toBeGreaterThan(50);
    expect(sets.every((s) => s.hr === HR && s.head === HEAD)).toBe(true);
    // The leak scan catches what it should, so a clean result means something.
    for (const leak of ['avg 147', 'max 173 bpm', 'Heart rate 150', 'still 87%', 'stillPct 87'])
      expect(leak).toMatch(LEAK);
  });

  it('Apple and Claude contexts are identical with and without them, and name neither', () => {
    for (const brain of ['apple', 'claude'] as const) {
      for (const windowTokens of [undefined, 8192]) {
        const a = serializeContext(PLAIN, { brain, windowTokens });
        const b = serializeContext(WITH, { brain, windowTokens });
        expect(b, `${brain} ${String(windowTokens)}`).toEqual(a);
        expect(b.text).not.toMatch(LEAK);
      }
    }
    // The top-sets line is there, so sets are read at all.
    expect(serializeContext(WITH, { brain: 'apple' }).text).toMatch(/kg/);
  });

  it('the Apple read tools give the same results', () => {
    const a = readToolResults(PLAIN);
    const b = readToolResults(WITH);
    expect(b).toEqual(a);
    for (const v of Object.values(b)) expect(v).not.toMatch(LEAK);
  });

  it('the rules coach answers every chip and a few questions the same way', () => {
    const inputs: CoachInput[] = [
      ...QUICK_CHIPS.map((c) => ({ chip: c.id })),
      ...STARTER_CHIPS.map((c) => ({ chip: c.id })),
      { chip: 'progress' },
      { text: 'How did my last workout go?' },
      { text: 'What was my heart rate?' },
      { text: 'Was my head still on curls?' },
    ];
    for (const phase of ['today', 'workout'] as const) {
      const plain = coach({}, { phase });
      const withFields = coach({ hr: HR, head: HEAD }, { phase });
      for (const i of inputs) {
        const a = handle(i, plain);
        const b = handle(i, withFields);
        expect(JSON.stringify(b), JSON.stringify(i)).toBe(JSON.stringify(a));
        expect(b.reply).not.toMatch(/\bbpm\b|\b147\b|\b173\b|\b87\b/);
      }
    }
  });
});
