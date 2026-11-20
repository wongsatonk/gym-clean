import Foundation
import XCTest
@testable import GymWatchCore

/// The watch's whole conversation with the phone: snapshots in, taps out (live when reachable,
/// queued otherwise), acks, hello, heart rate, link state, relaunch with a non-empty queue, and
/// "the next snapshot wins" over offline taps.
final class WatchRemoteTests: XCTestCase {
    private var store: MemoryEventStore!
    private var ids = 0

    override func setUp() {
        super.setUp()
        store = MemoryEventStore()
        ids = 0
    }

    private func nextId() -> String {
        ids += 1
        return "evt-\(ids)"
    }

    private func remote() -> WatchRemote { WatchRemote(store: store, appVersion: "1.17.0") }

    private func envelope(_ prefix: String, _ edit: (inout [String: Any]) -> Void = { _ in }) throws -> [String: Any] {
        var wire = try WireFixture.snapshotWire(named: prefix)
        edit(&wire)
        return ["kind": "snapshot", "snapshot": wire]
    }

    /// Bench, set 1 of 3, lookahead set 2 after 120 s rest; rev 500, sent at 1_000_000.
    private func benchEnvelope(rev: Int64 = 500, sentAt: Double = 1_000_000,
                               _ edit: (inout [String: Any]) -> Void = { _ in }) throws -> [String: Any] {
        try envelope("exercise, one-sided") {
            $0["rev"] = rev
            $0["sentAt"] = sentAt
            $0["current"] = ["name": "Bench", "setNo": 1, "setCount": 3, "repsText": "5 reps", "weightText": "60 kg"]
            $0["next"] = ["name": "Bench", "setNo": 2, "setCount": 3, "repsText": "5 reps", "weightText": "60 kg", "restSec": 120]
            edit(&$0)
        }
    }

    private func events(_ out: [Outgoing]) -> [(WatchEvent, Outgoing.Route)] {
        out.compactMap { o in
            if case let .event(e) = o.message { return (e, o.route) }
            return nil
        }
    }

    // MARK: Snapshots

    func testStartsIdleAndShowsTheIdleDayName() throws {
        var r = remote()
        XCTAssertEqual(r.screen.phase, .idle)
        XCTAssertNil(r.screen.dayName)
        XCTAssertTrue(r.receive(wire: try envelope("idle"), at: 1))
        XCTAssertEqual(r.screen.phase, .idle)
        XCTAssertEqual(r.screen.dayName, "Push A")
        XCTAssertFalse(r.showNotConnected, "idle: no 'Not connected' line")
    }

    func testOlderOrSameRevIsIgnored() throws {
        var r = remote()
        XCTAssertTrue(r.receive(wire: try benchEnvelope(rev: 500), at: 1_000_100))
        XCTAssertFalse(r.receive(wire: try benchEnvelope(rev: 500), at: 1_000_200), "the same rev twice (message + context)")
        XCTAssertFalse(r.receive(wire: try envelope("idle") { $0["rev"] = 499 }, at: 1_000_300))
        XCTAssertEqual(r.screen.phase, .exercise)
    }

    func testJunkFromThePhoneChangesNothing() {
        var r = remote()
        XCTAssertFalse(r.receive(wire: ["kind": "snapshot", "snapshot": ["v": 1]], at: 1))
        XCTAssertFalse(r.receive(wire: ["hello": 1], at: 1))
        XCTAssertEqual(r.screen, .idle)
    }

    // MARK: Taps

    func testTapWhileReachableGoesLiveAndIsQueuedUntilAcked() throws {
        var r = remote()
        _ = r.setLink(.reachable, at: 0)
        _ = r.receive(wire: try benchEnvelope(), at: 1_000_050)
        let result = try XCTUnwrap(r.tap(.setDone, at: 1_010_000.4, id: nextId()))
        XCTAssertEqual(result.event, WatchEvent(id: "evt-1", type: .setDone, basedOnRev: 500, watchT: 1_010_000))
        XCTAssertEqual(result.outgoing, [Outgoing(message: .event(result.event), route: .live)])
        XCTAssertEqual(result.haptic, .setDone)
        XCTAssertEqual(r.screen.phase, .rest, "the watch moves on at once")
        XCTAssertEqual(r.pending, [result.event])
        XCTAssertFalse(r.willSync, "reachable: no 'will sync'")
        XCTAssertTrue(r.receive(wire: ["kind": "ack", "ids": ["evt-1"]], at: 1_010_100))
        XCTAssertEqual(r.pending, [])
        XCTAssertNil(store.data.flatMap { try? JSONDecoder().decode([WatchEvent].self, from: $0) }?.first)
    }

    func testOnlyOfferedTapsMakeEvents() throws {
        var r = remote()
        XCTAssertNil(r.tap(.setDone, at: 1, id: nextId()), "idle: nothing to tap")
        _ = r.receive(wire: try envelope("exercise, one-sided"), at: 1)
        XCTAssertNil(r.tap(.setDone, at: 2, id: nextId()), "first side: Next arm, not Set done")
        XCTAssertNotNil(r.tap(.nextSide, at: 3, id: nextId()))
        XCTAssertEqual(r.pending.map(\.type), [.nextSide])
    }

