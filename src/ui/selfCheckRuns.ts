// 1.15.0 Self-check: the real checks behind src/ui/screens/selfCheck.ts. Every dependency is
// injected (`SelfCheckDeps`) so the checks are tested with fakes; `defaultSelfCheckDeps(db)` wires
// the real modules. Rules: nothing asks for a permission (only "read the stored answer" calls:
// permissions.query, Reminders.permission, GymBrain/GymSpeech availability, Health isAvailable,
// storage.persisted), the camera is never opened, nothing leaves the phone. Each check has its own
// timeout and never throws (a throw or a timeout becomes a "fail" row with a readable reason;
// storage that answers late is a "warn": slow, not broken).
// Native-only checks (coach, mic, notifications, Health, Apple Watch, AirPods) answer "iPhone app
// only" on the web without touching their module.
// M14 (task 21b): "Apple Watch" and "AirPods" read the link / motion state only (`status()`,
// `availability()`, `authorization()`, the stored AirPods switch). A phone without them reads
// "Not used", which counts as ready (his wife's phone still reads all ready).
// M12 slice 3 (task 14b): "Claude coach" reads the stored switch and the bridge's `hasKey()` only:
// Off and On + key saved are ready, On without a key is the one warning. It never calls Test key
// and never sends anything (Self-check makes no network request).
import type { HeadMotionAvailability, HeadMotionAuthorization } from '../native/headMotion';
import type { GymBrainAvailability } from '../native/gymBrain';
import type { ReminderPermission } from '../native/reminders';
import type { SpeechAvailability } from '../native/speech';
import type { WatchStatus } from '../native/watch';
import { APP_NAME } from '../core/brand';
import { describeLoadError } from '../pose/loadError';
import { BRAIN_REASON_COPY } from './screens/coachSettings';
import type { CheckOutcome, SelfCheck } from './screens/selfCheck';
import type { GymDb } from '../data/db';
import type { ClaudeSettings, CoachSettings } from '../core/types';

export const SELF_CHECK_IDS = [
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
] as const;
export type SelfCheckId = (typeof SELF_CHECK_IDS)[number];

export const SELF_CHECK_NAMES: Record<SelfCheckId, string> = {
  version: 'App version',
  pose: 'Pose engine (camera reps)',
  camera: 'Camera permission',
  voice: 'Coach voice',
  storage: 'Storage on this phone',
  brain: "Apple's on-device coach",
  claude: 'Claude coach',
  speech: 'Mic speech to text',
  notifications: 'Notifications',
  health: 'Apple Health',
  watch: 'Apple Watch',
  airpods: 'AirPods',
};

/**
 * Per-check timeouts (ms). The pose engine loads a 14.7 MB wasm the first time. Storage (an
 * IndexedDB write, read and delete) can take well over 6 s on a busy or older phone.
 */
export const SELF_CHECK_TIMEOUT_MS: Record<SelfCheckId, number> = {
  version: 2000,
  pose: 30_000,
  camera: 4000,
  voice: 5000,
  storage: 20_000,
  brain: 8000,
  // hasKey() reads the Keychain on the phone; no request.
  claude: 6000,
  speech: 8000,
  notifications: 6000,
  health: 8000,
  // status() gives up by itself after 4 s (→ "no watch").
  watch: 6000,
  // availability() then authorization(), each giving up by itself after 4 s.
  airpods: 10_000,
};

export const IPHONE_ONLY = 'iPhone app only';
export const TEMP_KEY = 'selfCheckTemp';

type Availability<T> = { availability(): Promise<T> };

