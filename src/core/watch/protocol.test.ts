// M14 task 5: the phone side of the watch protocol (SPEC M14 goal 1, data model). Made-up data only.
import { describe, expect, it } from 'vitest';
import { next, startSession, type SessionEvent, type SessionState } from '../session';
import type { PlannedExercise, ProgramDay, SetLog, WatchEvent, WatchSettings } from '../types';
import { WARMUP_RULES } from '../warmupRules';
import {
  WATCH_EXTEND_REST_SEC,
  clockOffset,
  createWatchLink,
  noteWatchHello,
  replayWatchEvents,
  sendWatchSnapshot,
  toPhoneTime,
  watchEventToSession,
  watchPositionKey,
  watchSnapshot,
  type WatchLink,
  type WatchSnapshotContext,
} from './protocol';

const exA: PlannedExercise = {
  exerciseId: 'A',
  sets: 2,
  targetReps: [8, 12],
  restSec: 60,
  startWeightKg: 20,
  tracking: 'manual',
};
const exB: PlannedExercise = {
  exerciseId: 'B',
  sets: 1,
  targetReps: [10, 10],
  restSec: 90,
  startWeightKg: 10,
  tracking: 'manual',
};
const day: ProgramDay = { id: 'd1', name: 'Test Day', exercises: [exA, exB] };

const row: PlannedExercise = {
  exerciseId: 'One-Arm_Dumbbell_Row',
  sets: 2,
  targetReps: [8, 10],
  restSec: 75,
  startWeightKg: 22.5,
  tracking: 'manual',
};
const stepUp: PlannedExercise = {
  exerciseId: 'Dumbbell_Step_Ups',
  sets: 1,
  targetReps: [10, 10],
  restSec: 60,
  startWeightKg: 10,
  tracking: 'manual',
};
const oneSidedDay: ProgramDay = { id: 'd2', name: 'One Side Day', exercises: [row, stepUp] };

const T0 = 1_700_000_000_000;
const sec = (s: number) => T0 + s * 1000;

const settings: WatchSettings = {
  hrInApp: true,
  recoveryHint: true,
  sayRecovery: false,
  saveToHealth: false,
};
const NAMES: Record<string, string> = {
  A: 'Alpha Curl',
  B: 'Beta Press',
  'One-Arm_Dumbbell_Row': 'One-Arm Row',
  Dumbbell_Step_Ups: 'Step-Up',
};
const ctx: WatchSnapshotContext = {
  unit: 'kg',
  exerciseName: (id) => NAMES[id] ?? id,
  settings,
};

function run(s: SessionState, ...events: SessionEvent[]): SessionState {
  return events.reduce(next, s);
}
const fresh = () => startSession(day, 's1', T0);
const done = (t: number): SessionEvent => ({ type: 'SET_DONE', now: sec(t) });
const start = (t: number): SessionEvent => ({ type: 'START_SET', now: sec(t) });