    func testOfflineTapsAreQueuedForTransferAndSayWillSync() throws {
        var r = remote()
        _ = r.setLink(.notReachable, at: 0)
        _ = r.receive(wire: try benchEnvelope(), at: 1_000_050)
        let done = try XCTUnwrap(r.tap(.setDone, at: 1_010_000, id: nextId()))
        XCTAssertEqual(done.outgoing, [Outgoing(message: .event(done.event), route: .queued)])
        XCTAssertEqual(r.screen.phase, .rest)
        XCTAssertEqual(r.screen.current?.setNo, 2, "one-step lookahead")
        XCTAssertTrue(r.screen.isLocal)
        XCTAssertTrue(r.willSync)
        XCTAssertTrue(r.showNotConnected)
        let start = try XCTUnwrap(r.tap(.startSet, at: 1_020_000, id: nextId()))
        XCTAssertEqual(start.event.basedOnRev, 500, "every offline tap is based on the last rev the watch got")
        XCTAssertNil(start.haptic)
        XCTAssertEqual(r.pending.map(\.type), [.setDone, .startSet])
    }

    func testReconnectSendsHelloThenTheQueueInOrderOverLiveMessages() throws {
        var r = remote()
        _ = r.setLink(.notReachable, at: 0)
        _ = r.receive(wire: try benchEnvelope(), at: 1_000_050)
        _ = r.tap(.setDone, at: 1_010_000, id: nextId())
        _ = r.tap(.startSet, at: 1_020_000, id: nextId())
        let out = r.setLink(.reachable, at: 1_030_000, healthAccess: .notAsked)
        XCTAssertEqual(out.first, Outgoing(message: .hello(WatchHello(watchNow: 1_030_000, appVersion: "1.17.0", healthAccess: .notAsked)), route: .live))
        XCTAssertEqual(events(out).map { $0.0.id }, ["evt-1", "evt-2"])
        XCTAssertTrue(events(out).allSatisfy { $0.1 == .live })
        XCTAssertEqual(r.setLink(.reachable, at: 1_030_001), [], "no change, nothing re-sent")
    }

    func testSnapshotAfterOfflineTapsWins() throws {
        var r = remote()
        _ = r.setLink(.notReachable, at: 0)
        _ = r.receive(wire: try benchEnvelope(), at: 1_000_050)
        _ = r.tap(.setDone, at: 1_010_000, id: nextId())
        XCTAssertEqual(r.screen.phase, .rest)
        _ = r.setLink(.reachable, at: 1_020_000)
        // The phone had already moved on by itself (e.g. Set done tapped there too): its snapshot
        // is what the watch shows, even if it disagrees with the offline step.
        XCTAssertTrue(r.receive(wire: try benchEnvelope(rev: 501, sentAt: 1_019_000) {
            $0["current"] = ["name": "Bench", "setNo": 3, "setCount": 3, "repsText": "5 reps", "weightText": "60 kg"]
        }, at: 1_020_100))
        XCTAssertEqual(r.screen.phase, .exercise)
        XCTAssertEqual(r.screen.current?.setNo, 3)
        XCTAssertFalse(r.screen.isLocal)
        XCTAssertEqual(r.pending.count, 1, "still waiting for the ack")
        _ = r.receive(wire: ["kind": "ack", "ids": ["evt-1"]], at: 1_020_200)
        XCTAssertTrue(r.pending.isEmpty)
    }

    func testRelaunchWithANonEmptyQueueSendsItWhenReachable() throws {
        do {
            var first = remote()
            _ = first.setLink(.notReachable, at: 0)
            _ = first.receive(wire: try benchEnvelope(), at: 1_000_050)
            _ = first.tap(.setDone, at: 1_010_000, id: nextId())
            _ = first.tap(.extendRest, at: 1_011_000, id: nextId())
        }
        // The watch app was closed and opened again: same storage, new memory.
        var again = remote()
        XCTAssertEqual(again.pending.map(\.id), ["evt-1", "evt-2"])
        XCTAssertEqual(again.screen, .idle, "nothing shown until the phone's context arrives")
        _ = again.receive(wire: try benchEnvelope(rev: 500), at: 1_050_000)
        let out = again.setLink(.reachable, at: 1_060_000)
        XCTAssertEqual(events(out).map { $0.0.id }, ["evt-1", "evt-2"])
        XCTAssertEqual(events(out).map { $0.0.type }, [.setDone, .extendRest])
    }

    func testLiveSendFailureFallsBackToTransfer() throws {
        var r = remote()
        _ = r.setLink(.reachable, at: 0)
        _ = r.receive(wire: try benchEnvelope(), at: 1_000_050)
        let tap = try XCTUnwrap(r.tap(.pause, at: 1_000_500, id: nextId()))
        XCTAssertEqual(r.liveSendFailed(.event(tap.event)), [Outgoing(message: .event(tap.event), route: .queued)])
        XCTAssertEqual(r.liveSendFailed(.event(WatchEvent(id: "acked-already", type: .pause, basedOnRev: 1, watchT: 1))), [])
    }

