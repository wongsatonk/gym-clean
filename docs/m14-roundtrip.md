# M14 task 27: simulator round trip (iPhone + Apple Watch)

Run on 2026-11-20 by ios-engineer, branch `m14-wrist-ears` at 28e256f plus the Debug-only trace and
link control described below. Xcode 27.2, iOS 27.2 + watchOS 27.2 simulators: "GymClean iPhone 17 Pro"
paired with "GymClean Watch Series 9 (45mm)". **Native build** (`npm run ios:sync`, version 1.17.0
build 515), built with `-destination id=<iPhone simulator id>` (not `-sdk iphonesimulator`), both apps
installed with `simctl install` as in `docs/ios-setup.md` → "For developers (simulator)". The phone was
driven by taps on the real WKWebView UI, the watch by taps on the real SwiftUI screens. Nothing
touched a real device.

Evidence: screenshots `docs/screenshots/m14-roundtrip-NN-<step>-{phone,watch}.png` (phone at half
size, 603 px wide) and the trace lines below.

## How it was observed

- **Trace (Debug builds only).** One `os_log` line per WatchConnectivity message in or out, category
  `GymWatchTrace`, on both sides (`GymWatchLink.swift` on the iPhone, `WatchLink.swift` +
  `HealthWorkoutBackend.swift` on the watch): kind, event type, event id, `basedOnRev`, snapshot
  rev / phase / set, ack ids, and for heart rate only the number of samples (never a value).
  Read with
  `xcrun simctl spawn <sim id> log stream --level debug --style compact --predicate 'category == "GymWatchTrace"'`.
  The same filter works in Console.app with a phone plugged in (Checkpoint L).
- **Link off / on (Debug builds only, and only when the watch app is launched with
  `-GymWatchDebugLinkControl YES`).** Two Darwin notifications make the watch's link report
  `notReachable` and drop messages from the phone, then go back to the real state:
  `xcrun simctl spawn <watch id> notifyutil -p <id>.watchkitapp.debug.linkOff` / `.debug.linkOn`.
  Everything else is the real path: `WatchRemote` routes taps to the persisted queue and a stored
  `transferUserInfo`, and coming back into reach replays them over `sendMessage`. A watch launched
  from its icon never registers the observers.
- Why a hook: the Simulator has no "out of range". Tried first: (1) phone app in the background →
  the watch stays reachable and the phone still receives (iOS wakes it); (2) phone app process
  stopped (`kill -STOP`) → the watch stays reachable, messages wait in the daemons and arrive on
  `kill -CONT`; (3) `simctl unpair` → shuts the watch simulator down (the watch app is killed).
  None of them gives "watch running, phone unreachable".

## Steps and results

Run A: Save to Apple Health **off** (default). Day: Push A.