describe('watchSnapshot', () => {
  it('idle: no session, shows the day name and the watch settings', () => {
    const snap = watchSnapshot(null, { ...ctx, dayName: 'Push A' }, 7, sec(1));
    expect(snap).toEqual({
      v: 1,
      rev: 7,
      sentAt: sec(1),
      sessionId: null,
      phase: 'idle',
      paused: false,
      dayName: 'Push A',
      settings: { hrInApp: true, recoveryHint: true, saveToHealth: false },
    });
  });

  it('exercise: the current set in the user unit, and the rest after it as lookahead', () => {
    const snap = watchSnapshot(fresh(), ctx, 1, sec(5));
    expect(snap).toMatchObject({ v: 1, rev: 1, sentAt: sec(5), sessionId: 's1' });
    expect(snap.phase).toBe('exercise');
    expect(snap.paused).toBe(false);
    expect(snap.dayName).toBe('Test Day');
    expect(snap.current).toEqual({
      name: 'Alpha Curl',
      setNo: 1,
      setCount: 2,
      repsText: '8–12 reps',
      weightText: '20 kg',
    });
    expect(snap.rest).toBeUndefined();
    expect(snap.next).toEqual({
      name: 'Alpha Curl',
      setNo: 2,
      setCount: 2,
      repsText: '8–12 reps',
      weightText: '20 kg',
      restSec: 60,
    });
    expect(snap.summary).toBeUndefined();
  });

  it('texts follow the unit (lb) and a fixed target reads as one number', () => {
    const s = run(startSession(day, 's1', T0, { unit: 'lb', lastWeightKg: { A: 20.41 } }));
    const snap = watchSnapshot(s, { ...ctx, unit: 'lb' }, 1, sec(1));
    expect(snap.current?.weightText).toBe('45 lb');
    const onB = run(fresh(), done(30), start(90), done(120));
    const b = watchSnapshot(onB, ctx, 2, sec(121));
    expect(b.current).toMatchObject({
      name: 'Beta Press',
      repsText: '10 reps',
      weightText: '10 kg',
    });
  });

  it('warm-up: labelled, numbered within the ramp, its own reps and weight; lookahead is warm-up 2', () => {
    const lifts = { A: { kind: 'dumbbell', compound: true } } as const;
    const s = startSession(day, 's1', T0, { warmups: { rule: 'firstHeavyLift', lifts } });
    const snap = watchSnapshot(s, ctx, 1, sec(1));
    expect(snap.current).toEqual({
      name: 'Alpha Curl',
      setNo: 1,
      setCount: 2,
      warmup: true,
      repsText: '8 reps',
      weightText: '10 kg',
    });
    expect(snap.next).toEqual({
      name: 'Alpha Curl',
      setNo: 2,
      setCount: 2,
      warmup: true,
      repsText: '4 reps',
      weightText: '12.5 kg',
      restSec: Math.min(exA.restSec, WARMUP_RULES.restSec),
    });
    // After the last warm-up the lookahead is working set 1 (no warm-up flag).
    const w2 = run(s, done(30), start(60));
    const snap2 = watchSnapshot(w2, ctx, 2, sec(61));
    expect(snap2.current).toMatchObject({ setNo: 2, warmup: true });
    expect(snap2.next).toEqual({
      name: 'Alpha Curl',
      setNo: 1,
      setCount: 2,
      repsText: '8–12 reps',
      weightText: '20 kg',
      restSec: Math.min(exA.restSec, WARMUP_RULES.restSec),
    });
  });

  it('last set of an exercise: the lookahead is set 1 of the next exercise with its rest', () => {
    const s = run(fresh(), done(30), start(90));
    const snap = watchSnapshot(s, ctx, 3, sec(91));
    expect(snap.current).toMatchObject({ name: 'Alpha Curl', setNo: 2, setCount: 2 });
    expect(snap.next).toEqual({
      name: 'Beta Press',
      setNo: 1,
      setCount: 1,
      repsText: '10 reps',
      weightText: '10 kg',
      restSec: exA.restSec,
    });
  });

  it('last set of the day: no lookahead', () => {
    const s = run(fresh(), done(30), start(90), done(120), start(200));
    const snap = watchSnapshot(s, ctx, 4, sec(201));
    expect(snap.current).toMatchObject({ name: 'Beta Press', setNo: 1, setCount: 1 });
    expect(snap.next).toBeUndefined();
  });

  it('rest: countdown end on the phone clock, the upcoming set, and the set after it', () => {
    const s = run(fresh(), done(30));
    const snap = watchSnapshot(s, ctx, 5, sec(40));
    expect(snap.phase).toBe('rest');
    expect(snap.rest).toEqual({ endsAt: sec(90), targetSec: 60 });
    expect(snap.current).toMatchObject({ name: 'Alpha Curl', setNo: 2, setCount: 2 });
    expect(snap.next).toMatchObject({ name: 'Beta Press', setNo: 1, restSec: 60 });
    // +30 s moves the end and the target.
    const longer = run(s, { type: 'EXTEND_REST', sec: 30, now: sec(41) });
    expect(watchSnapshot(longer, ctx, 6, sec(45)).rest).toEqual({
      endsAt: sec(120),
      targetSec: 90,
    });
  });

  it('rest before the last set of the day: no lookahead', () => {
    const s = run(fresh(), done(30), start(90), done(120));
    const snap = watchSnapshot(s, ctx, 6, sec(125));
    expect(snap.current).toMatchObject({ name: 'Beta Press' });
    expect(snap.next).toBeUndefined();
  });

  it('paused: flagged, the countdown is frozen (same time left whenever it is sent)', () => {
    const s = run(fresh(), done(30), { type: 'PAUSE', now: sec(40) });
    const a = watchSnapshot(s, ctx, 7, sec(50));
    const b = watchSnapshot(s, ctx, 8, sec(500));
    expect(a.paused).toBe(true);
    expect((a.rest?.endsAt ?? 0) - a.sentAt).toBe(50_000);
    expect((b.rest?.endsAt ?? 0) - b.sentAt).toBe(50_000);
    // The lookahead still works while paused (offline Set done after Resume).
    expect(a.next).toMatchObject({ name: 'Beta Press' });
    const midSet = run(fresh(), { type: 'PAUSE', now: sec(10) });
    const m = watchSnapshot(midSet, ctx, 9, sec(11));
    expect(m).toMatchObject({ phase: 'exercise', paused: true });
    expect(m.next).toMatchObject({ name: 'Alpha Curl', setNo: 2, restSec: 60 });
  });

  it('summary: sets done (warm-ups left out), minutes, average heart rate from the sets', () => {
    const s0 = run(fresh(), done(30), start(90), done(120), start(200), done(230));
    expect(s0.phase).toBe('summary');
    const hr: NonNullable<SetLog['hr']>[] = [
      { avgBpm: 100, maxBpm: 160, samples: 10 },
      { avgBpm: 130, maxBpm: 160, samples: 10 },
      { avgBpm: 160, maxBpm: 160, samples: 20 },
    ];
    const logs = s0.logs.map((l, i): SetLog => ({ ...l, ...(hr[i] ? { hr: hr[i] } : {}) }));
    const s: SessionState = { ...s0, logs };
    const snap = watchSnapshot(s, ctx, 10, sec(300));
    expect(snap.phase).toBe('summary');
    expect(snap.current).toBeUndefined();
    expect(snap.next).toBeUndefined();
    expect(snap.rest).toBeUndefined();
    // (100·10 + 130·10 + 160·20) / 40 = 137.5 → 138
    expect(snap.summary).toEqual({ sets: 3, minutes: 4, avgBpm: 138 });
    expect(watchSnapshot(s0, ctx, 11, sec(300)).summary).toEqual({ sets: 3, minutes: 4 });
    expect(watchSnapshot(s0, { ...ctx, avgBpm: 121 }, 12, sec(300)).summary?.avgBpm).toBe(121);
  });

  it('one-sided first side: side label, and the lookahead is the second side with no rest', () => {
    const s = startSession(oneSidedDay, 's2', T0);
    const snap = watchSnapshot(s, ctx, 1, sec(1));
    expect(snap.current).toEqual({
      name: 'One-Arm Row',
      setNo: 1,
      setCount: 2,
      repsText: '8–10 reps',
      weightText: '22.5 kg',
      side: { now: 'right', label: 'Right arm', nextButton: 'Next arm', first: true },
    });
    expect(snap.next).toEqual({
      name: 'One-Arm Row',
      setNo: 1,
      setCount: 2,
      repsText: '8–10 reps',
      weightText: '22.5 kg',
      side: { now: 'left', label: 'Left arm', nextButton: 'Next arm', first: false },
      restSec: 0,
    });
  });

  it('one-sided second side: not first; the lookahead is the rest, then set 2 on the first side', () => {
    const s = run(startSession(oneSidedDay, 's2', T0), { type: 'NEXT_SIDE', now: sec(20) });
    const snap = watchSnapshot(s, ctx, 2, sec(21));
    expect(snap.current?.side).toEqual({
      now: 'left',
      label: 'Left arm',
      nextButton: 'Next arm',
      first: false,
    });
    expect(snap.next).toMatchObject({
      setNo: 2,
      side: { now: 'right', label: 'Right arm', nextButton: 'Next arm', first: true },
      restSec: 75,
    });
    // On Rest the upcoming one-sided set starts on the first side; its lookahead is the second.
    const rest = run(s, { type: 'SET_DONE', now: sec(40) });
    const r = watchSnapshot(rest, ctx, 3, sec(41));
    expect(r.current?.side).toEqual({
      now: 'right',
      label: 'Right arm',
      nextButton: 'Next arm',
      first: true,
    });
    expect(r.next).toMatchObject({ setNo: 2, side: { now: 'left', first: false }, restSec: 0 });
  });

  it('legs read "Right leg"', () => {
    const s = run(startSession(oneSidedDay, 's2', T0), { type: 'SKIP_EXERCISE', now: sec(1) });
    expect(watchSnapshot(s, ctx, 1, sec(2)).current?.side).toEqual({
      now: 'right',
      label: 'Right leg',
      nextButton: 'Next leg',
      first: true,
    });
  });
});

