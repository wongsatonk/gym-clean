import Foundation
import XCTest
@testable import GymWatchCore

/// Snapshot v1 as the phone sends it (src/native/watch.ts `toWire` of src/core/watch/protocol.ts
/// `watchSnapshot`): every fixture snapshot decodes, unknown fields are ignored, a missing
/// sessionId is nil, a broken snapshot is dropped as a whole.
final class SnapshotDecodeTests: XCTestCase {
    func testEveryFixtureSnapshotDecodes() throws {
        for (name, wire) in try WireFixture.snapshots() {
            let s = try XCTUnwrap(WatchSnapshot(wire: wire), name)
            XCTAssertEqual(s.v, 1, name)
            XCTAssertEqual(s.rev, (wire["rev"] as? NSNumber)?.int64Value, name)
        }
    }

    func testIdleWithoutSessionId() throws {
        let s = try XCTUnwrap(WatchSnapshot(wire: try WireFixture.snapshotWire(named: "idle")))
        XCTAssertEqual(s.phase, .idle)
        XCTAssertNil(s.sessionId)
        XCTAssertEqual(s.dayName, "Push A")
        XCTAssertFalse(s.paused)
        XCTAssertNil(s.current)
        XCTAssertNil(s.next)
        XCTAssertEqual(s.settings, SnapshotSettings(hrInApp: true, recoveryHint: true, saveToHealth: false))
    }

    func testOneSidedFirstSideAndUnknownFieldIgnored() throws {
        let s = try XCTUnwrap(WatchSnapshot(wire: try WireFixture.snapshotWire(named: "exercise, one-sided")))
        XCTAssertEqual(s.phase, .exercise)
        XCTAssertEqual(s.sessionId, "s-made-up-1")
        XCTAssertEqual(s.rev, 1_763_600_000_007)
        XCTAssertEqual(s.sentAt, 1_763_600_060_000)
        let cur = try XCTUnwrap(s.current)
        XCTAssertEqual(cur.name, "One-Arm Dumbbell Row")
        XCTAssertEqual(cur.setNo, 2)
        XCTAssertEqual(cur.setCount, 3)
        XCTAssertFalse(cur.warmup)
        XCTAssertEqual(cur.repsText, "8–12 reps")
        XCTAssertEqual(cur.weightText, "22.5 kg")
        XCTAssertEqual(cur.side, SideView(now: .right, label: "Right arm", nextButton: "Next arm", first: true))
        let next = try XCTUnwrap(s.next)
        XCTAssertEqual(next.restSec, 0)
        XCTAssertEqual(next.view.side, SideView(now: .left, label: "Left arm", nextButton: "Next arm", first: false))
        XCTAssertEqual(s.settings, SnapshotSettings(hrInApp: true, recoveryHint: false, saveToHealth: true))
    }

    func testRestWarmupAndLookahead() throws {
        let s = try XCTUnwrap(WatchSnapshot(wire: try WireFixture.snapshotWire(named: "rest before a warm-up")))
        XCTAssertEqual(s.phase, .rest)
        XCTAssertEqual(s.rest, SnapshotRest(endsAt: 1_763_600_180_000, targetSec: 90,
                                            readyLine: "Heart rate back down. Ready when you are."))
        XCTAssertEqual(s.current?.warmup, true)
        XCTAssertNil(s.current?.side)
        XCTAssertEqual(s.next?.restSec, 120)
        XCTAssertEqual(s.next?.view.repsText, "3 reps")
        XCTAssertFalse(s.settings.hrInApp)
    }

    func testPausedRestWithoutNext() throws {
        let s = try XCTUnwrap(WatchSnapshot(wire: try WireFixture.snapshotWire(named: "paused rest")))
        XCTAssertTrue(s.paused)
        XCTAssertNil(s.rest?.readyLine, "the back-down line comes only once the phone showed it")
        XCTAssertNil(s.next)
        XCTAssertEqual(s.rest?.targetSec, 60)
    }

