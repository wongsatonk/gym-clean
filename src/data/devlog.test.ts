import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LandmarkFrame, RepEvent } from '../core/types';
import curlFrames from '../../fixtures/landmarks/curl/synthetic-01__reps-3__partials-1.json';
import { GymDb } from './db';
import {
  DEVLOG_CAP_BYTES,
  DEVLOG_FLUSH_MS,
  DEVLOG_PLAIN_EXPORT_MAX_BYTES,
  clearDevLog,
  devLogStats,
  enforceDevLogCap,
  exportAll,
  exportBlob,
  exportSession,
  getDevLogEnabled,
  lastDevLogSessionId,
  setDevLogEnabled,
  startDevLogSession,
  type DevLogExport,
  type DevLogRecorder,
} from './devlog';

let db: GymDb;
let n = 0;

beforeEach(async () => {
  db = new GymDb(`devlog-${n++}`);
  await db.open();
});
afterEach(async () => {
  vi.useRealTimers();
  db.close();
  await db.delete();
});

/** Made-up frame (not anyone's real pose). */
function frame(t: number, k = 0, world = true): LandmarkFrame {
  const landmarks = Array.from({ length: 33 }, (_, i) => ({
    x: 0.3 + i * 0.01 + k * 0.001,
    y: 0.6 - i * 0.01,
    z: -0.1 + i * 0.002,
    visibility: 0.9,
  }));
  const f: LandmarkFrame = { t, landmarks };
  if (world) f.world = landmarks.map((p) => ({ x: p.x - 0.5, y: p.y - 0.5, z: p.z }));
  return f;
}

function must<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error('missing value');
  return v;
}

async function firstSet(from: GymDb, id: string) {
  return must(must((await exportSession(from, id)).sessions[0]).sets[0]);
}

const meta = { dayId: 'push-a', settings: { unit: 'kg', spokenCount: true } };
let clock = 1_000_000;
const now = () => clock;

async function start(opts: Parameters<typeof startDevLogSession>[2] = {}) {
  return startDevLogSession(db, { ...meta, startedAt: clock }, { now, ...opts });
}

const rep = (over: Partial<RepEvent> = {}): RepEvent => ({
  type: 'rep',
  index: 1,
  eccentricMs: 900,
  concentricMs: 700,
  minAngle: 62.1,
  maxAngle: 158.4,
  t: 2000,
  ...over,
});

/** A camera set with frames, angles, events, speech and fps; returns the recorder. */
async function cameraSet(r: DevLogRecorder, frames = 30) {
  r.beginSet({
    exerciseId: 'Pushups',
    setIndex: 0,
    targetReps: [8, 12],
    weightKg: 0,
    startedAt: clock,
  });
  r.camera({ folder: 'push-up', delegate: 'GPU', side: 'right' });
  for (let i = 0; i < frames; i++) {
    const t = i * 33.3;
    if (i === 5) r.frame(null, t);
    else r.frame(frame(t, i), t);
    r.angle(t, i === 5 ? null : 150 - i);
  }
  r.repEvent(rep());
  r.repEvent(rep({ type: 'partial', index: 1, reason: 'far', shortByDeg: 12.5, t: 2500 }));
  r.speech({ t: 2000, text: 'One', kind: 'count' });
  r.speech({ t: 2600, text: 'Go lower.', kind: 'hint', dropped: 'rate' });
  r.fps(1000, 29.8);
  clock += 45_000;
  await r.endSet({
    counted: { reps: 1, partials: 1 },
    logged: { reps: 1, partials: 1 },
    weightKg: 0,
    endedAt: clock,
    restTakenSec: 0,
  });
}

describe('developer log setting', () => {
  it('is on by default and remembers off/on', async () => {
    expect(await getDevLogEnabled(db)).toBe(true);
    await setDevLogEnabled(db, false);
    expect(await getDevLogEnabled(db)).toBe(false);
    await setDevLogEnabled(db, true);
    expect(await getDevLogEnabled(db)).toBe(true);
  });

  it('stores nothing while disabled', async () => {
    await setDevLogEnabled(db, false);
    const r = await start();
    expect(r.active).toBe(false);
    r.logEvent('START_SET');
    await cameraSet(r);
    await r.correctSet({ reps: 3, partials: 0 });
    await r.finish();
    expect(await db.devlogSessions.count()).toBe(0);
    expect(await db.devlogSets.count()).toBe(0);
    expect(await db.devlogChunks.count()).toBe(0);
    expect(await devLogStats(db)).toEqual({ bytes: 0, sessions: 0 });
  });
});

