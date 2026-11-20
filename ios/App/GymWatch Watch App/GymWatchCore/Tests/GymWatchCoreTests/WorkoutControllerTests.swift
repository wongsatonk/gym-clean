import Foundation
import XCTest
@testable import GymWatchCore

/// M14 task 17: when the watch's workout session starts, pauses and ends, finish vs discard, and
/// Health access asked once (after the explain screen) whatever Save to Apple Health says. The
/// HealthKit session is a fake; the app's `HealthWorkoutBackend` does the real calls.
final class WorkoutControllerTests: XCTestCase {
    final class FakeBackend: WorkoutBackend {
        var access: HealthAccess? = .notAsked
        var startResult = true
        /// What the Health sheet answers when the test calls `answer()`.
        var answerWith: HealthAccess = .granted
        private(set) var calls: [String] = []
        private var pendingAnswer: (() -> Void)?

        func requestAccess(_ done: @escaping () -> Void) {
            calls.append("requestAccess")
            pendingAnswer = done
        }

        /// The person answers the Health sheet.
        func answer() {
            access = answerWith
            let done = pendingAnswer
            pendingAnswer = nil
            done?()
        }

        func start() -> Bool {
            calls.append("start")
            return startResult
        }

        func pause() { calls.append("pause") }
        func resume() { calls.append("resume") }
        func finish() { calls.append("finish") }
        func discard() { calls.append("discard") }

        func count(_ name: String) -> Int { calls.filter { $0 == name }.count }
    }

    private var backend: FakeBackend!
    private var store: MemoryHealthAskStore!

    override func setUp() {
        super.setUp()
        backend = FakeBackend()
        store = MemoryHealthAskStore()
    }

    private func controller() -> WorkoutController { WorkoutController(backend: backend, store: store) }

    private var rev: Int64 = 100

    /// A snapshot from the phone (fixture-shaped, made-up data).
    private func snap(_ phase: WatchPhase, session: String? = "s-1", paused: Bool = false, save: Bool = false) -> WatchSnapshot {
        rev += 1
        var wire: [String: Any] = [
            "v": 1, "rev": rev, "sentAt": 1_000_000, "phase": phase.rawValue, "paused": paused,
            "settings": ["hrInApp": true, "recoveryHint": true, "saveToHealth": save],
        ]
        if let session { wire["sessionId"] = session }
        switch phase {
        case .exercise:
            wire["current"] = ["name": "Bench", "setNo": 1, "setCount": 3, "repsText": "5 reps", "weightText": "60 kg"]
        case .rest:
            wire["current"] = ["name": "Bench", "setNo": 2, "setCount": 3, "repsText": "5 reps", "weightText": "60 kg"]
            wire["rest"] = ["endsAt": 1_090_000, "targetSec": 90]
        case .summary:
            wire["summary"] = ["sets": 3, "minutes": 20]
        case .idle:
            break
        }
        return WatchSnapshot(wire: wire)!
    }

    private func feed(_ c: WorkoutController, _ s: WatchSnapshot) {
        c.update(snapshot: s, screen: WatchScreen(snapshot: s, watchMinusPhoneMs: 0))
    }

    // MARK: Asking for Health access

    func testFirstSessionShowsTheExplainScreenBeforeTheHealthSheet() {
        let c = controller()
        feed(c, snap(.idle, session: nil))
        XCTAssertEqual(c.state, .off)
        XCTAssertFalse(c.showExplain)

        feed(c, snap(.exercise))
        XCTAssertTrue(c.showExplain, "explain first")
        XCTAssertEqual(backend.calls, [], "no Health sheet and no session before Continue")

        c.explainContinued()
        XCTAssertFalse(c.showExplain)
        XCTAssertEqual(c.state, .asking("s-1"))
        XCTAssertEqual(backend.calls, ["requestAccess"], "then the Health sheet")
        XCTAssertTrue(store.asked)

        backend.answer()
        XCTAssertEqual(backend.calls, ["requestAccess", "start"], "the session starts once Health has answered")
        XCTAssertEqual(c.state, .running("s-1", paused: false))
        XCTAssertEqual(c.healthAccess, .granted)
    }

    func testAskedTheSameWayWhateverSaveToHealthSays() {
        for save in [false, true] {
            setUp()
            let c = controller()
            feed(c, snap(.exercise, save: save))
            XCTAssertTrue(c.showExplain, "save \(save)")
            c.explainContinued()
            backend.answer()
            XCTAssertEqual(backend.calls, ["requestAccess", "start"], "save \(save)")
        }
    }

