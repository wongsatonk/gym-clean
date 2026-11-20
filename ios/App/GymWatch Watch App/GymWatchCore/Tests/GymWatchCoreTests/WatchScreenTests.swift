import Foundation
import XCTest
@testable import GymWatchCore

/// What the watch shows from a snapshot, and the one step it can take alone while the phone is out
/// of reach (SPEC M14 goal 3): the rest countdown from `rest.endsAt`, Set done → the lookahead,
/// Next arm → the second side of the same set. Anything further waits for the phone.
final class WatchScreenTests: XCTestCase {
    private func snapshot(_ prefix: String, _ edit: (inout [String: Any]) -> Void = { _ in }) throws -> WatchSnapshot {
        var wire = try WireFixture.snapshotWire(named: prefix)
        edit(&wire)
        return try XCTUnwrap(WatchSnapshot(wire: wire))
    }

    // MARK: From a snapshot

    func testRestCountdownUsesTheClockOffset() throws {
        let s = try snapshot("rest before a warm-up") // sentAt …120000, endsAt …180000 (60 s left)
        let screen = WatchScreen(snapshot: s, watchMinusPhoneMs: 250)
        let rest = try XCTUnwrap(screen.rest)
        XCTAssertEqual(rest.targetSec, 90)
        XCTAssertEqual(rest.clock, .running(endsAt: 1_763_600_180_250))
        XCTAssertEqual(rest.remainingMs(at: 1_763_600_120_250), 60_000)
        XCTAssertEqual(rest.remainingMs(at: 1_763_600_190_250), -10_000, "over time stays negative; the UI shows 0")
        XCTAssertFalse(screen.isLocal)
    }

    func testPausedRestIsFrozenAtEndsAtMinusSentAt() throws {
        let s = try snapshot("paused rest") // 45 s left
        let screen = WatchScreen(snapshot: s, watchMinusPhoneMs: 99_999)
        XCTAssertEqual(screen.rest?.clock, .frozen(remainingMs: 45_000))
        XCTAssertEqual(screen.rest?.remainingMs(at: 0), 45_000)
        XCTAssertEqual(screen.rest?.remainingMs(at: 9_999_999_999_999), 45_000)
    }

    func testPrimaryActions() throws {
        XCTAssertEqual(WatchScreen(snapshot: try snapshot("exercise, one-sided"), watchMinusPhoneMs: 0).primaryAction, .nextSide)
        XCTAssertEqual(WatchScreen(snapshot: try snapshot("exercise, one-sided") {
            $0["current"] = ["name": "Bench", "setNo": 1, "setCount": 3, "repsText": "5 reps", "weightText": "60 kg"]
        }, watchMinusPhoneMs: 0).primaryAction, .setDone)
        XCTAssertEqual(WatchScreen(snapshot: try snapshot("rest before a warm-up"), watchMinusPhoneMs: 0).primaryAction, .startSet)
        XCTAssertEqual(WatchScreen(snapshot: try snapshot("paused rest"), watchMinusPhoneMs: 0).primaryAction, .resume)
        XCTAssertNil(WatchScreen(snapshot: try snapshot("idle"), watchMinusPhoneMs: 0).primaryAction)
        XCTAssertNil(WatchScreen(snapshot: try snapshot("summary"), watchMinusPhoneMs: 0).primaryAction)
    }

    func testWhatEachScreenOffers() throws {
        let firstSide = WatchScreen(snapshot: try snapshot("exercise, one-sided"), watchMinusPhoneMs: 0)
        XCTAssertFalse(firstSide.offers(.setDone), "same rule as the phone: no Set done on a first side")
        XCTAssertTrue(firstSide.offers(.nextSide))
        XCTAssertTrue(firstSide.offers(.pause))
        XCTAssertTrue(firstSide.offers(.skipExercise))
        XCTAssertFalse(firstSide.offers(.startSet))
        XCTAssertFalse(firstSide.offers(.extendRest))

        let rest = WatchScreen(snapshot: try snapshot("rest before a warm-up"), watchMinusPhoneMs: 0)
        XCTAssertEqual(Set(WatchEventType.allCases.filter(rest.offers)), [.startSet, .extendRest, .pause, .skipExercise])

        let paused = WatchScreen(snapshot: try snapshot("paused rest"), watchMinusPhoneMs: 0)
        XCTAssertEqual(WatchEventType.allCases.filter(paused.offers), [.resume])

        for prefix in ["idle", "summary"] {
            let s = WatchScreen(snapshot: try snapshot(prefix), watchMinusPhoneMs: 0)
            XCTAssertEqual(WatchEventType.allCases.filter(s.offers), [], prefix)
        }
    }