describe('watchSnapshot: the phone-made rest line (M14 task 16 needs it on the watch)', () => {
  it('carries rest.readyLine only on Rest and only when the phone passes it', () => {
    const s = startSession(oneSidedDay, 's2', T0);
    const line = 'Heart rate back down. Ready when you are.';
    const atExercise = watchSnapshot(s, { ...ctx, readyLine: line }, 1, sec(1));
    expect(atExercise.rest).toBeUndefined();
    const rest = run(run(s, { type: 'NEXT_SIDE', now: sec(20) }), {
      type: 'SET_DONE',
      now: sec(40),
    });
    expect(watchSnapshot(rest, ctx, 2, sec(41)).rest?.readyLine).toBeUndefined();
    expect(watchSnapshot(rest, { ...ctx, readyLine: line }, 3, sec(41)).rest).toMatchObject({
      targetSec: 75,
      readyLine: line,
    });
  });
});

describe('watchPositionKey', () => {
  it('changes with the set, phase and side; not with +30 s, pause or reps', () => {
    const s = fresh();
    const k = watchPositionKey(s);
    expect(watchPositionKey(null)).toBe('idle');
    expect(watchPositionKey(run(s, { type: 'PAUSE', now: sec(1) }))).toBe(k);
    expect(watchPositionKey(run(s, { type: 'ADJUST', field: 'reps', delta: 1 }))).toBe(k);
    const rest = run(s, done(30));
    expect(watchPositionKey(rest)).not.toBe(k);
    expect(watchPositionKey(run(rest, { type: 'EXTEND_REST', sec: 30, now: sec(31) }))).toBe(
      watchPositionKey(rest),
    );
    expect(watchPositionKey(run(rest, start(90)))).not.toBe(watchPositionKey(rest));
    const one = startSession(oneSidedDay, 's2', T0);
    expect(watchPositionKey(run(one, { type: 'NEXT_SIDE', now: sec(5) }))).not.toBe(
      watchPositionKey(one),
    );
    expect(watchPositionKey(startSession(day, 's9', T0))).not.toBe(k);
  });
});