    func testAskedOnceAcrossSessions() {
        let c = controller()
        feed(c, snap(.exercise, session: "s-1"))
        c.explainContinued()
        backend.answer()
        feed(c, snap(.summary, session: "s-1"))
        feed(c, snap(.idle, session: nil))
        feed(c, snap(.exercise, session: "s-2", save: true))
        XCTAssertFalse(c.showExplain, "explained once")
        XCTAssertEqual(backend.count("requestAccess"), 1)
        XCTAssertEqual(c.state, .running("s-2", paused: false))

        // A new launch of the watch app: the stored flag keeps it asked.
        let relaunched = WorkoutController(backend: backend, store: store)
        feed(relaunched, snap(.exercise, session: "s-3"))
        XCTAssertFalse(relaunched.showExplain)
        XCTAssertEqual(backend.count("requestAccess"), 1)
    }

    func testSheetClosedWithoutAnAnswerIsNotAskedAgain() {
        let c = controller()
        feed(c, snap(.exercise, session: "s-1"))
        c.explainContinued()
        backend.answerWith = .notAsked // e.g. the app was closed while the sheet showed
        backend.answer()
        feed(c, snap(.summary, session: "s-1"))
        feed(c, snap(.exercise, session: "s-2"))
        XCTAssertFalse(c.showExplain)
        XCTAssertEqual(backend.count("requestAccess"), 1, "never asked again; Health settings can still allow it")
    }

    func testAccessDecidedElsewhereSkipsExplainAndSheet() {
        backend.access = .granted
        let c = controller()
        feed(c, snap(.rest))
        XCTAssertFalse(c.showExplain)
        XCTAssertEqual(backend.calls, ["start"])
        XCTAssertTrue(store.asked)
    }

    func testNoHealthOnTheWatchMeansARemoteWithoutHeartRate() {
        backend.access = nil
        let c = controller()
        feed(c, snap(.exercise))
        XCTAssertFalse(c.showExplain)
        XCTAssertEqual(backend.calls, [])
        XCTAssertEqual(c.state, .remoteOnly("s-1"))
    }

    // MARK: Denied

    func testDeniedAndTheSessionCannotStartLeavesTheRemote() {
        backend.answerWith = .denied
        backend.startResult = false
        let c = controller()
        let s = snap(.exercise)
        feed(c, s)
        c.explainContinued()
        backend.answer()
        XCTAssertEqual(c.state, .remoteOnly("s-1"))
        XCTAssertEqual(c.healthAccess, .denied)
        c.heartRateSamples([HrSample(t: 1, bpm: 120)])
        XCTAssertNil(c.heartRate, "no heart rate without a session")

        // The remote keeps working: taps go out as before.
        var remote = WatchRemote(store: MemoryEventStore(), appVersion: "1.17.0")
        remote.apply(s, at: 1_000_100)
        XCTAssertNotNil(remote.tap(.setDone, at: 1_000_200, id: "e-1"))

        // And nothing is ended at Finish, since nothing ran.
        feed(c, snap(.summary, save: true))
        XCTAssertEqual(backend.count("finish") + backend.count("discard"), 0)
        XCTAssertEqual(c.state, .off)
    }

    func testDeniedButTheSessionStartsRunsWithoutHeartRateShown() {
        backend.answerWith = .denied
        let c = controller()
        feed(c, snap(.exercise))
        c.explainContinued()
        backend.answer()
        XCTAssertEqual(c.state, .running("s-1", paused: false))
        XCTAssertNil(c.heartRate, "no samples come without read access")
    }

    func testSessionFailingLaterFallsBackToTheRemote() {
        backend.access = .granted
        let c = controller()
        feed(c, snap(.exercise))
        c.heartRateSamples([HrSample(t: 1, bpm: 110)])
        c.sessionFailed()
        XCTAssertEqual(c.state, .remoteOnly("s-1"))
        XCTAssertNil(c.heartRate)
        feed(c, snap(.rest))
        XCTAssertEqual(backend.count("start"), 1, "not restarted every snapshot")
        feed(c, snap(.summary))
        XCTAssertEqual(backend.count("discard") + backend.count("finish"), 0)
    }

    // MARK: Finish vs discard

    func testSaveOffDiscardsAndNeverFinishes() {
        backend.access = .granted
        let c = controller()
        feed(c, snap(.exercise, save: false))
        feed(c, snap(.rest, save: false))
        feed(c, snap(.summary, save: false))
        feed(c, snap(.idle, session: nil, save: false))
        XCTAssertEqual(backend.count("discard"), 1)
        XCTAssertEqual(backend.count("finish"), 0)
        XCTAssertEqual(c.state, .off)
    }

    func testSaveOnFinishes() {
        backend.access = .granted
        let c = controller()
        feed(c, snap(.exercise, save: true))
        feed(c, snap(.summary, save: true))
        feed(c, snap(.idle, session: nil, save: true))
        XCTAssertEqual(backend.count("finish"), 1)
        XCTAssertEqual(backend.count("discard"), 0)
    }