describe('developer log recorder', () => {
  it('records session meta with the app version and user agent', async () => {
    const r = await start({ userAgent: 'TestAgent/1.0' });
    expect(r.active).toBe(true);
    const row = await db.devlogSessions.get(r.sessionId);
    expect(row).toMatchObject({
      dayId: 'push-a',
      settings: { unit: 'kg', spokenCount: true },
      userAgent: 'TestAgent/1.0',
      appVersion: __APP_VERSION__,
      startedAt: clock,
    });
    expect(must(row).appVersion.length).toBeGreaterThan(0);
    await r.finish();
  });

  it('never stores Health data in the session settings snapshot (M11)', async () => {
    const r = await startDevLogSession(
      db,
      {
        dayId: 'push-a',
        startedAt: clock,
        settings: {
          unit: 'kg',
          health: { enabled: { sleep: true } },
          healthDays: [{ date: '2030-01-07', sleepMin: 400 }],
          readiness: { signals: ['sleepShort'] },
        },
      },
      { now },
    );
    const row = await db.devlogSessions.get(r.sessionId);
    expect(row?.settings).toEqual({ unit: 'kg' });
    await r.finish();
  });

  it('never stores chat text in the session settings snapshot or the export (M12)', async () => {
    await db.chatMessages.add({
      createdAt: clock,
      role: 'user',
      text: 'made-up private chat line',
      source: 'rules',
      phase: 'workout',
    });
    const r = await startDevLogSession(
      db,
      {
        id: 'chat1',
        dayId: 'push-a',
        startedAt: clock,
        settings: {
          unit: 'kg',
          chat: [{ text: 'made-up private chat line' }],
          chatMessages: 1,
          coach: { missedAnswered: ['2030-01-01'] },
        },
      },
      { now },
    );
    await cameraSet(r, 3);
    await r.finish();
    expect((await db.devlogSessions.get('chat1'))?.settings).toEqual({ unit: 'kg' });
    const text = JSON.stringify(await exportAll(db));
    expect(text).not.toMatch(/made-up private chat line|chatMessages|missedAnswered/);
  });

  it('exports a camera set in the SPEC §4 shape with frames decoded', async () => {
    const r = await start({ id: 'w1' });
    r.logEvent('START_SET', { exIndex: 0 }, clock);
    await cameraSet(r);
    r.logEvent('SET_DONE', undefined, clock);
    await r.finish(clock + 1);

    const out = await exportSession(db, 'w1');
    expect(out.format).toBe('gym-clean-devlog');
    expect(out.version).toBe(1);
    expect(out.sessions).toHaveLength(1);
    const s = must(out.sessions[0]);
    expect(s).toMatchObject({ id: 'w1', dayId: 'push-a', endedAt: clock + 1 });
    expect(s.events.map((e) => e.type)).toEqual(['START_SET', 'SET_DONE']);
    expect(must(s.events[0]).data).toEqual({ exIndex: 0 });
    expect(s.sets).toHaveLength(1);
    const set = must(s.sets[0]);
    expect(set).toMatchObject({
      sessionId: 'w1',
      exerciseId: 'Pushups',
      setIndex: 0,
      targetReps: [8, 12],
      counted: { reps: 1, partials: 1 },
      logged: { reps: 1, partials: 1 },
      weightKg: 0,
      restTakenSec: 0,
    });
    expect(must(set.endedAt) - set.startedAt).toBe(45_000);
    const cam = must(set.camera);
    expect(cam).toMatchObject({ folder: 'push-up', delegate: 'GPU', side: 'right' });
    expect(cam.fps).toEqual([{ t: 1000, fps: 29.8 }]);
    expect(cam.repEvents).toHaveLength(2);
    expect(cam.repEvents[1]).toMatchObject({ reason: 'far', shortByDeg: 12.5 });
    expect(cam.speech).toEqual([
      { t: 2000, text: 'One', kind: 'count' },
      { t: 2600, text: 'Go lower.', kind: 'hint', dropped: 'rate' },
    ]);
    expect(cam.angles).toHaveLength(30);
    expect(cam.angles[5]).toEqual({ t: 166.5, angle: null });
    expect(cam.frames).toHaveLength(30);
    expect(cam.frames[5]).toEqual({ t: 166.5, landmarks: null });
    const f1 = must(cam.frames[1]);
    expect(f1.landmarks).toHaveLength(33);
    expect(must(must(f1.landmarks)[2]).x).toBeCloseTo(0.321, 4);
    expect('world' in f1 && f1.world).toHaveLength(33);
    // Internal bookkeeping stays out of the export.
    expect(Object.keys(set)).not.toContain('key');
    expect(Object.keys(s)).not.toContain('bytes');
  });

  it('exports a manual set without camera data', async () => {
    const r = await start({ id: 'm1' });
    r.beginSet({
      exerciseId: 'Dumbbell_Bench_Press',
      setIndex: 2,
      targetReps: [8, 12],
      weightKg: 20,
    });
    await r.endSet({ logged: { reps: 9, partials: 0 }, weightKg: 22.5, restTakenSec: 95 });
    await r.finish();
    const set = await firstSet(db, 'm1');
    expect(set).toMatchObject({
      logged: { reps: 9, partials: 0 },
      weightKg: 22.5,
      restTakenSec: 95,
    });
    expect(set.camera).toBeUndefined();
    expect(set.counted).toBeUndefined();
  });

  it('buffers in memory and flushes every 10 s', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const r = await start({ id: 'b1' });
    expect(DEVLOG_FLUSH_MS).toBe(10_000);
    r.beginSet({ exerciseId: 'Pushups', setIndex: 0, targetReps: [8, 12], weightKg: 0 });
    for (let i = 0; i < 90; i++) r.frame(frame(i * 33.3, i), i * 33.3);
    await r.settled();
    expect(await db.devlogChunks.count()).toBe(0);
    vi.advanceTimersByTime(9_999);
    await r.settled();
    expect(await db.devlogChunks.count()).toBe(0);
    vi.advanceTimersByTime(1);
    await r.settled();
    expect(await db.devlogChunks.count()).toBe(1);
    // Nothing new → the next tick writes nothing.
    vi.advanceTimersByTime(10_000);
    await r.settled();
    expect(await db.devlogChunks.count()).toBe(1);
    await r.finish();
  });

  it('keeps a set whose tab was killed mid-set (after a flush)', async () => {
    const r = await start({ id: 'k1' });
    r.beginSet({ exerciseId: 'Pushups', setIndex: 0, targetReps: [8, 12], weightKg: 0 });
    for (let i = 0; i < 10; i++) r.frame(frame(i * 33.3, i), i * 33.3);
    r.repEvent(rep());
    await r.flush();
    r.frame(frame(999), 999); // after the last flush → lost with the tab
    // Tab dies: no endSet, no finish. A fresh page opens the same database.
    const again = new GymDb(db.name);
    await again.open();
    const set = await firstSet(again, 'k1');
    again.close();
    expect(set.endedAt).toBeUndefined();
    expect(set.logged).toBeUndefined();
    expect(must(set.camera).frames).toHaveLength(10);
    expect(must(set.camera).repEvents).toHaveLength(1);
    await r.finish();
  });

  it('flushes at set end without waiting for the timer', async () => {
    const r = await start({ id: 'e1' });
    await cameraSet(r, 10);
    expect(await db.devlogChunks.where('sessionId').equals('e1').count()).toBe(1);
    expect((await db.devlogSets.toArray())[0]).toMatchObject({ endedAt: clock });
    await r.finish();
  });

  it('ignores camera data while no set is open', async () => {
    const r = await start({ id: 'n1' });
    r.frame(frame(0), 0);
    r.angle(0, 120);
    r.fps(0, 30);
    await r.flush();
    expect(await db.devlogChunks.count()).toBe(0);
    await r.finish();
  });

  it('corrects the last ended set (ground truth) and logs the correction', async () => {
    const r = await start({ id: 'c1' });
    await cameraSet(r);
    await r.correctSet({ reps: 3, partials: 0 }, clock + 5);
    await r.finish();
    const s = must((await exportSession(db, 'c1')).sessions[0]);
    expect(s.sets[0]).toMatchObject({
      counted: { reps: 1, partials: 1 },
      logged: { reps: 3, partials: 0 },
    });
    const ev = s.events.find((e) => e.type === 'correction');
    expect(ev).toMatchObject({
      t: clock + 5,
      data: {
        exerciseId: 'Pushups',
        setIndex: 0,
        from: { reps: 1, partials: 1 },
        to: { reps: 3, partials: 0 },
      },
    });
  });

  it('clamps corrections at zero and ignores a correction before any set ended', async () => {
    const r = await start({ id: 'c2' });
    await r.correctSet({ reps: 4, partials: 0 });
    expect(await db.devlogSets.count()).toBe(0);
    await cameraSet(r);
    await r.correctSet({ reps: -2, partials: -1 });
    await r.finish();
    expect((await firstSet(db, 'c2')).logged).toEqual({ reps: 0, partials: 0 });
  });
});

