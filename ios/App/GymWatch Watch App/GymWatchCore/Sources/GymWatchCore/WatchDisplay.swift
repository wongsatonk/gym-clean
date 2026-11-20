import Foundation

/// The numbers the watch's SwiftUI views print (layout only; no copy, no rules there).
public enum WatchDisplay {
    /// Whole seconds left of a rest, rounded up (a part second still shows), never below 0.
    public static func secondsLeft(ms: Double) -> Int {
        guard ms.isFinite, ms > 0 else { return 0 }
        return Int((ms / 1000).rounded(.up))
    }

    /// The rest countdown as "m:ss".
    public static func clock(ms: Double) -> String {
        let sec = secondsLeft(ms: ms)
        return String(format: "%d:%02d", sec / 60, sec % 60)
    }

    /// Heart rate as whole beats per minute, only when Heart rate in the app is on and there is a
    /// reading. Never judged: no zones, no "high".
    public static func heartRate(_ bpm: Double?, settings: SnapshotSettings) -> String? {
        guard settings.hrInApp, let bpm, bpm.isFinite, bpm > 0 else { return nil }
        return String(Int(bpm.rounded()))
    }
}