    // MARK: Offline steps

    func testOfflineSetDoneShowsTheLookaheadAsRest() throws {
        let s = try snapshot("exercise, one-sided") {
            $0["current"] = ["name": "Bench", "setNo": 1, "setCount": 3, "repsText": "5 reps", "weightText": "60 kg"]
            $0["next"] = ["name": "Bench", "setNo": 2, "setCount": 3, "repsText": "5 reps", "weightText": "60 kg", "restSec": 120]
        }
        let screen = WatchScreen(snapshot: s, watchMinusPhoneMs: 0)
        let after = try XCTUnwrap(screen.after(.setDone, at: 1000))
        XCTAssertEqual(after.phase, .rest)
        XCTAssertEqual(after.current?.setNo, 2)
        XCTAssertEqual(after.rest, RestCountdown(clock: .running(endsAt: 121_000), targetSec: 120))
        XCTAssertNil(after.next)
        XCTAssertTrue(after.isLocal)
        // Start now offline keeps going; the next Set done has no lookahead left → waits for the phone.
        let started = try XCTUnwrap(after.after(.startSet, at: 50_000))
        XCTAssertEqual(started.phase, .exercise)
        XCTAssertNil(started.rest)
        XCTAssertEqual(started.current?.setNo, 2)
        let waiting = try XCTUnwrap(started.after(.setDone, at: 60_000))
        XCTAssertEqual(waiting.phase, .waiting)
        XCTAssertNil(waiting.current)
    }

    func testOfflineSetDoneOnTheLastSetOfTheDay() throws {
        let s = try snapshot("exercise, one-sided") {
            $0["current"] = ["name": "Face Pull", "setNo": 3, "setCount": 3, "repsText": "15 reps", "weightText": "20 kg"]
            $0.removeValue(forKey: "next")
        }
        let after = try XCTUnwrap(WatchScreen(snapshot: s, watchMinusPhoneMs: 0).after(.setDone, at: 5))
        XCTAssertEqual(after.phase, .summary)
        XCTAssertNil(after.summary, "the numbers come from the phone")
        XCTAssertTrue(after.isLocal)
    }

    func testOfflineNextArmGoesToTheSecondSideOfTheSameSet() throws {
        let screen = WatchScreen(snapshot: try snapshot("exercise, one-sided"), watchMinusPhoneMs: 0)
        let after = try XCTUnwrap(screen.after(.nextSide, at: 1000))
        XCTAssertEqual(after.phase, .exercise)
        XCTAssertEqual(after.current?.setNo, 2)
        XCTAssertEqual(after.current?.side, SideView(now: .left, label: "Left arm", nextButton: "Next arm", first: false))
        XCTAssertEqual(after.primaryAction, .setDone)
        XCTAssertNil(after.rest)
        XCTAssertTrue(after.isLocal)
        // The second side's Set done: no lookahead left, so the watch waits for the phone.
        XCTAssertEqual(after.after(.setDone, at: 2000)?.phase, .waiting)
    }

    func testFirstSideButtonWordComesFromTheSnapshot() throws {
        let first = WatchScreen(snapshot: try snapshot("exercise, one-sided"), watchMinusPhoneMs: 0)
        XCTAssertEqual(first.sideButton, "Next arm")
        let second = try XCTUnwrap(first.after(.nextSide, at: 1))
        XCTAssertNil(second.sideButton, "second side: Set done, no side button")
        XCTAssertNil(WatchScreen(snapshot: try snapshot("rest before a warm-up"), watchMinusPhoneMs: 0).sideButton)
    }

    func testReadyLineShowsOnRestAndGoesWithIt() throws {
        let rest = WatchScreen(snapshot: try snapshot("rest before a warm-up"), watchMinusPhoneMs: 0)
        XCTAssertEqual(rest.readyLine, "Heart rate back down. Ready when you are.")
        XCTAssertEqual(rest.after(.extendRest, at: 1)?.readyLine, rest.readyLine, "+30 s keeps it")
        XCTAssertEqual(rest.after(.pause, at: 1)?.readyLine, rest.readyLine, "pause keeps it")
        let started = try XCTUnwrap(rest.after(.startSet, at: 1))
        XCTAssertNil(started.readyLine, "the set starts: the line belonged to the rest")
        let nextRest = try XCTUnwrap(started.after(.setDone, at: 2))
        XCTAssertEqual(nextRest.phase, .rest)
        XCTAssertNil(nextRest.readyLine, "a new rest starts without it")
        XCTAssertNil(rest.after(.skipExercise, at: 1)?.readyLine)
        XCTAssertNil(WatchScreen(snapshot: try snapshot("exercise, one-sided"), watchMinusPhoneMs: 0).readyLine)
        XCTAssertNil(WatchScreen(snapshot: try snapshot("paused rest"), watchMinusPhoneMs: 0).readyLine)
    }

