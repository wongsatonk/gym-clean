import Foundation
import XCTest
@testable import GymWatchCore

/// The tap-event queue lives in storage until the phone acks each id (SPEC M14 goal 3), so it
/// survives the watch app being closed. Only tap events are stored, never heart rate.
final class EventQueueTests: XCTestCase {
    private func event(_ n: Int, _ type: WatchEventType = .setDone) -> WatchEvent {
        WatchEvent(id: "id-\(n)", type: type, basedOnRev: 100, watchT: Double(1000 + n))
    }

    func testAppendSavesAndAReloadKeepsTheOrder() {
        let store = MemoryEventStore()
        var q = EventQueue(store: store)
        q.append(event(1))
        q.append(event(2, .startSet))
        XCTAssertNotNil(store.data)
        let reloaded = EventQueue(store: store)
        XCTAssertEqual(reloaded.items, [event(1), event(2, .startSet)])
    }

    func testAckRemovesOnlyThoseIds() {
        let store = MemoryEventStore()
        var q = EventQueue(store: store)
        for i in 1...3 { q.append(event(i)) }
        q.remove(ids: ["id-2", "unknown"])
        XCTAssertEqual(q.items.map(\.id), ["id-1", "id-3"])
        XCTAssertEqual(EventQueue(store: store).items.map(\.id), ["id-1", "id-3"])
        q.remove(ids: ["id-1", "id-3"])
        XCTAssertTrue(EventQueue(store: store).items.isEmpty)
    }

    func testTheSameIdIsKeptOnce() {
        var q = EventQueue(store: MemoryEventStore())
        q.append(event(1))
        q.append(event(1))
        XCTAssertEqual(q.items.count, 1)
    }

    func testCorruptStorageStartsEmpty() {
        let store = MemoryEventStore()
        store.data = Data("not json".utf8)
        XCTAssertTrue(EventQueue(store: store).items.isEmpty)
    }

    func testTheQueueIsBounded() {
        var q = EventQueue(store: MemoryEventStore())
        for i in 0..<(EventQueue.maxItems + 5) { q.append(event(i)) }
        XCTAssertEqual(q.items.count, EventQueue.maxItems)
        XCTAssertEqual(q.items.first?.id, "id-5", "the oldest go first")
    }

    func testUserDefaultsStoreRoundTrip() throws {
        let suite = "GymWatchCoreTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        var q = EventQueue(store: UserDefaultsEventStore(defaults: defaults))
        q.append(event(7, .nextSide))
        XCTAssertEqual(EventQueue(store: UserDefaultsEventStore(defaults: defaults)).items, [event(7, .nextSide)])
    }
}
