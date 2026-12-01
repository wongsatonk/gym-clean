import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkHealthCopy } from '../core/health/copy';
import { checkCopy } from '../core/trainer/replies';
import { HEALTH_ACCESS_COPY } from '../core/watch/copy';
import type { HeadMotionAvailability, HeadMotionAuthorization } from '../native/headMotion';
import type { WatchStatus } from '../native/watch';
import { summaryText, type CheckRow, type SelfCheck } from './screens/selfCheck';
import {
  AIRPODS_COPY,
  CLAUDE_CHECK_COPY,
  SELF_CHECK_IDS,
  WATCH_COPY,
  defaultSelfCheckDeps,
  selfCheckRuns,
  type SelfCheckDeps,
} from './selfCheckRuns';
import type { GymDb } from '../data/db';

// Fakes only: nothing here touches a real permission, the camera or the network.
function deps(over: Partial<SelfCheckDeps> = {}): SelfCheckDeps {
  const store = new Map<string, unknown>();
  return {
    release: '1.15.0',
    build: 'abc1234',
    native: true,
    createTracker: () => Promise.resolve({ delegate: 'GPU', close: vi.fn() }),
    cameraPermission: () => Promise.resolve('granted'),
    brain: () => Promise.resolve({ availability: () => Promise.resolve({ available: true }) }),
    speech: () => Promise.resolve({ availability: () => Promise.resolve({ available: true }) }),
    reminders: () =>
      Promise.resolve({ available: true, permission: () => Promise.resolve('granted') }),
    health: () => Promise.resolve({ isAvailable: () => Promise.resolve(true) }),
    healthConnected: () => Promise.resolve(true),
    storage: {
      put: (k, v) => (store.set(k, v), Promise.resolve()),
      get: (k) => Promise.resolve(store.get(k)),
      delete: (k) => (store.delete(k), Promise.resolve()),
    },
    persisted: () => Promise.resolve(true),
    voices: () =>
      Promise.resolve([
        { lang: 'en-GB', name: 'Daniel' },
        { lang: 'th-TH', name: 'Kanya' },
      ]),
    // A phone with neither (the default): no watch, AirPods switch never on.
    watch: () => Promise.resolve({ status: () => Promise.resolve('noWatch' as const) }),
    headMotion: () =>
      Promise.resolve({
        availability: () => Promise.resolve('noAirPods' as const),
        authorization: () => Promise.resolve('prompt' as const),
      }),
    headMotionOn: () => Promise.resolve(false),
    ...over,
  };
}

/** A watch link that answers `s`, counting status() calls (and nothing else exists to call). */
function watchOf(s: WatchStatus) {
  const status = vi.fn(() => Promise.resolve(s));
  return { watch: () => Promise.resolve({ status }), status };
}

/** AirPods reads; any other call (requestAccess / start) would be a prompt and is recorded. */
function airpodsOf(a: HeadMotionAvailability, auth: HeadMotionAuthorization | null) {
  const prompted = vi.fn();
  const availability = vi.fn(() => Promise.resolve(a));
  const authorization = vi.fn(() => Promise.resolve(auth));
  const hm = { availability, authorization, requestAccess: prompted, start: prompted };
  return { headMotion: () => Promise.resolve(hm), availability, authorization, prompted };
}

const byId = (checks: SelfCheck[], id: string) => {
  const c = checks.find((x) => x.id === id);
  if (!c) throw new Error(`no check ${id}`);
  return c;
};
const run = (d: SelfCheckDeps, id: string) => byId(selfCheckRuns(d), id).run();

afterEach(() => vi.useRealTimers());