    func testReadyLineOnlyOnARestSnapshot() throws {
        let s = try snapshot("exercise, one-sided") {
            $0["rest"] = ["endsAt": 1, "targetSec": 60, "readyLine": "Heart rate back down. Ready when you are."]
        }
        XCTAssertNil(WatchScreen(snapshot: s, watchMinusPhoneMs: 0).readyLine)
    }

    func testOfflineRestFromASnapshotThenSetDoneUsesItsLookahead() throws {
        let screen = WatchScreen(snapshot: try snapshot("rest before a warm-up"), watchMinusPhoneMs: 0)
        let started = try XCTUnwrap(screen.after(.startSet, at: 1000))
        XCTAssertEqual(started.current?.setNo, 1)
        let rest = try XCTUnwrap(started.after(.setDone, at: 2000))
        XCTAssertEqual(rest.phase, .rest)
        XCTAssertEqual(rest.current?.setNo, 2)
        XCTAssertEqual(rest.current?.warmup, true)
        XCTAssertEqual(rest.rest?.targetSec, 120)
    }

    func testOfflinePlusThirtyPauseResume() throws {
        let screen = WatchScreen(snapshot: try snapshot("rest before a warm-up"), watchMinusPhoneMs: 0)
        let longer = try XCTUnwrap(screen.after(.extendRest, at: 1_763_600_130_000))
        XCTAssertEqual(longer.rest, RestCountdown(clock: .running(endsAt: 1_763_600_210_000), targetSec: 120))
        let paused = try XCTUnwrap(longer.after(.pause, at: 1_763_600_200_000))
        XCTAssertTrue(paused.paused)
        XCTAssertEqual(paused.rest?.clock, .frozen(remainingMs: 10_000))
        XCTAssertNil(paused.after(.extendRest, at: 1), "paused offers Resume only")
        let resumed = try XCTUnwrap(paused.after(.resume, at: 5_000_000))
        XCTAssertFalse(resumed.paused)
        XCTAssertEqual(resumed.rest?.clock, .running(endsAt: 5_010_000))
    }

    func testOfflinePauseDuringASet() throws {
        let screen = WatchScreen(snapshot: try snapshot("exercise, one-sided"), watchMinusPhoneMs: 0)
        let paused = try XCTUnwrap(screen.after(.pause, at: 10))
        XCTAssertTrue(paused.paused)
        XCTAssertEqual(paused.primaryAction, .resume)
        XCTAssertEqual(paused.after(.resume, at: 20)?.primaryAction, .nextSide)
    }

    func testOfflineSkipWaitsForThePhone() throws {
        let screen = WatchScreen(snapshot: try snapshot("rest before a warm-up"), watchMinusPhoneMs: 0)
        let skipped = try XCTUnwrap(screen.after(.skipExercise, at: 10))
        XCTAssertEqual(skipped.phase, .waiting)
        XCTAssertNil(skipped.current)
        XCTAssertNil(skipped.rest)
        XCTAssertEqual(WatchEventType.allCases.filter(skipped.offers), [])
    }

    func testStepsNotOfferedChangeNothing() throws {
        let screen = WatchScreen(snapshot: try snapshot("exercise, one-sided"), watchMinusPhoneMs: 0)
        XCTAssertNil(screen.after(.setDone, at: 1))
        XCTAssertNil(screen.after(.startSet, at: 1))
        XCTAssertNil(WatchScreen.idle.after(.setDone, at: 1))
    }

    // MARK: Clock

    func testClockOffsetIsTheSmallestRecentGap() {
        var c = SnapshotClock()
        XCTAssertEqual(c.watchMinusPhoneMs, 0, "no pair yet: the clocks are taken as equal")
        c.note(sentAt: 1000, receivedAt: 4000) // late (application context)
        XCTAssertEqual(c.watchMinusPhoneMs, 3000)
        c.note(sentAt: 2000, receivedAt: 2150)
        XCTAssertEqual(c.watchMinusPhoneMs, 150)
        for i in 0..<8 { c.note(sentAt: Double(10_000 + i), receivedAt: Double(10_400 + i)) }
        XCTAssertEqual(c.watchMinusPhoneMs, 400, "only the newest 8 pairs count")
        c.note(sentAt: .nan, receivedAt: 1)
        XCTAssertEqual(c.watchMinusPhoneMs, 400)
    }
}