describe('developer log rule status (M4f)', () => {
  it('stores the rule status given at set start and exports it in the camera block', async () => {
    const r = await start({ id: 'rs1' });
    r.beginSet({
      exerciseId: 'Hammer_Curls',
      setIndex: 0,
      targetReps: [10, 12],
      weightKg: 8,
      ruleStatus: 'learning',
    });
    r.camera({ folder: 'hammer-curl', delegate: 'GPU', side: 'left' });
    r.frame(frame(0), 0);
    r.angle(0, 160);
    await r.endSet({
      counted: { reps: 1, partials: 0 },
      logged: { reps: 2, partials: 0 },
      weightKg: 8,
    });
    await r.finish();
    const set = await firstSet(db, 'rs1');
    expect(must(set.camera).ruleStatus).toBe('learning');
    expect(must(set.camera)).toMatchObject({ folder: 'hammer-curl', side: 'left' });
    // Only in the camera block, not repeated at the set's top level.
    expect(Object.keys(set)).not.toContain('ruleStatus');
  });

  it('round-trips a tuned status through IndexedDB', async () => {
    const r = await start({ id: 'rs2' });
    r.beginSet({
      exerciseId: 'Pushups',
      setIndex: 1,
      targetReps: [8, 12],
      weightKg: 0,
      ruleStatus: 'tuned',
    });
    r.camera({ folder: 'push-up', delegate: 'CPU', side: 'right' });
    await r.endSet({ logged: { reps: 8, partials: 0 }, weightKg: 0 });
    await r.finish();
    const rows = await db.devlogSets.where('sessionId').equals('rs2').toArray();
    expect(must(rows[0]).ruleStatus).toBe('tuned');
    expect(must((await firstSet(db, 'rs2')).camera).ruleStatus).toBe('tuned');
  });

  it('an old row without a status still exports, with no ruleStatus key', async () => {
    const r = await start({ id: 'rs3' });
    await cameraSet(r);
    await r.finish();
    const cam = must((await firstSet(db, 'rs3')).camera);
    expect(cam).toMatchObject({ folder: 'push-up', delegate: 'GPU', side: 'right' });
    expect(Object.keys(cam)).not.toContain('ruleStatus');
  });

  it('a manual set (no status) has no camera block and no ruleStatus', async () => {
    const r = await start({ id: 'rs4' });
    r.beginSet({
      exerciseId: 'Dumbbell_Bench_Press',
      setIndex: 0,
      targetReps: [8, 12],
      weightKg: 20,
    });
    await r.endSet({ logged: { reps: 9, partials: 0 }, weightKg: 20 });
    await r.finish();
    const set = await firstSet(db, 'rs4');
    expect(set.camera).toBeUndefined();
    expect(Object.keys(set)).not.toContain('ruleStatus');
  });
});

