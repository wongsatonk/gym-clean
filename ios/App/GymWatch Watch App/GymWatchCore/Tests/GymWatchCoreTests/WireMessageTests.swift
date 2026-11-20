import Foundation
import XCTest
@testable import GymWatchCore

/// What the watch sends must be exactly what src/native/watch.ts `parseWatchMessage` and
/// src/core/watch/protocol.ts `watchEventToSession` expect (fixture `watchToPhone`); what the
/// phone plugin sends (fixture `phoneToWatch`) must decode here.
final class WireMessageTests: XCTestCase {
    func testExtendRestMatchesThePhone() throws {
        let sec = try XCTUnwrap(try WireFixture.load()["extendRestSec"] as? Double)
        XCTAssertEqual(WatchWire.extendRestSec, sec)
    }

    func testSetDoneEventEncodesLikeTheFixture() throws {
        let e = WatchEvent(id: "4E3C1C9A-6E0B-4F7E-9A51-0C2B7F1D8E01", type: .setDone, basedOnRev: 1_763_600_000_012, watchT: 1_763_600_150_250)
        XCTAssertWireEqual(WatchWireMessage.event(e).wire, try WireFixture.watchToPhone(named: "Set done"))
    }

    func testNextSideEventEncodesLikeTheFixture() throws {
        let e = WatchEvent(id: "4E3C1C9A-6E0B-4F7E-9A51-0C2B7F1D8E02", type: .nextSide, basedOnRev: 1_763_600_000_007, watchT: 1_763_600_070_000)
        XCTAssertWireEqual(WatchWireMessage.event(e).wire, try WireFixture.watchToPhone(named: "Next arm"))
    }

    func testRevIsSentAsAnInteger() throws {
        let e = WatchEvent(id: "a", type: .pause, basedOnRev: 1_763_600_000_012, watchT: 5)
        let wire = WatchWireMessage.event(e).wire
        let data = try JSONSerialization.data(withJSONObject: wire)
        let text = try XCTUnwrap(String(data: data, encoding: .utf8))
        XCTAssertTrue(text.contains("\"basedOnRev\":1763600000012"), text)
    }

    func testEventTypesAreThePhoneOnes() {
        XCTAssertEqual(WatchEventType.allCases.map(\.rawValue),
                       ["SET_DONE", "START_SET", "EXTEND_REST", "PAUSE", "RESUME", "SKIP_EXERCISE", "NEXT_SIDE"])
    }

    func testHeartRateBatchEncodesLikeTheFixture() throws {
        let m = WatchWireMessage.hr([HrSample(t: 1_763_600_150_000, bpm: 121), HrSample(t: 1_763_600_155_000, bpm: 118.5)])
        XCTAssertWireEqual(m.wire, try WireFixture.watchToPhone(named: "heart-rate"))
    }

    func testHelloEncodesLikeTheFixture() throws {
        let granted = WatchWireMessage.hello(WatchHello(watchNow: 1_763_600_000_900, appVersion: "1.17.0", healthAccess: .granted))
        XCTAssertWireEqual(granted.wire, try WireFixture.watchToPhone(named: "hello with Health"))
        let notAsked = WatchWireMessage.hello(WatchHello(watchNow: 1_763_600_000_900, appVersion: "1.17.0", healthAccess: .notAsked))
        XCTAssertWireEqual(notAsked.wire, try WireFixture.watchToPhone(named: "hello before Health"))
    }

    func testHelloWithoutHealthAccessLeavesTheKeyOut() {
        let m = WatchWireMessage.hello(WatchHello(watchNow: 1, appVersion: "1.17.0", healthAccess: nil))
        XCTAssertNil(m.wire["healthAccess"])
    }

    func testHelloVersionIsKeptShort() {
        // parseWatchMessage drops a hello whose appVersion is empty or over 32 characters.
        let long = WatchHello(watchNow: 1, appVersion: String(repeating: "9", count: 40), healthAccess: nil)
        XCTAssertEqual((WatchWireMessage.hello(long).wire["appVersion"] as? String)?.count, 32)
        let empty = WatchHello(watchNow: 1, appVersion: "", healthAccess: nil)
        XCTAssertEqual(WatchWireMessage.hello(empty).wire["appVersion"] as? String, "0")
    }

    func testEverythingSentIsPlistSafe() {
        let msgs: [WatchWireMessage] = [
            .event(WatchEvent(id: "x", type: .resume, basedOnRev: 3, watchT: 4)),
            .hr([HrSample(t: 1, bpm: 60)]),
            .hello(WatchHello(watchNow: 1, appVersion: "1", healthAccess: .denied)),
        ]
        for m in msgs {
            XCTAssertTrue(PropertyListSerialization.propertyList(m.wire, isValidFor: .binary), "\(m)")
        }
    }

    func testPhoneSnapshotEnvelopeDecodes() throws {
        let fixture = try WireFixture.load()
        let p2w = try XCTUnwrap(fixture["phoneToWatch"] as? [String: Any])
        let env = try XCTUnwrap(p2w["snapshotEnvelope"] as? [String: Any])
        guard case let .snapshot(s)? = PhoneMessage(wire: env) else { return XCTFail("not a snapshot") }
        XCTAssertEqual(s.rev, 1_763_600_000_007)
        XCTAssertEqual(s.current?.side?.first, true)
    }

    func testPhoneAckEnvelopeDecodes() throws {
        let fixture = try WireFixture.load()
        let p2w = try XCTUnwrap(fixture["phoneToWatch"] as? [String: Any])
        let env = try XCTUnwrap(p2w["ackEnvelope"] as? [String: Any])
        let ids = try XCTUnwrap(p2w["ackIds"] as? [String])
        XCTAssertEqual(PhoneMessage(wire: env), .ack(ids))
    }

    func testJunkFromThePhoneIsDropped() {
        XCTAssertNil(PhoneMessage(wire: [:]))
        XCTAssertNil(PhoneMessage(wire: ["kind": "snapshot", "snapshot": ["v": 2]]))
        XCTAssertNil(PhoneMessage(wire: ["kind": "ack", "ids": []]))
        XCTAssertNil(PhoneMessage(wire: ["kind": "ack", "ids": [1, 2]]))
        XCTAssertNil(PhoneMessage(wire: ["kind": "hello"]))
    }

    func testEventPersistsAsJSON() throws {
        let e = WatchEvent(id: "id-1", type: .extendRest, basedOnRev: 9, watchT: 10.5)
        let data = try JSONEncoder().encode([e])
        XCTAssertEqual(try JSONDecoder().decode([WatchEvent].self, from: data), [e])
    }
}
