import Foundation

/// Haptic cues as data (SPEC M14 goal 2); the SwiftUI layer picks the WKHapticType for each.
public enum HapticCue: String, Sendable {
    /// A tap at 10 s left of a rest.
    case tenSecondsLeft
    /// A stronger one when the rest is over.
    case restEnd
    /// A light tap confirming Set done (or Next arm).
    case setDone
}

public enum HapticSchedule {
    public struct Cue: Equatable, Sendable {
        public let at: Double
        public let kind: HapticCue
    }

    static let warnBeforeEndMs: Double = 10_000
    /// A cue older than this when a tick finally sees it (the app was asleep) is skipped.
    static let staleAfterMs: Double = 2_000

    /// The cues of a running rest on the watch clock; none while frozen. No 10 s cue for a rest
    /// of 10 s or less.
    public static func cues(for rest: RestCountdown) -> [Cue] {
        guard case let .running(endsAt) = rest.clock else { return [] }
        var out: [Cue] = []
        if rest.targetSec * 1000 > warnBeforeEndMs { out.append(Cue(at: endsAt - warnBeforeEndMs, kind: .tenSecondsLeft)) }
        out.append(Cue(at: endsAt, kind: .restEnd))
        return out
    }

    /// Cues crossed between the previous tick (`from`, exclusive) and this one (`to`), each once.
    public static func due(rest: RestCountdown?, paused: Bool, from: Double, to: Double) -> [HapticCue] {
        guard let rest, !paused, to > from else { return [] }
        return cues(for: rest).filter { $0.at > from && $0.at <= to && to - $0.at <= staleAfterMs }.map(\.kind)
    }
}

/// Heart-rate samples waiting to go to the phone. Memory only, for the current session: never
/// written to storage and never handed to a stored transfer (`transferUserInfo`); sent live about
/// every 5 s while reachable, all at once after a reconnect (the phone attaches late ones).
public struct HrBuffer: Equatable, Sendable {
    public static let batchEveryMs: Double = 5_000
    /// About 1 h at one sample a second; the oldest go first past it.
    public static let maxSamples = 3_600
    /// Keeps one live message well under WatchConnectivity's size limit.
    public static let maxPerMessage = 500

    private var samples: [HrSample] = []
    private var lastSentAt: Double?

    public init() {}

    public var count: Int { samples.count }
    public var isEmpty: Bool { samples.isEmpty }

    public mutating func add(_ new: [HrSample]) {
        samples.append(contentsOf: new.filter { $0.t.isFinite && $0.bpm.isFinite })
        if samples.count > Self.maxSamples { samples.removeFirst(samples.count - Self.maxSamples) }
    }

    /// The batches to send now: none unless reachable and (forced, the first batch, or 5 s since
    /// the last one).
    public mutating func take(now: Double, reachable: Bool, force: Bool = false) -> [[HrSample]] {
        guard reachable, !samples.isEmpty else { return [] }
        if !force, let last = lastSentAt, now - last < Self.batchEveryMs { return [] }
        lastSentAt = now
        let all = samples
        samples = []
        return stride(from: 0, to: all.count, by: Self.maxPerMessage).map {
            Array(all[$0..<min($0 + Self.maxPerMessage, all.count)])
        }
    }

    /// A live send failed: keep the samples for the next batch (oldest first).
    public mutating func putBack(_ old: [HrSample]) {
        samples = old + samples
        if samples.count > Self.maxSamples { samples.removeFirst(samples.count - Self.maxSamples) }
    }

    public mutating func clear() {
        samples = []
        lastSentAt = nil
    }
}
