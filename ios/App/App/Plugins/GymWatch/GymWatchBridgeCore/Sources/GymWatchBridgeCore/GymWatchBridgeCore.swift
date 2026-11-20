import Foundation

// M14 task 18b: the iPhone end of the Apple Watch link, without WatchConnectivity or Capacitor.
// The plugin (ios/App/App/Plugins/GymWatch) copies WCSession's flags and dictionaries in and out;
// everything it decides is here. Validation of what the watch sends happens in TypeScript
// (src/native/watch.ts `parseWatchMessage`); protocol rules in src/core/watch/protocol.ts.

// MARK: Status

/// `WCSessionActivationState` without importing WatchConnectivity.
public enum WatchActivation: String, Sendable {
    case notActivated, inactive, activated

    /// From `WCSessionActivationState.rawValue` (0, 1, 2); anything else counts as not activated.
    public init(sessionState raw: Int) {
        switch raw {
        case 1: self = .inactive
        case 2: self = .activated
        default: self = .notActivated
        }
    }
}

/// WCSession's flags as read (`isSupported`, `activationState`, `isPaired`,
/// `isWatchAppInstalled`, `isReachable`).
public struct WatchLinkFlags: Equatable, Sendable {
    public let supported: Bool
    public let activation: WatchActivation
    public let paired: Bool
    public let installed: Bool
    public let reachable: Bool

    public init(supported: Bool, activation: WatchActivation, paired: Bool, installed: Bool, reachable: Bool) {
        self.supported = supported
        self.activation = activation
        self.paired = paired
        self.installed = installed
        self.reachable = reachable
    }
}

/// The `status()` reply `mapWatchStatus` reads. A flag that depends on an earlier one being true
/// is false otherwise (WCSession's values are only meaningful once activated and paired).
public struct WatchLinkStatus: Equatable, Sendable {
    public let supported: Bool
    public let activated: Bool
    public let paired: Bool
    public let installed: Bool
    public let reachable: Bool

    public init(supported: Bool, activated: Bool, paired: Bool, installed: Bool, reachable: Bool) {
        self.supported = supported
        self.activated = activated
        self.paired = paired
        self.installed = installed
        self.reachable = reachable
    }

    public init(_ f: WatchLinkFlags) {
        supported = f.supported
        activated = supported && f.activation == .activated
        paired = activated && f.paired
        installed = paired && f.installed
        reachable = installed && f.reachable
    }

    public var bridgeDictionary: [String: Any] {
        ["supported": supported, "activated": activated, "paired": paired, "installed": installed, "reachable": reachable]
    }
}

// MARK: Phone → watch

/// What the phone sends the watch (GymWatchCore `PhoneMessage` decodes it):
/// `{ kind: "snapshot", snapshot }` as application context (always) and live message (when
/// reachable), `{ kind: "ack", ids }` once JavaScript has handled events.
public enum PhoneEnvelope {
    public enum Route: String, Sendable {
        /// `updateApplicationContext`: the latest one waits for the watch app.
        case applicationContext
        /// `sendMessage`: now, only while reachable.
        case message
        /// `transferUserInfo`: queued by the system (device only; never delivered in the Simulator).
        case userInfo
    }

    static let maxIdChars = 64

    /// The snapshot from JavaScript (already `toWire`d), cleaned to property-list values. Nil
    /// unless it is v1.
    public static func snapshot(_ raw: [String: Any]) -> [String: Any]? {
        guard let clean = plistSafe(raw) as? [String: Any], (clean["v"] as? NSNumber)?.intValue == 1,
              (clean["v"] as? NSNumber)?.doubleValue == 1 else { return nil }
        return ["kind": "snapshot", "snapshot": clean]
    }

    /// Ack of handled event ids: non-empty strings up to 64 characters, each once, in order.
    public static func ack(_ raw: [Any]) -> [String: Any]? {
        var seen = Set<String>()
        let ids = raw.compactMap { $0 as? String }.filter { !$0.isEmpty && $0.count <= maxIdChars && seen.insert($0).inserted }
        return ids.isEmpty ? nil : ["kind": "ack", "ids": ids]
    }

    public static func snapshotRoutes(reachable: Bool) -> [Route] {
        reachable ? [.applicationContext, .message] : [.applicationContext]
    }

    public static func ackRoute(reachable: Bool) -> Route {
        reachable ? .message : .userInfo
    }

    /// Drops what WatchConnectivity can't carry (NSNull, NaN / infinity, other objects), at every
    /// level. Nil for a value that is dropped.
    static func plistSafe(_ v: Any) -> Any? {
        switch v {
        case is NSNull:
            return nil
        case let n as NSNumber:
            if CFGetTypeID(n) == CFBooleanGetTypeID() { return n }
            return n.doubleValue.isFinite ? n : nil
        case let s as String:
            return s
        case let d as [String: Any]:
            var out: [String: Any] = [:]
            for (k, value) in d { if let c = plistSafe(value) { out[k] = c } }
            return out
        case let a as [Any]:
            return a.compactMap(plistSafe)
        default:
            return nil
        }
    }
}

// MARK: Watch → JavaScript

public enum WatchInbound {
    /// A dictionary from the watch (live message or transferred user info) for the `message`
    /// event: needs a string `kind`; values JSON can't carry are dropped. Everything else is
    /// checked in TypeScript.
    public static func message(_ raw: [String: Any]) -> [String: Any]? {
        guard let kind = raw["kind"] as? String, !kind.isEmpty,
              let clean = jsonSafe(raw) as? [String: Any] else { return nil }
        return clean
    }

    static func jsonSafe(_ v: Any) -> Any? {
        switch v {
        case let d as [String: Any]:
            var out: [String: Any] = [:]
            for (k, value) in d { if let c = jsonSafe(value) { out[k] = c } }
            return out
        case let a as [Any]:
            return a.compactMap(jsonSafe)
        case is Date, is Data, is NSNull:
            return nil
        default:
            return PhoneEnvelope.plistSafe(v)
        }
    }
}

/// Watch messages that arrive before the plugin is loaded (the session is activated at app start,
/// before the web view): held in order, oldest dropped past the cap, handed over once.
public struct WatchInbox {
    public static let maxItems = 200
    private var items: [[String: Any]] = []

    public init() {}

    public mutating func append(_ message: [String: Any]) {
        items.append(message)
        if items.count > Self.maxItems { items.removeFirst(items.count - Self.maxItems) }
    }

    public mutating func drain() -> [[String: Any]] {
        defer { items = [] }
        return items
    }
}

// MARK: Lifecycle

public enum SessionLifecycleEvent: Equatable, Sendable {
    case activationCompleted(WatchActivation)
    case becameInactive
    case deactivated
    case reachabilityChanged
    case watchStateChanged
}

public struct LifecycleAction: Equatable, Sendable {
    public let activateAgain: Bool
    public let publishStatus: Bool
}

/// iOS: after `sessionDidDeactivate` (the user switched watches) the app must call `activate()`
/// again, or it loses the link (and iOS may end it in the background). Every change publishes the
/// status to JavaScript.
public enum SessionLifecycle {
    public static func action(for event: SessionLifecycleEvent) -> LifecycleAction {
        LifecycleAction(activateAgain: event == .deactivated, publishStatus: true)
    }
}