describe('developer log size, rotation, export, clear', () => {
  it('reports stored size and session count', async () => {
    expect(await devLogStats(db)).toEqual({ bytes: 0, sessions: 0 });
    const r = await start();
    await cameraSet(r, 60);
    await r.finish();
    const stats = await devLogStats(db);
    expect(stats.sessions).toBe(1);
    expect(stats.bytes).toBeGreaterThan(59 * 460);
    expect(stats.bytes).toBeLessThan(60 * 470 + 8_000);
  });

  it('has a 150 MB default cap', () => {
    expect(DEVLOG_CAP_BYTES).toBe(150 * 1024 * 1024);
  });

  it('drops the oldest sessions beyond the cap, never the current one', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      clock += 60_000;
      const r = await start({ id: `rot-${i}` });
      await cameraSet(r, 40); // ≈ 19 kB each
      await r.finish();
      ids.push(r.sessionId);
    }
    const before = await devLogStats(db);
    const per = before.bytes / 4;
    // Room for two and a half sessions → the two oldest go.
    await enforceDevLogCap(db, per * 2.5);
    expect((await db.devlogSessions.toArray()).map((s) => s.id).sort()).toEqual(['rot-2', 'rot-3']);
    expect(await db.devlogSets.where('sessionId').anyOf('rot-0', 'rot-1').count()).toBe(0);
    expect(await db.devlogChunks.where('sessionId').anyOf('rot-0', 'rot-1').count()).toBe(0);
    // A cap smaller than one session still keeps the session being recorded.
    await enforceDevLogCap(db, 1, 'rot-2');
    expect((await db.devlogSessions.toArray()).map((s) => s.id)).toEqual(['rot-2']);
  });

  it('rotates automatically while recording', async () => {
    clock += 1;
    const old = await start({ id: 'old' });
    await cameraSet(old, 40);
    await old.finish();
    clock += 60_000;
    const r = await start({ id: 'new', capBytes: 25_000 });
    await cameraSet(r, 40);
    expect(await db.devlogSessions.get('old')).toBeUndefined();
    expect(await db.devlogSessions.get('new')).toBeDefined();
    await r.finish();
  });

  it('exports all sessions oldest first and finds the last session', async () => {
    for (const id of ['a', 'b']) {
      clock += 60_000;
      const r = await start({ id });
      await cameraSet(r, 5);
      await r.finish();
    }
    expect(await lastDevLogSessionId(db)).toBe('b');
    const all = await exportAll(db);
    expect(all.sessions.map((s) => s.id)).toEqual(['a', 'b']);
    expect(typeof all.exportedAt).toBe('number');
  });

  it('builds a gzip JSON file when CompressionStream exists, plain JSON otherwise', async () => {
    const r = await start({ id: 'x1' });
    await cameraSet(r, 20);
    await r.finish();
    const expected = await exportAll(db);

    const gz = await exportBlob(db, { scope: 'all', now: 1_700_000_000_000 });
    expect(gz.gzip).toBe(true);
    expect(gz.filename).toMatch(/^gym-clean-devlog-.*\.json\.gz$/);
    expect(gz.blob.type).toBe('application/gzip');
    const text = await new Response(
      gz.blob.stream().pipeThrough(new DecompressionStream('gzip')),
    ).text();
    const parsed = JSON.parse(text) as DevLogExport;
    expect({ ...parsed, exportedAt: 0 }).toEqual({ ...expected, exportedAt: 0 });

    const plain = await exportBlob(db, { scope: 'last', compress: false });
    expect(plain.gzip).toBe(false);
    expect(plain.filename).toMatch(/\.json$/);
    expect(plain.blob.type).toBe('application/json');
    const p = JSON.parse(await plain.blob.text()) as DevLogExport;
    expect(p.sessions.map((s) => s.id)).toEqual(['x1']);
    expect(must(must(must(p.sessions[0]).sets[0]).camera).frames).toHaveLength(20);
  });

  it('clears everything', async () => {
    const r = await start();
    await cameraSet(r, 5);
    await r.finish();
    await clearDevLog(db);
    expect(await devLogStats(db)).toEqual({ bytes: 0, sessions: 0 });
    expect(await db.devlogSets.count()).toBe(0);
    expect(await db.devlogChunks.count()).toBe(0);
    expect(await lastDevLogSessionId(db)).toBeUndefined();
  });

  it('measures a real-length camera set (synthetic curl fixture)', async () => {
    const frames = curlFrames as LandmarkFrame[];
    const r = await start({ id: 'size' });
    r.beginSet({
      exerciseId: 'Dumbbell_Bicep_Curl',
      setIndex: 0,
      targetReps: [8, 12],
      weightKg: 10,
    });
    for (const f of frames) {
      r.frame(f, f.t);
      r.angle(f.t, 120);
    }
    await r.endSet({ logged: { reps: 3, partials: 1 }, weightKg: 10 });
    await r.finish();
    const seconds = (must(frames.at(-1)).t - must(frames[0]).t) / 1000;
    const { bytes } = await devLogStats(db);
    const kBps = bytes / 1000 / seconds;
    const gz = await exportBlob(db, { scope: 'all' });
    // Measured 2026-11-13: 311 frames / 10.5 s → 152.8 kB stored (14.5 kB/s), gz export 201 kB.
    expect(gz.blob.size).toBeGreaterThan(0);
    expect(kBps).toBeLessThan(16 * (frames.length / seconds / 30));
    const back = must((await firstSet(db, 'size')).camera).frames;
    expect(back).toHaveLength(frames.length);
    back.forEach((f, i) => {
      const src = must(frames[i]);
      src.landmarks.forEach((p, j) => {
        expect(Math.abs(must(must(f.landmarks)[j]).x - p.x)).toBeLessThanOrEqual(1e-4);
        expect(Math.abs(must(must(f.landmarks)[j]).visibility - p.visibility)).toBeLessThanOrEqual(
          1e-4,
        );
      });
    });
  });
});