| # | Step | Result | Screenshots |
|---|---|---|---|
| 1 | Launch phone app, then watch app | PASS. Watch activates reachable, sends `hello` (`healthAccess=notAsked`); phone sends idle snapshots; watch shows "Push A / Start on your iPhone" (day name from the phone) | `01-idle` |
| 2 | Today → Start workout on the phone | PASS. Phone sends `phase=exercise set 1/2` (warm-up); the watch's first session start shows the Health explain screen first (no prompt on the phone) | `02-start` |
| 3 | Watch: Continue → Health sheet → allow | PASS. Sheet: write Active Energy / Workouts / Heart Rate, read Heart Rate / Active Energy, then "how much past data" (picked past 30 days). `workout start`, `beginCollection ok=true`, `hello healthAccess=granted`; watch shows the set (Set 1 of 2, Warm-up, Set done) | `03-exercise` |
| 4 | **Set done on the watch** | PASS. `out sendMessage event SET_DONE` → phone `in event SET_DONE` (once) → snapshot `phase=rest` + `ack`. **Rest on both**: phone 0:42 of 0:45 with "Heart rate 57 bpm" and the Watch chip, watch 0:42 + Start now | `04-setdone-rest` |
| 5 | Link off (debug hook) | PASS. `link notReachable, queued taps 0`; watch rest shows "Not connected" (word + glyph) | `05-linkoff` |
| 6 | Two taps on the watch while off: Start now, Set done | PASS. Both go to the persisted queue and out as `transferUserInfo` (`START_SET`, `SET_DONE`, both `basedOnRev …941`). The watch steps through its one-step lookahead (exercise "Will sync", then rest 0:40). **The phone receives neither** (`transferUserInfo` does not deliver in the Simulator, as task 1 found): still Over rest, next warm-up 2 of 2 | `06-offline-tap1`, `07-offline-queued` |
| 7 | Link on | PASS. `link reachable, queued taps 2` → `hello`, then `START_SET` and `SET_DONE` again over **`sendMessage`**, in order. Phone: `in event START_SET` once → snapshot `exercise set 2/2` + ack; `in event SET_DONE` once → snapshot `rest set 1/4` + ack. Watch drops both after the acks. Phone shows Rest, "Last set: 4 reps" (warm-up 2), next Set 1 of 4; the rest clock started at the watch's tap time (phone 0:25, watch 0:26), i.e. the backdate/clamp worked | `08-replayed` |
| 8 | Watch Controls → Skip exercise (confirm) ×6 | PASS. Each `SKIP_EXERCISE` once + ack; after the last one the phone sends `phase=summary` | — |
| 9 | **End of session, Save off** | PASS. Watch: `workout end save=false → discardWorkout`, `discardWorkout called` (no `finishWorkout`). Summary on both (0 working sets, 11 min) | `09-summary-saveoff`, `10-summary-saveoff-scrolled` |
| 10 | Phone: Done | PASS. Idle snapshot; watch back to "Start on your iPhone" | — |

Run B: Save to Apple Health **on**. Day: Pull A (starts with the one-arm row).