describe('selfCheckRuns', () => {
  it('has the twelve checks in order, plain names, only the version row is info-only', () => {
    const checks = selfCheckRuns(deps());
    expect(checks.map((c) => c.id)).toEqual([...SELF_CHECK_IDS]);
    expect(SELF_CHECK_IDS).toEqual([
      'version',
      'pose',
      'camera',
      'voice',
      'storage',
      'brain',
      'claude',
      'speech',
      'notifications',
      'health',
      'watch',
      'airpods',
    ]);
    expect(checks.filter((c) => c.info).map((c) => c.id)).toEqual(['version']);
    expect(byId(checks, 'watch').name).toBe('Apple Watch');
    expect(byId(checks, 'airpods').name).toBe('AirPods');
    expect(byId(checks, 'claude').name).toBe('Claude coach');
    for (const c of checks) expect(c.name.length).toBeGreaterThan(3);
  });

  it('version: release, build and which app', async () => {
    expect(await run(deps(), 'version')).toEqual({
      state: 'info',
      detail: '1.15.0 (build abc1234), iPhone app',
    });
    expect((await run(deps({ native: false, build: 'unknown' }), 'version')).detail).toBe(
      '1.15.0, web app',
    );
  });

  describe('pose engine', () => {
    it('creates the tracker (never the camera), closes it, says which delegate', async () => {
      const close = vi.fn();
      const createTracker = vi.fn(() => Promise.resolve({ delegate: 'CPU' as const, close }));
      expect(await run(deps({ createTracker }), 'pose')).toEqual({
        state: 'ok',
        detail: 'Loaded (CPU)',
      });
      expect(createTracker).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
    });

    it('a load failure shows the readable reason (a bare script error Event too)', async () => {
      const ev = {
        type: 'error',
        target: { src: 'capacitor://localhost/mediapipe/wasm/vision_wasm_internal.js' },
      };
      const r = await run(deps({ createTracker: () => Promise.reject(ev) }), 'pose');
      expect(r.state).toBe('fail');
      expect(r.detail).toBe("couldn't load vision_wasm_internal.js");
      expect(r.fix).toMatch(/fresh build/i);
      const web = await run(
        deps({ native: false, createTracker: () => Promise.reject(new Error('x')) }),
        'pose',
      );
      expect(web.fix).toMatch(/reload/i);
    });

    it('gives up after its timeout', async () => {
      vi.useFakeTimers();
      const p = run(deps({ createTracker: () => new Promise(() => undefined) }), 'pose');
      await vi.advanceTimersByTimeAsync(30_001);
      const r = await p;
      expect(r.state).toBe('fail');
      expect(r.detail).toContain("Didn't answer within 30 s");
    });
  });

  describe('camera permission (never prompts)', () => {
    it('granted ok; prompt and denied warn with how to allow; unknown is info', async () => {
      expect((await run(deps(), 'camera')).state).toBe('ok');
      const prompt = await run(
        deps({ cameraPermission: () => Promise.resolve('prompt') }),
        'camera',
      );
      expect(prompt.state).toBe('warn');
      expect(prompt.fix).toMatch(/Allow/);
      const denied = await run(
        deps({ cameraPermission: () => Promise.resolve('denied') }),
        'camera',
      );
      expect(denied.state).toBe('warn');
      expect(denied.fix).toMatch(/iPhone Settings/);
      const webDenied = await run(
        deps({ native: false, cameraPermission: () => Promise.resolve('denied') }),
        'camera',
      );
      expect(webDenied.fix).toMatch(/Safari/);
      const none = await run(deps({ cameraPermission: undefined }), 'camera');
      expect(none.state).toBe('info');
      const throws = await run(
        deps({ cameraPermission: () => Promise.reject(new TypeError('camera')) }),
        'camera',
      );
      expect(throws.state).toBe('info');
    });
  });

  describe('Apple on-device coach', () => {
    it('ok when available; a reason in plain words when not; iPhone app only on the web', async () => {
      expect(await run(deps(), 'brain')).toEqual({ state: 'ok', detail: 'Ready' });
      const off = await run(
        deps({
          brain: () =>
            Promise.resolve({
              availability: () =>
                Promise.resolve({ available: false, reason: 'appleIntelligenceNotEnabled' }),
            }),
        }),
        'brain',
      );
      expect(off).toMatchObject({ state: 'warn', detail: 'Apple Intelligence is off.' });
      expect(off.fix).toMatch(/Apple Intelligence & Siri/);
      const brain = vi.fn();
      const web = await run(deps({ native: false, brain }), 'brain');
      expect(web).toEqual({ state: 'info', detail: 'iPhone app only' });
      expect(brain).not.toHaveBeenCalled();
      const broken = await run(
        deps({
          brain: () => Promise.resolve({ availability: () => Promise.reject(new Error('x')) }),
        }),
        'brain',
      );
      expect(broken.state).toBe('warn');
      expect(broken.fix).toMatch(/Run again/);
    });
  });

  describe('mic speech', () => {
    it('ok / download hint / iPhone app only', async () => {
      expect((await run(deps(), 'speech')).state).toBe('ok');
      const notInstalled = await run(
        deps({
          speech: () =>
            Promise.resolve({
              availability: () =>
                Promise.resolve({ available: false, reason: 'modelNotInstalled' }),
            }),
        }),
        'speech',
      );
      expect(notInstalled.state).toBe('warn');
      expect(notInstalled.fix).toMatch(/Download speech/);
      const speech = vi.fn();
      expect(await run(deps({ native: false, speech }), 'speech')).toEqual({
        state: 'info',
        detail: 'iPhone app only',
      });
      expect(speech).not.toHaveBeenCalled();
    });
  });

  describe('notifications (never requests)', () => {
    it('granted ok, denied warn, not asked info, web info', async () => {
      const request = vi.fn();
      const rem =
        (permission: string, available = true) =>
        () =>
          Promise.resolve({
            available,
            permission: () => Promise.resolve(permission as never),
            request,
          });
      expect((await run(deps({ reminders: rem('granted') }), 'notifications')).state).toBe('ok');
      const denied = await run(deps({ reminders: rem('denied') }), 'notifications');
      expect(denied.state).toBe('warn');
      expect(denied.fix).toMatch(/Notifications/);
      expect((await run(deps({ reminders: rem('prompt') }), 'notifications')).state).toBe('info');
      expect(
        (await run(deps({ reminders: rem('unavailable', false) }), 'notifications')).state,
      ).toBe('warn');
      expect((await run(deps({ native: false }), 'notifications')).detail).toBe('iPhone app only');
      expect(request).not.toHaveBeenCalled();
    });
  });

  describe('Apple Health (never prompts)', () => {
    it('connected ok, not connected info, not answering warn, web info', async () => {
      expect(await run(deps(), 'health')).toEqual({ state: 'ok', detail: 'Connected' });
      expect(
        (await run(deps({ healthConnected: () => Promise.resolve(false) }), 'health')).state,
      ).toBe('info');
      const missing = await run(
        deps({ health: () => Promise.resolve({ isAvailable: () => Promise.resolve(false) }) }),
        'health',
      );
      expect(missing.state).toBe('warn');
      expect((await run(deps({ native: false }), 'health')).detail).toBe('iPhone app only');
    });
  });

  describe('Apple Watch (reads the link only, never prompts)', () => {
    it('no paired watch: "Not used", counted as ready', async () => {
      const w = watchOf('noWatch');
      expect(await run(deps({ watch: w.watch }), 'watch')).toEqual({
        state: 'info',
        detail: WATCH_COPY.notUsed,
      });
      expect(WATCH_COPY.notUsed).toMatch(/^Not used\./);
      expect(w.status).toHaveBeenCalledTimes(1);
    });

    it('a paired watch without the app: "Watch app not installed" with how to add it (info)', async () => {
      const r = await run(deps(watchOf('notInstalled')), 'watch');
      expect(r).toEqual({
        state: 'info',
        detail: 'Watch app not installed.',
        fix: 'To use it, open the Watch app on your iPhone and install Gym Clean.',
      });
    });

    it('installed, in reach or asleep: Ready', async () => {
      for (const s of ['reachable', 'notReachable'] as const) {
        expect(await run(deps(watchOf(s)), 'watch'), s).toEqual({ state: 'ok', detail: 'Ready' });
      }
      const granted = deps({
        ...watchOf('reachable'),
        watchHealthAccess: () => Promise.resolve('granted'),
      });
      expect(await run(granted, 'watch')).toEqual({ state: 'ok', detail: 'Ready' });
    });

    it('Health access not asked yet: Ready, says the watch asks at its first workout', async () => {
      const d = deps({
        ...watchOf('notReachable'),
        watchHealthAccess: () => Promise.resolve('notAsked'),
      });
      const r = await run(d, 'watch');
      expect(r.state).toBe('ok');
      expect(r.detail).toBe(`Ready. ${HEALTH_ACCESS_COPY.notAsked}`);
    });

    it('Health access denied: a warning "Health access off: heart rate is off" with how to allow it', async () => {
      const d = deps({
        ...watchOf('reachable'),
        watchHealthAccess: () => Promise.resolve('denied'),
      });
      const r = await run(d, 'watch');
      expect(r.state).toBe('warn');
      expect(r.detail).toBe('Health access off: heart rate is off.');
      // Same how-to as Settings → Apple Watch (task 6's copy).
      expect(HEALTH_ACCESS_COPY.denied.endsWith(r.fix ?? '-')).toBe(true);
    });

    it('a Health access read that throws is ignored (Ready), never a failed row', async () => {
      const d = deps({
        ...watchOf('reachable'),
        watchHealthAccess: () => Promise.reject(new Error('x')),
      });
      expect((await run(d, 'watch')).state).toBe('ok');
    });

    it('web: iPhone app only, the bridge is never loaded', async () => {
      const watch = vi.fn();
      expect(await run(deps({ native: false, watch }), 'watch')).toEqual({
        state: 'info',
        detail: 'iPhone app only',
      });
      expect(watch).not.toHaveBeenCalled();
    });

    it('a link that never answers gives up after 6 s', async () => {
      vi.useFakeTimers();
      const p = run(
        deps({ watch: () => Promise.resolve({ status: () => new Promise(() => undefined) }) }),
        'watch',
      );
      await vi.advanceTimersByTimeAsync(6001);
      expect((await p).detail).toContain("Didn't answer within 6 s");
    });
  });

  describe('AirPods (reads the stored switch and motion state, never prompts)', () => {
    it('switch never on: "Not used", the bridge is not even read', async () => {
      const a = airpodsOf('available', 'granted');
      expect(await run(deps({ headMotion: a.headMotion }), 'airpods')).toEqual({
        state: 'info',
        detail: AIRPODS_COPY.off,
      });
      expect(AIRPODS_COPY.off).toMatch(/^Not used\./);
      expect(a.availability).not.toHaveBeenCalled();
      expect(a.authorization).not.toHaveBeenCalled();
    });

    const on = (a: ReturnType<typeof airpodsOf>) =>
      deps({ headMotion: a.headMotion, headMotionOn: () => Promise.resolve(true) });

    it('on, connected, motion allowed: Ready', async () => {
      const a = airpodsOf('available', 'granted');
      expect(await run(on(a), 'airpods')).toEqual({ state: 'ok', detail: 'Ready' });
      expect(a.prompted).not.toHaveBeenCalled();
    });

    it('on, no AirPods in: "Not connected" (info, still ready)', async () => {
      const a = airpodsOf('noAirPods', 'granted');
      const r = await run(on(a), 'airpods');
      expect(r).toEqual({ state: 'info', detail: AIRPODS_COPY.notConnected });
      expect(r.detail).toMatch(/^Not connected\./);
    });

    it('on, motion access denied: "Motion access off" warning with the iPhone Settings path', async () => {
      for (const avail of ['available', 'noAirPods'] as const) {
        const a = airpodsOf(avail, 'denied');
        const r = await run(on(a), 'airpods');
        expect(r.state, avail).toBe('warn');
        expect(r.detail).toBe('Motion access off.');
        expect(r.fix).toBe(
          'Turn it on in iPhone Settings > Privacy & Security > Motion & Fitness > Gym Clean.',
        );
        expect(a.prompted).not.toHaveBeenCalled();
      }
    });

    it('on, an iPhone without headphone motion: "Not used" (info)', async () => {
      for (const avail of ['unsupported', 'notNative'] as const) {
        const a = airpodsOf(avail, 'denied');
        expect(await run(on(a), 'airpods'), avail).toEqual({
          state: 'info',
          detail: AIRPODS_COPY.unsupported,
        });
      }
    });

    it('on, connected, never asked: info, says when the iPhone asks', async () => {
      for (const auth of ['prompt', null] as const) {
        const a = airpodsOf('available', auth);
        expect(await run(on(a), 'airpods')).toEqual({
          state: 'info',
          detail: AIRPODS_COPY.notAsked,
        });
        expect(a.prompted).not.toHaveBeenCalled();
      }
    });

    it('web: iPhone app only, nothing read', async () => {
      const headMotionOn = vi.fn();
      const a = airpodsOf('available', 'granted');
      expect(
        await run(deps({ native: false, headMotionOn, headMotion: a.headMotion }), 'airpods'),
      ).toEqual({ state: 'info', detail: 'iPhone app only' });
      expect(headMotionOn).not.toHaveBeenCalled();
      expect(a.availability).not.toHaveBeenCalled();
    });
  });

  describe('a phone with neither a watch nor AirPods', () => {
    async function rows(d: SelfCheckDeps): Promise<CheckRow[]> {
      const out: CheckRow[] = [];
      for (const c of selfCheckRuns(d)) {
        const r = await c.run();
        out.push({ id: c.id, name: c.name, info: c.info === true, ...r });
      }
      return out;
    }

    it('iPhone app: still all ready (the two rows read "Not used")', async () => {
      const r = await rows(deps());
      expect(summaryText(r)).toBe('All 11 ready');
      for (const id of ['watch', 'airpods']) {
        const x = r.find((y) => y.id === id);
        expect(x?.state, id).toBe('info');
        expect(x?.detail, id).toMatch(/^Not used\./);
      }
    });

    it('web: still all ready (the two rows say iPhone app only)', async () => {
      const r = await rows(deps({ native: false }));
      expect(summaryText(r)).toBe('All 11 ready');
    });

    it('a watch with Health off or AirPods with motion off is the one thing that needs attention', async () => {
      const r = await rows(
        deps({ ...watchOf('reachable'), watchHealthAccess: () => Promise.resolve('denied') }),
      );
      expect(summaryText(r)).toBe('1 needs attention');
    });
  });

  it('watch and AirPods copy: "you", coaching words, no banned or gendered words', () => {
    const GENDERED = /\b(he|she|his|her|him|wongsaton|owner)\b/i;
    for (const s of [...Object.values(WATCH_COPY), ...Object.values(AIRPODS_COPY)]) {
      expect(checkCopy(s).hits, s).toEqual([]);
      expect(checkHealthCopy(s).hits, s).toEqual([]);
      expect(s, s).not.toMatch(GENDERED);
      expect(s, s).not.toMatch(/\b(injur\w*|pain|medical|diagnos\w*)\b/i);
    }
  });

  describe('Claude coach (M12 slice 3 task 14b)', () => {
    const ON = {
      on: true,
      model: 'claude-sonnet-5-5' as const,
      dailyCap: 30 as const,
      order: 'claudeFirst' as const,
    };
    /** A bridge where only hasKey exists; testKey / send would be a request and are recorded. */
    function bridgeOf(hasKey: boolean | Error) {
      const request = vi.fn();
      const has = vi.fn(() =>
        hasKey instanceof Error ? Promise.reject(hasKey) : Promise.resolve({ hasKey }),
      );
      const b = {
        hasKey: has,
        testKey: request,
        send: request,
        setKey: request,
        removeKey: request,
      };
      return { claude: vi.fn(() => Promise.resolve(b)), has, request };
    }

    it('off (stored off, or never set): info "Off", the bridge is never loaded', async () => {
      for (const stored of [undefined, { ...ON, on: false }]) {
        const b = bridgeOf(true);
        const r = await run(
          deps({ claudeSettings: () => Promise.resolve(stored), claude: b.claude }),
          'claude',
        );
        expect(r).toEqual({ state: 'info', detail: CLAUDE_CHECK_COPY.off });
        expect(b.claude).not.toHaveBeenCalled();
      }
      // No settings reader at all (older wiring) reads as off.
      expect((await run(deps(), 'claude')).state).toBe('info');
    });

    it('on + key saved: OK; reads hasKey only, never Test key or a request', async () => {
      const b = bridgeOf(true);
      const r = await run(
        deps({ claudeSettings: () => Promise.resolve(ON), claude: b.claude }),
        'claude',
      );
      expect(r).toEqual({ state: 'ok', detail: 'On, key saved' });
      expect(b.has).toHaveBeenCalledTimes(1);
      expect(b.request).not.toHaveBeenCalled();
    });

    it('on, no key: the warning with where to add it', async () => {
      const b = bridgeOf(false);
      const r = await run(
        deps({ claudeSettings: () => Promise.resolve(ON), claude: b.claude }),
        'claude',
      );
      expect(r).toEqual({
        state: 'warn',
        detail: 'On, no key.',
        fix: CLAUDE_CHECK_COPY.noKeyFix,
      });
      expect(b.request).not.toHaveBeenCalled();
    });

    it("hasKey fails, or no bridge wired: a warning, Run again (never 'fail')", async () => {
      for (const claude of [bridgeOf(new Error('plugin')).claude, undefined]) {
        const r = await run(deps({ claudeSettings: () => Promise.resolve(ON), claude }), 'claude');
        expect(r.state).toBe('warn');
        expect(r.detail).toBe(CLAUDE_CHECK_COPY.cantCheck);
      }
    });

    it('web: iPhone app only, nothing read', async () => {
      const claudeSettings = vi.fn(() => Promise.resolve(ON));
      const b = bridgeOf(true);
      expect(
        await run(deps({ native: false, claudeSettings, claude: b.claude }), 'claude'),
      ).toEqual({ state: 'info', detail: 'iPhone app only' });
      expect(claudeSettings).not.toHaveBeenCalled();
      expect(b.claude).not.toHaveBeenCalled();
    });

    it('off and on + key count as ready; on without a key needs attention', async () => {
      const rowsOf = async (d: SelfCheckDeps) => {
        const out: CheckRow[] = [];
        for (const c of selfCheckRuns(d))
          out.push({ id: c.id, name: c.name, info: c.info === true, ...(await c.run()) });
        return out;
      };
      expect(summaryText(await rowsOf(deps()))).toBe('All 11 ready');
      expect(
        summaryText(
          await rowsOf(
            deps({ claudeSettings: () => Promise.resolve(ON), claude: bridgeOf(true).claude }),
          ),
        ),
      ).toBe('All 11 ready');
      expect(
        summaryText(
          await rowsOf(
            deps({ claudeSettings: () => Promise.resolve(ON), claude: bridgeOf(false).claude }),
          ),
        ),
      ).toBe('1 needs attention');
    });

    it("real wiring reads coach.claude from settings and passes main's bridge through", async () => {
      const stored = new Map<string, unknown>();
      const db = {
        settings: {
          get: (key: string) =>
            Promise.resolve(stored.has(key) ? { key, value: stored.get(key) } : undefined),
        },
      } as unknown as GymDb;
      const b = bridgeOf(true);
      const d = defaultSelfCheckDeps(db, {
        release: '1.18.0',
        build: '',
        native: true,
        claude: b.claude,
      });
      expect(await d.claudeSettings?.()).toBeUndefined();
      stored.set('coach', { speakReplies: 'mic', claude: ON });
      expect(await d.claudeSettings?.()).toEqual(ON);
      expect(d.claude).toBe(b.claude);
    });

    it('copy: "you", coaching words, no gendered words, no key-like text', () => {
      for (const s of Object.values(CLAUDE_CHECK_COPY)) {
        expect(checkCopy(s).hits, s).toEqual([]);
        expect(s, s).not.toMatch(/\b(he|she|his|her|him)\b/i);
        expect(s).not.toMatch(/sk-ant-/);
      }
    });
  });

  describe('storage', () => {
    it('writes, reads back and deletes a temp settings row; persisted ok', async () => {
      const d = deps();
      const put = vi.spyOn(d.storage, 'put');
      const del = vi.spyOn(d.storage, 'delete');
      expect(await run(d, 'storage')).toMatchObject({ state: 'ok' });
      const key = put.mock.calls[0]?.[0];
      expect(key).toBe('selfCheckTemp');
      expect(del).toHaveBeenCalledWith('selfCheckTemp');
      expect(await d.storage.get('selfCheckTemp')).toBeUndefined();
    });

    it('a read that does not match fails', async () => {
      const d = deps();
      d.storage.get = () => Promise.resolve('something else');
      expect((await run(d, 'storage')).state).toBe('fail');
    });

    it('a write that throws fails with the reason', async () => {
      const d = deps();
      d.storage.put = () => Promise.reject(new Error('QuotaExceededError'));
      const r = await run(d, 'storage');
      expect(r).toMatchObject({ state: 'fail', detail: 'QuotaExceededError' });
    });

    it('a slow phone gets 20 s, not 6 s, before storage gives up', async () => {
      vi.useFakeTimers();
      const d = deps();
      let answer: () => void = () => undefined;
      const put = d.storage.put;
      d.storage.put = (k, v) =>
        new Promise<void>((res) => (answer = () => void put(k, v).then(res)));
      const p = run(d, 'storage');
      let done = false;
      void p.then(() => (done = true));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(done).toBe(false);
      answer();
      expect(await p).toMatchObject({ state: 'ok' });
    });

    it('no answer in 20 s says storage was slow, not a fresh build', async () => {
      vi.useFakeTimers();
      const d = deps();
      d.storage.put = () => new Promise<void>(() => undefined);
      const p = run(d, 'storage');
      await vi.advanceTimersByTimeAsync(20_001);
      const r = await p;
      expect(r.state).toBe('warn');
      expect(r.detail).toBe('Storage was slow to answer.');
      expect(r.fix).toBe('Tap Run again.');
      expect(`${r.detail} ${r.fix ?? ''}`).not.toMatch(/fresh build/i);
    });

    it('not persisted warns on the web, with a fix; the iPhone app keeps its own data', async () => {
      const web = await run(
        deps({ native: false, persisted: () => Promise.resolve(false) }),
        'storage',
      );
      expect(web.state).toBe('warn');
      expect(web.fix).toMatch(/Home Screen/);
      const app = await run(deps({ persisted: () => Promise.resolve(false) }), 'storage');
      expect(app.state).toBe('ok');
    });
  });

  describe('voice', () => {
    it('an English voice is ok; none fails with where to add one; no speech at all fails', async () => {
      expect(await run(deps(), 'voice')).toEqual({ state: 'ok', detail: '1 English voice' });
      const th = await run(
        deps({ voices: () => Promise.resolve([{ lang: 'th-TH', name: 'Kanya' }]) }),
        'voice',
      );
      expect(th.state).toBe('fail');
      expect(th.fix).toMatch(/Spoken Content/);
      expect((await run(deps({ voices: () => Promise.resolve(null) }), 'voice')).state).toBe(
        'fail',
      );
    });
  });
  describe('watch and AirPods (real wiring)', () => {
    const env = { release: '1.17.0', build: '', native: true };

    it('reads the stored "Use AirPods" switch (off by default)', async () => {
      const stored = new Map<string, unknown>();
      const db = {
        settings: {
          get: (key: string) =>
            Promise.resolve(stored.has(key) ? { key, value: stored.get(key) } : undefined),
        },
      } as unknown as GymDb;
      const d = defaultSelfCheckDeps(db, env);
      expect(await d.headMotionOn()).toBe(false);
      stored.set('headMotion', { on: true, still: true, neck: false, count: true });
      expect(await d.headMotionOn()).toBe(true);
    });

    it("uses main's shared instances and Health access when given", async () => {
      const w = watchOf('reachable');
      const a = airpodsOf('available', 'granted');
      const watchHealthAccess = () => Promise.resolve('denied' as const);
      const d = defaultSelfCheckDeps({} as GymDb, {
        ...env,
        watch: w.watch,
        headMotion: a.headMotion,
        watchHealthAccess,
      });
      expect(d.watch).toBe(w.watch);
      expect(d.headMotion).toBe(a.headMotion);
      expect(d.watchHealthAccess).toBe(watchHealthAccess);
      expect(d.release).toBe('1.17.0');
    });

    it('without them, the web bridges answer "no watch" / "not native" (no Capacitor)', async () => {
      const d = defaultSelfCheckDeps({} as GymDb, { ...env, native: false });
      expect(await (await d.watch()).status()).toBe('noWatch');
      expect(await (await d.headMotion()).availability()).toBe('notNative');
    });
  });

  describe('installed voices (real wiring)', () => {
    type Listener = () => void;
    function fakeSynth(later: { lang: string; name: string }[]) {
      const listeners = new Set<Listener>();
      let voices: { lang: string; name: string }[] = [];
      const synth = {
        getVoices: () => voices,
        addEventListener: vi.fn((type: string, fn: Listener) => {
          if (type === 'voiceschanged') listeners.add(fn);
        }),
        removeEventListener: vi.fn((type: string, fn: Listener) => {
          if (type === 'voiceschanged') listeners.delete(fn);
        }),
      };
      const fire = () => {
        voices = later;
        for (const fn of [...listeners]) fn();
      };
      return { synth, listeners, fire };
    }
    const env = { release: '1.15.0', build: '', native: false };

    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    it('no voiceschanged within 2 s: answers with what is there and removes its listener', async () => {
      vi.useFakeTimers();
      const f = fakeSynth([]);
      vi.stubGlobal('speechSynthesis', f.synth);
      const p = defaultSelfCheckDeps({} as GymDb, env).voices();
      expect(f.listeners.size).toBe(1);
      await vi.advanceTimersByTimeAsync(2000);
      expect(await p).toEqual([]);
      expect(f.listeners.size).toBe(0);
      expect(f.synth.removeEventListener).toHaveBeenCalledWith(
        'voiceschanged',
        f.synth.addEventListener.mock.calls[0]?.[1],
      );
    });

    it('voiceschanged before 2 s: answers the new voices, no listener or timer left', async () => {
      vi.useFakeTimers();
      const f = fakeSynth([{ lang: 'en-GB', name: 'Daniel' }]);
      vi.stubGlobal('speechSynthesis', f.synth);
      const p = defaultSelfCheckDeps({} as GymDb, env).voices();
      f.fire();
      expect(await p).toEqual([{ lang: 'en-GB', name: 'Daniel' }]);
      expect(f.listeners.size).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