describe('developer log robustness (review fixes)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const quota = () => Object.assign(new Error('quota'), { name: 'QuotaExceededError' });

  it('never throws from start: a failing write gives an inactive recorder', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(db.devlogSessions, 'put').mockRejectedValue(quota());
    const r = await start({ id: 'fail' });
    expect(r.active).toBe(false);
    r.frame(frame(0), 0);
    await r.finish();
    expect(warn).toHaveBeenCalled();
  });

  it('never throws from start when reading the setting fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(db.settings, 'get').mockRejectedValue(new Error('UnknownError'));
    expect((await start()).active).toBe(false);
  });

  it('on a quota error, drops older sessions once and retries the write', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    clock += 1;
    const old = await start({ id: 'q-old' });
    await cameraSet(old, 5);
    await old.finish();
    clock += 60_000;
    const r = await start({ id: 'q-new' });
    const add = vi.spyOn(db.devlogChunks, 'bulkAdd').mockRejectedValueOnce(quota());
    await cameraSet(r, 5);
    expect(add).toHaveBeenCalledTimes(2);
    expect(await db.devlogSessions.get('q-old')).toBeUndefined();
    expect(r.active).toBe(true);
    expect(await db.devlogChunks.where('sessionId').equals('q-new').count()).toBe(1);
    await r.finish();
  });

  it('stops recording when the quota error survives the cleanup (no warning every 10 s)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const r = await start({ id: 'q-full' });
    const add = vi.spyOn(db.devlogChunks, 'bulkAdd').mockRejectedValue(quota());
    await cameraSet(r, 5);
    expect(r.active).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    const calls = add.mock.calls.length;
    const warns = warn.mock.calls.length;
    r.beginSet({ exerciseId: 'Pushups', setIndex: 1, targetReps: [8, 12], weightKg: 0 });
    r.frame(frame(0), 0);
    vi.advanceTimersByTime(30_000);
    await r.flush();
    await r.settled();
    expect(add.mock.calls.length).toBe(calls);
    expect(warn.mock.calls.length).toBe(warns);
  });

  it('flushes on pagehide and when the page is hidden; finish removes listeners and the timer', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const win = new EventTarget();
    vi.stubGlobal('document', doc);
    vi.stubGlobal('window', win);
    const r = await start({ id: 'vis' });
    expect(vi.getTimerCount()).toBe(1);
    r.beginSet({ exerciseId: 'Pushups', setIndex: 0, targetReps: [8, 12], weightKg: 0 });

    r.frame(frame(0), 0);
    doc.dispatchEvent(new Event('visibilitychange')); // still visible → no flush
    await r.settled();
    expect(await db.devlogChunks.count()).toBe(0);
    doc.visibilityState = 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
    await r.settled();
    expect(await db.devlogChunks.count()).toBe(1);

    doc.visibilityState = 'visible'; // pagehide flushes regardless (bfcache, iOS)
    r.frame(frame(33), 33);
    win.dispatchEvent(new Event('pagehide'));
    await r.settled();
    expect(await db.devlogChunks.count()).toBe(2);

    const docOff = vi.spyOn(doc, 'removeEventListener');
    const winOff = vi.spyOn(win, 'removeEventListener');
    await r.finish();
    expect(vi.getTimerCount()).toBe(0);
    expect(docOff).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    expect(winOff).toHaveBeenCalledWith('pagehide', expect.any(Function));
  });

  it('dispose() keeps buffered data, stops recording, leaves the end open, and is idempotent', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const r = await start({ id: 'disp' });
    r.beginSet({ exerciseId: 'Pushups', setIndex: 0, targetReps: [8, 12], weightKg: 0 });
    r.frame(frame(0), 0);
    await r.dispose();
    await r.dispose();
    expect(r.active).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(await db.devlogChunks.count()).toBe(1);
    expect((await db.devlogSessions.get('disp'))?.endedAt).toBeUndefined();
    await r.finish(); // after dispose: no-op
    expect((await db.devlogSessions.get('disp'))?.endedAt).toBeUndefined();
  });

  it('refuses a plain-JSON export above the size limit with a readable error', async () => {
    const r = await start({ id: 'big' });
    await cameraSet(r, 30);
    await r.finish();
    await expect(
      exportBlob(db, { scope: 'all', compress: false, plainMaxBytes: 1_000 }),
    ).rejects.toMatchObject({
      name: 'DevLogExportTooLarge',
      message: expect.stringMatching(/too large/i),
    });
    // gzip streams, so the same log exports fine.
    const gz = await exportBlob(db, { scope: 'all', plainMaxBytes: 1_000 });
    expect(gz.gzip).toBe(true);
    expect(DEVLOG_PLAIN_EXPORT_MAX_BYTES).toBeGreaterThan(0);
  });
});

