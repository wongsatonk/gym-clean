import Foundation

/// One Core Motion headphone sample as plain numbers (CMDeviceMotion has no public initializer, so
/// the plugin copies the fields it needs and the tests build these by hand).
public struct MotionSample: Equatable, Sendable {
    /// Core Motion's sample time in seconds (`CMLogItem.timestamp`).
    public var timestamp: Double
    /// Attitude quaternion x, y, z, w (`CMAttitude.quaternion`).
    public var q: [Double]
    /// User acceleration x, y, z in g (`CMDeviceMotion.userAcceleration`).
    public var acc: [Double]
    /// Gravity x, y, z in g (`CMDeviceMotion.gravity`).
    public var grav: [Double]

    public init(timestamp: Double, q: [Double], acc: [Double], grav: [Double]) {
        self.timestamp = timestamp
        self.q = q
        self.acc = acc
        self.grav = grav
    }
}

/// Sample → the wire row src/native/headMotion.ts reads:
/// `[t, q.x, q.y, q.z, q.w, acc.x, acc.y, acc.z, grav.x, grav.y, grav.z]` (t in epoch ms).
public enum HeadFrameMapping {
    public static let rowLength = 11

    /// Nil for anything that isn't finite numbers of the right sizes, or a zero quaternion. The
    /// quaternion is normalised (it should already be a unit quaternion; this removes drift).
    public static func row(_ s: MotionSample, epochMs: Double) -> [Double]? {
        guard epochMs.isFinite, s.q.count == 4, s.acc.count == 3, s.grav.count == 3 else { return nil }
        let all = s.q + s.acc + s.grav
        guard all.allSatisfy(\.isFinite) else { return nil }
        let norm = (s.q.reduce(0) { $0 + $1 * $1 }).squareRoot()
        guard norm > 1e-9 else { return nil }
        let q = s.q.map { $0 / norm }
        return [epochMs] + q + s.acc + s.grav
    }
}

/// Maps Core Motion sample times (seconds on the phone's uptime clock) to the phone's epoch clock
/// in ms, so a frame's `t` is when the AirPods measured it, comparable with the app's `Date.now()`.
///
/// The offset is fixed at the first sample of a set, so differences between frames are exactly
/// Core Motion's. If the sample time does not look like the uptime clock (more than
/// `maxAnchorSkew` apart; Apple documents it only as "mach absolute time"), the first sample's
/// arrival time is used as the anchor instead (off by the delivery delay, tens of ms).
public struct ClockMapper: Sendable {
    public static let maxAnchorSkew: Double = 5

    public private(set) var offsetMs: Double?

    public init() {}

    public mutating func epochMs(sampleTime: Double, receivedUptime: Double, receivedEpochMs: Double) -> Double {
        if offsetMs == nil {
            let sharedBase = abs(receivedUptime - sampleTime) <= Self.maxAnchorSkew
            offsetMs = sharedBase ? receivedEpochMs - receivedUptime * 1000 : receivedEpochMs - sampleTime * 1000
        }
        return sampleTime * 1000 + (offsetMs ?? 0)
    }

    public mutating func reset() { offsetMs = nil }
}

/// Collects rows and hands them to the bridge in batches: when `maxFrames` are waiting or the
/// oldest has waited `maxDelay` seconds (so at most ~10 bridge calls a second at any rate). Every
/// frame is forwarded with its own time; nothing is resampled. A row whose time is not at least
/// `minIntervalMs` after the last one is dropped (a repeat, a late sample, or a flood above
/// 250 Hz, far beyond any headphone rate).
public struct FrameBatcher: Sendable {
    public let maxFrames: Int
    public let maxDelay: Double
    public let minIntervalMs: Double

    public private(set) var pending: [[Double]] = []
    private var firstAt: Double?
    private var lastT: Double?

    public init(maxFrames: Int = 16, maxDelay: Double = 0.1, minIntervalMs: Double = 4) {
        self.maxFrames = max(1, maxFrames)
        self.maxDelay = maxDelay
        self.minIntervalMs = minIntervalMs
    }