| # | Step | Result | Screenshots |
|---|---|---|---|
| 11 | Settings → Apple Watch | PASS. "Your watch is connected." + "Health access is on…" (from the watch's `hello`) | `11-settings-watch` |
| 12 | Save to Apple Health → explain step → Turn on | PASS. Explain text + the "Either way…" line; **no permission call from the phone**; the next snapshot has `saveToHealth=1` | `12-save-explain` |
| 13 | Start workout → One-Arm Dumbbell Row | PASS. Watch: Right arm, Set 1 of 2, **Next arm**; no explain screen this time (asked once) | `13-oneside-first` |
| 14 | **Next arm on the watch** | PASS. `NEXT_SIDE` once + ack; phone shows "Right arm: 8 reps / Left arm", watch shows Left arm + Set done | `14-oneside-second` |
| 15 | Set done on the watch | PASS. One set logged with both sides ("Last set: R 8 · L 8"), heart rate 56 bpm on Rest | `15-oneside-done-rest` |
| 16 | Skip exercise ×5 → **End of session, Save on** | PASS. Watch: `workout end save=true → finishWorkout`, `finishWorkout done saved=true error=none` (a workout record was written to the watch simulator's Health store) | `16-summary-saveon` |
| 17 | Phone: Done | PASS for the link (idle snapshot, "Start on your iPhone"). **Bug (TypeScript, reported to main):** the watch shows "Pull A", the day just finished, while Today shows "Legs A" | `17-back-idle` |

Heart rate: the watch simulator's workout session produced about one sample every 5 s (55–60 bpm),
sent live (`out sendMessage hr samples=1`) only while reachable; none went out during the link-off
window.

### Trace excerpt (offline queue and replay; `<id>` = the bundle id)

```
13:48:32.464 watch: debug link OFF
13:48:32.464 watch: link notReachable, queued taps 0
13:48:42.846 watch: out transferUserInfo event START_SET id=B50C799D-… basedOnRev=1795199985941
13:48:49.820 watch: out transferUserInfo event SET_DONE  id=5DA5B4CB-… basedOnRev=1795199985941
13:49:05.367 watch: debug link ON
13:49:05.367 watch: link reachable, queued taps 2
13:49:05.367 watch: out sendMessage hello healthAccess=granted
13:49:05.367 watch: out sendMessage event START_SET id=B50C799D-…
13:49:05.368 watch: out sendMessage event SET_DONE  id=5DA5B4CB-…
13:49:06.118 phone: in event START_SET id=B50C799D-…
13:49:06.266 phone: out snapshot rev=…943 phase=exercise set 2/2
13:49:06.268 phone: out ack ids=["B50C799D-…"]
13:49:07.170 phone: in event SET_DONE id=5DA5B4CB-…
13:49:07.226 phone: out snapshot rev=…944 phase=rest set 1/4
13:49:07.227 phone: out ack ids=["5DA5B4CB-…"]
13:49:08.716 watch: in ack ids=[B50C799D-…]
13:49:09.701 watch: in ack ids=[5DA5B4CB-…]
```

End of session:

```
13:51:42.170 watch: in snapshot rev=…950 phase=summary
13:51:42.170 watch: workout end save=false → discardWorkout
13:51:42.209 watch: discardWorkout called
13:56:03.756 watch: in snapshot rev=…961 phase=summary
13:56:03.757 watch: workout end save=true → finishWorkout
13:56:03.821 watch: finishWorkout done saved=true error=none
```

## Other findings

- **The watch app was relaunched mid-session** (the watch simulator was shut down by the `unpair`
  attempt, re-paired and booted, the watch app reinstalled). On launch it read the newest
  application context and showed the rest at once, before the phone sent anything new. The
  reinstall reset Health access in the simulator, so the explain screen and the Health sheet came
  again and a new workout session started after them (as built in task 17: a relaunch starts a new
  session, no recovery of the old one).
- While the Health sheet is up the watch app is inactive and the link reports not reachable; it
  comes back reachable (with a `hello`) when the sheet closes. Taps can't happen meanwhile.
- Every event arrived exactly once on the phone (one `in event` line per id) and was acked once; the
  watch's queue emptied on each ack. Duplicate and stale handling is covered by
  `src/core/watch/protocol.test.ts`, `e2e/watch.spec.ts` and GymWatchCore's XCTests, not re-tested
  here.

## Not covered in the Simulator, and what covers it

| Path | Why not here | Covered by |
|---|---|---|
| Queued taps delivered by `transferUserInfo` while the phone is out of reach (and the phone's queued acks) | The Simulator never delivers `transferUserInfo` (task 1; confirmed in step 6) | GymWatchCore XCTests (queue persisted, re-sent live on reconnect, kept until acked), `e2e/watch.spec.ts` (offline queue replay with the fake bridge), **Checkpoint L** on his iPhone + Series 9 (walk out of range, tap, come back) |
| Real out-of-range link loss | No range in the Simulator; replaced by the Debug link control | Checkpoint L |
| Haptics (10 s left, rest end, Set done) | The watch simulator plays no haptics | GymWatchCore haptic-schedule XCTests; Checkpoint L |
| Heart rate from a wrist, wrist-down, Health app after Discard (samples kept, no workout) and after Save (workout listed) | Simulated heart rate only; the watch simulator has no Health app to browse | `finishWorkout` / `discardWorkout` log lines above; Checkpoint L |
| The Series 9 Health sheet and the denied path on a device | Simulator only | task 17 simulator run (denied → remote without heart rate); Checkpoint L |
| Phone locked or in the background | Not a supported setup (phone unlocked, screen on) | — |

## XCTests (same day)

`swift test` on the Mac, 0 failures each: `GymWatchCore` 103, `GymWatchBridgeCore` 16,
`GymHealthCore` 33, `GymHeadMotionCore` 25, `GymSpeechCore` 29. The trace and link control are
Debug-only code in the app targets (no logic), so they add no tests.