describe('developer log pre-roll (M5c hands-free)', () => {
  const setInfo = {
    exerciseId: 'Dumbbell_Bicep_Curl',
    setIndex: 1,
    targetReps: [8, 12] as [number, number],
    weightKg: 10,
  };

  /** Rest-time camera data at 30 fps from `fromT` to `toT` (frame clock, ms). */
  function rest(r: DevLogRecorder, fromT: number, toT: number) {
    const n = Math.round(((toT - fromT) * 30) / 1000);
    for (let i = 0; i <= n; i++) {
      const t = fromT + (i * 1000) / 30;
      r.frame(frame(t, Math.round(t / 100)), t);
      r.angle(t, 160);
    }
  }

  it('stores nothing from rest frames on their own', async () => {
    const r = await start({ id: 'p0' });
    rest(r, 0, 20_000);
    await r.flush();
    expect(await db.devlogChunks.count()).toBe(0);
    await r.finish();
    expect(await db.devlogChunks.count()).toBe(0);
    expect((await exportSession(db, 'p0')).sessions[0]?.sets).toEqual([]);
  });

  it('moves the buffered frames/angles from prerollFromT into the new set, in order', async () => {
    const r = await start({ id: 'p1' });
    rest(r, 0, 20_000);
    r.beginSet(setInfo, { prerollFromT: 18_500 });
    r.frame(frame(20_100, 7), 20_100);
    r.frame(null, 20_133);
    r.angle(20_100, 150);
    r.angle(20_133, null);
    await r.endSet({ logged: { reps: 2, partials: 0 }, weightKg: 10 });
    await r.finish();
    const cam = must((await firstSet(db, 'p1')).camera);
    const ts = cam.frames.map((f) => f.t);
    expect(ts[0]).toBeGreaterThanOrEqual(18_500);
    expect(ts[0]).toBeLessThan(18_500 + 1000 / 30 + 1e-6);
    expect(ts.at(-2)).toBeCloseTo(20_100, 3);
    expect(cam.frames.at(-1)).toEqual({ t: 20_133, landmarks: null });
    expect(ts).toEqual([...ts].sort((a, b) => a - b));
    // ≈ 1.5 s at 30 fps of pre-roll + the 2 live frames.
    expect(cam.frames.length).toBeGreaterThanOrEqual(45 + 2);
    expect(cam.frames.length).toBeLessThanOrEqual(46 + 2);
    expect(cam.angles.length).toBe(cam.frames.length);
    expect(must(cam.angles[0]).t).toBeCloseTo(must(ts[0]), 3);
    expect(must(cam.angles[0]).angle).toBe(160);
    expect(cam.angles.at(-1)).toEqual({ t: 20_133, angle: null });
    // Round trip within 1e-4 for the pre-roll frames.
    const first = must(must(cam.frames[0]).landmarks);
    const src = frame(must(ts[0]), Math.round(must(ts[0]) / 100)).landmarks;
    src.forEach((p, j) => expect(Math.abs(must(first[j]).x - p.x)).toBeLessThanOrEqual(1e-4));
  });

  it('keeps only the last 10 s in memory', async () => {
    const r = await start({ id: 'p2' });
    rest(r, 0, 60_000);
    r.beginSet(setInfo, { prerollFromT: 0 }); // asks for everything; only 10 s are left
    await r.endSet({ logged: { reps: 2, partials: 0 }, weightKg: 10 });
    await r.finish();
    const cam = must((await firstSet(db, 'p2')).camera);
    expect(must(cam.frames[0]).t).toBeGreaterThanOrEqual(50_000 - 1e-6);
    expect(must(cam.frames.at(-1)).t).toBeCloseTo(60_000, 0);
    expect(cam.frames.length).toBeLessThanOrEqual(301);
    expect(must(cam.angles[0]).t).toBeGreaterThanOrEqual(50_000 - 1e-6);
  });

  it('drops the pre-roll when the frame clock restarts (camera reopened)', async () => {
    const r = await start({ id: 'p3' });
    rest(r, 50_000, 55_000);
    rest(r, 0, 1000); // new camera, new clock
    r.beginSet(setInfo, { prerollFromT: 0 });
    await r.endSet({ logged: { reps: 2, partials: 0 }, weightKg: 10 });
    await r.finish();
    const cam = must((await firstSet(db, 'p3')).camera);
    expect(cam.frames.every((f) => f.t <= 1000 + 1e-6)).toBe(true);
    expect(cam.angles.every((a) => a.t <= 1000 + 1e-6)).toBe(true);
  });

  it('adds no pre-roll when prerollFromT is omitted (M4c behaviour)', async () => {
    const r = await start({ id: 'p4' });
    rest(r, 0, 5000);
    r.beginSet(setInfo);
    r.frame(frame(6000), 6000);
    await r.endSet({ logged: { reps: 2, partials: 0 }, weightKg: 10 });
    await r.finish();
    const cam = must((await firstSet(db, 'p4')).camera);
    expect(cam.frames.map((f) => f.t)).toEqual([6000]);
    expect(cam.angles).toEqual([]);
  });

  it('a set does not reuse rest frames buffered before an earlier set', async () => {
    const r = await start({ id: 'p5' });
    rest(r, 0, 2000);
    r.beginSet(setInfo);
    r.frame(frame(3000), 3000);
    await r.endSet({ logged: { reps: 2, partials: 0 }, weightKg: 10 });
    // Frames during the open set are not buffered for the next one either.
    rest(r, 4000, 5000);
    r.beginSet({ ...setInfo, setIndex: 2 }, { prerollFromT: 0 });
    await r.endSet({ logged: { reps: 2, partials: 0 }, weightKg: 10 });
    await r.finish();
    const sets = must((await exportSession(db, 'p5')).sessions[0]).sets;
    const ts = must(must(sets[1]).camera).frames.map((f) => f.t);
    expect(must(ts[0])).toBeGreaterThanOrEqual(4000);
    expect(must(must(sets[0]).camera).frames).toHaveLength(1);
  });

  it('pre-roll frames keep the stored size ≤ 0.47 kB per frame', async () => {
    const frames = curlFrames as LandmarkFrame[];
    const r = await start({ id: 'p6' });
    const split = Math.floor(frames.length / 3);
    for (const f of frames.slice(0, split)) {
      r.frame(f, f.t);
      r.angle(f.t, 120);
    }
    r.beginSet(setInfo, { prerollFromT: must(frames[0]).t });
    for (const f of frames.slice(split)) {
      r.frame(f, f.t);
      r.angle(f.t, 120);
    }
    await r.endSet({ logged: { reps: 3, partials: 1 }, weightKg: 10 });
    await r.finish();
    const back = must((await firstSet(db, 'p6')).camera).frames;
    expect(back).toHaveLength(frames.length);
    back.forEach((f, i) => {
      const src = must(frames[i]);
      expect(f.t).toBeCloseTo(src.t, 3);
      src.landmarks.forEach((p, j) => {
        expect(Math.abs(must(must(f.landmarks)[j]).y - p.y)).toBeLessThanOrEqual(1e-4);
      });
    });
    const chunks = await db.devlogChunks.where('sessionId').equals('p6').toArray();
    const frameBytes = chunks.reduce((sum, c) => sum + (c.frames?.byteLength ?? 0), 0);
    expect(frameBytes / frames.length).toBeLessThanOrEqual(470);
  });
});