    /// `now`: the phone's uptime in seconds when the row arrived.
    public mutating func add(_ row: [Double], now: Double) -> [[Double]]? {
        guard let t = row.first else { return nil }
        if let last = lastT, t <= last || t - last < minIntervalMs { return nil }
        lastT = t
        if pending.isEmpty { firstAt = now }
        pending.append(row)
        // 1e-9: 5.10 − 5.00 is 0.0999… in binary; a whole delay counts as waited.
        if pending.count >= maxFrames || now - (firstAt ?? now) >= maxDelay - 1e-9 { return flush() }
        return nil
    }

    public mutating func flush() -> [[Double]]? {
        guard !pending.isEmpty else { return nil }
        let out = pending
        pending = []
        firstAt = nil
        return out
    }

    public mutating func reset() {
        pending = []
        firstAt = nil
        lastT = nil
    }
}

// MARK: Permission, availability, start checks, errors

/// The motion permission as the app reports it (same words as the M13 permission rows).
public enum HeadMotionAuthorization: String, Sendable {
    case prompt, granted, denied

    /// From `CMAuthorizationStatus.rawValue`: 0 notDetermined, 1 restricted, 2 denied, 3 authorized.
    /// Anything unknown is "denied": the app never claims a permission it can't confirm.
    public init(coreMotionRawValue: Int) {
        switch coreMotionRawValue {
        case 0: self = .prompt
        case 3: self = .granted
        default: self = .denied
        }
    }

    public var bridgeDictionary: [String: Any] { ["authorization": rawValue] }
}

public enum HeadMotionAvailability: String, Sendable {
    case unsupported, noAirPods, available

    /// - deviceMotionAvailable: `CMHeadphoneMotionManager.isDeviceMotionAvailable`.
    /// - connected: from the manager's connect / disconnect callbacks; nil while unknown (they are
    ///   only listened to once the permission is granted, so reading never prompts).
    /// - headphoneRoute: Bluetooth or wired headphones on the current audio route (a best guess
    ///   while `connected` is unknown).
    public static func resolve(deviceMotionAvailable: Bool, connected: Bool?, headphoneRoute: Bool) -> Self {
        guard deviceMotionAvailable else { return .unsupported }
        if let connected { return connected ? .available : .noAirPods }
        return headphoneRoute ? .available : .noAirPods
    }

    public func bridgeDictionary(connected: Bool?) -> [String: Any] {
        var d: [String: Any] = ["status": rawValue]
        if let connected { d["connected"] = connected }
        return d
    }
}

/// Why `start()` refuses. Undecided permission is not a refusal: starting is what shows the prompt.
public enum HeadMotionStartError: Error, Equatable, Sendable {
    case unsupported, denied

    public static func check(deviceMotionAvailable: Bool, authorization: HeadMotionAuthorization)
        -> HeadMotionStartError?
    {
        if !deviceMotionAvailable { return .unsupported }
        if authorization == .denied { return .denied }
        return nil
    }

    public var bridgeCode: String {
        switch self {
        case .unsupported: return "UNSUPPORTED"
        case .denied: return "DENIED"
        }
    }
}

/// Why a running stream ended by itself.
public enum HeadMotionStopReason: String, Equatable, Sendable {
    case denied, failed

    /// Core Motion errors (CMError.h): 105 motion activity not authorized, 111 not authorized →
    /// denied; anything else → failed.
    public static func from(domain: String, code: Int) -> HeadMotionStopReason {
        domain == "CMErrorDomain" && (code == 105 || code == 111) ? .denied : .failed
    }
}

/// Events sent to JavaScript (`notifyListeners(name, data:)`).
public enum HeadMotionEvent: Equatable {
    case frames([[Double]])
    case connection(Bool)
    case state(HeadMotionStopReason)

    public var name: String {
        switch self {
        case .frames: return "frames"
        case .connection: return "connection"
        case .state: return "state"
        }
    }

    public var bridgeDictionary: [String: Any] {
        switch self {
        case let .frames(rows): return ["frames": rows]
        case let .connection(connected): return ["connected": connected]
        case let .state(reason): return ["state": reason.rawValue]
        }
    }
}
