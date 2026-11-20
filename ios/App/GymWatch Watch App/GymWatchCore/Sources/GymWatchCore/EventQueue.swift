import Foundation

/// Where the tap-event queue is kept. Production: `UserDefaultsEventStore` (the watch app's own
/// container); tests: `MemoryEventStore`. Only tap events (ids, types, revs, tap times) go here,
/// never heart rate.
public protocol EventStore: AnyObject {
    func load() -> Data?
    func save(_ data: Data)
}

public final class MemoryEventStore: EventStore {
    public var data: Data?

    public init(data: Data? = nil) {
        self.data = data
    }

    public func load() -> Data? { data }
    public func save(_ data: Data) { self.data = data }
}

public final class UserDefaultsEventStore: EventStore {
    public static let key = "GymWatch.eventQueue.v1"
    private let defaults: UserDefaults

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    public func load() -> Data? { defaults.data(forKey: Self.key) }
    public func save(_ data: Data) { defaults.set(data, forKey: Self.key) }
}

/// Taps not yet acknowledged by the phone, oldest first, saved after every change so they survive
/// the watch app being closed (SPEC M14 goal 3). The phone acks every id it handled (applied,
/// duplicate, stale or ignored), so the queue empties once the link is back.
public struct EventQueue {
    /// A full day of taps is well under this; the oldest go first past it.
    public static let maxItems = 200

    public private(set) var items: [WatchEvent]
    private let store: EventStore

    public init(store: EventStore) {
        self.store = store
        items = store.load().flatMap { try? JSONDecoder().decode([WatchEvent].self, from: $0) } ?? []
    }

    public mutating func append(_ event: WatchEvent) {
        guard !items.contains(where: { $0.id == event.id }) else { return }
        items.append(event)
        if items.count > Self.maxItems { items.removeFirst(items.count - Self.maxItems) }
        persist()
    }

    public mutating func remove(ids: [String]) {
        let drop = Set(ids)
        let before = items.count
        items.removeAll { drop.contains($0.id) }
        if items.count != before { persist() }
    }

    public func contains(id: String) -> Bool {
        items.contains { $0.id == id }
    }

    private func persist() {
        if let data = try? JSONEncoder().encode(items) { store.save(data) }
    }
}