    func testSideWithoutItsButtonWordIsLeftOut() throws {
        // The watch never makes up the first side's button word ("Next arm" / "Next leg").
        var wire = try WireFixture.snapshotWire(named: "exercise, one-sided")
        wire["current"] = ["name": "Row", "setNo": 1, "setCount": 3, "repsText": "8 reps", "weightText": "20 kg",
                           "side": ["now": "right", "label": "Right arm", "first": true]]
        let s = try XCTUnwrap(WatchSnapshot(wire: wire))
        XCTAssertNotNil(s.current)
        XCTAssertNil(s.current?.side)
    }

    func testLegWordAndAnEmptyReadyLineAreTakenAsSent() throws {
        var wire = try WireFixture.snapshotWire(named: "rest before a warm-up")
        wire["current"] = ["name": "Seated One-Leg Calf Raise", "setNo": 1, "setCount": 2, "repsText": "12 reps",
                           "weightText": "10 kg", "side": ["now": "left", "label": "Left leg", "nextButton": "Next leg", "first": true]]
        wire["rest"] = ["endsAt": 1_763_600_180_000, "targetSec": 90, "readyLine": ""]
        let s = try XCTUnwrap(WatchSnapshot(wire: wire))
        XCTAssertEqual(s.current?.side?.nextButton, "Next leg")
        XCTAssertNil(s.rest?.readyLine, "an empty line is no line")
        XCTAssertEqual(s.rest?.targetSec, 90)
    }

    func testSummaryWithoutHeartRate() throws {
        let s = try XCTUnwrap(WatchSnapshot(wire: try WireFixture.snapshotWire(named: "summary")))
        XCTAssertEqual(s.phase, .summary)
        XCTAssertEqual(s.summary, SnapshotSummary(sets: 12, minutes: 48, avgBpm: nil))
    }

    func testSummaryWithHeartRate() throws {
        var wire = try WireFixture.snapshotWire(named: "summary")
        wire["summary"] = ["sets": 12, "minutes": 48, "avgBpm": 117]
        XCTAssertEqual(WatchSnapshot(wire: wire)?.summary?.avgBpm, 117)
    }

    func testOtherVersionOrBrokenRequiredFieldIsDropped() throws {
        let good = try WireFixture.snapshotWire(named: "idle")
        for (key, value) in [("v", 2 as Any), ("rev", "7"), ("sentAt", Double.nan), ("phase", "warmup"), ("rev", 1.5)] {
            var bad = good
            bad[key] = value
            XCTAssertNil(WatchSnapshot(wire: bad), "\(key)=\(value)")
        }
        for key in ["v", "rev", "sentAt", "phase"] {
            var bad = good
            bad.removeValue(forKey: key)
            XCTAssertNil(WatchSnapshot(wire: bad), "missing \(key)")
        }
        var boolRev = good
        boolRev["rev"] = true
        XCTAssertNil(WatchSnapshot(wire: boolRev), "a boolean is not a number")
    }

    func testBrokenOptionalPartsAreLeftOut() throws {
        var wire = try WireFixture.snapshotWire(named: "exercise, one-sided")
        wire["current"] = ["name": "No numbers"]
        var next = try XCTUnwrap(wire["next"] as? [String: Any])
        next["side"] = ["now": "middle", "label": "?", "first": true]
        wire["next"] = next
        wire["settings"] = "junk"
        wire["sessionId"] = 42
        let s = try XCTUnwrap(WatchSnapshot(wire: wire))
        XCTAssertNil(s.current)
        XCTAssertNotNil(s.next)
        XCTAssertNil(s.next?.view.side, "an unknown side is left out, not the set")
        XCTAssertEqual(s.settings, .defaults)
        XCTAssertNil(s.sessionId)
    }

    func testDefaultsMatchTheSpecSwitches() {
        // SPEC M14: heart rate in the app on, recovery hint on, Save to Apple Health off.
        XCTAssertEqual(SnapshotSettings.defaults, SnapshotSettings(hrInApp: true, recoveryHint: true, saveToHealth: false))
    }

    func testDecodesFromJSONDataToo() throws {
        let wire = try WireFixture.snapshotWire(named: "rest before a warm-up")
        let data = try JSONSerialization.data(withJSONObject: wire)
        XCTAssertEqual(WatchSnapshot(json: data), WatchSnapshot(wire: wire))
    }
}