    // MARK: Hello

    func testHelloCarriesTheHealthAccess() {
        var r = remote()
        _ = r.setLink(.notReachable, at: 0)
        XCTAssertEqual(r.hello(at: 5, healthAccess: .denied),
                       Outgoing(message: .hello(WatchHello(watchNow: 5, appVersion: "1.17.0", healthAccess: .denied)), route: .queued))
        _ = r.setLink(.reachable, at: 6)
        XCTAssertEqual(r.hello(at: 7, healthAccess: nil).route, .live)
    }

    // MARK: Heart rate

    func testHeartRateGoesLiveOnlyAndNeverToStorage() throws {
        var r = remote()
        _ = r.setLink(.notReachable, at: 0)
        _ = r.receive(wire: try benchEnvelope(), at: 1_000_050)
        XCTAssertEqual(r.addHeartRate([HrSample(t: 1_000_100, bpm: 120)], at: 1_000_100), [])
        XCTAssertNil(store.data, "heart rate is never written to storage")
        let out = r.setLink(.reachable, at: 1_001_000)
        XCTAssertTrue(out.contains(Outgoing(message: .hr([HrSample(t: 1_000_100, bpm: 120)]), route: .live)))
        XCTAssertFalse(out.contains { $0.route == .queued })
    }

    func testHeartRateIsBatchedByTick() throws {
        var r = remote()
        _ = r.setLink(.reachable, at: 0)
        _ = r.receive(wire: try benchEnvelope(), at: 1_000_050)
        XCTAssertEqual(r.addHeartRate([HrSample(t: 1, bpm: 100)], at: 1_000_000).count, 1)
        XCTAssertEqual(r.addHeartRate([HrSample(t: 2, bpm: 101)], at: 1_001_000), [])
        XCTAssertEqual(r.tick(at: 1_005_000).outgoing, [Outgoing(message: .hr([HrSample(t: 2, bpm: 101)]), route: .live)])
    }

    func testHeartRateOffInTheAppSendsNothing() throws {
        var r = remote()
        _ = r.setLink(.reachable, at: 0)
        _ = r.receive(wire: try envelope("rest before a warm-up"), at: 1) // hrInApp false
        XCTAssertEqual(r.addHeartRate([HrSample(t: 1, bpm: 100)], at: 2), [])
        XCTAssertEqual(r.tick(at: 99_999).outgoing, [])
    }

    func testHeartRateFailedLiveSendIsKeptForTheNextBatch() throws {
        var r = remote()
        _ = r.setLink(.reachable, at: 0)
        _ = r.receive(wire: try benchEnvelope(), at: 1_000_050)
        let samples = [HrSample(t: 1, bpm: 100)]
        _ = r.addHeartRate(samples, at: 1_000_000)
        XCTAssertEqual(r.liveSendFailed(.hr(samples)), [], "heart rate is never handed to a stored transfer")
        _ = r.setLink(.notReachable, at: 1_000_001)
        XCTAssertTrue(r.setLink(.reachable, at: 1_000_002).contains(Outgoing(message: .hr(samples), route: .live)))
    }

    func testANewSessionOrIdleDropsTheBuffer() throws {
        var r = remote()
        _ = r.setLink(.notReachable, at: 0)
        _ = r.receive(wire: try benchEnvelope(), at: 1_000_050)
        _ = r.addHeartRate([HrSample(t: 1, bpm: 100)], at: 1_000_100)
        _ = r.receive(wire: try envelope("idle") { $0["rev"] = 900 }, at: 1_000_200)
        let out = r.setLink(.reachable, at: 1_000_300)
        XCTAssertFalse(out.contains { if case .hr = $0.message { return true } else { return false } })
    }

    // MARK: Haptics + link

    func testTickPlaysTheRestCues() throws {
        var r = remote()
        _ = r.setLink(.reachable, at: 0)
        _ = r.receive(wire: try envelope("rest before a warm-up"), at: 1_763_600_120_000) // ends …180000 on the watch
        XCTAssertEqual(r.tick(at: 1_763_600_169_800).haptics, [])
        XCTAssertEqual(r.tick(at: 1_763_600_170_200).haptics, [.tenSecondsLeft])
        XCTAssertEqual(r.tick(at: 1_763_600_179_900).haptics, [])
        XCTAssertEqual(r.tick(at: 1_763_600_180_300).haptics, [.restEnd])
        XCTAssertEqual(r.tick(at: 1_763_600_181_000).haptics, [])
    }

    func testLinkStates() throws {
        var r = remote()
        XCTAssertEqual(r.link, .inactive)
        _ = r.receive(wire: try benchEnvelope(), at: 1)
        XCTAssertTrue(r.showNotConnected)
        _ = r.setLink(.reachable, at: 2)
        XCTAssertFalse(r.showNotConnected)
        _ = r.setLink(.notReachable, at: 3)
        XCTAssertTrue(r.showNotConnected)
        XCTAssertFalse(r.willSync, "nothing queued")
    }
}