describe('clock', () => {
  it('clockOffset: the smallest phone − watch gap of the recent hellos (least delay), null without any', () => {
    expect(clockOffset([])).toBeNull();
    expect(
      clockOffset([
        { watchNow: 1000, phoneAt: 5300 },
        { watchNow: 2000, phoneAt: 6050 },
        { watchNow: 3000, phoneAt: 7200 },
      ]),
    ).toBe(4050);
  });

  it('clockOffset uses only the last 8 pairs (a watch clock change wins after a while)', () => {
    const old = { watchNow: 0, phoneAt: 100 };
    const recent = Array.from({ length: 8 }, (_, i) => ({
      watchNow: i * 1000,
      phoneAt: i * 1000 + 900,
    }));
    expect(clockOffset([old, ...recent])).toBe(900);
  });

  it('toPhoneTime: watch time + offset, never in the future, arrival time without an offset', () => {
    expect(toPhoneTime(1000, 4000, 9000)).toBe(5000);
    expect(toPhoneTime(8000, 4000, 9000)).toBe(9000);
    expect(toPhoneTime(1000, null, 9000)).toBe(9000);
  });

  it('noteWatchHello keeps the pairs for the offset', () => {
    let link = createWatchLink(T0);
    link = noteWatchHello(link, { watchNow: 500 }, 4500);
    link = noteWatchHello(link, { watchNow: 1500 }, 5400);
    expect(clockOffset(link.clock)).toBe(3900);
  });
});

