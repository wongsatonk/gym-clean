import Foundation
import XCTest
@testable import GymWatchBridgeCore

/// The iPhone plugin's pure part against the shared wire fixture: the `status()` reply that
/// src/native/watch.ts `mapWatchStatus` reads, the envelopes the watch decodes (GymWatchCore
/// `PhoneMessage`), what is passed on to JavaScript, and the WCSession lifecycle.
final class WatchLinkStatusTests: XCTestCase {
    func testEveryFixtureStatusCase() throws {
        let cases = try XCTUnwrap(try WireFixture.load()["status"] as? [[String: Any]])
        XCTAssertEqual(cases.count, 6)
        for c in cases {
            let name = c["name"] as? String ?? "?"
            let f = try XCTUnwrap(c["flags"] as? [String: Any])
            let flags = WatchLinkFlags(
                supported: try XCTUnwrap(f["supported"] as? Bool),
                activation: try XCTUnwrap((f["activation"] as? String).flatMap(WatchActivation.init(rawValue:))),
                paired: try XCTUnwrap(f["paired"] as? Bool),
                installed: try XCTUnwrap(f["installed"] as? Bool),
                reachable: try XCTUnwrap(f["reachable"] as? Bool))
            let reply = try XCTUnwrap(c["reply"] as? [String: Any])
            XCTAssertWireEqual(WatchLinkStatus(flags).bridgeDictionary, reply, name)
        }
    }

    func testActivationFromWCSessionRawValues() {
        // WCSessionActivationState: notActivated 0, inactive 1, activated 2.
        XCTAssertEqual(WatchActivation(sessionState: 0), .notActivated)
        XCTAssertEqual(WatchActivation(sessionState: 1), .inactive)
        XCTAssertEqual(WatchActivation(sessionState: 2), .activated)
        XCTAssertEqual(WatchActivation(sessionState: 99), .notActivated)
    }

    func testUnpairedNeverReportsInstalledOrReachable() {
        let s = WatchLinkStatus(WatchLinkFlags(supported: true, activation: .activated, paired: false, installed: true, reachable: true))
        XCTAssertEqual(s, WatchLinkStatus(supported: true, activated: true, paired: false, installed: false, reachable: false))
        let notInstalled = WatchLinkStatus(WatchLinkFlags(supported: true, activation: .activated, paired: true, installed: false, reachable: true))
        XCTAssertFalse(notInstalled.reachable)
    }
}

final class PhoneEnvelopeTests: XCTestCase {
    private func p2w() throws -> [String: Any] {
        try XCTUnwrap(try WireFixture.load()["phoneToWatch"] as? [String: Any])
    }

    func testSnapshotEnvelopeMatchesTheFixture() throws {
        let fixture = try p2w()
        let index = try XCTUnwrap(fixture["snapshotEnvelopeOf"] as? Int)
        let snaps = try XCTUnwrap(try WireFixture.load()["snapshots"] as? [[String: Any]])
        let wire = try XCTUnwrap(snaps[index]["wire"] as? [String: Any])
        let env = try XCTUnwrap(PhoneEnvelope.snapshot(wire))
        XCTAssertWireEqual(env, try XCTUnwrap(fixture["snapshotEnvelope"] as? [String: Any]))
    }

    func testEveryFixtureSnapshotIsAcceptedAndPlistSafe() throws {
        let snaps = try XCTUnwrap(try WireFixture.load()["snapshots"] as? [[String: Any]])
        for s in snaps {
            let env = try XCTUnwrap(PhoneEnvelope.snapshot(try XCTUnwrap(s["wire"] as? [String: Any])))
            XCTAssertTrue(PropertyListSerialization.propertyList(env, isValidFor: .binary), "\(s["name"] ?? "?")")
        }
    }

    func testSnapshotOfAnotherVersionIsRefused() {
        XCTAssertNil(PhoneEnvelope.snapshot(["v": 2, "rev": 1]))
        XCTAssertNil(PhoneEnvelope.snapshot(["rev": 1]))
    }

    func testNullsAndNonFiniteNumbersAreDroppedAtEveryLevel() throws {
        let raw: [String: Any] = [
            "v": 1, "sessionId": NSNull(), "sentAt": Double.nan,
            "summary": ["sets": 3, "avgBpm": NSNull()],
            "list": [1, NSNull(), Double.infinity, "a"],
        ]
        let env = try XCTUnwrap(PhoneEnvelope.snapshot(raw))
        let snap = try XCTUnwrap(env["snapshot"] as? [String: Any])
        XCTAssertWireEqual(snap, ["v": 1, "summary": ["sets": 3], "list": [1, "a"]])
        XCTAssertTrue(PropertyListSerialization.propertyList(env, isValidFor: .binary))
    }

