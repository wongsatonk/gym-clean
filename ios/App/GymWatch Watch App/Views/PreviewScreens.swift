import Foundation
import GymWatchCore

/// Which page the session pager opens on. Always the main page in Release; Debug builds can ask
/// for the Controls page (`-GymWatchPreviewPage controls`) or the Skip confirm
/// (`-GymWatchPreviewPage confirm`) for the screenshots.
enum PreviewPage {
    static var controls: Bool {
        #if DEBUG
        return ["controls", "confirm"].contains(UserDefaults.standard.string(forKey: "GymWatchPreviewPage") ?? "")
        #else
        return false
        #endif
    }

    /// `-GymWatchPreviewPage end`: the main page scrolled to its end (the lines under the fold).
    static var scrollToEnd: Bool {
        #if DEBUG
        return UserDefaults.standard.string(forKey: "GymWatchPreviewPage") == "end"
        #else
        return false
        #endif
    }

    static var confirmSkip: Bool {
        #if DEBUG
        return UserDefaults.standard.string(forKey: "GymWatchPreviewPage") == "confirm"
        #else
        return false
        #endif
    }
}

#if DEBUG
/// Debug builds only: made-up sessions (no real person's data) that put the watch on one screen
/// without a phone, for `docs/screenshots/m14-watch-*.png`. Launch with
/// `-GymWatchPreviewScreen <name>`; the steps go through the real `WatchRemote` and
/// `WorkoutController`, so the screens are the ones a phone snapshot would show.
enum PreviewScreens {
    enum Step {
        case snapshot([String: Any])
        case link(LinkState)
        case tap(WatchEventType)
        case heartRate(Double)
    }

    static var requested: String? {
        UserDefaults.standard.string(forKey: "GymWatchPreviewScreen")
    }

    static let names = [
        "idle", "exercise", "exercise-warmup", "exercise-side", "exercise-paused", "rest", "rest-paused",
        "controls", "summary", "not-connected", "waiting", "explain",
    ]

    static func steps(_ name: String, now: Double) -> [Step] {
        switch name {
        case "idle":
            return [.snapshot(base("idle", now: now, session: false))]
        case "exercise", "explain":
            return [.link(.reachable), .snapshot(exercise(now: now)), .heartRate(128)]
        case "exercise-warmup":
            var s = base("exercise", now: now)
            s["current"] = set("Barbell Deadlift", 1, 2, "5 reps", "60 kg", warmup: true)
            s["next"] = set("Barbell Deadlift", 2, 2, "3 reps", "80 kg", warmup: true, restSec: 90)
            return [.link(.reachable), .snapshot(s), .heartRate(104)]
        case "exercise-side":
            var s = base("exercise", now: now)
            var cur = set("One-Arm Dumbbell Row", 1, 3, "8–12 reps", "22.5 kg")
            cur["side"] = ["now": "right", "label": "Right arm", "nextButton": "Next arm", "first": true]
            var next = set("One-Arm Dumbbell Row", 1, 3, "8–12 reps", "22.5 kg", restSec: 0)
            next["side"] = ["now": "left", "label": "Left arm", "nextButton": "Next arm", "first": false]
            s["current"] = cur
            s["next"] = next
            return [.link(.reachable), .snapshot(s), .heartRate(131)]
        case "exercise-paused":
            return [.link(.reachable), .snapshot(exercise(now: now, paused: true)), .heartRate(97)]
        case "rest", "controls":
            return [.link(.reachable), .snapshot(rest(now: now, left: 83, readyLine: true)), .heartRate(112)]
        case "rest-paused":
            return [.link(.reachable), .snapshot(rest(now: now, left: 45, paused: true)), .heartRate(101)]
        case "summary":
            var s = base("summary", now: now)
            s["summary"] = ["sets": 14, "minutes": 52, "avgBpm": 118]
            return [.link(.reachable), .snapshot(s)]
        case "not-connected":
            // Set done tapped with the phone out of reach: the lookahead's rest, "will sync".
            return [.snapshot(exercise(now: now)), .link(.notReachable), .heartRate(126), .tap(.setDone)]
        case "waiting":
            return [.snapshot(rest(now: now, left: 60)), .link(.notReachable), .tap(.skipExercise)]
        default:
            return []
        }
    }

    private static var rev = 1_000

    private static func base(_ phase: String, now: Double, session: Bool = true, paused: Bool = false) -> [String: Any] {
        rev += 1
        var s: [String: Any] = [
            "v": 1, "rev": rev, "sentAt": now, "phase": phase, "paused": paused, "dayName": "Push A",
            "settings": ["hrInApp": true, "recoveryHint": true, "saveToHealth": false],
        ]
        if session { s["sessionId"] = "s-preview" }
        return s
    }

    private static func set(_ name: String, _ no: Int, _ count: Int, _ reps: String, _ weight: String,
                            warmup: Bool = false, restSec: Double? = nil) -> [String: Any] {
        var s: [String: Any] = ["name": name, "setNo": no, "setCount": count, "repsText": reps, "weightText": weight]
        if warmup { s["warmup"] = true }
        if let restSec { s["restSec"] = restSec }
        return s
    }

    private static func exercise(now: Double, paused: Bool = false) -> [String: Any] {
        var s = base("exercise", now: now, paused: paused)
        s["current"] = set("Barbell Bench Press", 2, 4, "8 reps", "60 kg")
        s["next"] = set("Barbell Bench Press", 3, 4, "8 reps", "60 kg", restSec: 90)
        return s
    }

    private static func rest(now: Double, left: Double, paused: Bool = false, readyLine: Bool = false) -> [String: Any] {
        var s = base("rest", now: now, paused: paused)
        s["current"] = set("Barbell Bench Press", 3, 4, "8 reps", "60 kg")
        s["next"] = set("Barbell Bench Press", 4, 4, "8 reps", "60 kg", restSec: 90)
        var r: [String: Any] = ["endsAt": now + left * 1000, "targetSec": 90]
        if readyLine { r["readyLine"] = "Heart rate back down. Ready when you are." }
        s["rest"] = r
        return s
    }
}
#endif