/** Send a snapshot of `s` and return the link plus the rev the watch now bases its taps on. */
function sent(link: WatchLink, s: SessionState | null, now: number) {
  const r = sendWatchSnapshot(link, s, ctx, now);
  return { link: r.link, rev: r.snapshot.rev, snapshot: r.snapshot };
}
let nextId = 0;
const ev = (
  type: WatchEvent['type'],
  basedOnRev: number,
  watchT: number,
  id?: string,
): WatchEvent => ({
  id: id ?? `e${++nextId}`,
  type,
  basedOnRev,
  watchT,
});

describe('sendWatchSnapshot / createWatchLink', () => {
  it('revs start at the creation time and go up by one, so a reload never reuses a rev', () => {
    const link = createWatchLink(T0);
    const a = sent(link, fresh(), sec(1));
    const b = sent(a.link, fresh(), sec(2));
    expect(a.rev).toBe(T0);
    expect(b.rev).toBe(T0 + 1);
    expect(b.snapshot.sentAt).toBe(sec(2));
    expect(createWatchLink(sec(60)).rev).toBeGreaterThan(b.rev);
  });
});

describe('watchEventToSession', () => {
  // Watch clock runs 5 s behind the phone clock.
  const OFFSET = 5000;
  const w = (s: number) => sec(s) - OFFSET;
  const clock = (s: number) => ({ now: sec(s), offsetMs: OFFSET });

  it('maps each watch event onto its reducer event with the tap time on the phone clock', () => {
    const ex = fresh();
    const rest = run(ex, done(30));
    const one = startSession(oneSidedDay, 's2', T0);
    const cases: [WatchEvent['type'], SessionState, SessionEvent][] = [
      ['SET_DONE', ex, { type: 'SET_DONE', now: sec(20) }],
      ['START_SET', rest, { type: 'START_SET', now: sec(40) }],
      ['EXTEND_REST', rest, { type: 'EXTEND_REST', sec: WATCH_EXTEND_REST_SEC, now: sec(40) }],
      ['PAUSE', ex, { type: 'PAUSE', now: sec(20) }],
      ['SKIP_EXERCISE', ex, { type: 'SKIP_EXERCISE', now: sec(20) }],
      ['NEXT_SIDE', one, { type: 'NEXT_SIDE', now: sec(20) }],
    ];
    for (const [type, s, want] of cases) {
      const tap = s.phase === 'rest' ? 40 : 20;
      const { link, rev } = sent(createWatchLink(T0), s, s.phase === 'rest' ? sec(35) : sec(1));
      const r = watchEventToSession(ev(type, rev, w(tap)), s, link, clock(tap + 1));
      expect(r.outcome, type).toBe('applied');
      expect(r.event, type).toEqual(want);
    }
    const paused = run(ex, { type: 'PAUSE', now: sec(10) });
    const p = sent(createWatchLink(T0), paused, sec(11));
    expect(
      watchEventToSession(ev('RESUME', p.rev, w(20)), paused, p.link, clock(21)).event,
    ).toEqual({
      type: 'RESUME',
      now: sec(20),
    });
    expect(WATCH_EXTEND_REST_SEC).toBe(30);
  });

  it('applies an event once: the same id again is a duplicate (and still acked)', () => {
    const s = fresh();
    const { link, rev } = sent(createWatchLink(T0), s, sec(1));
    const e = ev('SET_DONE', rev, w(20));
    const first = watchEventToSession(e, s, link, clock(21));
    expect(first.outcome).toBe('applied');
    if (!first.event) throw new Error('expected an event');
    const after = next(s, first.event);
    const again = watchEventToSession(e, after, first.link, clock(22));
    expect(again).toMatchObject({ outcome: 'duplicate', event: null, ackId: e.id });
  });

  it('phone + watch double Set done logs one set (the watch tap is stale)', () => {
    let s = fresh();
    const { link, rev } = sent(createWatchLink(T0), s, sec(1));
    s = next(s, done(20)); // the phone's Set done; its snapshot hasn't reached the watch yet
    const r = watchEventToSession(ev('SET_DONE', rev, w(21)), s, link, clock(22));
    expect(r).toMatchObject({ outcome: 'stale', event: null });
    expect(s.logs).toHaveLength(1);
  });

  it('a rev the phone never sent (or forgot) is stale', () => {
    const s = fresh();
    const { link } = sent(createWatchLink(T0), s, sec(1));
    const r = watchEventToSession(ev('SET_DONE', 12345, w(20)), s, link, clock(21));
    expect(r.outcome).toBe('stale');
  });

  it('a newer snapshot of the same position still accepts taps based on an older rev', () => {
    const s = fresh();
    const a = sent(createWatchLink(T0), s, sec(1));
    const b = sent(a.link, run(s, { type: 'ADJUST', field: 'reps', delta: -1 }), sec(2));
    const r = watchEventToSession(ev('SET_DONE', a.rev, w(20)), s, b.link, clock(21));
    expect(r.outcome).toBe('applied');
  });

  it('phone Next arm + watch Next arm switch once', () => {
    let s = startSession(oneSidedDay, 's2', T0);
    const { link, rev } = sent(createWatchLink(T0), s, sec(1));
    s = next(s, { type: 'NEXT_SIDE', now: sec(15) });
    const r = watchEventToSession(ev('NEXT_SIDE', rev, w(16)), s, link, clock(17));
    expect(r.event).toBeNull();
    expect(r.outcome).toBe('stale');
    expect(s.side).toBe('left');
  });

  it('Set done on the first side of a one-sided set is ignored (same rule as the phone)', () => {
    const s = startSession(oneSidedDay, 's2', T0);
    const { link, rev } = sent(createWatchLink(T0), s, sec(1));
    const r = watchEventToSession(ev('SET_DONE', rev, w(20)), s, link, clock(21));
    expect(r).toMatchObject({ outcome: 'ignored', event: null });
    // After Next arm the second side's Set done is fine.
    const second = next(s, { type: 'NEXT_SIDE', now: sec(20) });
    const l2 = sent(r.link, second, sec(21));
    expect(
      watchEventToSession(ev('SET_DONE', l2.rev, w(40)), second, l2.link, clock(41)).outcome,
    ).toBe('applied');
  });

  it('Next arm on a two-sided set, Set done on Rest, anything but Resume while paused: ignored', () => {
    const s = fresh();
    const a = sent(createWatchLink(T0), s, sec(1));
    expect(watchEventToSession(ev('NEXT_SIDE', a.rev, w(10)), s, a.link, clock(11)).outcome).toBe(
      'ignored',
    );
    const rest = run(s, done(30));
    const b = sent(a.link, rest, sec(31));
    expect(watchEventToSession(ev('SET_DONE', b.rev, w(40)), rest, b.link, clock(41)).outcome).toBe(
      'ignored',
    );
    const paused = run(rest, { type: 'PAUSE', now: sec(45) });
    const c = sent(b.link, paused, sec(46));
    expect(
      watchEventToSession(ev('START_SET', c.rev, w(50)), paused, c.link, clock(51)).outcome,
    ).toBe('ignored');
    expect(
      watchEventToSession(ev('EXTEND_REST', c.rev, w(50)), paused, c.link, clock(51)).outcome,
    ).toBe('ignored');
  });

  it('no session (idle or after a reload) and malformed events are not applied', () => {
    const { link, rev } = sent(createWatchLink(T0), null, sec(1));
    const r = watchEventToSession(ev('SET_DONE', rev, w(5)), null, link, clock(6));
    expect(r).toMatchObject({ outcome: 'noSession', event: null });
    expect(r.ackId).not.toBeNull();
    const s = fresh();
    for (const bad of [
      null,
      {},
      { id: 'x', type: 'JUMP', basedOnRev: rev, watchT: 1 },
      { id: 'x', type: 'SET_DONE', basedOnRev: rev, watchT: Number.NaN },
      { id: '', type: 'SET_DONE', basedOnRev: rev, watchT: 1 },
    ]) {
      expect(watchEventToSession(bad, s, link, clock(6)).outcome).toBe('invalid');
    }
    expect(
      watchEventToSession({ id: 'y', type: 'JUMP', basedOnRev: 1, watchT: 1 }, s, link, clock(6))
        .ackId,
    ).toBe('y');
  });

  it('clamps the tap time: never before the set started, the snapshot was sent, or after arrival', () => {
    let s = run(fresh(), done(30), start(90));
    const { link, rev } = sent(createWatchLink(T0), s, sec(95));
    // Watch clock badly off: the mapped time is before the set started and before the snapshot.
    const early = watchEventToSession(ev('SET_DONE', rev, w(60)), s, link, clock(120));
    expect(early.event).toEqual({ type: 'SET_DONE', now: sec(95) });
    // In the future: clamped to the arrival time.
    const late = watchEventToSession(ev('SET_DONE', rev, w(500)), s, link, clock(120));
    expect(late.event).toEqual({ type: 'SET_DONE', now: sec(120) });
    // No offset known yet: the arrival time.
    s = fresh();
    const l2 = sent(createWatchLink(T0), s, sec(1));
    const r = watchEventToSession(ev('SET_DONE', l2.rev, 3), s, l2.link, { now: sec(33) });
    expect(r.event).toEqual({ type: 'SET_DONE', now: sec(33) });
  });

  it('uses the offset from the hellos on the link when the clock gives none', () => {
    const s = fresh();
    let { link } = sent(createWatchLink(T0), s, sec(1));
    const rev = link.rev;
    link = noteWatchHello(link, { watchNow: w(2) }, sec(2));
    const r = watchEventToSession(ev('SET_DONE', rev, w(20)), s, link, { now: sec(30) });
    expect(r.event).toEqual({ type: 'SET_DONE', now: sec(20) });
  });

  it('a resume backdated into the pause is clamped to the rest time already run', () => {
    // Rest started at 30 s, paused at 40 s (10 s run); a resume mapped to 35 s can't be right.
    const rest = run(fresh(), done(30));
    const { link: l, rev } = sent(createWatchLink(T0), rest, sec(31));
    const s = run(rest, { type: 'PAUSE', now: sec(40) });
    const r = watchEventToSession(ev('RESUME', rev, w(35)), s, l, clock(60));
    expect(r.event).toEqual({ type: 'RESUME', now: sec(40) });
  });
});