    func testAckEnvelopeMatchesTheFixture() throws {
        let fixture = try p2w()
        let ids = try XCTUnwrap(fixture["ackIds"] as? [String])
        XCTAssertWireEqual(try XCTUnwrap(PhoneEnvelope.ack(ids)), try XCTUnwrap(fixture["ackEnvelope"] as? [String: Any]))
    }

    func testAckKeepsValidIdsOnceInOrder() throws {
        let long = String(repeating: "x", count: 65)
        let env = try XCTUnwrap(PhoneEnvelope.ack(["b", 3, "", long, "a", "b"]))
        XCTAssertEqual(env["ids"] as? [String], ["b", "a"])
        XCTAssertNil(PhoneEnvelope.ack([]))
        XCTAssertNil(PhoneEnvelope.ack([1, ""]))
    }

    func testRoutes() {
        XCTAssertEqual(PhoneEnvelope.snapshotRoutes(reachable: true), [.applicationContext, .message])
        XCTAssertEqual(PhoneEnvelope.snapshotRoutes(reachable: false), [.applicationContext])
        XCTAssertEqual(PhoneEnvelope.ackRoute(reachable: true), .message)
        XCTAssertEqual(PhoneEnvelope.ackRoute(reachable: false), .userInfo)
    }
}

final class WatchInboundTests: XCTestCase {
    func testEveryFixtureWatchMessagePassesThroughUnchanged() throws {
        let all = try XCTUnwrap(try WireFixture.load()["watchToPhone"] as? [[String: Any]])
        XCTAssertFalse(all.isEmpty)
        for m in all {
            let wire = try XCTUnwrap(m["wire"] as? [String: Any])
            let out = try XCTUnwrap(WatchInbound.message(wire), "\(m["name"] ?? "?")")
            XCTAssertWireEqual(out, wire)
            XCTAssertTrue(JSONSerialization.isValidJSONObject(out))
        }
    }

    func testOnlyDictionariesWithAKindGoToJavaScript() {
        XCTAssertNil(WatchInbound.message([:]))
        XCTAssertNil(WatchInbound.message(["kind": 3]))
        XCTAssertNil(WatchInbound.message(["kind": ""]))
    }

    func testValuesJavaScriptCannotTakeAreDropped() throws {
        let out = try XCTUnwrap(WatchInbound.message(["kind": "hr", "when": Date(), "blob": Data([1]), "samples": [["t": 1, "bpm": 60]]]))
        XCTAssertWireEqual(out, ["kind": "hr", "samples": [["t": 1, "bpm": 60]]])
    }

    func testInboxHoldsMessagesUntilDrainedAndIsBounded() {
        var inbox = WatchInbox()
        inbox.append(["kind": "hello"])
        inbox.append(["kind": "event"])
        XCTAssertEqual(inbox.drain().map { $0["kind"] as? String }, ["hello", "event"])
        XCTAssertTrue(inbox.drain().isEmpty)
        for i in 0..<(WatchInbox.maxItems + 3) { inbox.append(["kind": "event", "i": i]) }
        let kept = inbox.drain()
        XCTAssertEqual(kept.count, WatchInbox.maxItems)
        XCTAssertEqual(kept.first?["i"] as? Int, 3)
    }
}

final class SessionLifecycleTests: XCTestCase {
    func testDeactivateActivatesAgain() {
        // After a switch to another watch iOS deactivates the session; activating again connects
        // the new watch (Apple: "Supporting Communication with Multiple Apple Watches").
        XCTAssertEqual(SessionLifecycle.action(for: .deactivated), LifecycleAction(activateAgain: true, publishStatus: true))
    }

    func testOtherChangesOnlyPublishTheStatus() {
        for e: SessionLifecycleEvent in [.activationCompleted(.activated), .activationCompleted(.notActivated), .becameInactive,
                                         .reachabilityChanged, .watchStateChanged] {
            XCTAssertEqual(SessionLifecycle.action(for: e), LifecycleAction(activateAgain: false, publishStatus: true), "\(e)")
        }
    }
}