describe('developer log one-sided sets (M13b)', () => {
  const ROW = 'Dumbbell_Bent_Over_Row';
  const open = (r: DevLogRecorder) =>
    r.beginSet({ exerciseId: ROW, setIndex: 1, targetReps: [8, 12], weightKg: 20, startedAt: clock });

  it('records Next arm as a nextSide event with its time and the first side’s counts', async () => {
    const r = await start({ id: 'ns1' });
    open(r);
    r.nextSide(
      { from: 'right', to: 'left', counted: { reps: 12, partials: 1 }, logged: { reps: 12, partials: 1 } },
      clock + 30_000,
    );
    await r.endSet({
      counted: { reps: 11, partials: 0 },
      logged: { reps: 11, partials: 0 },
      sides: {
        right: { counted: { reps: 12, partials: 1 }, logged: { reps: 12, partials: 1 } },
        left: { counted: { reps: 11, partials: 0 }, logged: { reps: 11, partials: 0 } },
      },
      weightKg: 20,
      endedAt: clock + 60_000,
    });
    await r.finish();
    const s = must((await exportSession(db, 'ns1')).sessions[0]);
    const ev = s.events.find((e) => e.type === 'nextSide');
    expect(ev).toEqual({
      t: clock + 30_000,
      type: 'nextSide',
      data: {
        exerciseId: ROW,
        setIndex: 1,
        from: 'right',
        to: 'left',
        counted: { reps: 12, partials: 1 },
        logged: { reps: 12, partials: 1 },
      },
    });
    expect(s.sets[0]).toMatchObject({
      nextSideAt: clock + 30_000,
      logged: { reps: 11, partials: 0 },
      sides: {
        right: { counted: { reps: 12, partials: 1 }, logged: { reps: 12, partials: 1 } },
        left: { counted: { reps: 11, partials: 0 }, logged: { reps: 11, partials: 0 } },
      },
    });
  });

  it('keeps the first side from nextSide when the set end gives only the second (manual set)', async () => {
    const r = await start({ id: 'ns2' });
    open(r);
    r.nextSide({ from: 'right', to: 'left', logged: { reps: 10, partials: 0 } }, clock + 1);
    await r.endSet({
      logged: { reps: 9, partials: 0 },
      sides: { left: { logged: { reps: 9, partials: 0 } } },
      weightKg: 20,
    });
    await r.finish();
    const set = await firstSet(db, 'ns2');
    expect(set.sides).toEqual({
      right: { logged: { reps: 10, partials: 0 } },
      left: { logged: { reps: 9, partials: 0 } },
    });
    expect(set.counted).toBeUndefined();
  });

  it('the nextSide event carries ids and numbers only (no text)', async () => {
    const r = await start({ id: 'ns3' });
    open(r);
    r.nextSide({ from: 'right', to: 'left', logged: { reps: 3, partials: 0 } });
    await r.finish();
    const s = must((await exportSession(db, 'ns3')).sessions[0]);
    const data = must(s.events.find((e) => e.type === 'nextSide')).data as Record<string, unknown>;
    expect(Object.keys(data).sort()).toEqual(['exerciseId', 'from', 'logged', 'setIndex', 'to']);
    for (const v of [data.from, data.to]) expect(['right', 'left']).toContain(v);
  });

  it('ignores nextSide with no open set, and a two-sided set has no sides', async () => {
    const r = await start({ id: 'ns4' });
    r.nextSide({ from: 'right', to: 'left', logged: { reps: 3, partials: 0 } });
    await cameraSet(r);
    await r.finish();
    const s = must((await exportSession(db, 'ns4')).sessions[0]);
    expect(s.events.some((e) => e.type === 'nextSide')).toBe(false);
    expect(s.sets[0]?.sides).toBeUndefined();
    expect(s.sets[0]?.nextSideAt).toBeUndefined();
  });

  it('a Fix on one side corrects that side and the set, and logs which side', async () => {
    const r = await start({ id: 'ns5' });
    open(r);
    r.nextSide({ from: 'right', to: 'left', logged: { reps: 12, partials: 0 } }, clock + 1);
    await r.endSet({
      logged: { reps: 11, partials: 0 },
      sides: { left: { logged: { reps: 11, partials: 0 } } },
      weightKg: 20,
    });
    await r.correctSet({ reps: 10, partials: 0 }, clock + 5, {
      side: 'right',
      logged: { reps: 10, partials: 0 },
    });
    await r.finish();
    const s = must((await exportSession(db, 'ns5')).sessions[0]);
    expect(s.sets[0]).toMatchObject({
      logged: { reps: 10, partials: 0 },
      sides: { right: { logged: { reps: 10, partials: 0 } }, left: { logged: { reps: 11, partials: 0 } } },
    });
    expect(s.events.find((e) => e.type === 'correction')).toMatchObject({
      t: clock + 5,
      data: {
        side: 'right',
        from: { reps: 11, partials: 0 },
        to: { reps: 10, partials: 0 },
        sideFrom: { reps: 12, partials: 0 },
        sideTo: { reps: 10, partials: 0 },
      },
    });
  });
});