export type SelfCheckDeps = {
  release: string;
  build: string;
  /** Inside the Capacitor iPhone app. */
  native: boolean;
  /** Creates the pose tracker (no camera) — closed straight after. */
  createTracker: () => Promise<{ delegate: string; close(): void }>;
  /** The stored camera permission ('granted' | 'denied' | 'prompt'); undefined → can't tell. */
  cameraPermission?: (() => Promise<string>) | undefined;
  brain: () => Promise<Availability<GymBrainAvailability>>;
  speech: () => Promise<Availability<SpeechAvailability>>;
  reminders: () => Promise<{ available: boolean; permission(): Promise<ReminderPermission> }>;
  health: () => Promise<{ isAvailable(): Promise<boolean> }>;
  /** At least one Health type is on in our settings (the app's "connected"). */
  healthConnected: () => Promise<boolean>;
  storage: {
    put(key: string, value: unknown): Promise<void>;
    get(key: string): Promise<unknown>;
    delete(key: string): Promise<void>;
  };
  /** navigator.storage.persisted (never persist(), which may ask). */
  persisted?: (() => Promise<boolean>) | undefined;
  /** Installed voices; null when there is no speechSynthesis at all. */
  voices: () => Promise<readonly { lang: string; name: string }[] | null>;
  /** The Apple Watch link (src/native/watch.ts). Only `status()` is called. */
  watch: () => Promise<{ status(): Promise<WatchStatus> }>;
  /**
   * The watch's Health access from its last `hello` (main keeps it); null/undefined = not heard
   * from the watch yet.
   */
  watchHealthAccess?: (() => Promise<WatchHealthAccess | null | undefined>) | undefined;
  /** AirPods head motion (src/native/headMotion.ts). Only the two reads are called. */
  headMotion: () => Promise<{
    availability(): Promise<HeadMotionAvailability>;
    authorization(): Promise<HeadMotionAuthorization | null>;
  }>;
  /** The stored "Use AirPods" switch (settings 'headMotion' `on`). */
  headMotionOn: () => Promise<boolean>;
  /** M12 slice 3: the stored `coach.claude` (undefined → off). Omitted → read as off. */
  claudeSettings?: (() => Promise<ClaudeSettings | undefined>) | undefined;
  /** The GymClaude bridge. Only `hasKey()` is called — never `testKey()` or `send()`. */
  claude?: (() => Promise<{ hasKey(): Promise<{ hasKey: boolean }> }>) | undefined;
};

export type WatchHealthAccess = 'notAsked' | 'granted' | 'denied';

const FRESH_BUILD = 'Install a fresh build of the app.';

/** What a check says when it doesn't answer in time (unless it gives its own `slow` outcome). */
const timedOut = (ms: number): CheckOutcome => ({
  state: 'fail',
  detail: `Didn't answer within ${Math.round(ms / 1000)} s.`,
  fix: 'Tap Run again. If it happens again, install a fresh build.',
});

/** Storage that answers late still works: say so, don't suggest a new build. */
const STORAGE_SLOW: CheckOutcome = {
  state: 'warn',
  detail: 'Storage was slow to answer.',
  fix: 'Tap Run again.',
};

function guarded(
  id: SelfCheckId,
  fn: () => Promise<CheckOutcome>,
  info = false,
  slow?: CheckOutcome,
): SelfCheck {
  const ms = SELF_CHECK_TIMEOUT_MS[id];
  return {
    id,
    name: SELF_CHECK_NAMES[id],
    ...(info ? { info: true } : {}),
    run: () =>
      new Promise<CheckOutcome>((resolve) => {
        const t = setTimeout(() => resolve(slow ?? timedOut(ms)), ms);
        let p: Promise<CheckOutcome>;
        try {
          p = fn();
        } catch (e) {
          p = Promise.reject(e);
        }
        p.then(
          (r) => (clearTimeout(t), resolve(r)),
          (e: unknown) => (
            clearTimeout(t),
            resolve({ state: 'fail', detail: describeLoadError(e) })
          ),
        );
      }),
  };
}

const SPEECH_UNSUPPORTED = {
  detail: "This iPhone can't turn speech into text on the phone.",
  fix: 'Type in Coach instead.',
};

const SPEECH_COPY: Record<string, { detail: string; fix: string }> = {
  modelNotInstalled: {
    detail: "Speech for the mic isn't on this iPhone yet.",
    fix: 'Open Coach and tap Download speech for the mic.',
  },
  modelDownloading: {
    detail: 'Speech for the mic is still downloading.',
    fix: 'Keep the iPhone on Wi-Fi, then run this again.',
  },
  permissionDenied: {
    detail: `The microphone is off for ${APP_NAME}.`,
    fix: `Turn it on in iPhone Settings > ${APP_NAME} > Microphone.`,
  },
  unsupported: SPEECH_UNSUPPORTED,
};

/** "Not used" counts as ready: an info row, never a warning. */
export const NOT_USED = 'Not used';

export const WATCH_COPY = {
  notUsed: `${NOT_USED}. No Apple Watch found for this iPhone.`,
  notInstalled: 'Watch app not installed.',
  notInstalledFix: `To use it, open the Watch app on your iPhone and install ${APP_NAME}.`,
  ready: 'Ready',
  notAsked: 'Ready. Your watch asks for Health access the first time you start a workout with it.',
  healthOff: 'Health access off: heart rate is off.',
  healthOffFix: `Your watch still works as a remote. To allow it, open the Health app on your iPhone, tap your picture, then Apps, then ${APP_NAME}.`,
} as const;

