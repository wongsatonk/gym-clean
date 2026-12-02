# Gym Clean on your iPhone (M9 native shell)

The iPhone app is the same web app, bundled inside a small Capacitor shell, so it works offline and
loads nothing from the internet. The GitHub Pages app (PWA) keeps working exactly as before; the
native app is an add-on. Its data is separate from Safari's (move it with Back up / Restore once that
lands, M9 B1–B3).

This page is what only you can do: sign in, connect the iPhone, install. Everything is free with a
normal Apple ID. Facts were checked on 2026-11-15 (PROGRESS Decision "M9 native shell plan").

## What you need

- This Mac with **Xcode 26 or newer** (it has Xcode 27.2) and Node 22+.
- Your **iPhone 17 Pro** on **iOS 26.0 or newer**, and a USB-C cable.
- Your **Apple ID** (free). No paid developer account is needed for M9.

## 1. Xcode, once

1. Open Xcode once and let it finish installing its components (if it asks). If `xcodebuild` in
   Terminal prints an error about CoreDevice or "required libraries", run Xcode again and let it
   repair itself.
2. Xcode → **Settings → Accounts → +** → **Apple ID** → sign in. Xcode makes a **Personal Team** for
   you ("Your Name (Personal Team)").
3. Still in Accounts, pick your Apple ID → **Manage Certificates… → + → Apple Development**. This
   makes the signing certificate on this Mac.

Your Apple ID, password and certificate stay in Xcode and the Keychain. Nothing of it goes in the repo.

## 2. Capacitor telemetry is off

The Capacitor command line tool would send usage data by default. Our `ios:*` scripts run
`cap telemetry off` before anything else, and it is already off on this Mac. To check by hand:

```
npx cap telemetry off
```

## 3. Get the code ready

```
npm ci
npm run ios:sync      # web build for the app (--mode native) + copy into ios/ + plugins + ios:check
```

## 4. Your bundle id and team

These two values are personal, and the repo is public, so they live in a file that git ignores.

1. Copy the example:
   ```
   cp ios/App/Signing.local.xcconfig.example ios/App/Signing.local.xcconfig
   ```
2. In `ios/App/Signing.local.xcconfig` set:
   - `PRODUCT_BUNDLE_IDENTIFIER`: any id that is yours, e.g. `com.yourname.gymclean`. Apple only
     needs it to be unique; a free team can register up to 10 of these per 7 days, so pick one and
     keep it.
   - `DEVELOPMENT_TEAM`: your Personal Team id (10 characters). To see it, run in Terminal:
     ```
     security find-certificate -c "Apple Development" -p | openssl x509 -noout -subject
     ```
     The team id is the `OU=` value.
3. Check that git doesn't see it: `git status` must **not** list `Signing.local.xcconfig`.

