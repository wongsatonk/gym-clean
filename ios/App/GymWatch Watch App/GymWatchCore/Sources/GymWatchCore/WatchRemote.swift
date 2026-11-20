import Foundation

/// The watch end of the link as WatchConnectivity reports it.
public enum LinkState: String, Sendable {
    /// Not activated yet (or no paired iPhone).
    case inactive
    /// Activated, the phone app is not reachable for live messages.
    case notReachable
    /// Live messages go through.
    case reachable
}

/// One thing to send. `live` = `sendMessage`; `queued` = `transferUserInfo` (the system keeps it
/// and delivers it later; device only, it never delivers in the Simulator).
public struct Outgoing: Equatable, Sendable {
    public enum Route: String, Sendable {
        case live, queued
    }

    public let message: WatchWireMessage
    public let route: Route

    public init(message: WatchWireMessage, route: Route) {
        self.message = message
        self.route = route
    }
}

public struct TapResult: Equatable, Sendable {
    public let event: WatchEvent
    public let outgoing: [Outgoing]
    public let haptic: HapticCue?
}

public struct TickResult: Equatable, Sendable {
    public let haptics: [HapticCue]
    public let outgoing: [Outgoing]
}

/// The watch app's model of the remote (M14 task 15): pure, driven by the app's WatchConnectivity
/// delegate, HealthKit and a UI tick, all on one queue. The phone stays the brain:
/// - snapshots in: shown as they are (`screen`), the newest `rev` wins, offline steps included;
/// - taps out: one `WatchEvent` per tap, based on the last snapshot's rev, kept in the persisted
///   queue until the phone acks it, sent live when reachable, else as a stored transfer, and all
///   again (live, in order) when the link comes back; the phone dedupes by id;
/// - offline the screen takes one step from the snapshot's lookahead (`WatchScreen.after`);
/// - heart rate: memory only, live only, about every 5 s.
public struct WatchRemote {
    public private(set) var screen: WatchScreen = .idle
    public private(set) var link: LinkState = .inactive
    /// The last snapshot applied (nil until the phone's first one).
    public private(set) var snapshot: WatchSnapshot?

    private var queue: EventQueue
    private var clock = SnapshotClock()
    private var hr = HrBuffer()
    private var lastTick: Double?
    private let appVersion: String

    public init(store: EventStore, appVersion: String) {
        queue = EventQueue(store: store)
        self.appVersion = appVersion
    }

    /// Taps the phone hasn't acked yet, oldest first.
    public var pending: [WatchEvent] { queue.items }

    /// "Not connected" line: a session is on and live messages don't go through.
    public var showNotConnected: Bool {
        link != .reachable && screen.phase != .idle
    }

    /// Taps waiting for the phone while it is out of reach.
    public var willSync: Bool {
        link != .reachable && !queue.items.isEmpty
    }

    // MARK: From the phone

    /// A dictionary from the phone (application context or live message). True when it changed
    /// something.
    @discardableResult
    public mutating func receive(wire: [String: Any], at now: Double) -> Bool {
        switch PhoneMessage(wire: wire) {
        case let .snapshot(s)?: return apply(s, at: now)
        case let .ack(ids)?:
            let before = queue.items.count
            queue.remove(ids: ids)
            return queue.items.count != before
        case nil: return false
        }
    }

    /// A newer snapshot replaces whatever the watch shows (also offline steps): the phone wins.
    @discardableResult
    public mutating func apply(_ s: WatchSnapshot, at now: Double) -> Bool {
        if let old = snapshot, s.rev <= old.rev { return false }
        if s.phase == .idle || (snapshot?.sessionId != nil && s.sessionId != snapshot?.sessionId) {
            hr.clear() // heart rate is kept for one session only
        }
        clock.note(sentAt: s.sentAt, receivedAt: now)
        snapshot = s
        screen = WatchScreen(snapshot: s, watchMinusPhoneMs: clock.watchMinusPhoneMs)
        return true
    }

    // MARK: Taps

    /// A tap on the watch at watch time `now` (epoch ms). Nil if this screen doesn't offer it.
    public mutating func tap(_ type: WatchEventType, at now: Double, id: String) -> TapResult? {
        guard let rev = snapshot?.rev, let moved = screen.after(type, at: now),
              !id.isEmpty, id.count <= WatchWire.maxIdChars else { return nil }
        let event = WatchEvent(id: id, type: type, basedOnRev: rev, watchT: now.rounded())
        queue.append(event)
        screen = moved
        let haptic: HapticCue? = (type == .setDone || type == .nextSide) ? .setDone : nil
        return TapResult(event: event, outgoing: [Outgoing(message: .event(event), route: route)], haptic: haptic)
    }

    // MARK: Link

    /// WatchConnectivity reported a state. Coming into reach sends `hello`, every queued tap (in
    /// order) and the heart-rate backlog, all live.
    public mutating func setLink(_ state: LinkState, at now: Double, healthAccess: HealthAccess? = nil) -> [Outgoing] {
        let was = link
        link = state
        guard state == .reachable, was != .reachable else { return [] }
        var out = [hello(at: now, healthAccess: healthAccess)]
        out += queue.items.map { Outgoing(message: .event($0), route: .live) }
        out += hrBatches(now: now, force: true)
        return out
    }

    /// The hello for the phone's clock offset and Settings line.
    public func hello(at now: Double, healthAccess: HealthAccess?) -> Outgoing {
        Outgoing(message: .hello(WatchHello(watchNow: now.rounded(), appVersion: appVersion, healthAccess: healthAccess)),
                 route: route)
    }

    /// A live send failed: a tap still queued goes as a stored transfer; heart rate stays in
    /// memory for the next batch.
    public mutating func liveSendFailed(_ message: WatchWireMessage) -> [Outgoing] {
        switch message {
        case let .event(e):
            return queue.contains(id: e.id) ? [Outgoing(message: message, route: .queued)] : []
        case let .hr(samples):
            hr.putBack(samples)
            return []
        case .hello:
            return []
        }
    }

    // MARK: Heart rate + tick

    /// New samples from the workout session. Dropped when Heart rate in the app is off.
    public mutating func addHeartRate(_ samples: [HrSample], at now: Double) -> [Outgoing] {
        guard screen.settings.hrInApp else {
            hr.clear()
            return []
        }
        hr.add(samples)
        return hrBatches(now: now, force: false)
    }

    /// Called about twice a second by the app while a session shows: haptic cues crossed since the
    /// last tick, and a heart-rate batch when one is due.
    public mutating func tick(at now: Double) -> TickResult {
        let from = lastTick ?? now
        lastTick = now
        let haptics = screen.phase == .rest ? HapticSchedule.due(rest: screen.rest, paused: screen.paused, from: from, to: now) : []
        return TickResult(haptics: haptics, outgoing: screen.settings.hrInApp ? hrBatches(now: now, force: false) : [])
    }

    private var route: Outgoing.Route { link == .reachable ? .live : .queued }

    private mutating func hrBatches(now: Double, force: Bool) -> [Outgoing] {
        hr.take(now: now, reachable: link == .reachable, force: force).map { Outgoing(message: .hr($0), route: .live) }
    }
}
