// node --test scripts/check-native-bundle.test.mjs
// The native bundle gate (check-native-bundle.mjs). Every test builds a small made-up checkout in a
// temp folder: a good bundle passes, and each way 1.14.0-style breakage can happen fails by name.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';
import {
  WATCH,
  checkNativeBundle,
  checkWatchSource,
  npmPlugins,
  readPlist,
  requiredUsageKeys,
} from './check-native-bundle.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

const SCRIPT = fileURLToPath(new URL('./check-native-bundle.mjs', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'check-native-bundle-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const VERSION = '2.3.4';
const MODEL = Buffer.alloc(4096, 7);

function put(root, rel, content) {
  const p = join(root, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, content);
}

const plistValue = (v) =>
  v === true || v === false
    ? `<${v}/>`
    : Array.isArray(v)
      ? `<array>${v.map((x) => `<string>${x}</string>`).join('')}</array>`
      : `<string>${v}</string>`;
const plist = (entries) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${Object.entries(entries)
  .map(([k, v]) => `\t<key>${k}</key>\n\t${plistValue(v)}`)
  .join('\n')}
</dict>
</plist>
`;

const USAGE = {
  NSCameraUsageDescription: 'Counts your reps on this phone.',
  NSMicrophoneUsageDescription: 'Lets you talk to the coach.',
  NSSpeechRecognitionUsageDescription: 'Turns speech into text on this phone.',
  NSHealthShareUsageDescription: 'Reads workouts. Stays on this phone.',
};

/** A made-up project: the iPhone target + the embedded watch target (two configurations each). */
const pbx = (v, { watchVersion = v, watchBuild = 9, watchOs = '26.0', embed = true } = {}) =>
  `
		E1 /* Embed Watch Content */ = {
			isa = PBXCopyFilesBuildPhase;
			dstPath = "$(CONTENTS_FOLDER_PATH)/Watch";
			dstSubfolderSpec = 16;
			files = (
				${embed ? 'F4 /* GymWatch Watch App.app in Embed Watch Content */,' : ''}
			);
		};
		T1 /* App */ = {
			isa = PBXNativeTarget;
			name = App;
		};
		T2 /* GymWatch Watch App */ = {
			isa = PBXNativeTarget;
			name = "GymWatch Watch App";
		};
		MARKETING_VERSION = ${v};
		CURRENT_PROJECT_VERSION = 9;
		MARKETING_VERSION = ${v};
		CURRENT_PROJECT_VERSION = 9;
		MARKETING_VERSION = ${watchVersion};
		CURRENT_PROJECT_VERSION = ${watchBuild};
		WATCHOS_DEPLOYMENT_TARGET = ${watchOs};
		MARKETING_VERSION = ${watchVersion};
		CURRENT_PROJECT_VERSION = ${watchBuild};
		WATCHOS_DEPLOYMENT_TARGET = ${watchOs};
`;

const WATCH_HEALTH = {
  NSHealthShareUsageDescription: 'Shows your heart rate. Not sent anywhere.',
  NSHealthUpdateUsageDescription: 'Runs a workout on your watch.',
};
/** The watch Info.plist as it is in the source tree (build settings unexpanded). */
const WATCH_SOURCE_PLIST = {
  CFBundleExecutable: '$(EXECUTABLE_NAME)',
  CFBundleIdentifier: '$(PRODUCT_BUNDLE_IDENTIFIER)',
  CFBundleShortVersionString: '$(MARKETING_VERSION)',
  CFBundleVersion: '$(CURRENT_PROJECT_VERSION)',
  GymSourceTree: '$(GYM_SOURCE_TREE)',
  ...WATCH_HEALTH,
  UIBackgroundModes: ['workout-processing'],
  WKApplication: true,
  WKCompanionAppBundleIdentifier: '$(GYM_COMPANION_BUNDLE_ID)',
  WKRunsIndependentlyOfCompanionApp: false,
};

/** A complete, healthy checkout + synced bundle. */
let n = 0;
function makeRoot() {
  const root = join(tmp, `root-${n++}`);
  put(
    root,
    'package.json',
    JSON.stringify({
      version: VERSION,
      dependencies: {
        '@capacitor/core': '8',
        '@capacitor/haptics': '8',
        '@capacitor/local-notifications': '8',
      },
    }),
  );
  put(
    root,
    'capacitor.config.ts',
    "const config = { appId: 'com.example.test', webDir: 'dist' };\n",
  );
  put(root, 'public/models/pose_landmarker_lite.task', MODEL);
  put(root, 'ios/App/App.xcodeproj/project.pbxproj', pbx(VERSION));
  put(root, `${WATCH.dir}/Info.plist`, plist(WATCH_SOURCE_PLIST));
  put(root, `${WATCH.dir}/GymWatchApp.swift`, 'import SwiftUI\n');
  // Code that asks for permissions (the usage-string rules key off these).
  put(
    root,
    'src/pose/camera.ts',
    'await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" } });\n',
  );
  put(
    root,
    'src/pose/camera.test.ts',
    'navigator.geolocation.getCurrentPosition(); // tests are ignored\n',
  );
  put(
    root,
    'ios/App/App/Plugins/GymSpeech/Engine.swift',
    'await AVAudioApplication.requestRecordPermission()\nlet a = SpeechAnalyzer(modules: [])\n',
  );
  put(
    root,
    'ios/App/App/Plugins/GymHealth/Health.swift',
    'let store = HKHealthStore()\ntry await store.requestAuthorization(toShare: [], read: types)\n',
  );
  put(
    root,
    'ios/App/App/Plugins/GymBrain/Brain.swift',
    '// CMHeadphoneMotionManager only in a comment\n',
  );
  put(root, 'ios/App/App/Plugins/GymClaude/GymClaudePlugin.swift', 'import Capacitor\n');
  put(
    root,
    'ios/App/App/AppViewController.swift',
    [
      'class AppViewController: CAPBridgeViewController {',
      '  override open func capacitorDidLoad() {',
      '    bridge?.registerPluginInstance(GymHealthPlugin())',
      '    bridge?.registerPluginInstance(GymSpeechPlugin())',
      '    bridge?.registerPluginInstance(GymBrainPlugin())',
      '    bridge?.registerPluginInstance(GymClaudePlugin())',
      '  }',
      '}',
    ].join('\n'),
  );
  put(
    root,
    'ios/App/App/Base.lproj/Main.storyboard',
    '<viewController customClass="AppViewController"/>',
  );
  put(
    root,
    'ios/App/CapApp-SPM/Package.swift',
    '.product(name: "Capacitor", package: "x"),\n.product(name: "CapacitorHaptics", package: "CapacitorHaptics"),\n.product(name: "CapacitorLocalNotifications", package: "CapacitorLocalNotifications")\n',
  );
  put(
    root,
    'ios/App/App/Info.plist',
    plist({ CFBundleShortVersionString: '$(MARKETING_VERSION)', ...USAGE }),
  );
  put(
    root,
    'ios/App/App/capacitor.config.json',
    JSON.stringify({
      appId: 'com.example.test',
      packageClassList: ['HapticsPlugin', 'LocalNotificationsPlugin'],
    }),
  );
  // The synced web bundle (native mode).
  const pub = 'ios/App/App/public';
  put(
    root,
    `${pub}/index.html`,
    '<script type="module" src="/assets/index-abc.js"></script><link href="/assets/index.css"><a href="https://example.org">x</a>',
  );
  put(root, `${pub}/assets/index-abc.js`, `const r="${VERSION}";`);
  put(root, `${pub}/assets/index.css`, 'body{}');
  put(root, `${pub}/mediapipe/wasm/vision_wasm_internal.js`, Buffer.alloc(150_000, 1));
  put(root, `${pub}/mediapipe/wasm/vision_wasm_internal.wasm`, Buffer.alloc(1_200_000, 2));
  put(root, `${pub}/${'models/pose_landmarker_lite.task'}`, MODEL);
  return root;
}

const problems = (root, app) => checkNativeBundle({ root, app }).problems;
const PUB = 'ios/App/App/public';

describe('checkNativeBundle on a cap-synced checkout', () => {
  it('passes a complete native bundle', () => {
    assert.deepEqual(problems(makeRoot()), []);
  });

  it('fails without the MediaPipe wasm runtime (the 1.14.0 bug)', () => {
    const root = makeRoot();
    rmSync(join(root, PUB, 'mediapipe'), { recursive: true });
    const p = problems(root);
    assert.equal(
      p.filter((x) => /mediapipe\/wasm\/vision_wasm_internal\.(js|wasm) is missing/.test(x)).length,
      2,
    );
  });

  it('fails on a tiny (truncated) wasm file', () => {
    const root = makeRoot();
    put(root, `${PUB}/mediapipe/wasm/vision_wasm_internal.wasm`, 'x');
    assert.match(problems(root).join('\n'), /vision_wasm_internal\.wasm is only 1 bytes/);
  });

  it('fails when the wasm differs from node_modules', () => {
    const root = makeRoot();
    put(
      root,
      'node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js',
      Buffer.alloc(150_001, 1),
    );
    assert.match(
      problems(root).join('\n'),
      /vision_wasm_internal\.js is 150000 bytes but node_modules has 150001/,
    );
  });

  it('fails on a web (PWA) build', () => {
    const root = makeRoot();
    put(root, `${PUB}/sw.js`, '');
    put(root, `${PUB}/registerSW.js`, '');
    put(root, `${PUB}/workbox-1234.js`, '');
    put(root, `${PUB}/manifest.webmanifest`, '{}');
    const p = problems(root).join('\n');
    assert.match(p, /web \(PWA\) build synced instead of the native one/);
    for (const f of ['sw.js', 'registerSW.js', 'workbox-1234.js', 'manifest.webmanifest'])
      assert.ok(p.includes(f), f);
  });

  it('fails when index.html registers a service worker', () => {
    const root = makeRoot();
    put(
      root,
      `${PUB}/index.html`,
      '<script src="/assets/index-abc.js"></script><script id="vite-plugin-pwa:register-sw" src="/registerSW.js"></script>',
    );
    const p = problems(root).join('\n');
    assert.match(p, /registers a service worker/);
    assert.match(p, /index\.html loads \/registerSW\.js, which is not in the bundle/);
  });

  it('fails without index.html', () => {
    const root = makeRoot();
    rmSync(join(root, PUB, 'index.html'));
    assert.match(problems(root).join('\n'), /index\.html is missing/);
  });

  it('fails when the pose model is missing or differs from the repo', () => {
    const missing = makeRoot();
    rmSync(join(missing, PUB, 'models'), { recursive: true });
    assert.match(problems(missing).join('\n'), /models\/pose_landmarker_lite\.task is missing/);
    const sameSize = makeRoot();
    put(sameSize, `${PUB}/models/pose_landmarker_lite.task`, Buffer.alloc(4096, 8));
    assert.match(problems(sameSize).join('\n'), /sha256 mismatch/);
    const otherSize = makeRoot();
    put(otherSize, `${PUB}/models/pose_landmarker_lite.task`, Buffer.alloc(10, 7));
    assert.match(
      problems(otherSize).join('\n'),
      /pose_landmarker_lite\.task is .* but the repo copy is/,
    );
  });

  it('fails when the bundled JS is from another version', () => {
    const root = makeRoot();
    put(root, `${PUB}/assets/index-abc.js`, 'const r="2.3.3";');
    assert.match(problems(root).join('\n'), /does not contain version 2\.3\.4/);
  });

  it('fails when MARKETING_VERSION differs from package.json', () => {
    const root = makeRoot();
    put(root, 'ios/App/App.xcodeproj/project.pbxproj', pbx('2.3.3'));
    assert.match(
      problems(root).join('\n'),
      /MARKETING_VERSION is 2\.3\.3 but package\.json is 2\.3\.4/,
    );
  });

  it('fails when a usage string the code needs is missing or empty', () => {
    const root = makeRoot();
    const rest = { ...USAGE };
    delete rest.NSCameraUsageDescription;
    put(root, 'ios/App/App/Info.plist', plist({ ...rest, NSMicrophoneUsageDescription: ' ' }));
    const p = problems(root).join('\n');
    assert.match(p, /no NSCameraUsageDescription \(needed by src\/pose\/camera\.ts\)/);
    assert.match(p, /NSMicrophoneUsageDescription is empty/);
  });

  it('fails when Info.plist is missing', () => {
    const root = makeRoot();
    rmSync(join(root, 'ios/App/App/Info.plist'));
    assert.match(problems(root).join('\n'), /Info\.plist is missing/);
  });

  it('fails on a wrong appId, a server.url or a missing plugin class', () => {
    const root = makeRoot();
    put(
      root,
      'ios/App/App/capacitor.config.json',
      JSON.stringify({
        appId: 'com.other',
        server: { url: 'http://192.168.1.2:5173' },
        packageClassList: ['HapticsPlugin'],
      }),
    );
    const p = problems(root).join('\n');
    assert.match(p, /appId is com\.other, expected com\.example\.test/);
    assert.match(p, /server\.url/);
    assert.match(p, /lacks LocalNotificationsPlugin/);
  });

  it('fails when a local plugin is not registered, or a Plugins/ folder has no registration', () => {
    const root = makeRoot();
    put(
      root,
      'ios/App/App/AppViewController.swift',
      'bridge?.registerPluginInstance(GymHealthPlugin())\n// bridge?.registerPluginInstance(GymSpeechPlugin())\nbridge?.registerPluginInstance(GymBrainPlugin())\n',
    );
    put(root, 'ios/App/App/Plugins/GymMotion/Motion.swift', '');
    const p = problems(root).join('\n');
    assert.match(p, /does not register GymSpeechPlugin\(\)/);
    assert.match(p, /does not register GymMotionPlugin\(\)/);
    assert.doesNotMatch(p, /GymHealthPlugin/);
  });

  it('requires GymClaude (M12 slice 3): folder present and registered', () => {
    const root = makeRoot();
    rmSync(join(root, 'ios/App/App/Plugins/GymClaude'), { recursive: true });
    put(
      root,
      'ios/App/App/AppViewController.swift',
      'bridge?.registerPluginInstance(GymHealthPlugin())\nbridge?.registerPluginInstance(GymSpeechPlugin())\nbridge?.registerPluginInstance(GymBrainPlugin())\n',
    );
    const p = problems(root).join('\n');
    assert.match(p, /Plugins\/GymClaude is missing/);
    assert.match(p, /does not register GymClaudePlugin\(\)/);
  });

  it('fails when the storyboard does not use AppViewController', () => {
    const root = makeRoot();
    put(
      root,
      'ios/App/App/Base.lproj/Main.storyboard',
      '<viewController customClass="CAPBridgeViewController"/>',
    );
    assert.match(problems(root).join('\n'), /Main\.storyboard does not use AppViewController/);
  });

  it('fails when an npm plugin is missing from CapApp-SPM/Package.swift', () => {
    const root = makeRoot();
    put(
      root,
      'ios/App/CapApp-SPM/Package.swift',
      '.product(name: "CapacitorHaptics", package: "CapacitorHaptics")\n',
    );
    assert.match(
      problems(root).join('\n'),
      /Package\.swift does not include CapacitorLocalNotifications/,
    );
  });

  it('the CLI exits 1 with a plain list, and 0 when all is well', () => {
    const bad = makeRoot();
    rmSync(join(bad, PUB, 'mediapipe/wasm/vision_wasm_internal.wasm'));
    const r = spawnSync(process.execPath, [SCRIPT, '--root', bad], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(
      r.stderr,
      /FAILED.*\n {2}- mediapipe\/wasm\/vision_wasm_internal\.wasm is missing/,
    );
    const good = spawnSync(process.execPath, [SCRIPT, '--root', makeRoot()], { encoding: 'utf8' });
    assert.equal(good.status, 0, good.stderr);
    assert.match(good.stdout, /passed.*version 2\.3\.4/);
  });
});

describe('checkNativeBundle --app (a built App.app)', () => {
  // Mach-O 64-bit magic, then the class names the linker would leave in the binary.
  const binary = (names) =>
    Buffer.concat([Buffer.from([0xcf, 0xfa, 0xed, 0xfe]), Buffer.from(names.join('\0'))]);
  const ALL = [
    'GymBrainPlugin',
    'GymSpeechPlugin',
    'GymHealthPlugin',
    'GymClaudePlugin',
    'HapticsPlugin',
    'LocalNotificationsPlugin',
  ];

  function makeApp(root) {
    const app = join(root, 'build/App.app');
    cpSync(join(root, PUB), join(app, 'public'), { recursive: true });
    cpSync(join(root, 'ios/App/App/capacitor.config.json'), join(app, 'capacitor.config.json'));
    put(
      app,
      'Info.plist',
      plist({
        CFBundleIdentifier: 'com.example.test',
        CFBundleShortVersionString: VERSION,
        CFBundleVersion: '9',
        GymSourceTree: 'abc1234',
        ...USAGE,
      }),
    );
    put(app, 'App', binary(ALL.slice(0, 4)));
    put(app, 'App.debug.dylib', binary(ALL.slice(4)));
    putWatchApp(app);
    return app;
  }

  /** Watch/GymWatch Watch App.app inside a built App.app, as Xcode embeds it. */
  function putWatchApp(app, overrides = {}) {
    const dir = join(app, 'Watch', WATCH.app);
    put(
      dir,
      'Info.plist',
      plist({
        ...WATCH_SOURCE_PLIST,
        CFBundleExecutable: 'GymWatch Watch App',
        CFBundleIdentifier: 'com.example.test.watchkitapp',
        CFBundleShortVersionString: VERSION,
        CFBundleVersion: '9',
        GymSourceTree: 'abc1234',
        MinimumOSVersion: '26.0',
        WKCompanionAppBundleIdentifier: 'com.example.test',
        ...overrides,
      }),
    );
    put(dir, 'GymWatch Watch App', binary([]));
    return dir;
  }

  it('passes a complete built app and reports its build number', () => {
    const root = makeRoot();
    const r = checkNativeBundle({ root, app: makeApp(root) });
    assert.deepEqual(r.problems, []);
    assert.equal(r.info.build, '9');
  });

  it('reads public/ and Info.plist from inside the app, not from ios/App/App', () => {
    const root = makeRoot();
    const app = makeApp(root);
    rmSync(join(app, 'public/mediapipe'), { recursive: true });
    put(
      app,
      'Info.plist',
      plist({ CFBundleShortVersionString: '2.3.3', ...USAGE, NSCameraUsageDescription: '' }),
    );
    const p = problems(root, app).join('\n');
    assert.match(p, /vision_wasm_internal\.wasm is missing/);
    assert.match(p, /the built app is version 2\.3\.3/);
    assert.match(p, /built Info\.plist NSCameraUsageDescription is empty/);
    assert.deepEqual(problems(root), [], 'the synced folder itself is still fine');
  });

  it('fails when a plugin was not compiled into the app', () => {
    const root = makeRoot();
    const app = makeApp(root);
    put(app, 'App.debug.dylib', binary(['HapticsPlugin']));
    assert.match(problems(root, app).join('\n'), /does not contain LocalNotificationsPlugin/);
  });

  it('fails when the built app does not register GymClaude', () => {
    const root = makeRoot();
    const app = makeApp(root);
    put(app, 'App', binary(ALL.slice(0, 3)));
    assert.match(problems(root, app).join('\n'), /does not contain GymClaudePlugin/);
  });

  it('fails on a web build inside the app', () => {
    const root = makeRoot();
    const app = makeApp(root);
    put(app, 'public/sw.js', '');
    assert.match(problems(root, app).join('\n'), /web \(PWA\) build synced/);
  });

  it('fails when the app path does not exist', () => {
    const root = makeRoot();
    assert.match(problems(root, join(root, 'nope.app')).join('\n'), /does not exist/);
  });

  it('reports the embedded watch app version for the caller to print', () => {
    const root = makeRoot();
    const r = checkNativeBundle({ root, app: makeApp(root), tree: 'abc1234' });
    assert.deepEqual(r.problems, []);
    assert.deepEqual(r.info.watch, { version: VERSION, build: '9' });
  });

  it('fails on a built app without the watch app', () => {
    const root = makeRoot();
    const app = makeApp(root);
    rmSync(join(app, 'Watch'), { recursive: true });
    assert.match(problems(root, app).join('\n'), /no Watch\/GymWatch Watch App\.app/);
  });

  it('fails on a watch app with another version or build number', () => {
    const root = makeRoot();
    const app = makeApp(root);
    putWatchApp(app, { CFBundleShortVersionString: '2.3.3', CFBundleVersion: '8' });
    const p = problems(root, app).join('\n');
    assert.match(p, /the watch app is version 2\.3\.3, package\.json is 2\.3\.4/);
    assert.match(p, /the watch app is build 8, the iPhone app is build 9/);
  });

  it('fails on a stale watch app (built from another tree) or the wrong stamp', () => {
    const root = makeRoot();
    const app = makeApp(root);
    putWatchApp(app, { GymSourceTree: 'def5678' });
    assert.match(
      problems(root, app).join('\n'),
      /watch app was built from def5678, the iPhone app from abc1234/,
    );
    const pinned = makeRoot();
    const app2 = makeApp(pinned);
    assert.deepEqual(checkNativeBundle({ root: pinned, app: app2, tree: 'abc1234' }).problems, []);
    assert.match(
      checkNativeBundle({ root: pinned, app: app2, tree: 'fff0000' }).problems.join('\n'),
      /built apps are from abc1234, expected fff0000/,
    );
    const unstamped = makeRoot();
    const app3 = makeApp(unstamped);
    putWatchApp(app3, { GymSourceTree: '' });
    assert.match(problems(unstamped, app3).join('\n'), /no GymSourceTree stamp/);
  });

  it('fails on a watch app with the wrong ids, watchOS or keys', () => {
    const root = makeRoot();
    const app = makeApp(root);
    const dir = putWatchApp(app, {
      CFBundleIdentifier: 'com.other.watchkitapp',
      WKCompanionAppBundleIdentifier: 'com.other',
      MinimumOSVersion: '27.0',
      UIBackgroundModes: ['audio'],
      NSHealthUpdateUsageDescription: '',
    });
    rmSync(join(dir, 'GymWatch Watch App'));
    const p = problems(root, app).join('\n');
    assert.match(p, /bundle id is not the iPhone app's id \+ \.watchkitapp/);
    assert.match(p, /WKCompanionAppBundleIdentifier is not the iPhone app's id/);
    assert.match(p, /needs watchOS 27\.0, expected 26\.0/);
    assert.match(p, /UIBackgroundModes lacks workout-processing/);
    assert.match(p, /built watch Info\.plist NSHealthUpdateUsageDescription is empty/);
    assert.match(p, /watch app has no executable/);
  });
});

describe('checkNativeBundle: the Apple Watch app in the source tree', () => {
  it('fails without the watch app (npm run ios:check)', () => {
    const root = makeRoot();
    rmSync(join(root, WATCH.dir), { recursive: true });
    const r = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /GymWatch Watch App is missing: the iPhone app must embed/);
  });

  it('fails when the watch target has another version or build number', () => {
    const root = makeRoot();
    put(root, 'ios/App/App.xcodeproj/project.pbxproj', pbx(VERSION, { watchVersion: '2.3.3' }));
    const r = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /MARKETING_VERSION is 2\.3\.4, 2\.3\.3 but package\.json is 2\.3\.4/);
    put(root, 'ios/App/App.xcodeproj/project.pbxproj', pbx(VERSION, { watchBuild: 8 }));
    assert.match(problems(root).join('\n'), /CURRENT_PROJECT_VERSION differs .*9, 8/);
  });

  it('fails on a wrong watchOS target, a missing embed or a missing target', () => {
    const root = makeRoot();
    put(
      root,
      'ios/App/App.xcodeproj/project.pbxproj',
      pbx(VERSION, { watchOs: '11.0', embed: false }),
    );
    const p = problems(root).join('\n');
    assert.match(p, /watch deployment target is 11\.0, expected watchOS 26\.0/);
    assert.match(p, /does not embed GymWatch Watch App\.app in its Watch\/ folder/);
    put(
      root,
      'ios/App/App.xcodeproj/project.pbxproj',
      pbx(VERSION).replace('name = "GymWatch Watch App";', 'name = Other;'),
    );
    assert.match(problems(root).join('\n'), /no "GymWatch Watch App" target/);
  });

  it('fails when the watch Info.plist lacks a key the watch needs', () => {
    const root = makeRoot();
    const rest = { ...WATCH_SOURCE_PLIST, WKRunsIndependentlyOfCompanionApp: true };
    delete rest.WKCompanionAppBundleIdentifier;
    delete rest.NSHealthShareUsageDescription;
    delete rest.UIBackgroundModes;
    delete rest.WKApplication;
    put(root, `${WATCH.dir}/Info.plist`, plist(rest));
    const p = problems(root).join('\n');
    assert.match(p, /watch Info\.plist has no WKCompanionAppBundleIdentifier/);
    assert.match(p, /watch Info\.plist has no NSHealthShareUsageDescription/);
    assert.match(p, /UIBackgroundModes lacks workout-processing/);
    assert.match(p, /lacks WKApplication = true/);
    assert.match(p, /runs without the iPhone app/);
  });

  it('asks the watch Info.plist for any other permission its Swift code uses', () => {
    const root = makeRoot();
    put(root, `${WATCH.dir}/Motion.swift`, 'let m = CMMotionManager()\n');
    assert.match(
      problems(root).join('\n'),
      /watch Info\.plist has no NSMotionUsageDescription \(needed by ios\/App\/GymWatch Watch App\/Motion\.swift\)/,
    );
  });
});

describe('the real watch target (ios/App/GymWatch Watch App)', () => {
  const watchPlist = readPlist(join(ROOT, WATCH.dir, 'Info.plist'));

  it('passes the source checks', () => {
    assert.deepEqual(checkWatchSource(ROOT), []);
  });

  it('has the companion id, background mode and the exact SPEC M14 Health strings', () => {
    assert.equal(watchPlist.WKCompanionAppBundleIdentifier, '$(GYM_COMPANION_BUNDLE_ID)');
    assert.equal(watchPlist.WKApplication, true);
    assert.equal(watchPlist.WKRunsIndependentlyOfCompanionApp, false);
    assert.deepEqual(watchPlist.UIBackgroundModes, ['workout-processing']);
    assert.equal(
      watchPlist.NSHealthShareUsageDescription,
      "Shows your heart rate during your gym session. Gym Clean doesn't send it anywhere.",
    );
    assert.equal(
      watchPlist.NSHealthUpdateUsageDescription,
      'Runs a workout on your watch so it can read your heart rate. Heart rate and calories from the session are added to Health. The workout itself is saved only if you turn on Save to Apple Health.',
    );
  });

  it('targets watchOS 26.0 and takes its ids from the signing config', () => {
    const pbxText = readFileSync(join(ROOT, 'ios/App/App.xcodeproj/project.pbxproj'), 'utf8');
    assert.deepEqual(
      [...new Set([...pbxText.matchAll(/WATCHOS_DEPLOYMENT_TARGET = ([^;]+);/g)].map((m) => m[1]))],
      ['26.0'],
    );
    const xc = readFileSync(join(ROOT, 'ios/App/SigningWatch.xcconfig'), 'utf8');
    assert.match(xc, /^#include "Signing\.xcconfig"$/m);
    assert.match(xc, /^PRODUCT_BUNDLE_IDENTIFIER = \$\(inherited\)\.watchkitapp$/m);
    assert.match(xc, /^GYM_COMPANION_BUNDLE_ID = \$\(PRODUCT_BUNDLE_IDENTIFIER:base\)$/m);
    // No team id or personal bundle id in the committed project.
    assert.doesNotMatch(pbxText, /DEVELOPMENT_TEAM|PRODUCT_BUNDLE_IDENTIFIER = [a-z]/);
  });

  it('uses no gendered words in the watch strings', () => {
    const text = Object.values(watchPlist)
      .filter((v) => typeof v === 'string')
      .join(' ');
    assert.doesNotMatch(text, /\b(he|she|his|her|him)\b/i);
  });
});

describe('helpers', () => {
  it('npmPlugins maps @capacitor packages to SPM products and plugin classes', () => {
    assert.deepEqual(
      npmPlugins({
        dependencies: {
          '@capacitor/core': '1',
          '@capacitor/ios': '1',
          '@capacitor/local-notifications': '1',
          dexie: '1',
        },
      }),
      [
        {
          name: '@capacitor/local-notifications',
          product: 'CapacitorLocalNotifications',
          className: 'LocalNotificationsPlugin',
        },
      ],
    );
  });

  it('requiredUsageKeys follows the code, ignoring tests and comments', () => {
    const root = makeRoot();
    const keys = requiredUsageKeys(root).map((k) => k.key);
    assert.deepEqual(keys, [
      'NSCameraUsageDescription',
      'NSMicrophoneUsageDescription',
      'NSSpeechRecognitionUsageDescription',
      'NSHealthShareUsageDescription',
    ]);
    // toShare: [] is read-only; geolocation only appears in a test; CoreMotion only in a comment.
    put(root, 'ios/App/App/Plugins/GymMotion/Motion.swift', 'let m = CMHeadphoneMotionManager()\n');
    put(
      root,
      'ios/App/App/Plugins/GymHealth/Write.swift',
      'try await store.requestAuthorization(toShare: writeTypes, read: [])\n',
    );
    const more = requiredUsageKeys(root).map((k) => k.key);
    assert.ok(more.includes('NSMotionUsageDescription'));
    assert.ok(more.includes('NSHealthUpdateUsageDescription'));
  });

  it('readPlist reads booleans and string arrays too', () => {
    const p = join(tmp, 'y.plist');
    writeFileSync(p, plist({ A: true, B: false, C: ['x', 'y &amp; z'], D: [] }));
    assert.deepEqual(readPlist(p), { A: true, B: false, C: ['x', 'y & z'], D: [] });
  });

  it('readPlist reads string values and unescapes them', () => {
    const p = join(tmp, 'x.plist');
    writeFileSync(p, plist({ A: 'Tom &amp; Jerry', B: '' }));
    assert.deepEqual(readPlist(p), { A: 'Tom & Jerry', B: '' });
  });

  it(
    'readPlist reads binary plists (macOS plutil)',
    { skip: process.platform !== 'darwin' },
    () => {
      const p = join(tmp, 'bin.plist');
      writeFileSync(p, plist({ NSCameraUsageDescription: 'cam' }));
      spawnSync('plutil', ['-convert', 'binary1', p]);
      assert.deepEqual(readPlist(p), { NSCameraUsageDescription: 'cam' });
    },
  );
});