describe('M14: heart rate never reaches the developer log; head numbers may', () => {
  const HR = { avgBpm: 147, maxBpm: 173, samples: 31 };
  const HEAD = { stillPct: 87, hints: 1, counted: 12 };

  it('drops heart-rate settings keys from the snapshot, keeps the watch and AirPods switches', async () => {
    const watch = { hrInApp: true, recoveryHint: true, sayRecovery: false, saveToHealth: false };
    const headMotion = { on: true, still: true, neck: false, count: true };
    const r = await startDevLogSession(
      db,
      {
        id: 'hr1',
        dayId: 'push-a',
        startedAt: clock,
        settings: { unit: 'kg', watch, headMotion, hr: HR, heartRate: 150, hrSamples: [] },
      },
      { now },
    );
    expect((await db.devlogSessions.get('hr1'))?.settings).toEqual({ unit: 'kg', watch, headMotion });
    await r.finish();
  });

  it('strips heart-rate fields from event data at any depth, keeps head numbers', async () => {
    const r = await start({ id: 'hr2' });
    const log = { exerciseId: 'Dumbbell_Bicep_Curl', reps: 10, hr: HR, head: HEAD };
    r.logEvent('SET_DONE', { log, logs: [log], bpm: 150, avgBpm: 147, maxBpm: 173 }, clock);
    r.logEvent('watchEvent', { type: 'SET_DONE', heartRate: { bpm: 150 } }, clock);
    await r.finish(clock + 1);
    const s = must((await exportSession(db, 'hr2')).sessions[0]);
    expect(s.events.map((e) => e.data)).toEqual([
      {
        log: { exerciseId: 'Dumbbell_Bicep_Curl', reps: 10, head: HEAD },
        logs: [{ exerciseId: 'Dumbbell_Bicep_Curl', reps: 10, head: HEAD }],
      },
      { type: 'SET_DONE' },
    ]);
    // The caller's object is left alone.
    expect(log.hr).toBe(HR);
  });

  it('drops heart-rate events entirely (sample batches, the current value)', async () => {
    const r = await start({ id: 'hr3' });
    r.logEvent('hr', { samples: [{ t: 1, bpm: 150 }] }, clock);
    r.logEvent('heartRate', { bpm: 150 }, clock);
    r.logEvent('hrBatch', [{ t: 1, bpm: 150 }], clock);
    r.logEvent('START_SET', { exIndex: 0 }, clock);
    await r.finish(clock + 1);
    const s = must((await exportSession(db, 'hr3')).sessions[0]);
    expect(s.events.map((e) => e.type)).toEqual(['START_SET']);
  });

  it('nothing heart-rate shaped is in the full export', async () => {
    const r = await start({ id: 'hr4' });
    r.logEvent('SET_DONE', { log: { reps: 8, hr: HR } }, clock);
    await cameraSet(r);
    await r.finish(clock + 1);
    const text = JSON.stringify(await exportAll(db));
    // (Numbers alone aren't checked: the camera angles include values like 147.)
    expect(text).not.toMatch(/bpm|"hr"|heartRate|avgBpm|maxBpm/i);
    expect(text).toContain('"log":{"reps":8}');
  });
});