describe('replayWatchEvents', () => {
  const OFFSET = -2000; // watch clock 2 s ahead
  const w = (s: number) => sec(s) - OFFSET;

  it('offline Set done, Start now, Set done replay in tap order with their own times', () => {
    const s = fresh();
    const { link, rev } = sent(createWatchLink(T0), s, sec(1));
    const queue = [
      ev('START_SET', rev, w(90), 'q2'),
      ev('SET_DONE', rev, w(30), 'q1'),
      ev('SET_DONE', rev, w(130), 'q3'),
    ];
    // Delivered out of order (two channels); replay sorts by the watch tap time.
    const r = replayWatchEvents(queue, s, link, { now: sec(300), offsetMs: OFFSET });
    expect(r.events).toEqual([
      { type: 'SET_DONE', now: sec(30) },
      { type: 'START_SET', now: sec(90) },
      { type: 'SET_DONE', now: sec(130) },
    ]);
    expect(r.ack).toEqual(['q1', 'q2', 'q3']);
    expect(r.outcomes.map((o) => o.outcome)).toEqual(['applied', 'applied', 'applied']);
    // The caller's dispatch of the same events lands on the same state.
    const end = r.events.reduce(next, s);
    expect(end.logs.map((l) => [l.startedAt, l.endedAt])).toEqual([
      [sec(0), sec(30)],
      [sec(90), sec(130)],
    ]);
    expect(watchPositionKey(r.state)).toBe(watchPositionKey(end));
    // A second delivery of the same queue changes nothing.
    const again = replayWatchEvents(queue, end, r.link, { now: sec(301), offsetMs: OFFSET });
    expect(again.events).toEqual([]);
    expect(again.ack).toEqual(['q1', 'q2', 'q3']);
  });

  it('when the phone moved on while offline, the queued taps are dropped and the next snapshot wins', () => {
    let s = fresh();
    const { link, rev } = sent(createWatchLink(T0), s, sec(1));
    s = next(s, done(28)); // the phone's own Set done
    const r = replayWatchEvents(
      [ev('SET_DONE', rev, w(30), 'a'), ev('START_SET', rev, w(90), 'b')],
      s,
      link,
      { now: sec(120), offsetMs: OFFSET },
    );
    expect(r.events).toEqual([]);
    expect(r.outcomes.map((o) => o.outcome)).toEqual(['stale', 'stale']);
    expect(r.ack).toEqual(['a', 'b']);
  });

  it('offline Next arm then Set done on a one-sided set', () => {
    const s = startSession(oneSidedDay, 's2', T0);
    const { link, rev } = sent(createWatchLink(T0), s, sec(1));
    const r = replayWatchEvents(
      [ev('NEXT_SIDE', rev, w(25)), ev('SET_DONE', rev, w(50))],
      s,
      link,
      { now: sec(60), offsetMs: OFFSET },
    );
    expect(r.events).toEqual([
      { type: 'NEXT_SIDE', now: sec(25) },
      { type: 'SET_DONE', now: sec(50) },
    ]);
    expect(r.state?.logs[0]?.sides).toBeDefined();
  });
});

describe('link bounds', () => {
  it('keeps a bounded memory of ids and revs', () => {
    let link = createWatchLink(T0);
    let s = fresh();
    for (let i = 0; i < 2000; i++) link = sent(link, s, sec(1)).link;
    expect(link.sent.length).toBeLessThanOrEqual(1000);
    const rev = link.rev;
    for (let i = 0; i < 2000; i++) {
      const r = watchEventToSession(ev('PAUSE', rev, sec(2)), s, link, {
        now: sec(3),
        offsetMs: 0,
      });
      link = r.link;
      if (r.event) s = next(s, r.event);
      s = next(s, { type: 'RESUME', now: sec(3) });
    }
    expect(link.seen.length).toBeLessThanOrEqual(1000);
  });
});