    func testTheSwitchAtTheEndDecides() {
        backend.access = .granted
        let c = controller()
        feed(c, snap(.exercise, save: false))
        feed(c, snap(.summary, save: true))
        XCTAssertEqual(backend.calls, ["start", "finish"])

        setUp()
        backend.access = .granted
        let d = controller()
        feed(d, snap(.exercise, save: true))
        feed(d, snap(.summary, save: false))
        XCTAssertEqual(backend.calls, ["start", "discard"])
    }

    func testLeavingWithoutASummaryEndsTheSameWay() {
        backend.access = .granted
        let c = controller()
        feed(c, snap(.exercise, session: "s-1", save: false))
        feed(c, snap(.idle, session: nil, save: false)) // missed the summary while out of reach
        XCTAssertEqual(backend.calls, ["start", "discard"])

        feed(c, snap(.exercise, session: "s-2", save: true))
        feed(c, snap(.exercise, session: "s-3", save: true)) // a new session replaced it
        XCTAssertEqual(backend.calls, ["start", "discard", "start", "finish", "start"])
        XCTAssertEqual(c.state, .running("s-3", paused: false))
    }

    func testAnEndedSessionIsNotRestarted() {
        backend.access = .granted
        let c = controller()
        let summary = snap(.summary, session: "s-1")
        feed(c, snap(.exercise, session: "s-1"))
        feed(c, summary)
        // The phone shows the summary screen again (e.g. a later rev of the same summary).
        feed(c, snap(.summary, session: "s-1"))
        XCTAssertEqual(backend.calls, ["start", "discard"])
    }

    func testSessionEndingDuringTheExplainScreenStartsNothing() {
        let c = controller()
        feed(c, snap(.exercise, session: "s-1"))
        XCTAssertTrue(c.showExplain)
        feed(c, snap(.summary, session: "s-1"))
        XCTAssertFalse(c.showExplain)
        XCTAssertEqual(backend.calls, [])
        XCTAssertFalse(store.asked, "explained at the next session instead")
        feed(c, snap(.exercise, session: "s-2"))
        XCTAssertTrue(c.showExplain)
    }

    func testSessionEndingWhileTheSheetShowsStartsNothing() {
        let c = controller()
        feed(c, snap(.exercise, session: "s-1"))
        c.explainContinued()
        feed(c, snap(.summary, session: "s-1"))
        backend.answer()
        XCTAssertEqual(backend.calls, ["requestAccess"])
        XCTAssertEqual(c.state, .off)
    }

    // MARK: Pause / resume

    func testPauseAndResumeFollowTheApp() {
        backend.access = .granted
        let c = controller()
        feed(c, snap(.exercise))
        feed(c, snap(.exercise, paused: true))
        XCTAssertEqual(c.state, .running("s-1", paused: true))
        feed(c, snap(.rest, paused: true))
        feed(c, snap(.rest, paused: false))
        XCTAssertEqual(backend.calls, ["start", "pause", "resume"])
    }

    func testAnOfflinePauseTapPausesTheSessionToo() throws {
        backend.access = .granted
        let c = controller()
        let s = snap(.rest)
        let screen = WatchScreen(snapshot: s, watchMinusPhoneMs: 0)
        c.update(snapshot: s, screen: screen)
        c.update(snapshot: s, screen: try XCTUnwrap(screen.after(.pause, at: 1_000_500)))
        XCTAssertEqual(backend.calls, ["start", "pause"])
    }

    func testStartingPausedStartsThenPauses() {
        let c = controller()
        feed(c, snap(.rest, paused: true))
        c.explainContinued()
        backend.answer()
        XCTAssertEqual(backend.calls, ["requestAccess", "start", "pause"])
    }

    // MARK: Heart rate shown on the watch

    func testHeartRateShownWhileRunningAndClearedAtTheEnd() {
        backend.access = .granted
        let c = controller()
        c.heartRateSamples([HrSample(t: 1, bpm: 90)])
        XCTAssertNil(c.heartRate, "no session yet")
        feed(c, snap(.exercise))
        c.heartRateSamples([HrSample(t: 2, bpm: 120), HrSample(t: 3, bpm: 124.6)])
        XCTAssertEqual(c.heartRate, 124.6)
        c.heartRateSamples([])
        XCTAssertEqual(c.heartRate, 124.6)
        feed(c, snap(.summary))
        XCTAssertNil(c.heartRate)
    }

    func testOnChangeFiresWhenTheStateMoves() {
        backend.access = .granted
        let c = controller()
        var changes = 0
        c.onChange = { changes += 1 }
        feed(c, snap(.exercise))
        XCTAssertGreaterThan(changes, 0)
        let before = changes
        feed(c, snap(.exercise))
        XCTAssertEqual(changes, before, "nothing moved")
    }
}
