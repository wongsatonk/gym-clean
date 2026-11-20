import Foundation

/// The watch's HealthKit layer as `WorkoutController` uses it (the app's `HealthWorkoutBackend`
/// makes the real calls; XCTests use a fake). One strength-training `HKWorkoutSession` with an
/// `HKLiveWorkoutBuilder` at a time; no mirroring to the iPhone.
public protocol WorkoutBackend: AnyObject {
    /// Workout-write status for `hello.healthAccess`; nil when Health isn't on this device.
    var access: HealthAccess? { get }
    /// Shows the Health sheet (read heart rate + active energy; write workouts + the samples the
    /// builder records). Calls `done` once, on the main queue, whatever the answer.
    func requestAccess(_ done: @escaping () -> Void)
    /// Starts a session and its builder. False when it can't start (for example no access).
    func start() -> Bool
    func pause()
    func resume()
    /// Ends the session and saves the workout record (Save to Apple Health on).
    func finish()
    /// Ends the session without a workout record; samples already added stay in Health.
    func discard()
}

/// Whether the explain screen + Health sheet were shown already (asked once, ever).
public protocol HealthAskStore: AnyObject {
    var asked: Bool { get set }
}

public final class MemoryHealthAskStore: HealthAskStore {
    public var asked: Bool

    public init(asked: Bool = false) {
        self.asked = asked
    }
}

public final class UserDefaultsHealthAskStore: HealthAskStore {
    public static let key = "GymWatch.healthAsked.v1"
    private let defaults: UserDefaults

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    public var asked: Bool {
        get { defaults.bool(forKey: Self.key) }
        set { defaults.set(newValue, forKey: Self.key) }
    }
}

/// When the watch's workout session starts, pauses and ends (M14 task 17; SPEC M14 goal 4 and
/// Decision "M14 task 1 findings"). Driven by the phone's snapshots, so the phone stays the brain:
/// - **Start** with the first snapshot of a started session (exercise or rest). The very first
///   time, the explain screen shows; Continue opens the Health sheet; the session starts once
///   Health has answered. Asked once, whatever Save to Apple Health says, never from the phone.
/// - **Can't start** (Health off, access denied, the session fails): the watch stays a remote
///   without heart rate for that session. The remote never waits on this.
/// - **Pause / resume** with the app (the shown screen, so an offline Pause tap counts too).
/// - **End** when the phone leaves that session (Summary, idle or another session): the switch in
///   the last snapshot decides, `finish` when Save to Apple Health is on, else `discard`.
/// Main queue only.
public final class WorkoutController {
    public enum State: Equatable, Sendable {
        /// No session on the phone, or it ended.
        case off
        /// The explain screen shows for this session.
        case explaining(String)
        /// The Health sheet is up.
        case asking(String)
        case running(String, paused: Bool)
        /// The session couldn't start or stopped: a remote without heart rate.
        case remoteOnly(String)

        var sessionId: String? {
            switch self {
            case .off: nil
            case let .explaining(id), let .asking(id), let .running(id, _), let .remoteOnly(id): id
            }
        }
    }

    public private(set) var state: State = .off {
        didSet { if state != oldValue { onChange?() } }
    }

    /// The latest heart rate from the running session (memory only, for the watch's own screen).
    public private(set) var heartRate: Double? {
        didSet { if heartRate != oldValue { onChange?() } }
    }

    /// Called after any change (also when Health answered, so the app can send a fresh hello).
    public var onChange: (() -> Void)?

    private let backend: WorkoutBackend
    private let store: HealthAskStore
    /// The session that ended last: a later snapshot of it never starts a second workout.
    private var ended: String?
    /// The shown screen's pause state, applied when the session starts.
    private var wantPaused = false

    public init(backend: WorkoutBackend, store: HealthAskStore) {
        self.backend = backend
        self.store = store
    }

    public var showExplain: Bool {
        if case .explaining = state { return true }
        return false
    }

    public var healthAccess: HealthAccess? { backend.access }

    /// After every snapshot or tap: the phone's latest snapshot and what the watch shows.
    public func update(snapshot: WatchSnapshot?, screen: WatchScreen) {
        guard let snapshot else { return }
        let sid = snapshot.sessionId
        let live = sid != nil && (snapshot.phase == .exercise || snapshot.phase == .rest)
        if let current = state.sessionId, !(live && sid == current) {
            end(current, save: snapshot.settings.saveToHealth)
        }
        wantPaused = live && screen.paused
        if state == .off, live, let sid, sid != ended {
            begin(sid)
        }
        if case let .running(id, paused) = state, paused != wantPaused {
            if wantPaused { backend.pause() } else { backend.resume() }
            state = .running(id, paused: wantPaused)
        }
    }

    /// The explain screen's Continue: now the Health sheet.
    public func explainContinued() {
        guard case let .explaining(sid) = state else { return }
        store.asked = true
        state = .asking(sid)
        backend.requestAccess { [weak self] in self?.accessAnswered(sid) }
    }

    /// The backend's session stopped on its own or failed to begin collecting.
    public func sessionFailed() {
        guard case let .running(sid, _) = state else { return }
        state = .remoteOnly(sid)
        heartRate = nil
    }

    /// Samples from the running session (they go to the phone through `WatchRemote` separately).
    public func heartRateSamples(_ samples: [HrSample]) {
        guard case .running = state, let last = samples.last else { return }
        heartRate = last.bpm
    }

    // MARK: Internals

    private func begin(_ sid: String) {
        guard let access = backend.access else {
            state = .remoteOnly(sid)
            return
        }
        if access == .notAsked, !store.asked {
            state = .explaining(sid)
        } else {
            store.asked = true
            startNow(sid)
        }
    }

    private func accessAnswered(_ sid: String) {
        onChange?() // the Health access line on the phone follows
        guard state == .asking(sid) else { return }
        startNow(sid)
    }

    private func startNow(_ sid: String) {
        guard backend.start() else {
            state = .remoteOnly(sid)
            return
        }
        state = .running(sid, paused: false)
        if wantPaused {
            backend.pause()
            state = .running(sid, paused: true)
        }
    }

    private func end(_ sid: String, save: Bool) {
        if case .running = state {
            if save { backend.finish() } else { backend.discard() }
        }
        ended = sid
        state = .off
        heartRate = nil
    }
}