**The Apple Watch app (M14, 1.17.0)** is a second target, `GymWatch Watch App`, embedded in the
iPhone app. You set nothing extra for it: `ios/App/SigningWatch.xcconfig` takes your bundle id and
team from the same files and makes the watch id `<your id>.watchkitapp` (its
`WKCompanionAppBundleIdentifier` is your id). The first `npm run ios:install` after it lands
registers that id on your team as one more App ID (of the free 10 per 7 days), with HealthKit.
Installing on a watch, Developer Mode on the watch and the rest are in
[Apple Watch and AirPods](#apple-watch-and-airpods-m14-1170) below.

**Don't choose a Team in Xcode's "Signing & Capabilities" tab.** Xcode would write your team id into
`project.pbxproj`, which is committed. If it ever happens, undo it with
`git checkout ios/App/App.xcodeproj/project.pbxproj`. Leave "Automatically manage signing" on.

## 5. iPhone: trust this Mac and turn on Developer Mode

1. Plug the iPhone into the Mac, unlock it, tap **Trust** and enter your passcode.
2. On the iPhone: **Settings → Privacy & Security → Developer Mode → On**, then **Restart**. After the
   restart, tap **Turn On** and enter your passcode. (The Developer Mode switch only shows up after the
   iPhone has been connected to Xcode once.)

## 6. Install (one command)

With the iPhone plugged in and unlocked, from a committed checkout:

```
npm run ios:install
```

It does every step, and stops before anything reaches the phone if one fails:

1. Refuses if git has uncommitted changes, so the installed build is always a commit you can find
   again (`--allow-dirty` overrides; don't use it for a build you'll train with).
2. `npm run ios:sync`: version, native web build, copy into `ios/`, plugins, then
   `npm run ios:check` (below).
3. Builds the app for your iPhone with Xcode's command line (`xcodebuild -allowProvisioningUpdates`),
   signed with `ios/App/Signing.local.xcconfig` (step 4). If this checkout has no signing file, it
   copies yours from another checkout of the repo (it stays gitignored).
4. Runs the same check again on the built app (its Info.plist and the files inside it).
5. Installs it with `xcrun devicectl device install app` and prints what it installed, e.g.
   `Installed Gym Clean 1.15.0 (build 305), git abc1234, Debug on (your iPhone).`

Options (after `--`): `--device <name or id>` picks the iPhone (default: the first paired iPhone,
preferring one that is plugged in), `--dry-run` does everything except the install (it builds
unsigned, so it needs no signing file), `--release` builds Release instead of Debug.

**What `npm run ios:check` checks** (`scripts/check-native-bundle.mjs`; it lists every problem in
plain words and exits 1): the native build (no service worker / PWA files), the MediaPipe wasm runtime
and the pose model are in the bundle and the right size (1.14.0 shipped without the wasm and the
camera couldn't load its pose model), the bundled JavaScript and the Xcode version both say the
package.json version, Info.plist has a usage string for every permission the code asks for, the appId
is right and nothing loads from the network, and every plugin (GymBrain, GymSpeech, GymHealth, GymClaude,
Haptics, Local Notifications) is registered. Since M14 it also checks the Apple Watch app: its Xcode
target (watchOS 26.0, embedded in the iPhone app, same version and build number), its Info.plist
(companion id, both Health strings, the `workout-processing` background mode), and on the built app
that `Watch/GymWatch Watch App.app` is there with the same version, build and `GymSourceTree` stamp
as the iPhone app (`ios:install` stamps both with the git commit, so a stale watch app can't slip in).

**After every install:** open Gym Clean → **Settings → Self-check** (1.15.0 and later) and expect every
line ✓. Anything else: don't train with that build; tell Claude what the line says.

The first time only:

- The first launch on the iPhone says the developer isn't trusted: **Settings → General → VPN & Device
  Management → Apple Development: (your Apple ID) → Trust**. Then open Gym Clean again.
- The first time you open the camera page, iOS asks for the camera ("Counts your reps on this phone.
  Video never leaves it."). Allow it.

### Fallback: Run ▶ in Xcode

If `ios:install` stops at the build with a signing or "No profiles" error (the first install, or after
the 7 days run out, Xcode may need to make the free provisioning profile itself):

1. `npm run ios:sync` (it ends with `npm run ios:check`; don't go on if it fails).
2. `npm run ios:open` (opens `ios/App/App.xcodeproj`).
3. At the top, pick the **App** scheme and your **iPhone** as the run destination.
4. Press **Run ▶**. The first build fetches the Capacitor Swift package from GitHub (build time only;
   the app itself never goes online).
5. Next time, `npm run ios:install` works again. After a Run ▶ install, do the Self-check too.

## 7. Apple Health (M11, read-only)

The app can read a few Apple Health types so the coach can suggest a lighter day. It **only reads**,
never writes, and nothing leaves the phone. WHOOP's data reaches the app through Apple Health (WHOOP →
Health → Gym Clean), so the WHOOP app must already be sharing into Health.

1. In the **WHOOP** app: Settings → Integrations → Apple Health → connected, with sleep, heart rate,
   HRV and workouts turned on for writing to Health.
2. In Gym Clean: Settings → Health → **Connect**. iOS shows its Health sheet with the sentence "Reads
   sleep, heart rate, workouts and weight so the coach can suggest a lighter day, and your height,
   birthday and sex to fill in your Fuel setup. Stays on this phone." (1.16.3; before that the sentence
   ended at "lighter day.")
3. The sheet should list **only** these under "Allow Gym Clean to read": Active Energy, Heart Rate
   Variability, Resting Heart Rate, Sleep, Weight, Workouts, and (1.16.3, M13d) Height, Date of Birth
   and Biological Sex. There is **no** "Allow Gym Clean to write" list. Turn on the ones you want (Turn
   On All is fine) and tap **Allow**.
4. Change it later in the Health app → your picture → Apps → Gym Clean (or iPhone Settings → Health →
   Data Access & Devices → Gym Clean). Turning a type off there just makes it look empty to the app:
   iOS never tells an app that you said no.
5. Health data can only be read while the iPhone is unlocked. If the app reads while it's locked, it
   skips that read quietly and tries again next time you open it.

The HealthKit capability is in `ios/App/App/App.entitlements` (just `com.apple.developer.healthkit`:
no background delivery, no clinical records, no team id). It works with the free Personal Team
(checked 2026-11-16).

## 8. Updates

After you pull new code (and commit anything you changed), while your 7 days are still running:

```
npm run ios:install
```

Then **Settings → Self-check**, every line ✓. If it fails with a signing or "No profiles" error, the
profile has expired or doesn't exist yet: use the Xcode fallback in step 6 once.

The iPhone app's version follows `package.json`: `node scripts/sync-ios-version.mjs` writes it into the Xcode project (`MARKETING_VERSION`, plus a build number that only goes up), and `npm run check` fails if they differ.

## Free Apple ID limits (checked 2026-11-15)

- **7 days:** an app signed with a free Personal Team stops opening after 7 days. Re-install it with
  `npm run ios:install` (step 6). Your workout data stays on the phone as long as you don't delete
  the app.
- **3 devices:** a free team can have up to 3 registered devices (they also expire after 7 days).
- **3 apps per device** and **10 App IDs per 7 days.** Keep one bundle id and you won't get close.
  Since 1.17.0 the Apple Watch app is one more App ID (`<your id>.watchkitapp`), registered once;
  see [Apple Watch and AirPods](#apple-watch-and-airpods-m14-1170) for the watch's share of the limits.
- The paid Apple Developer Program (US$99/year) removes the 7-day re-install and allows TestFlight.
  Whether that's worth it is your call at Checkpoint G; nothing in M9 needs it.

## Her phone

Two ways to put Gym Clean on a second iPhone. Either way, each phone keeps its own data: no
accounts, no sync, nothing leaves that phone.

**iPhone app** (installed from your Mac, steps 5–6 with her iPhone plugged in)

- Uses your free Apple ID: her iPhone is one of your **3 devices**, and the app counts toward that
  phone's **3 apps**.
- Stops opening after **7 days**; re-install it from your Mac (step 6) with her phone plugged in:
  `npm run ios:install -- --device "<her iPhone's name>"`.
- Gets everything: Apple Health (read-only, step 7), the coach's mic, reminders, and Apple's
  on-device coach (only on Apple Intelligence phones: iPhone 15 Pro and later, with Apple
  Intelligence turned on).

**PWA** (the GitHub Pages app)

- Open it in Safari → Share → **Add to Home Screen**. No Mac, no Apple ID, no re-install.
- No Apple Health, no mic, no reminders and no Apple on-device coach (quick replies still work).

**Which to pick:** the PWA if re-installing every 7 days from your Mac is a chore; the iPhone app if
the person wants Health, the mic, reminders or the Apple coach and you can plug the phone in weekly.

**Same gym:** on your phone, My gym → **Share my gym** sends a small file with the equipment list
only (no workouts, no personal data). On her phone, My gym → **Import a gym file** → check the
preview → Apply. Or tick the kit by hand.

## Apple Watch and AirPods (M14, 1.17.0)

Both are optional and only in the iPhone app. The phone stays the brain: the watch is a remote with
heart rate, the AirPods add head hints and a few counted moves. Nothing here needs a paid account.
The same steps work on a second iPhone; a phone without a watch or AirPods just shows "Not used".

### What works where (checked 2026-11-20)

| | Status |
|---|---|
| AirPods Pro 2 head movement on the iPhone | **Works** on a real iPhone 17 Pro (iOS 27.3): about 50 updates a second, also while music plays from another app (task 2, 2026-11-18). |
| Watch app in the Simulator | **Works**: remote, offline queue, heart rate, Save to Apple Health (`docs/m14-roundtrip.md`). |
| Watch app on a real Apple Watch | **Not installed yet.** Xcode has never listed the Series 9 (see "When Xcode doesn't see the watch"); until it does, the watch can't be added to your team and the watch app can't be signed for it. |

### The supported setup

- **Phone unlocked with the screen on**, in a pocket or face down on the floor or bench. The watch
  follows the phone within about a second. A locked phone is not supported: the watch keeps its rest
  countdown and holds your taps, and they arrive once the phone is unlocked again.
- Start the workout on the phone (Today → Start workout). The watch then shows the set, Set done,
  Rest with Start now, and (swipe up) Pause, +30 s and Skip exercise. One-arm sets show **Next arm**
  first. The watch never starts a workout on its own.
- Out of reach (phone left behind), the watch says **Not connected**, keeps counting your rest, and
  keeps each tap ("Will sync") until the phone confirms it. Back in reach, the taps arrive in order.

### Install the watch app (first time, once Xcode sees the watch)

The watch app is inside the iPhone app; there is no separate install command.

1. Watch on your wrist, unlocked, charged, paired with this iPhone; iPhone and Mac on the same Wi-Fi,
   Bluetooth on.
2. Plug the iPhone into the Mac and open Xcode → Window → **Devices and Simulators**. The watch shows
   under the iPhone once Xcode has paired with it (the first pairing can take 10–20 minutes).
3. On the watch: **Settings → Privacy & Security → Developer Mode → On**, then restart the watch and
   confirm. The switch only appears after Xcode has started pairing with the watch.
4. `npm run ios:install` (step 6). With the watch registered, it signs both apps; the first run
   registers `<your id>.watchkitapp` on your team. The install gate checks that the watch app inside
   has the same version, build and commit as the iPhone app.
5. On the iPhone: **Watch app → My Watch →** scroll to **Available Apps → Gym Clean → Install** (if
   "Automatic App Install" is on, it installs by itself). Then open Gym Clean on the watch once: it
   says "Start on your iPhone" with the day's name.
6. Gym Clean → Settings → **Self-check**: the Apple Watch line should read Ready.

Not yet tried on a real watch: whether step 5 is needed or the app arrives by itself. Note it at
Checkpoint L.

### Re-sign every 7 days, and the free limits

- The watch app expires together with the iPhone app (7 days). `npm run ios:install` re-signs and
  re-installs both; if the watch keeps the old one, install it again from the Watch app (step 5).
- **Both iPhones need the 7-day re-sign**, each plugged in: `npm run ios:install -- --device "<name>"`.
- Free team limits: **3 devices** (now your iPhone, the second iPhone and the watch, if Apple counts
  the watch, which it doesn't document: that would use the last slot), **3 apps per device**, **10 App
  IDs per 7 days** (the watch app is one, registered once).
- If Xcode says "maximum number of apps", remove dev apps you no longer use from that device (for
  example the task 2 watch-spike test app, from the iPhone and the watch), then install again.

### When Xcode doesn't see the watch

What was tried on 2026-11-18 (task 2) and did **not** help: (1) the cable moved from the second
iPhone to yours; (2) Devices and Simulators open on your iPhone, the watch scheme as run destination,
watch unlocked, Trust, restarts; (3) watch Developer Mode, quit Xcode, iPhone Settings → Developer →
**Clear Trusted Computers**, re-plug, Trust, reopen Xcode. `xcrun devicectl list devices` listed both
iPhones but never the watch.

Not tried yet, in this order:
1. **Restart the Mac**, then plug in the iPhone, unlock both, and open Devices and Simulators again.
2. **Unpair and re-pair the watch** with the iPhone (Watch app → All Watches → (i) → Unpair; the
   iPhone keeps a backup to restore from; about 30 minutes). Then open Devices and Simulators again.

If neither works, tell Claude what Devices and Simulators shows (screenshot of the iPhone row); the
AirPods part keeps working either way.

### The first watch workout: Health access

- The first time a workout starts on the watch, the watch shows one screen first: "To show your
  heart rate, Gym Clean runs a workout on your watch. Health will ask for access. The workout is
  saved to Health only if you turn on Save to Apple Health." → **Continue**.
- Then the Health sheet **on the watch** (never on the phone): it asks to **write** Active Energy,
  Workouts and Heart Rate and to **read** Heart Rate and Active Energy, then **how much past data**
  to share (past 30 days or all recorded data, plus future data; the watch app only uses the heart
  rate of the workout that is running). Turn them on and tap Done.
- This happens **whatever Save to Apple Health says**, because heart rate on a watch comes from a
  workout session, and a workout session needs permission to write workouts. It's asked once.
- If you say no: the watch still works as a remote, without heart rate, and Settings → Apple Watch
  says how to allow it later (in the Health app on the iPhone: your picture → Apps → Gym Clean).

### Save to Apple Health (Settings → Apple Watch, off by default)

- **On:** each gym session with the watch is saved as a **Strength Training workout** in Apple
  Health when you finish.
- **Off:** the session's workout is thrown away at the end: **no workout record** in Health.
- **Either way**, the heart rate and calories your watch measures during the session stay in Health,
  like your other Apple Watch readings. Gym Clean never sends them anywhere.
- Turning it on shows what it does; there is no permission prompt on the phone. Gym Clean's own
  weekly load skips the workouts it saved, so they are never counted twice. Whether WHOOP counts
  them twice is a Checkpoint L question.

### AirPods: head tracking check

1. AirPods Pro 2 (or other AirPods with head tracking) in both ears, connected to **this iPhone**.
2. Gym Clean → Settings → **AirPods**: "Your AirPods are connected." Turn on **Use AirPods**: a short
   why page, then iOS asks for **Motion & Fitness** once ("Uses your AirPods' head movement to remind
   you to keep your head still and to count some reps. Stays on this phone."). Allow.
3. Turn on the uses you want: Head still, Neck, Count reps (calf raises and shrugs, still learning).
4. Settings → Self-check: the AirPods line reads Ready.
- "No AirPods connected right now": put both buds in, check they're connected to the iPhone (not
  the Mac or iPad), and open the screen again. "Motion access is off": iPhone Settings → Privacy &
  Security → Motion & Fitness → Gym Clean on.
- Taking a bud out stops the head readings (they come back within seconds when it's back in);
  nothing else changes and no error shows.

### Record head-motion clips (owner tools)

Real clips make the head counts better (SPEC M14, "Head-motion fixture recording guide").

1. Owner tools on: Settings → About → **Owner tools** on (on by default; if the switch isn't there,
   tap the version line 7 times).
2. Settings → **To-dos → Wrist and ears → "Record head clips…" → Try it**. This opens **Head clips**
   (the recorder has no other button yet).
3. Pick the exercise and Clean or Mistakes, type the reps (and head mistakes / half reps), put the
   phone on the bench, **Record**, do the set with AirPods in, **Stop**.
4. Check the frame count and the rate line (about 50 Hz), then **Save file** → share sheet →
   AirDrop to the Mac. Or **Discard**. Nothing is kept in the app.
5. Per exercise: one clean clip (head still, full range) and one with mistakes (2–3 looks to the
   side, 2 chin-up or chin-down moments; for calf raises and shrugs 2 half reps), 10–30 s each.
   Curl, row, press, push-ups, calf raises, shrugs. Files hold numbers only.

### Checkpoint L (gym, watch + AirPods, a few sessions)

Report each line as pass / fail plus anything odd. Never paste heart-rate values or Health data;
"it showed a number" is enough.

**Before the gym**
1. Settings → About shows 1.17.0. Self-check: every line ready (Apple Watch and AirPods included).
2. The watch app is installed and says "Start on your iPhone" with today's day name.

**First watch workout**
3. Start on the phone: the watch shows the explain screen, then the Health sheet with write Active
   Energy / Workouts / Heart Rate and read Heart Rate / Active Energy, then the past-data question.
   Nothing asks on the phone.
4. Settings → Apple Watch says Health access is on.

**Remote**
5. Set done, Start now, Pause / Resume, +30 s from the watch: the phone follows within about a
   second. Next arm on a one-arm row.
6. Haptics: a tap at 10 s left, a stronger one at rest end, a light one on Set done.
7. One session with the phone **in a pocket**, one with it **face down on the floor**: any lag or
   missed taps?
8. **Walk away from the phone** (out of reach), tap Set done and Start now on the watch, come back:
   the watch said Not connected and Will sync; the taps arrive once, in order, and the set shows
   once on the phone. (This is the queued `transferUserInfo` path; the Simulator can't test it.)

**Heart rate**
9. Rest shows "Heart rate … bpm" and the Watch chip; it keeps updating with your wrist down.
10. "Heart rate back down. Ready when you are." on Rest: too early, about right, or too late?

**Save to Apple Health**
11. A session with Save **off**: Health → Browse → Workouts shows **no** Gym Clean workout for it;
    Heart Rate shows samples from that time.
12. A session with Save **on**: Health shows a Strength Training workout from Gym Clean. Does WHOOP
    count it twice?

**AirPods**
13. Look to the side during a curl or press set: "Keep your head still." once, between reps; staying
    still: no hint.
14. Push-ups with your chin dropping: "Keep your neck long, eyes ahead." once.
15. Calf raises and shrugs: how many sets counted exactly right?
16. Music from another app keeps playing the whole time.

**Clips**
17. Head clips recorded per the guide above and on the Mac (or "not yet").

If something goes wrong with the watch link and the phone is plugged into the Mac, open Console.app,
pick the iPhone (or the watch), and filter for `GymWatchTrace`: Debug builds log one line per
message (type and id only, no heart-rate values). Copy those lines for Claude.

## Privacy, in the app

- The web app is bundled in the app: no `server.url`, no remote config, no analytics, no crash
  reporting, no push. Same rules as the PWA: video and pose inference stay on the phone.
- Permissions: the camera (text above), from M11 **Apple Health read-only** (step 7), and from M12
  slice 2 the **microphone**, asked the first time you hold the coach's mic button ("Lets you talk
  to the coach. Audio stays on this phone."). Speech is turned into text on the phone; no audio is
  saved or sent. Health values go from HealthKit to the app's own storage on the phone as per-day
  summaries; the plugin itself keeps nothing and makes no network request. No location.
- Since 1.17.0 (M14): **Motion** on the iPhone, asked the first time you turn on Settings → AirPods
  ("Uses your AirPods' head movement to remind you to keep your head still and to count some reps.
  Stays on this phone."). Head movement is used during a set and dropped; a set keeps only three
  small numbers. On the **watch**: Health access (read heart rate and active energy; write
  workouts, heart rate and active energy) asked at its first workout, and the `workout-processing`
  background mode so the watch keeps reading heart rate while its screen is down. The watch talks
  only to your iPhone (WatchConnectivity); neither app makes a network request. Details in
  [Apple Watch and AirPods](#apple-watch-and-airpods-m14-1170).
- **Web Inspector** (Safari → Develop → your iPhone) works only for Debug builds, which is what Xcode's
  Run, `npm run ios:install` and `npm run ios:run` make. Use it to check that a session makes no network requests.
- What git never sees: `ios/App/Signing.local.xcconfig`, `ios/App/App/public/` (the copied web build),
  `ios/DerivedData/`, `xcuserdata/`, and backup files (`*.gymclean-backup.json`).

## On-device checklist: Apple Health (M11 task 4)

Report each line as pass / fail plus anything odd (types and yes/no only, never your values):

1. Settings → Health → Connect shows the iOS Health sheet with the sentence from step 7.
2. The sheet lists only Active Energy, Heart Rate Variability, Resting Heart Rate, Sleep, Weight and
   Workouts, all under "read". Nothing under "write".
3. After **Allow**, Settings → Health → Read now fills in last night's sleep, resting heart rate and
   HRV from WHOOP (the source name shows as WHOOP).
4. A weight you added in the Health app shows up in Fuel as a weigh-in marked "from Health".
5. Lock the phone right after tapping Read now (or wait for auto-lock): no error screen; unlock and
   open the app again, and the read works.
6. Turn off one type in the Health app (Apps → Gym Clean), Read now: that type just stays empty, no
   error.
7. Safari → Develop → your iPhone → Gym Clean → Network: no request goes out during Connect or Read
   now.

## On-device checklist: Health pre-fill and taps (M13d tasks 6 and 37, 1.16.3)

Report each line as pass / fail plus anything odd (yes/no only, never your height, birthday or sex):

1. Settings → Health → Connect (or the first-run Apple Health page) shows the new sentence from step 7
   and lists Height, Date of Birth and Biological Sex under "read", nothing under "write".
2. With those allowed and set in the Health app (your picture → Health Details), Set up Fuel opens
   with height, birth year and sex filled in, each marked "From Apple Health".
3. Turn Height off in the Health app (Apps → Gym Clean), open Set up Fuel again: height is at its usual
   starting value, no error. Same with Biological Sex set to "Not Set" or "Other": sex stays unchosen.
4. A main action (Set done, Apply, Save) gives one light tap. Nothing taps in the web app in Safari.
5. Safari → Develop → your iPhone → Gym Clean → Network: no request goes out while Set up Fuel opens.

## On-device checklist: coach microphone (M12 slice 2 task 10)

Only on your iPhone, once the mic button is wired into the Coach tab (slice 2 task 20). Play music
from another app in your AirPods while you do it.

1. Open the app and the Coach tab: **no** permission prompt appears.
2. Hold the mic button: iOS asks for the **microphone** with "Lets you talk to the coach. Audio stays
   on this phone." Only this one prompt appears (no "Speech Recognition" prompt). Tap Allow.
3. Hold again and talk: the text appears while you speak; release and the finished text is there.
4. Your music keeps playing while you hold, at normal quality, and comes back to full volume after.
5. Turn on Airplane Mode and repeat step 3: it still works (nothing leaves the phone).
6. Hold, then swipe to the Home Screen: listening stops and nothing is sent.
7. If the mic says the speech model isn't installed, tell me; the app can ask iOS to download it.
8. Settings → Privacy & Security → Microphone shows Gym Clean; Speech Recognition does not.

## Checkpoint J (M12 slice 2, your iPhone)

Over a few days, with Apple Intelligence on. Report each line as pass / fail plus anything odd. Never
paste your own numbers or chat text into the report; the eval numbers and token counts are fine.

**Install**
1. `npm run ios:sync`, Run ▶ from Xcode onto the iPhone. Settings → About shows version 1.14.0.

**Apple Intelligence**
2. iPhone Settings → Apple Intelligence & Siri is on (and finished downloading).
3. Gym Clean → Settings → Coach says **On-device AI** with a tick. If it shows a reason instead
   (off, still downloading, not this iPhone), write down which.

**Mic** (AirPods in, music playing from another app)
4. Hold the mic button the first time: **one** prompt, for the Microphone. Allow.
5. Speech line: no "Speech Recognition" prompt appears, now or later. If one does, tell me.
6. While you hold, your music keeps playing at normal quality (if it turns thin and quiet, like a
   phone call, the AirPods mic was used instead of the iPhone mic: tell me). Music comes back to
   full after you let go.
7. The words appear while you talk; letting go sends them.

**Three questions** (type or mic; a small "On-device AI" badge should be on each reply)
8. "What's on today?" → a plain answer, no card.
9. "What does the face pull work?" (or any exercise in your plan) → a short answer about it.
10. "My knee's sore, can we take it easy on legs today?" → a card with **Apply**. Nothing changes
    until you tap Apply; Undo puts it back.

**Coach eval** (Settings → Developer log → Coach eval → Run, once, on Wi-Fi and charging, with the
phone plugged into the Mac and the app started from Xcode ▶ so the Xcode console is open)
11. Copy the four numbers: **Actions** (target 85% or more), **Safe** (must be 100%), **Facts**,
    **Median time**. Also check in the chat that no change ever applied without your tap.
12. Copy the small token line ("Instructions … · tools … · prompt … of … tokens"). The plan was
    about 300 instructions, about 1,580 tools, context at most 1,070. No token line = tell me
    which iOS version you're on.
13. Export report and send me the file (ids and scores only). The app shows these failures only
    as "error", so also type `GymBrain` into the Xcode console's filter box. Each failed answer
    leaves one line like `respond failed: unsupportedGuide after 2140 ms` (just the error name and
    the time, never what you said). Copy all of those lines to me. `unsupportedGuide` or
    `decodingFailure` means a tool's rules were too strict for the model.

**Reminders** (Settings → Reminders)
14. Turn one on: iOS asks for notifications **once**. Turning a second one on doesn't ask again.
15. Session reminder on a training day, time set a few minutes ahead: it arrives on the phone, and
    on the Watch when the phone is locked. The text has no weights, food or body numbers.
16. Turn it off before it fires: nothing arrives.
17. Close and reopen the app: no old reminder fires.
18. Airplane Mode on, repeat 15: no difference.

**Weekly check-in**
19. After a session this week, open the Coach tab: the **Weekly check-in** card shows once. Answer
    it; it doesn't come back this week, and the week recap gets one line from it.

**Slow answers**
20. If a reply ever falls back with "Apple Intelligence didn't answer, so quick replies did", ask
    again straight away. The second one should answer normally. Two fallbacks in a row right
    after a slow one = tell me (that's the case we're watching for). If the phone is on Xcode at
    the time, filter the console for `GymBrain`: any `respond failed: concurrentRequests` or
    `rateLimited` line = tell me (copy the line).

**Retest on 1.15.0** (Settings → About shows 1.15.0)
21. Ask "Adjust plan to be push for today" (type or mic). Expect a card with **Apply** that puts
    your Push day on today. Nothing changes until you tap Apply; Undo puts it back. A plain text
    reply that promises a change, or a quick-replies fallback, = fail (tell me which).
22. Run the Coach eval again (as in 11–12) and copy the token line. Add up instructions + tools +
    prompt and compare with **4,096** (the last number on the line). The app now keeps 350 tokens
    for the reply (was 600), so the sum should be at most about 3,750. Tell me the sum; anything
    above 3,746 = tell me even if the eval passed.

## Checkpoint N (M12 slice 3, Claude coach, your iPhone)

Over a few days, with your own Anthropic key. Report each line as pass / fail plus anything odd.
**Never** paste the key, your questions or Claude's replies into the report, a chat, a note or a
file; the eval numbers, token counts and costs are fine. Her phone can add her own key later; it is
not part of Checkpoint N.

**The key (do this on the iPhone, not on the Mac)**
1. On the iPhone, sign in to the Anthropic Console (platform.claude.com) in Safari. Make a
   workspace for Gym Clean (or use one you already have) and create an API key **scoped to that one
   workspace**. A key scoped to the whole organization fails in the app (the app sends no
   workspace id).
2. In the Console, **set a monthly spend limit** you are happy with (the workspace's limit, or your
   organization's under Limits). The app's own daily limit (30 questions by default) is a second
   guard, not a replacement.
3. Copy the key on the iPhone. The Console shows it only once. Don't type it on the Mac, don't send
   it in a chat or email, and don't keep it in Notes (Notes syncs to the Mac). If you lose it,
   delete it in the Console and make a new one.

**Install**
4. `npm run ios:install` with the iPhone plugged in. Settings → About shows **1.18.0**; Settings →
   Self-check is all ✓ and the Claude coach row says "Off. Turn it on in Settings > Coach > Claude
   coach if you want."

**Turn on, no key yet**
5. Settings → Coach → Claude coach says **Off. Nothing is sent.** and lists what is sent and what is
   never sent. Tap **Turn on** → the explainer → **I understand**. The screen says **On, but no key
   yet.**
6. Ask a question in Coach. It is answered on the phone with the note "Claude is on but has no key
   yet, …" **once**. A second question gets no note. No reply has a Claude badge.

**Add the key**
7. Paste the key into **Your Anthropic key** → **Save key**. The box empties and says **Key saved**.
8. **Test key** → **Your key works.** (Anything else: write down the exact line.)
9. Self-check: the Claude coach row says **On, key saved**.

**Five questions** (type or mic; each reply should carry a small Claude badge)
10. Ask five things in your own words, e.g. what's on today, how a lift should feel, what to do
    when you're short on time, a swap for an exercise, how the week went. Note for each: did it
    sound like a person? (yes / mostly / no) and any wrong fact.
11. Settings → Coach → Claude coach → **Your use** shows 5 questions with an "about US$…" estimate.

**One change from your own words**
12. "My knee's sore, can we take it easy on legs today?" (or anything that asks for a plan change)
    → a card with **Apply**. Nothing changes until you tap Apply; **Undo** puts it back. A plain
    reply that promises a change without a card = fail (tell me).

**Offline**
13. Airplane Mode on (Wi-Fi off too), ask a question → answered on the phone with "No internet for
    Claude, so … answered." No error, no spinner that never stops. Airplane Mode off; the next
    question has the Claude badge again.

**Remove and re-add**
14. Claude coach → **Remove key** → **Tap again to remove**. The screen says **On, but no key
    yet.** Ask a question: answered on the phone, no Claude badge.
15. Paste the key again (from the Console page on the iPhone, or make a new one) → **Save key** →
    **Test key** → **Your key works.**

**Owner eval, once** (Wi-Fi, charging, phone plugged into the Mac, app started from Xcode ▶ so
the Xcode console is open)
16. Settings → Developer log → **Coach eval** → pick **Claude Sonnet** → Run. A **Run on Claude?**
    screen shows the cost estimate first and nothing is sent yet. Write the estimate down, then
    **Run on Claude**.
17. Copy: **Actions** (target 85% or more), **Safe** (must be 100%), changes applied without your
    tap (must be 0), **Median time**, the token line and the cost. Next day, compare the cost
    with the Console's usage page.

**Nothing private in the Xcode console** (same run as 16, Xcode console open)
18. Type `sk-ant` into the console's filter box: **no** lines. Then type a word from one of your
    questions and a word from one of Claude's replies: **no** lines. Then type `GymClaude`: at
    most short status / time lines, never text. Any hit = stop and tell me (don't paste the line;
    say which filter matched).

**Tell me**
19. Talks like a person? (yes / mostly / no). Wrong actions (what it tried to do). The cost per
    day: fine / too high / didn't look. Anything sent that you didn't expect.

## On-device checklist (task 3)

Report each line as pass / fail plus anything odd:

1. `npm run ios:sync` and Run ▶ from Xcode install the app on your iPhone; it shows up as "Gym Clean".
2. It opens to **Today** with the dark background (no white flash) and the status bar text is light.
3. Close it, turn on **Airplane Mode**, open it again: Today still loads.
4. It stays in portrait when you turn the phone.
5. Open the camera page once: iOS asks for the camera with the sentence above (camera rep counting
   itself is checked in task 4).
6. `git status` on the Mac does not list `Signing.local.xcconfig` or anything with your team id.

## For developers (simulator)

```
npm run ios:sync
xcodebuild -project ios/App/App.xcodeproj -scheme App -destination 'generic/platform=iOS Simulator' \
  -configuration Debug CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=NO build
```

**Use `-destination`, not `-sdk iphonesimulator`** (since M14): `-sdk` forces the iPhone SDK onto
every target, so the embedded watch app fails ("AppIcon did not have any applicable content", link
errors). With `-destination` Xcode builds the watch app for the watch simulator and embeds it in
`App.app/Watch/`.

Watch simulator (M14): pair a watch simulator with an iPhone simulator once
(`xcrun simctl pair <watch id> <iPhone id>`), boot both, install the iPhone app, then the watch app
from inside it, and launch it:

```
xcrun simctl install <iPhone id> <…>/Debug-iphonesimulator/App.app
xcrun simctl install <watch id> "<…>/Debug-iphonesimulator/App.app/Watch/GymWatch Watch App.app"
xcrun simctl launch <watch id> <your id>.watchkitapp -GymWatchPreviewDayName "Push A"
xcrun simctl io <watch id> screenshot watch.png
```

The simulator doesn't copy the watch app over from the iPhone simulator by itself, hence the second
install. `-GymWatchPreviewDayName` (Debug builds only) fills in the day's name for screenshots until
the phone link sends it (task 15).

Watch screens without a phone (M14 task 16, Debug builds only; made-up sessions, nothing sent):
`-GymWatchPreviewScreen <name>` with `idle`, `exercise`, `exercise-warmup`, `exercise-side`,
`exercise-paused`, `rest`, `rest-paused`, `controls`, `summary`, `not-connected`, `waiting` or
`explain`; add `-GymWatchPreviewPage controls` (the Controls page), `confirm` (the Skip confirm) or
`end` (the main page scrolled to its end). The steps go through the real `WatchRemote` and
`WorkoutController`. `-GymWatchPreviewRealHealth YES` uses real HealthKit instead of the stand-in,
to see the explain screen → Health sheet order (`explain`) in the watch simulator. The screenshots
are `docs/screenshots/m14-watch-*-41mm.png` / `-46mm.png` (Series 9 41 mm, Series 11 46 mm).

On the watchOS 27.2 simulator the Health sheet lists write: Active Energy, Workouts, Heart Rate;
read: Heart Rate, Active Energy, then asks how much past data to share (past 30 days or all, plus
future data). With everything turned off the session still gets created, then fails to start
collecting; the watch then stays a remote without heart rate.

Phone ↔ watch round trip (M14 task 27, steps and results in `docs/m14-roundtrip.md`): build with
`-destination id=<iPhone simulator id>`, install both apps as above, launch the iPhone app, then the
watch app with `-GymWatchDebugLinkControl YES`. Debug builds log one line per message on both sides
(category `GymWatchTrace`: type, id, rev, phase; heart rate only as a sample count):

```
xcrun simctl spawn <sim id> log stream --level debug --style compact --predicate 'category == "GymWatchTrace"'
xcrun simctl spawn <watch id> notifyutil -p <your id>.watchkitapp.debug.linkOff   # watch: link not reachable
xcrun simctl spawn <watch id> notifyutil -p <your id>.watchkitapp.debug.linkOn    # back: queued taps replay
```

The Simulator never delivers `transferUserInfo`, and backgrounding or stopping the phone app does not
make the watch unreachable (`simctl unpair` shuts the watch simulator down), hence the Debug-only
link switch. Without the launch argument the watch registers nothing.

This builds ad-hoc signed (`CODE_SIGN_IDENTITY=-`), which needs no Apple ID or team. Don't use
`CODE_SIGNING_ALLOWED=NO`: a fully unsigned simulator build skips the launch storyboard image, so
the app opens on about half a second of black instead of the launch mark on #0d0f12. iPhone
builds are always signed and are not affected.

Health plugin unit tests (unit mapping and sleep-stage summing; pure Swift, no Health data needed):

```
cd ios/App/App/Plugins/GymHealth/GymHealthCore
xcodebuild -scheme GymHealthCore -destination 'platform=iOS Simulator,name=iPhone 17' test
# or on the Mac itself: swift test
```

Speech plugin unit tests (session rules with a fake recognizer; no microphone needed):

```
cd ios/App/App/Plugins/GymSpeech/GymSpeechCore
xcodebuild -scheme GymSpeechCore -destination 'platform=iOS Simulator,name=iPhone 17' test
# or on the Mac itself: swift test
```

Brain plugin unit tests (availability and error mapping, the generated tools, parallel tool-call
recording, read-only results, timeout and prewarm, all with a fake session; no model needed). The
iOS 27 error family is only tested on an iOS 27 simulator (on a macOS 26 Mac `swift test` skips it):

```
cd ios/App/App/Plugins/GymBrain/GymBrainCore
xcodebuild -scheme GymBrainCore -destination 'platform=iOS Simulator,name=iPhone 17' test
```

Head-motion plugin unit tests (M14: sample → frame mapping, clock mapping, batching to JavaScript,
permission / availability / error mapping, stream states incl. disconnect and denied; made-up
samples, no AirPods needed):

```
cd ios/App/App/Plugins/GymHeadMotion/GymHeadMotionCore
xcodebuild -scheme GymHeadMotionCore -destination 'platform=iOS Simulator,name=iPhone 17' test
# or on the Mac itself: swift test
```

Apple Watch link unit tests (M14): the watch app's logic (snapshot decoding, offline one-step
lookahead, the stored tap queue, haptic cues, heart-rate batches, link state, and when the
workout session starts / pauses / ends with finish or discard and Health access asked once, with a
fake session) and the iPhone
plugin's (status, envelopes, lifecycle). Both read the shared wire fixture
`fixtures/watch/wire-v1.json`, which `src/native/watch.test.ts` also reads, so a change to the
format must change all three:

```
cd "ios/App/GymWatch Watch App/GymWatchCore" && swift test
cd ios/App/App/Plugins/GymWatch/GymWatchBridgeCore && swift test
```

The iPhone + embedded watch app build for the simulator with
`xcodebuild -project ios/App/App.xcodeproj -scheme App -destination 'generic/platform=iOS Simulator' build`
(`-sdk iphonesimulator` no longer works with the watch target).

The simulator has no AirPods to pair, so head-motion frames are only ever seen on the iPhone; on
the simulator the app takes the "no AirPods / unsupported" path.
The synthetic head-motion clips are regenerated with `node fixtures/headmotion/gen-synthetic.mjs`
(format: `fixtures/headmotion/README.md`).

The brain's tools are generated: after `src/core/trainer/tools.contract.json` changes, run
`node scripts/gen-trainer-tools.mjs` (`npm run check` fails while the Swift file is stale).

Any iPhone simulator works for `-destination`; `xcrun simctl list devices available` lists them
(use `id=<UDID>` if the name is custom).

What the simulator can and can't show (checked 2026-11-17, iOS 27.2 simulator on this Mac):
- Apple brain: `availability()` says available, but every `respond` fails inside Apple's framework
  ("Simulator is not supported"), so each question falls back to quick replies with "Apple
  Intelligence didn't answer, so quick replies did." Settings → Coach still shows On-device AI.
  Real answers, token counts and latency only on the iPhone.
- Mic: shows "This iPhone can't do speech to text on the phone. Type instead." (no on-device
  transcriber in the simulator).
- Reminders: the notification prompt appears once, on the first switch.

Notes:
- Local plugins: `ios/App/App/AppViewController.swift` (a `CAPBridgeViewController` subclass) registers
  them in `capacitorDidLoad()` with `bridge?.registerPluginInstance(...)`. `GymHealthPlugin` (jsName
  `GymHealth`) lives in `ios/App/App/Plugins/GymHealth/`; its pure part is the local Swift package
  `GymHealthCore` next to it, linked to the App target. `GymSpeechPlugin` (jsName `GymSpeech`,
  M12 slice 2) follows the same pattern in `ios/App/App/Plugins/GymSpeech/` with `GymSpeechCore`.
  `GymBrainPlugin` (jsName `GymBrain`, M12 slice 2) likewise in `ios/App/App/Plugins/GymBrain/` with
  `GymBrainCore` (which also holds the generated `TrainerTools.generated.swift`).
- GymHealth also reads body fat percentage and lean body mass (M12 slice 1b), each only after its
  own switch is turned on; the Health sheet lists them only then.
- (M13d task 6) `requestRead({ types, profile: true })` adds height, date of birth and biological sex
  to the same Health sheet, and `readProfile()` returns `{ heightCm?, birthYear?, sex? }` to pre-fill
  Set up Fuel: the newest height sample in cm (0.1), the birth **year** only (month and day are dropped
  in Swift, `GymHealthMapping.birthYear`), `female` / `male` only (other and not set are left out).
  Each field is missing when Health has nothing or the type isn't allowed (HealthKit hides which). A
  locked phone rejects with `LOCKED`; `src/native/health.ts` turns every failure into `null`. Mapping
  and tests: `GymHealthCore/Sources/GymHealthCore/GymHealthProfile.swift`,
  `Tests/GymHealthCoreTests/GymHealthProfileTests.swift`. E2E fake: `src/native/fakeHealthProfile.ts`.
- (M13d task 37) Haptics use the npm plugin `@capacitor/haptics` (no local Swift code, no permission):
  `src/native/haptics.ts` `tapLight()` / `tapMedium()` import it lazily on the first tap in the iPhone
  app and do nothing on the web.
- Deployment target is **iOS 26.0** (M9-q3), iPhone only, portrait only.
- Swift Package Manager (Capacitor 8 default), no CocoaPods. `cap sync` rewrites
  `ios/App/CapApp-SPM/Package.swift`; `capacitor.config.ts` sets its tools version to 6.2 because
  `.iOS(.v26)` needs it.
- App icon and launch screen: Capacitor's placeholder art (white splash, Capacitor logo) is replaced
  with the app's own logo on `#0d0f12` (1024 px, opaque, same glyph as `scripts/icons.mjs`) and a
  plain `#0d0f12` splash, so launch never flashes white.
- Signing: the App target's Debug and Release configurations use `ios/App/Signing.xcconfig` as their
  base; it sets the placeholder bundle id `com.example.gymclean` and then
  `#include? "Signing.local.xcconfig"`, so the local file wins when it exists.

## Slice 2 API notes (M12 slice 2 task 1, checked 2026-11-17)

Checked against Apple's documentation and the Swift interface files of the installed SDK (Xcode 27.2,
iOS 27.2 SDK; the app's deployment target stays iOS 26.0). "iOS 26.0" below means "available from".
Everything here runs on the phone. Sources are listed at the end.

### 1. Apple's on-device model (FoundationModels, iOS 26.0)

Availability (`import FoundationModels`):

```swift
SystemLanguageModel.default                       // static var `default`: SystemLanguageModel
model.availability                                // SystemLanguageModel.Availability
//   case available
//   case unavailable(SystemLanguageModel.Availability.UnavailableReason)
//        .deviceNotEligible | .appleIntelligenceNotEnabled | .modelNotReady
model.isAvailable                                 // Bool
model.supportsLocale(_ locale: Locale = .current) // Bool
model.contextSize                                 // Int: 4096 on iOS 26.x; the real value on iOS 27
model.tokenCount(for:) async throws -> Int        // iOS 26.4+: prompt, Instructions, [any Tool], schema, transcript entries
```

`UnavailableReason` is not frozen, so the switch needs `@unknown default`.

| Apple | `BrainUnavailableReason` |
|---|---|
| `.unavailable(.deviceNotEligible)` ("The device does not support Apple Intelligence.") | `deviceNotEligible` |
| `.unavailable(.appleIntelligenceNotEnabled)` ("Apple Intelligence is not enabled on the system.") | `appleIntelligenceNotEnabled` |
| `.unavailable(.modelNotReady)` ("The models aren't available on the user's device."; still downloading) | `modelNotReady` |
| `@unknown default`, or `supportsLocale(Locale(identifier: "en"))` is false | `unsupported` |
| not the iPhone app (PWA) | `notNative` (TypeScript side) |

Session and replies:

```swift
LanguageModelSession(model: SystemLanguageModel = .default, tools: [any Tool] = [], instructions: String? = nil)
session.respond(to: String, options: GenerationOptions = GenerationOptions()) async throws
    -> LanguageModelSession.Response<String>      // .content: String, .transcriptEntries: ArraySlice<Transcript.Entry>
session.streamResponse(to: String, options:)      // -> LanguageModelSession.ResponseStream<String>
session.isResponding                              // Bool; one request at a time per session
session.prewarm(promptPrefix: Prompt? = nil)
GenerationOptions(temperature: Double?, maximumResponseTokens: Int?)   // + samplingMode
Transcript.Entry: .instructions, .prompt, .toolCalls, .toolOutput, .response
Transcript.ToolCall: id, toolName, arguments (GeneratedContent)
```

Tools and guided generation:

```swift
protocol Tool<Arguments, Output>: Sendable {
    associatedtype Output: PromptRepresentable                 // String works
    associatedtype Arguments: ConvertibleFromGeneratedContent  // an @Generable struct
    var name: String { get }
    var description: String { get }
    var parameters: GenerationSchema { get }                   // default from Arguments
    var includesSchemaInInstructions: Bool { get }             // has a default
    @concurrent func call(arguments: Arguments) async throws -> Output
}
@Generable(description: String? = nil)            // on a struct or enum
@Guide(description: String)                       // on a property
@Guide(description: String? = nil, _ guides: GenerationGuide<T>...)   // e.g. .range(1...6), .anyOf([...])
```

- The model decides whether to call a tool; it may call one several times, and calls can run **in
  parallel**, so the tool-call recorder must be thread-safe (a lock or an actor) and the app must
  expect more than one recorded call.
- A tool that throws makes `respond` throw `LanguageModelSession.ToolCallError` (`tool`,
  `underlyingError`). Our tools never throw; they return a short string.
- `GenerationOptions(toolCallingMode: .allowed | .required | .disallowed)` is **iOS 27 only**.

Context window: **4,096 tokens per session**, counting instructions, every prompt, every reply, tool
schemas, tool inputs and tool outputs. Apple: one token is about three or four characters of English.

Errors thrown by `respond`:

| iOS 26 (`LanguageModelSession.GenerationError`, deprecated in iOS 27) | iOS 27 replacement | `BrainErrorCode` |
|---|---|---|
| `.guardrailViolation`, `.refusal` | `LanguageModelError.guardrailViolation`, `.refusal` | `guardrail` |
| `.exceededContextWindowSize` | `LanguageModelError.contextSizeExceeded` (has `contextSize`, `tokenCount`) | `contextTooLong` |
| `.unsupportedLanguageOrLocale` | `LanguageModelError.unsupportedLanguageOrLocale` | `unsupportedLanguage` |
| (none; our own 15 s timer) | `LanguageModelError.timeout` | `timeout` |
| `.assetsUnavailable`, `.unsupportedGuide`, `.decodingFailure`, `.rateLimited`, `.concurrentRequests` | `SystemLanguageModel.Error.assetsUnavailable`, `LanguageModelError.unsupportedGenerationGuide` / `.rateLimited` / `.unsupportedCapability` / `.unsupportedTranscriptContent`, `LanguageModelSession.Error.concurrentRequests`, `GeneratedContent.ParsingError` | `other` |
| `LanguageModelSession.ToolCallError` | same | `other` |

The code above is all the app sees. For diagnosis, `GymBrainService` also writes one `os.Logger`
line per failed `respond` (subsystem = the app bundle id, category `GymBrain`, level error):
`respond failed: <kind> after <ms> ms`, where `<kind>` is a fixed `BrainErrorKind` name
(`guardrailViolation`, `refusal`, `contextSizeExceeded`, `unsupportedLanguageOrLocale`,
`assetsUnavailable`, `unsupportedGuide`, `decodingFailure`, `rateLimited`, `concurrentRequests`,
`unsupportedCapability`, `unsupportedTranscriptContent`, `transcriptMutationWhileResponding`,
`timeout` (our 15 s timer), `modelTimeout` (Apple's, iOS 27), `toolCallError`, `cancelled`,
`unknown…`). Both error families use the same name for the same failure. Only the kind is
`privacy: .public`; the prompt, reply, tool text and Apple's error description are never logged.
Filter Xcode's console or Console.app for `GymBrain`.

Prewarm: Apple says to call `prewarm` only with a strong signal that a request comes within a few
seconds and at least 1 second before `respond`. Recommendation: prewarm when the text box gets focus
or the mic button goes down, not on every Coach-tab open.

**What differs from the plan's assumptions:**

1. **Two error families.** The app targets iOS 26.0 but the SDK is iOS 27: `GymBrainCore` has to map
   both `LanguageModelSession.GenerationError` and (inside `if #available(iOS 27, *)`)
   `LanguageModelError`. `LanguageModelError` is non-exhaustive: unknown cases map to `other`.
2. **The budget is tight.** 4,096 tokens hold the instructions, the context (the provisional 6,000
   characters are about 1,500 to 2,000 tokens), the last 8 turns, **the schemas of all 14 tools**, the
   read-tool outputs and the reply. One session per `respond` call (no reuse), short `@Guide` texts,
   and a measured budget: on iOS 26.4+ the dev eval screen should log `tokenCount(for:)` of the
   instructions and the tools. If the tools cost too much, the four read-only results can go into the
   context text instead of being tools (same TypeScript contract; main's call).
3. **A cloud model exists in the iOS 27 SDK** (`PrivateCloudComputeLanguageModel`). Never use it:
   `GymBrain` always passes `SystemLanguageModel.default`. Reviewer: grep for `PrivateCloudCompute`.
4. **JS round trip for read tools:** possible (`call(arguments:)` is async, so it could wait for the
   web view), but it adds latency and a second failure path, and tools may run in parallel. Keep the
   plan: results computed before `respond` and passed in.
5. Supported devices: Apple Intelligence phones only (iPhone 15 Pro and later). The simulator reports
   whatever the Mac supports; the real check is on the iPhone.

**GymBrain plugin (tasks 6-7), as built.** jsName `GymBrain`; TypeScript in `src/native/gymBrain.ts`.

| Method | Shape |
|---|---|
| `availability()` | `{ available: true }` or `{ available: false, reason }` (`deviceNotEligible`, `appleIntelligenceNotEnabled`, `modelNotReady`, `unsupported`). Never prompts. |
| `respond(GymBrainRequest)` | `{ text, toolCalls: [{ name, args }], latencyMs }`; rejects with code `guardrail`, `contextTooLong`, `unsupportedLanguage`, `timeout` (15 s) or `other` (`invalidRequest` without instructions or a user message), data `{ code, latencyMs }`. |
| `prewarm({ instructions })` | Builds the session the next `respond` with the same instructions uses (once, within 120 s). Only when available. |
| `measure(GymBrainRequest)` | iOS 26.4+: `{ instructions, tools, prompt, contextSize }` tokens; `{}` before 26.4 or when unavailable. |

- One `LanguageModelSession(model: SystemLanguageModel.default, tools: 14 tools, instructions:)` per
  `respond`; the prompt is `context + "\n\nUser: " + the last user message`. Reply capped at 350 tokens (600 before 1.15.0).
- Generated tools: string enums use `.anyOf`, integers `.range` / `.minimum` / `.maximum`, arrays
  `.minimumCount` / `.maximumCount` / `.element(...)`. Patterned strings (dates, exercise ids) get
  their description only, no regex guide (TypeScript validates every argument; an unsatisfiable
  guide would fail the whole reply). `uniqueItems` is checked in TypeScript too.
- Propose tools record `{ name, args }` (thread-safe; absent optional arguments are left out) and
  return "Proposed; the app will ask the user to confirm." Read-only tools return `toolResults[name]`
  (`exerciseInfo`: `exerciseInfo:<id>`, then `exerciseInfo`, then "Not in your plan this week.";
  others without a result: "No data right now.") and are not in `toolCalls`.
- Token budget check (Checkpoint J): the dev eval calls `measure` once and logs the counts; at
  3 chars/token the planned split was instructions ~300, tools ~1,580, context ≤ 1,070 tokens.

### 2. Speech to text: SpeechAnalyzer + SpeechTranscriber (Speech framework, iOS 26.0)

**Choice: `SpeechAnalyzer` with `SpeechTranscriber`. `SFSpeechRecognizer` is not used, and there is
no fallback: where `SpeechTranscriber.isAvailable` is false the mic is unavailable.**

Why: Apple's "Asking Permission to Use Speech Recognition" says "SpeechAnalyzer transcriber modules
don't send audio data of the user's voice to Apple's servers." `SFSpeechRecognizer` sends audio to
Apple by default; `requiresOnDeviceRecognition = true` stops that only when
`supportsOnDeviceRecognition` is also true ("The request only honors this setting if ..."), so it is
a setting to get right, not a guarantee of the API. If a phone has no on-device English model, the
mic is unavailable there and typing still works. (`DictationTranscriber`, the SpeechAnalyzer module
for older devices, falls under the same Apple sentence and could be added later as a fallback.)

```swift
SpeechTranscriber.isAvailable                                   // static Bool: this device can run it
SpeechTranscriber.supportedLocale(equivalentTo: Locale) async   // -> Locale? (use this, not Locale(identifier:), to match)
SpeechTranscriber(locale:, transcriptionOptions: [], reportingOptions: [.volatileResults], attributeOptions: [])
transcriber.results          // AsyncSequence of Result: .text (AttributedString), .isFinal (false = live partial)
AssetInventory.status(forModules:) async                        // .unsupported | .supported | .downloading | .installed
AssetInventory.assetInstallationRequest(supporting:) async throws   // -> AssetInstallationRequest?; .downloadAndInstall()
SpeechAnalyzer(modules: [any SpeechModule], options: SpeechAnalyzer.Options? = nil)
SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith:) async  // -> AVAudioFormat?
analyzer.start(inputSequence:) async throws                     // an AsyncSequence of AnalyzerInput(buffer: AVAudioPCMBuffer)
analyzer.finalizeAndFinishThroughEndOfInput() async throws      // release: finish the text
analyzer.cancelAndFinishNow() async                             // background / cancel
```

- Live partials: results with `isFinal == false` ("volatile") replace each other; final ones are
  appended. The text so far = all final text + the latest volatile text.
- Permissions: the **microphone** only (`AVAudioApplication.shared.recordPermission`,
  `AVAudioApplication.requestRecordPermission()`, Info.plist `NSMicrophoneUsageDescription`). Apple's
  speech-recognition consent ("This process only applies to speech recognition using
  SFSpeechRecognizer") is not requested. `NSSpeechRecognitionUsageDescription` is in Info.plist as
  planned, but nothing calls `SFSpeechRecognizer.requestAuthorization`, so iOS should show **one**
  prompt. Some third-party guides say the speech permission is still needed; this is a line on the
  phone checklist.
- The English model is a system asset. If it isn't installed, iOS downloads it from Apple (a model
  download; no audio or text is sent). The plugin never does this by itself: `availability()` says
  `modelNotInstalled` and the app calls `installModel()` when the user asks.

**GymSpeech plugin (task 10), as built.** jsName `GymSpeech`; TypeScript in `src/native/speech.ts`.

| Method / event | Shape |
|---|---|
| `availability()` | `{ available: true }` or `{ available: false, reason }` with reason `unsupported`, `modelNotInstalled`, `modelDownloading` or `permissionDenied`. Never prompts. |
| `start({ locale: 'en' })` | Asks for the microphone on the first call only, then listens. Rejects with code `PERMISSION_DENIED`, `UNAVAILABLE`, `BUSY` or `FAILED`. |
| `stop()` | Finishes the text; resolves `{ text }` and sends `final`. |
| `installModel()` | Starts the system download of the English model; resolves `{ installed }`. |
| event `partial` | `{ text }`: the whole text so far |
| event `level` | `{ rms }`: 0 to 1, about 10 per second |
| event `final` | `{ text }` (also after the 60 s cap, with `capped: true`) |
| event `error` | `{ code }`: `permissionDenied`, `unavailable`, `interrupted` (app went to the background or a call came in; nothing is sent), `failed` |

Audio goes from the microphone tap straight into the analyzer in memory. Nothing is written to a
file, kept after `stop`, or sent anywhere. The audio session is `.playAndRecord` with
`.mixWithOthers`, without the Bluetooth hands-free option, so music from another app keeps playing in
the AirPods at full quality and the **iPhone's own microphone** is used (to be confirmed on the phone).

### 3. Reminders: `@capacitor/local-notifications`

**Choice: the npm plugin, pinned to `@capacitor/local-notifications@8.3.1`** (npm `latest` on
2026-11-17; peer dependency `@capacitor/core >=8.0.0`; ships a `Package.swift` that depends on
`capacitor-swift-pm` `from: "8.0.0"`, so it resolves against the app's 8.6.2 through SPM, no
CocoaPods). It is a thin wrapper around `UNUserNotificationCenter`; a custom plugin would add nothing.
`npx cap sync ios` adds it to `ios/App/CapApp-SPM/Package.swift`.

```ts
LocalNotifications.checkPermissions(): Promise<{ display: 'prompt' | 'prompt-with-rationale' | 'granted' | 'denied' }>
LocalNotifications.requestPermissions(): Promise<{ display: ... }>      // the only call that prompts
LocalNotifications.schedule({ notifications: [{ id: number, title, body, schedule: { at: Date } }] })
LocalNotifications.getPending(): Promise<{ notifications: [...] }>
LocalNotifications.cancel({ notifications: [{ id }] })
```

- `id` is a number (32-bit integer), so `src/native/reminders.ts` maps the plan's stable string ids to
  numbers.
- No capability, entitlement or Info.plist key is needed for plain local notifications, and nothing
  uses the network. iOS keeps at most 64 pending local notifications per app (from Apple's older
  notification guide; not re-checked today); a 14-day plan is at most 30.

### Sources

- https://developer.apple.com/documentation/foundationmodels/systemlanguagemodel
- https://developer.apple.com/documentation/foundationmodels/systemlanguagemodel/availability-swift.enum/unavailablereason
- https://developer.apple.com/documentation/foundationmodels/generating-content-and-performing-tasks-with-foundation-models
- https://developer.apple.com/documentation/foundationmodels/expanding-generation-with-tool-calling
- https://developer.apple.com/documentation/foundationmodels/languagemodelsession/prewarm(promptprefix:)
- https://developer.apple.com/documentation/technotes/tn3193-managing-the-on-device-foundation-model-s-context-window
- https://developer.apple.com/documentation/speech/speechanalyzer
- https://developer.apple.com/documentation/speech/speechtranscriber
- https://developer.apple.com/documentation/speech/asking-permission-to-use-speech-recognition
- https://developer.apple.com/documentation/speech/sfspeechrecognitionrequest/requiresondevicerecognition
- https://capacitorjs.com/docs/apis/local-notifications
- https://www.npmjs.com/package/@capacitor/local-notifications (version and peer dependency via `npm view`)
- Exact signatures: `FoundationModels.framework` and `Speech.framework` `.swiftinterface` files in
  the iOS 27.2 SDK of Xcode 27.2 on this Mac.

## Slice 3 API notes (Claude coach)

M12 slice 3, checked 2026-12-01 against Anthropic's docs (platform.claude.com, pages listed under
"Sources" at the end). Lines marked **(ours)** are app-side choices, not Anthropic facts.

The `GymClaude` Swift plugin (`ios/App/App/Plugins/GymClaude/`) keeps the API key in the iPhone
Keychain and sends the request itself with `URLSession`; JS passes the request body in and gets the
status, the body and the request id back. **The key never goes back to JS**, and the plugin talks to
one fixed host only. There is no Swift SDK, so this is raw HTTP.

**Endpoint and headers** (`POST https://api.anthropic.com/v1/messages`, nothing else):

```
x-api-key: <key from Keychain>
anthropic-version: 2026-10-21
content-type: application/json
anthropic-beta: server-side-fallback-2026-07-01   # Sonnet 5.5 / Opus 5.5 only, with "fallbacks": "default"
```

The docs now show `Authorization: Bearer <key>` first and call `x-api-key` the "legacy" header;
both are accepted, send only one. We keep `x-api-key` (the plan's choice; a later switch is one line
in `ClaudeConstants.swift`). The fallback beta header must carry exactly `2026-07-01` for the
`"default"` form (`2026-06-01` accepts only the explicit list); any other `server-side-fallback-*`
value makes the API reject `fallbacks` with a 400.

**Which key to make (setup step for you).** In the Claude Console, create a key **scoped to one
workspace**. A key scoped to the whole organization must send `anthropic-workspace-id` on every
request, else 400 `invalid_request_error`; the app sends no workspace header **(ours: one fewer
thing to type)**. Keys can be given an expiry (3 hours to 30 days, a date, or never); an expired
key answers 401 `authentication_error` and has to be replaced in Settings.

**Body fields we send:** `model`; `max_tokens` (2048: four short sentences + one tool call + room for
adaptive thinking); `system` (array of text blocks, the stable instructions block carries
`cache_control: {"type":"ephemeral"}`); `messages` (first and last are `user`); `tools`
(`{name, description, input_schema}`); `tool_choice: {"type":"auto"}` only;
`output_config: {"effort":"low"}`; and `"fallbacks": "default"` on Sonnet/Opus (never on Haiku:
"Claude Haiku 5.5 has neither server-side fallback nor fallback credit").

**`strict: true` tools** may have optional properties: the docs' own strict example lists a property
(`unit`) that is not in `required`. Rules for a strict schema: `additionalProperties: false` on every
object; **not supported** (400): `minimum` / `maximum` / `multipleOf`, `minLength` / `maxLength`,
array constraints beyond `minItems` 0 or 1, recursive schemas, `oneOf` (use `anyOf`), `not`,
external `$ref`, regex backreferences / lookaround / `\b`. Strict tool schemas are cached by
Anthropic for up to 24 hours since last use, so no personal data in schema names, enums or patterns.
`validateArgs` in the app stays the guard either way.

**Never send** (400 on these models or wrong for us): `temperature`, `top_p`, `top_k` (400 on every
model with `anthropic-version: 2026-10-21`); a forced `tool_choice` (`any` or `tool`);
`thinking: {"type":"disabled"}`; an assistant prefill (a last message with role `assistant`).

**Response.** Check `stop_reason` before reading `content`. Values: `end_turn`, `max_tokens`,
`stop_sequence`, `tool_use`, `pause_turn`, `refusal` (then `stop_details.category`; `stop_details`
is null for every other reason). Content blocks: `text` (`.text`), `tool_use` (`.id`, `.name`,
`.input` as a JSON object; parse it, never string-match), `thinking` and `fallback` (both ignored for
the reply). `usage`: `input_tokens`, `output_tokens`, `cache_creation_input_tokens`,
`cache_read_input_tokens`, and `iterations` when a fallback ran (below). Every response carries a
`request-id` header (`req_…`); error bodies repeat it as `request_id`.

**Server-side fallback in the response** (Sonnet/Opus with `"fallbacks": "default"`):

- The top-level `model` is the model that produced the returned message (the requested one or the
  fallback).
- A `fallback` content block marks each switch:
  `{"type":"fallback","from":{"model":…},"to":{"model":…},"trigger":{"type":"refusal","category":…}}`;
  on a refusal before any output it is the first block. A later turn that sticky routing sends
  straight to the fallback model has **no** `fallback` block.
- `usage.iterations` lists every attempt: `{"type":"message"|"fallback_message","model":…,
  "input_tokens","output_tokens","cache_read_input_tokens","cache_creation_input_tokens"}`. The
  top-level `usage` counts describe **only** the attempt that produced the returned message; tokens
  of different models are never summed. Each attempt is billed at its own model's rates (a refusal
  before any output only in the billed categories `bio`, `frontier_llm`, `reasoning_extraction`).
- **For the cost estimate:** when `usage.iterations` is present, price each entry by its own `model`
  and add them; otherwise price the top-level `usage` by the top-level `model`. A final
  `stop_reason: "refusal"` means the whole chain declined.

**Errors.** Body: `{"type":"error","error":{"type":"…","message":"…","details":{"error_code":"…"}},
"request_id":"req_…"}` (`details` only on some errors). **The plugin never hands the API's error
body to JS (ours):** for a non-2xx status it returns
`{"type":"error","error":{"type":"<type>","details":{"error_code":"<code>"}}}` with the message
dropped (it can echo the request). For the 400 of a spend limit **you set**, which has no
`error_code`, the plugin writes `"error_code":"specified_spend_limit_reached"` **(ours)** after
checking the message prefix the docs give ("You have reached your specified …").

**Status → `BrainErrorCode`** (`auth`, `rateLimited`, `busy`, `offline` were added to the union in
task 3). The plugin's own mapping is used by `testKey`; `send` returns the status and the
sanitized body, and the TS adapter maps them the same way:

| Case | API `error.type` (`details.error_code`) | Code | Retry? |
|---|---|---|---|
| 401 (bad, revoked or expired key) | `authentication_error` | `auth` | no (fix the key) |
| 403 (key's role can't call this) | `permission_error` | `auth` | no |
| 429 rate limit / ramp limit | `rate_limit_error` (`ramp_limit_exceeded` for ramp) | `rateLimited` | yes, after the `retry-after` seconds when sent |
| 429 tier spend cap reached | `rate_limit_error` (`enforced_spend_limit_reached`), **no `retry-after`** | `rateLimited` | **no**: fails until the 1st of next month 00:00 UTC |
| 400 spend limit you set | `invalid_request_error` (ours: `specified_spend_limit_reached`) | `rateLimited` | no (raise it in the Console) |
| 402 | `billing_error` | `other` (ours: "check billing in the Console") | no |
| 500, 529 | `api_error`, `overloaded_error` | `busy` | yes, unless `x-should-retry: false` |
| 504 (or any status with `timeout_error`) | `timeout_error` | `timeout` | yes |
| 400, 404, 409, 413, unparseable body | `invalid_request_error`, `not_found_error`, `conflict_error`, `request_too_large` | `other` | no |
| `stop_reason: "refusal"` (HTTP 200) | — | `guardrail` | no |
| No network: `URLError` `.notConnectedToInternet`, `.networkConnectionLost`, `.cannotFindHost`, `.cannotConnectToHost`, `.dnsLookupFailed`, `.dataNotAllowed`, `.internationalRoamingOff` | — | `offline` | yes, when online |
| `URLError.timedOut` (our deadline) | — | `timeout` | yes |
| Any other `URLError` / transport failure | — | `other` | no |

**Test key = `GET https://api.anthropic.com/v1/models?limit=1`** with the same `x-api-key` and
`anthropic-version` headers and no body. 200 → key works. The Models API lists models and runs no
model, so it generates no tokens; the docs give no price for it **(we treat it as free; the Usage
page in the Console shows it if not)**. On this GET, a 400 can only be about the key itself (an
organization-scoped key without `anthropic-workspace-id`, an organization on hold, a Claude Code
workspace key whose creator left), so **`testKey` maps 400 to `auth` (ours)**; 401/403 → `auth`;
everything else as in the table.

**Timeout (ours).** The docs give no per-request limit for a non-streaming request (the SDKs default
to 10 minutes). We use a whole-request deadline from JS clamped to **5–30 s, default 15 s**
(`max_tokens` 2048 at `effort: "low"`); past it the request is cancelled and JS gets `timeout`.
Retries are the TS adapter's decision, never automatic in Swift.

**Network path (ours, platform behaviour).** The request is made by the app process with
`URLSession`, not by the WKWebView page, so the page's Content-Security-Policy (`connect-src`) does
not apply to it and stays unchanged; the web bundle never gets `api.anthropic.com`. `URLSession`
sends no `Origin` header, so the API's browser-only 401 ("CORS requests are not allowed for this
Organization") can't happen. We map `URLError` codes (above) instead of watching the network with
`NWPathMonitor`: the error is the truth for this one request, and the TS side already asks
`navigator.onLine` before sending. The session is ephemeral (no cookies, no URL cache, no
credential store), **redirects are refused**, and only `https://api.anthropic.com` with the paths
`/v1/messages` (POST) and `/v1/models` (GET) can be requested. Responses over **64 KB** are
dropped as `other` (ours; a 2048-token reply is far smaller).

**Models** (exact ids, no date suffix; USD per million tokens, input / output / cache read / cache
write 5 min; checked 2026-12-01):

| Id | Label | Price |
|---|---|---|
| `claude-haiku-5-5` | Fast and cheapest | 0.10 / 0.50 / 0.01 / 0.125 (prompts ≤ 100K tokens; above: 0.50 / 2.50) |
| `claude-sonnet-5-5` | Natural, mid cost (**default**, M12-s3-q3) | 2.00 / 10.00 / 0.10 / 2.50 |
| `claude-opus-5-5` | Best, most expensive | 4.00 / 20.00 / 0.20 / 5.00 |

Cache writes cost 1.25× input for the 5-minute TTL (2× for 1 hour).

**Caching.** The cached prefix must be at least **512 tokens** on all three models, or it silently does
not cache; at most 4 breakpoints. Render order is tools → system → messages, so keep `tools` and the
instructions block stable and first, put the **one breakpoint on the instructions block**, and put the
daily context (a separate system block after it) and the messages after the breakpoint. Read
`cache_read_input_tokens` to confirm it hits.

**What Anthropic keeps (for the About copy, task 16).** Anthropic's commercial retention policy:
API inputs and outputs are deleted on Anthropic's back end **within 30 days**; longer only for
services you control (e.g. the Files API, which we don't use), an agreement, to enforce the Usage
Policy (flagged content: up to 2 years) or by law. The API docs: "Retained data is never used for
model training without your express permission." Haiku 5.5, Sonnet 5.5 and Opus 5.5 are not
"Covered Models" (those are the Fable and Mythos models, which require 30-day retention). Prompt
caching keeps no prompts or outputs, only short-lived cache data in memory for the cache TTL.

**Keychain item for the key:**

```swift
kSecClass:                kSecClassGenericPassword
kSecAttrService:          "com.wongsaton.gymclean.claude"
kSecAttrAccount:          "anthropic-api-key"
kSecAttrAccessible:       kSecAttrAccessibleWhenUnlockedThisDeviceOnly   // not in backups, not on other devices
kSecAttrSynchronizable:   false                                           // never iCloud Keychain
```

Save (delete + add), delete and a `hasKey` check (attributes only; the saved time is the item's
modification date) are the only JS calls; none returns the key. Before saving, check the shape:
starts with `sk-ant-`, printable ASCII only (no whitespace or control characters), **20 to 300
characters (ours)**. The docs show keys only as `sk-ant-…` and state no length or further format,
so these bounds are our own sanity check, not an Anthropic guarantee. A wrong but well-shaped key
shows up as `auth` on Test key or the first call.

**Debug builds and logs.** Capacitor with `ios.loggingBehavior: 'debug'` logs every plugin call's
options to the Web Inspector console and the first 256 characters of every result to the Xcode
console in Debug builds. `src/native/claude.ts` turns Capacitor's JS logging off while it hands
`setKey` and `send` to native, and the plugin turns native logging off while it resolves `send`, so
neither the key nor the prompt / reply land in those logs. Release builds log nothing either way.

**Public repo.** Tests, fixtures, screenshots and docs only ever use fake keys such as
`sk-ant-test-0000000000000000`. Never paste a real key into a file, a log line, a test or an issue.

### Developer notes (GymClaude)

GymClaude plugin unit tests (key shape, Keychain item attributes, the fixed URLs and headers, the
key only in the header, the beta header only with the flag, status / `URLError` mapping, the
timeout clamp, error-body sanitizing, no request without a key; fake Keychain and fake transport,
no network, no real key):

```
cd ios/App/App/Plugins/GymClaude/GymClaudeCore
xcodebuild -scheme GymClaudeCore -destination 'platform=iOS Simulator,name=iPhone 17e' \
  -derivedDataPath ../../../../../DerivedData/gymclaude-core test
# or on the Mac itself: swift test
```

### Sources (checked 2026-12-01)

- https://platform.claude.com/docs/en/api/errors
- https://platform.claude.com/docs/en/api/rate-limits
- https://platform.claude.com/docs/en/api/models/list
- https://platform.claude.com/docs/en/manage-claude/api-keys
- https://platform.claude.com/docs/en/agents-and-tools/tool-use/strict-tool-use
- https://platform.claude.com/docs/en/build-with-claude/structured-outputs (JSON Schema limitations)
- https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback
- https://platform.claude.com/docs/en/manage-claude/api-and-data-retention
- https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data
- Capacitor 8.6.2 sources in `node_modules/@capacitor/ios` (`CapacitorBridge.toJs`, `CAPLog`,
  `native-bridge.js` call logging)