export const AIRPODS_COPY = {
  off: `${NOT_USED}. Turn it on in Settings > AirPods if you want.`,
  unsupported: `${NOT_USED}. This iPhone can't read head movement from headphones.`,
  notConnected: 'Not connected. Put your AirPods in before your set.',
  motionOff: 'Motion access off.',
  motionOffFix: `Turn it on in iPhone Settings > Privacy & Security > Motion & Fitness > ${APP_NAME}.`,
  notAsked: 'Not asked yet. Your iPhone asks the first time you start a set with AirPods.',
  ready: 'Ready',
} as const;

export const CLAUDE_CHECK_COPY = {
  off: 'Off. Turn it on in Settings > Coach > Claude coach if you want.',
  on: 'On, key saved',
  noKey: 'On, no key.',
  noKeyFix: 'Add your key in Settings > Coach > Claude coach, or turn it off there.',
  cantCheck: "Couldn't check for a saved key just now.",
  cantCheckFix: "Tap Run again. The phone's coach answers in Coach meanwhile.",
} as const;

export function selfCheckRuns(d: SelfCheckDeps): SelfCheck[] {
  const iphoneOnly = (): Promise<CheckOutcome> =>
    Promise.resolve({ state: 'info', detail: IPHONE_ONLY });

  return [
    guarded(
      'version',
      () => {
        const b = d.build.trim();
        const build = b === '' || b === 'unknown' ? '' : ` (build ${b})`;
        const where = d.native ? 'iPhone app' : 'web app';
        return Promise.resolve({ state: 'info', detail: `${d.release}${build}, ${where}` });
      },
      true,
    ),

    guarded('pose', async () => {
      try {
        const t = await d.createTracker();
        t.close();
        return { state: 'ok', detail: `Loaded (${t.delegate})` };
      } catch (e) {
        return {
          state: 'fail',
          detail: describeLoadError(e),
          fix: d.native
            ? `Camera reps won't work. ${FRESH_BUILD}`
            : 'Reload the app on Wi-Fi so the pose files download again.',
        };
      }
    }),

    guarded('camera', async () => {
      let s: string | undefined;
      try {
        s = d.cameraPermission ? await d.cameraPermission() : undefined;
      } catch {
        s = undefined;
      }
      if (s === 'granted') return { state: 'ok', detail: 'Allowed' };
      if (s === 'denied')
        return {
          state: 'warn',
          detail: 'Camera is blocked.',
          fix: d.native
            ? `Turn it on in iPhone Settings > ${APP_NAME} > Camera.`
            : 'In Safari tap aA > Website Settings > Camera > Allow.',
        };
      if (s === 'prompt')
        return {
          state: 'warn',
          detail: 'Not allowed yet.',
          fix: 'Open the camera on any exercise and tap Allow.',
        };
      return {
        state: 'info',
        detail: "Can't tell here. The camera asks the first time you open it.",
      };
    }),

    guarded('voice', async () => {
      const list = await d.voices();
      if (list === null)
        return {
          state: 'fail',
          detail: "This browser can't speak.",
          fix: 'Use Safari or the iPhone app.',
        };
      const n = list.filter((v) => /^en\b/i.test(v.lang.replace('_', '-'))).length;
      if (n === 0)
        return {
          state: 'fail',
          detail: 'No English voice is installed.',
          fix: 'Add one in iPhone Settings > Accessibility > Spoken Content > Voices.',
        };
      return { state: 'ok', detail: n === 1 ? '1 English voice' : `${n} English voices` };
    }),

    guarded(
      'storage',
      async () => {
        const token = `check-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        try {
          await d.storage.put(TEMP_KEY, token);
          const back = await d.storage.get(TEMP_KEY);
          await d.storage.delete(TEMP_KEY);
          if (back !== token)
            return {
              state: 'fail',
              detail: "Saved data didn't read back.",
              fix: 'Restart the app. If it repeats, back up in Settings and reinstall.',
            };
        } catch (e) {
          return {
            state: 'fail',
            detail: describeLoadError(e),
            fix: 'Free some space on the iPhone, then run this again.',
          };
        }
        if (d.native) return { state: 'ok', detail: 'Saving works' };
        let kept: boolean | undefined;
        try {
          kept = d.persisted ? await d.persisted() : undefined;
        } catch {
          kept = undefined;
        }
        if (kept === false)
          return {
            state: 'warn',
            detail: 'Saving works, but Safari may clear it when space is low.',
            fix: 'Add the app to the Home Screen, and back up in Settings.',
          };
        return { state: 'ok', detail: 'Saving works' };
      },
      false,
      STORAGE_SLOW,
    ),

    guarded('brain', async () => {
      if (!d.native) return iphoneOnly();
      let a: GymBrainAvailability;
      try {
        a = await (await d.brain()).availability();
      } catch {
        return {
          state: 'warn',
          detail: "Couldn't check Apple Intelligence just now.",
          fix: 'Tap Run again. Quick replies answer in Coach meanwhile.',
        };
      }
      if (a.available) return { state: 'ok', detail: 'Ready' };
      const copy = BRAIN_REASON_COPY[a.reason];
      return {
        state: 'warn',
        detail: copy.why,
        fix: copy.how ?? 'Quick replies still answer in Coach.',
      };
    }),

    guarded('claude', async () => {
      if (!d.native) return iphoneOnly();
      const settings = d.claudeSettings ? await d.claudeSettings() : undefined;
      if (!settings?.on) return { state: 'info', detail: CLAUDE_CHECK_COPY.off };
      let saved: boolean;
      try {
        if (!d.claude) throw new Error('no bridge');
        saved = (await (await d.claude()).hasKey()).hasKey === true;
      } catch {
        return {
          state: 'warn',
          detail: CLAUDE_CHECK_COPY.cantCheck,
          fix: CLAUDE_CHECK_COPY.cantCheckFix,
        };
      }
      if (saved) return { state: 'ok', detail: CLAUDE_CHECK_COPY.on };
      return { state: 'warn', detail: CLAUDE_CHECK_COPY.noKey, fix: CLAUDE_CHECK_COPY.noKeyFix };
    }),

    guarded('speech', async () => {
      if (!d.native) return iphoneOnly();
      const a = await (await d.speech()).availability();
      if (a.available) return { state: 'ok', detail: 'Ready' };
      const copy = SPEECH_COPY[a.reason] ?? SPEECH_UNSUPPORTED;
      return { state: 'warn', ...copy };
    }),

    guarded('notifications', async () => {
      if (!d.native) return iphoneOnly();
      const r = await d.reminders();
      const p = r.available ? await r.permission() : 'unavailable';
      if (p === 'granted') return { state: 'ok', detail: 'Allowed' };
      if (p === 'denied')
        return {
          state: 'warn',
          detail: `Notifications are off for ${APP_NAME}.`,
          fix: `Turn them on in iPhone Settings > Notifications > ${APP_NAME}.`,
        };
      if (p === 'prompt')
        return { state: 'info', detail: 'Not asked yet. Reminders asks when you turn one on.' };
      return { state: 'warn', detail: "Notifications didn't answer.", fix: FRESH_BUILD };
    }),

    guarded('health', async () => {
      if (!d.native) return iphoneOnly();
      if (!(await (await d.health()).isAvailable()))
        return {
          state: 'warn',
          detail: "Apple Health didn't answer.",
          fix: `Check the Health app is on this iPhone. If it is, ${FRESH_BUILD.toLowerCase()}`,
        };
      if (await d.healthConnected()) return { state: 'ok', detail: 'Connected' };
      return {
        state: 'info',
        detail: 'Not connected. Connect it in Settings > Apple Health if you want.',
      };
    }),

    guarded('watch', async () => {
      if (!d.native) return iphoneOnly();
      const s = await (await d.watch()).status();
      if (s === 'noWatch') return { state: 'info', detail: WATCH_COPY.notUsed };
      // Optional: a paired watch without our app is a choice, not a problem.
      if (s === 'notInstalled')
        return { state: 'info', detail: WATCH_COPY.notInstalled, fix: WATCH_COPY.notInstalledFix };
      let access: WatchHealthAccess | null | undefined;
      try {
        access = d.watchHealthAccess ? await d.watchHealthAccess() : undefined;
      } catch {
        access = undefined;
      }
      if (access === 'denied')
        return { state: 'warn', detail: WATCH_COPY.healthOff, fix: WATCH_COPY.healthOffFix };
      if (access === 'notAsked') return { state: 'ok', detail: WATCH_COPY.notAsked };
      return { state: 'ok', detail: WATCH_COPY.ready };
    }),

    guarded('airpods', async () => {
      if (!d.native) return iphoneOnly();
      // Switch off: nothing is used, so the bridge isn't even read.
      if (!(await d.headMotionOn())) return { state: 'info', detail: AIRPODS_COPY.off };
      const hm = await d.headMotion();
      const a = await hm.availability();
      if (a === 'unsupported' || a === 'notNative')
        return { state: 'info', detail: AIRPODS_COPY.unsupported };
      const auth = await hm.authorization();
      if (auth === 'denied')
        return { state: 'warn', detail: AIRPODS_COPY.motionOff, fix: AIRPODS_COPY.motionOffFix };
      if (a === 'noAirPods') return { state: 'info', detail: AIRPODS_COPY.notConnected };
      if (auth === 'granted') return { state: 'ok', detail: AIRPODS_COPY.ready };
      return { state: 'info', detail: AIRPODS_COPY.notAsked };
    }),
  ];
}

// ---------- the real wiring ----------

type Nav = {
  permissions?: { query(d: { name: string }): Promise<{ state: string }> };
  storage?: { persisted?: () => Promise<boolean> };
};

/** Voices; iOS fills the list a moment after load, so wait for voiceschanged (≤ 2 s). */
async function installedVoices(): Promise<readonly { lang: string; name: string }[] | null> {
  const synth = (globalThis as { speechSynthesis?: SpeechSynthesis }).speechSynthesis;
  if (!synth || typeof synth.getVoices !== 'function') return null;
  const now = synth.getVoices();
  if (now.length > 0) return now;
  await new Promise<void>((resolve) => {
    // Whichever comes first (voiceschanged or 2 s) clears the other: no listener or timer left.
    const done = (): void => {
      clearTimeout(t);
      synth.removeEventListener?.('voiceschanged', done);
      resolve();
    };
    const t = setTimeout(done, 2000);
    synth.addEventListener?.('voiceschanged', done, { once: true });
  });
  return synth.getVoices();
}

/** Wires the real modules. Native modules load lazily; the pose engine is a dynamic import. */
export function defaultSelfCheckDeps(
  db: GymDb,
  env: {
    release: string;
    build: string;
    native: boolean;
    /** The watch's last `hello.healthAccess` (main keeps it once the watch is wired, task 24). */
    watchHealthAccess?: SelfCheckDeps['watchHealthAccess'];
    /** Main's shared watch / AirPods instances, when it has them (else loaded here, read-only). */
    watch?: SelfCheckDeps['watch'] | undefined;
    headMotion?: SelfCheckDeps['headMotion'] | undefined;
    /** M12 slice 3: main's GymClaude bridge (src/native/claude.ts, task 9) once it exists. */
    claude?: SelfCheckDeps['claude'] | undefined;
  },
): SelfCheckDeps {
  const { watchHealthAccess, watch, headMotion, claude, ...base } = env;
  const nav = (globalThis as { navigator?: Nav }).navigator;
  const perms = nav?.permissions;
  const persisted = nav?.storage?.persisted?.bind(nav.storage);
  return {
    ...base,
    createTracker: async () => {
      const { createPoseTracker } = await import('../pose/landmarker');
      return createPoseTracker('GPU');
    },
    // The iPhone app reads iOS's own answer (the WebView's permissions.query says "prompt" until
    // the camera opens this launch); the web reads the browser's stored answer.
    cameraPermission:
      env.native || perms
        ? async () => {
            if (env.native) {
              const p = await (await import('../native/permissions')).nativePermissions();
              if (p) return p.camera;
            }
            if (!perms) throw new Error('no permissions API');
            return (await perms.query({ name: 'camera' })).state;
          }
        : undefined,
    brain: async () => (await import('../native/gymBrain')).loadGymBrain(),
    speech: async () => (await import('../native/speech')).loadSpeech(),
    reminders: async () => (await import('../native/reminders')).loadReminders(),
    health: async () => (await import('../native/health')).loadHealth(),
    healthConnected: async () => {
      const { getHealthSettings } = await import('../data/health/store');
      const s = await getHealthSettings(db);
      return Object.values(s.enabled).some(Boolean);
    },
    storage: {
      put: async (key, value) => void (await db.settings.put({ key, value })),
      get: async (key) => (await db.settings.get(key))?.value,
      delete: (key) => db.settings.delete(key),
    },
    persisted,
    voices: installedVoices,
    watch: watch ?? (async () => (await import('../native/watch')).loadWatch()),
    watchHealthAccess,
    headMotion: headMotion ?? (async () => (await import('../native/headMotion')).loadHeadMotion()),
    headMotionOn: async () => {
      const { getHeadMotionSettings } = await import('../data/wristEars');
      return (await getHeadMotionSettings(db)).on;
    },
    claudeSettings: async () =>
      ((await db.settings.get('coach'))?.value as CoachSettings | undefined)?.claude,
    claude,
  };
}
