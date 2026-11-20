import Foundation

/// The rest countdown on the watch clock: running to an end time, or frozen (paused).
public struct RestCountdown: Equatable, Sendable {
    public enum Clock: Equatable, Sendable {
        case running(endsAt: Double)
        case frozen(remainingMs: Double)
    }

    public var clock: Clock
    public var targetSec: Double

    public init(clock: Clock, targetSec: Double) {
        self.clock = clock
        self.targetSec = targetSec
    }

    /// Time left in ms; below 0 once the rest is over (the phone waits for Start; the UI shows 0).
    public func remainingMs(at now: Double) -> Double {
        switch clock {
        case let .running(endsAt): return endsAt - now
        case let .frozen(remainingMs): return remainingMs
        }
    }
}

/// Phase of what the watch shows. `waiting`: an offline tap went past what the snapshot's one-step
/// lookahead knows (Skip exercise, or a second offline Set done); the phone's next snapshot says.
public enum ScreenPhase: String, Sendable {
    case idle, exercise, rest, summary, waiting
}

/// What the watch shows: the last snapshot, plus any steps taken offline since (`isLocal`).
public struct WatchScreen: Equatable, Sendable {
    public var phase: ScreenPhase
    public var sessionId: String?
    public var paused: Bool
    public var dayName: String?
    /// In exercise the running set; in rest the upcoming one (same as the phone's snapshot).
    public var current: WatchSetView?
    public var next: WatchNextSet?
    /// False once an offline step used the lookahead: an empty `next` then means "unknown", not
    /// "the day ends here".
    public var lookaheadKnown: Bool
    public var rest: RestCountdown?
    /// Rest only: the phone's back-down line for this rest, shown as sent.
    public var readyLine: String?
    public var summary: SnapshotSummary?
    public var settings: SnapshotSettings
    /// True after an offline step; the next snapshot replaces it.
    public var isLocal: Bool

    public static let idle = WatchScreen(
        phase: .idle, sessionId: nil, paused: false, dayName: nil, current: nil, next: nil,
        lookaheadKnown: true, rest: nil, readyLine: nil, summary: nil, settings: .defaults, isLocal: false)

    public init(phase: ScreenPhase, sessionId: String?, paused: Bool, dayName: String?, current: WatchSetView?,
                next: WatchNextSet?, lookaheadKnown: Bool, rest: RestCountdown?, readyLine: String? = nil,
                summary: SnapshotSummary?, settings: SnapshotSettings, isLocal: Bool) {
        self.phase = phase
        self.sessionId = sessionId
        self.paused = paused
        self.dayName = dayName
        self.current = current
        self.next = next
        self.lookaheadKnown = lookaheadKnown
        self.rest = rest
        self.readyLine = readyLine
        self.summary = summary
        self.settings = settings
        self.isLocal = isLocal
    }

    /// The snapshot as shown, with the rest end moved to the watch clock (`watchMinusPhoneMs`).
    public init(snapshot s: WatchSnapshot, watchMinusPhoneMs: Double) {
        let phase: ScreenPhase = switch s.phase {
        case .idle: .idle
        case .exercise: .exercise
        case .rest: .rest
        case .summary: .summary
        }
        var rest: RestCountdown?
        if s.phase == .rest, let r = s.rest {
            rest = RestCountdown(
                clock: s.paused ? .frozen(remainingMs: r.endsAt - s.sentAt) : .running(endsAt: r.endsAt + watchMinusPhoneMs),
                targetSec: r.targetSec)
        }
        self.init(phase: phase, sessionId: s.sessionId, paused: s.paused, dayName: s.dayName, current: s.current,
                  next: s.next, lookaheadKnown: true, rest: rest, readyLine: rest == nil ? nil : s.rest?.readyLine,
                  summary: s.summary, settings: s.settings, isLocal: false)
    }

    private var onFirstSide: Bool { current?.side?.first == true }

    /// The first side's button word from the phone ("Next arm" / "Next leg"); nil when the primary
    /// action is not Next side.
    public var sideButton: String? {
        onFirstSide ? current?.side?.nextButton : nil
    }

    /// The big button: Set done, or Next arm/leg on a first side; Start now on rest; Resume when paused.
    public var primaryAction: WatchEventType? {
        switch phase {
        case .exercise: paused ? .resume : (onFirstSide ? .nextSide : .setDone)
        case .rest: paused ? .resume : .startSet
        case .idle, .summary, .waiting: nil
        }
    }

    /// The taps this screen offers (the phone checks them again; this only keeps the watch honest).
    public func offers(_ type: WatchEventType) -> Bool {
        switch phase {
        case .idle, .summary, .waiting:
            return false
        case .exercise, .rest:
            if paused { return type == .resume }
            switch type {
            case .pause, .skipExercise: return true
            case .resume: return false
            case .setDone: return phase == .exercise && !onFirstSide
            case .nextSide: return phase == .exercise && onFirstSide
            case .startSet, .extendRest: return phase == .rest
            }
        }
    }

    /// The screen after tapping `type` at watch time `now` without the phone; nil if not offered.
    public func after(_ type: WatchEventType, at now: Double) -> WatchScreen? {
        guard offers(type) else { return nil }
        var s = self
        s.isLocal = true
        switch type {
        case .setDone:
            s.readyLine = nil
            if let n = next {
                s.phase = .rest
                s.current = n.view
                s.rest = RestCountdown(clock: .running(endsAt: now + n.restSec * 1000), targetSec: n.restSec)
            } else if lookaheadKnown {
                s.phase = .summary
                s.current = nil
                s.summary = nil
            } else {
                s.becomeWaiting()
            }
            s.next = nil
            s.lookaheadKnown = false
        case .nextSide:
            if let n = next {
                s.current = n.view
                s.next = nil
                s.lookaheadKnown = false
            } else {
                s.becomeWaiting()
            }
        case .startSet:
            s.phase = .exercise
            s.rest = nil
            s.readyLine = nil
        case .extendRest:
            if var r = s.rest {
                if case let .running(endsAt) = r.clock { r.clock = .running(endsAt: endsAt + WatchWire.extendRestSec * 1000) }
                r.targetSec += WatchWire.extendRestSec
                s.rest = r
            }
        case .pause:
            s.paused = true
            if let r = s.rest { s.rest = RestCountdown(clock: .frozen(remainingMs: r.remainingMs(at: now)), targetSec: r.targetSec) }
        case .resume:
            s.paused = false
            if let r = s.rest { s.rest = RestCountdown(clock: .running(endsAt: now + r.remainingMs(at: now)), targetSec: r.targetSec) }
        case .skipExercise:
            s.becomeWaiting()
        }
        return s
    }

    private mutating func becomeWaiting() {
        phase = .waiting
        current = nil
        next = nil
        lookaheadKnown = false
        rest = nil
        readyLine = nil
    }
}

/// Watch clock − phone clock, from snapshots: the smallest (receivedAt − sentAt) of the newest 8,
/// i.e. the one with the least delivery delay (the same idea as the phone's `clockOffset`).
/// 0 until a snapshot arrives. Memory only.
public struct SnapshotClock: Equatable, Sendable {
    static let pairs = 8
    private var gaps: [Double] = []

    public init() {}

    public mutating func note(sentAt: Double, receivedAt: Double) {
        let gap = receivedAt - sentAt
        guard gap.isFinite else { return }
        gaps.append(gap)
        if gaps.count > Self.pairs { gaps.removeFirst(gaps.count - Self.pairs) }
    }

    public var watchMinusPhoneMs: Double { gaps.min() ?? 0 }
}
