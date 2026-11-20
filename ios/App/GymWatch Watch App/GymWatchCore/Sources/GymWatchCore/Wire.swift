import Foundation

/// The phone <-> watch wire format v1 (SPEC M14 data model; src/core/types.ts `WatchSnapshot`,
/// `WatchEvent`, `HrSample`, `WatchMessage`). The phone builds snapshots in
/// src/core/watch/protocol.ts and strips nulls in src/native/watch.ts `toWire` (so a missing key
/// means "none"); it reads what the watch sends with `parseWatchMessage` and `watchEventToSession`.
/// fixtures/watch/wire-v1.json pins both directions for the TypeScript and Swift tests.
public enum WatchWire {
    /// The watch's "+30 s" (src/core/watch/protocol.ts `WATCH_EXTEND_REST_SEC`); only used to show
    /// the longer countdown while offline, the phone applies its own.
    public static let extendRestSec: Double = 30
    /// `parseWatchMessage` limits (src/native/watch.ts).
    static let maxIdChars = 64
    static let maxVersionChars = 32
}

// MARK: Reading plist / JSON values

enum WireValue {
    private static func isBool(_ n: NSNumber) -> Bool {
        CFGetTypeID(n) == CFBooleanGetTypeID()
    }

    static func number(_ v: Any?) -> Double? {
        guard let n = v as? NSNumber, !isBool(n) else { return nil }
        let d = n.doubleValue
        return d.isFinite ? d : nil
    }

    static func integer(_ v: Any?) -> Int64? {
        guard let d = number(v), d == d.rounded(), abs(d) < 9.0e15 else { return nil }
        return Int64(d)
    }

    static func int(_ v: Any?) -> Int? {
        integer(v).flatMap { Int(exactly: $0) }
    }

    static func bool(_ v: Any?) -> Bool? {
        guard let n = v as? NSNumber, isBool(n) else { return nil }
        return n.boolValue
    }

    static func string(_ v: Any?) -> String? {
        guard let s = v as? String, !s.isEmpty else { return nil }
        return s
    }

    static func dict(_ v: Any?) -> [String: Any]? {
        v as? [String: Any]
    }
}

// MARK: Snapshot (phone → watch)

public enum WatchPhase: String, Sendable, Codable {
    case idle, exercise, rest, summary
}

public enum WorkSide: String, Sendable, Codable {
    case right, left
}

/// M13b one-sided sets: the side now ("Right arm"), the first side's primary button word ("Next
/// arm" / "Next leg"), both made on the phone, and whether it is the first side. A side without
/// its button word is left out: the watch never makes up copy.
public struct SideView: Equatable, Sendable {
    public let now: WorkSide
    public let label: String
    public let nextButton: String
    public let first: Bool

    public init(now: WorkSide, label: String, nextButton: String, first: Bool) {
        self.now = now
        self.label = label
        self.nextButton = nextButton
        self.first = first
    }

    init?(wire: [String: Any]?) {
        guard let w = wire,
              let now = WireValue.string(w["now"]).flatMap(WorkSide.init(rawValue:)),
              let label = WireValue.string(w["label"]),
              let nextButton = WireValue.string(w["nextButton"]),
              let first = WireValue.bool(w["first"])
        else { return nil }
        self.init(now: now, label: label, nextButton: nextButton, first: first)
    }
}

/// One set as the watch shows it; the texts are made on the phone, in the user's unit.
public struct WatchSetView: Equatable, Sendable {
    public let name: String
    public let setNo: Int
    public let setCount: Int
    public let warmup: Bool
    public let repsText: String
    public let weightText: String
    public let side: SideView?

    public init(name: String, setNo: Int, setCount: Int, warmup: Bool = false, repsText: String, weightText: String, side: SideView? = nil) {
        self.name = name
        self.setNo = setNo
        self.setCount = setCount
        self.warmup = warmup
        self.repsText = repsText
        self.weightText = weightText
        self.side = side
    }

    init?(wire: [String: Any]?) {
        guard let w = wire,
              let name = WireValue.string(w["name"]),
              let setNo = WireValue.int(w["setNo"]),
              let setCount = WireValue.int(w["setCount"]),
              let repsText = w["repsText"] as? String,
              let weightText = w["weightText"] as? String
        else { return nil }
        self.init(name: name, setNo: setNo, setCount: setCount, warmup: WireValue.bool(w["warmup"]) ?? false,
                  repsText: repsText, weightText: weightText, side: SideView(wire: WireValue.dict(w["side"])))
    }
}

/// The one-step lookahead: the set after the current one's primary action, and the rest before it
/// (0 between the two sides of a one-sided set).
public struct WatchNextSet: Equatable, Sendable {
    public let view: WatchSetView
    public let restSec: Double

    public init(view: WatchSetView, restSec: Double) {
        self.view = view
        self.restSec = restSec
    }

    init?(wire: [String: Any]?) {
        guard let view = WatchSetView(wire: wire), let rest = WireValue.number(wire?["restSec"]), rest >= 0 else { return nil }
        self.init(view: view, restSec: rest)
    }
}

/// Rest end on the phone clock. While paused, `endsAt - sentAt` is the (frozen) time left.
/// `readyLine`: the phone's "Heart rate back down…" line, present once it fired for this rest
/// (the watch shows it as sent).
public struct SnapshotRest: Equatable, Sendable {
    public let endsAt: Double
    public let targetSec: Double
    public let readyLine: String?

    public init(endsAt: Double, targetSec: Double, readyLine: String? = nil) {
        self.endsAt = endsAt
        self.targetSec = targetSec
        self.readyLine = readyLine
    }

    init?(wire: [String: Any]?) {
        guard let endsAt = WireValue.number(wire?["endsAt"]), let target = WireValue.number(wire?["targetSec"]) else { return nil }
        self.init(endsAt: endsAt, targetSec: target, readyLine: WireValue.string(wire?["readyLine"]))
    }
}

public struct SnapshotSummary: Equatable, Sendable {
    public let sets: Int
    public let minutes: Int
    public let avgBpm: Double?

    public init(sets: Int, minutes: Int, avgBpm: Double?) {
        self.sets = sets
        self.minutes = minutes
        self.avgBpm = avgBpm
    }

    init?(wire: [String: Any]?) {
        guard let sets = WireValue.int(wire?["sets"]), let minutes = WireValue.int(wire?["minutes"]) else { return nil }
        self.init(sets: sets, minutes: minutes, avgBpm: WireValue.number(wire?["avgBpm"]))
    }
}

/// settings 'watch' as the watch needs it (`sayRecovery` stays on the phone).
public struct SnapshotSettings: Equatable, Sendable {
    public let hrInApp: Bool
    public let recoveryHint: Bool
    public let saveToHealth: Bool

    /// SPEC M14 switch defaults, used only if a snapshot comes without settings.
    public static let defaults = SnapshotSettings(hrInApp: true, recoveryHint: true, saveToHealth: false)

    public init(hrInApp: Bool, recoveryHint: Bool, saveToHealth: Bool) {
        self.hrInApp = hrInApp
        self.recoveryHint = recoveryHint
        self.saveToHealth = saveToHealth
    }

    init?(wire: [String: Any]?) {
        guard let w = wire,
              let hr = WireValue.bool(w["hrInApp"]),
              let rec = WireValue.bool(w["recoveryHint"]),
              let save = WireValue.bool(w["saveToHealth"])
        else { return nil }
        self.init(hrInApp: hr, recoveryHint: rec, saveToHealth: save)
    }
}

/// `WatchSnapshot` v1. Unknown keys are ignored; a broken optional part is left out; a snapshot
/// without a valid `v` (1), `rev`, `sentAt` or `phase` is dropped as a whole.
public struct WatchSnapshot: Equatable, Sendable {
    public let v: Int
    public let rev: Int64
    public let sentAt: Double
    /// nil when no session runs (the phone strips the null).
    public let sessionId: String?
    public let phase: WatchPhase
    public let paused: Bool
    public let dayName: String?
    public let current: WatchSetView?
    public let rest: SnapshotRest?
    public let next: WatchNextSet?
    public let summary: SnapshotSummary?
    public let settings: SnapshotSettings

    public init?(wire: [String: Any]) {
        guard WireValue.int(wire["v"]) == 1,
              let rev = WireValue.integer(wire["rev"]),
              let sentAt = WireValue.number(wire["sentAt"]),
              let phase = WireValue.string(wire["phase"]).flatMap(WatchPhase.init(rawValue:))
        else { return nil }
        v = 1
        self.rev = rev
        self.sentAt = sentAt
        self.phase = phase
        sessionId = WireValue.string(wire["sessionId"])
        paused = WireValue.bool(wire["paused"]) ?? false
        dayName = WireValue.string(wire["dayName"])
        current = WatchSetView(wire: WireValue.dict(wire["current"]))
        rest = SnapshotRest(wire: WireValue.dict(wire["rest"]))
        next = WatchNextSet(wire: WireValue.dict(wire["next"]))
        summary = SnapshotSummary(wire: WireValue.dict(wire["summary"]))
        settings = SnapshotSettings(wire: WireValue.dict(wire["settings"])) ?? .defaults
    }

    public init?(json: Data) {
        guard let obj = try? JSONSerialization.jsonObject(with: json) as? [String: Any] else { return nil }
        self.init(wire: obj)
    }
}

/// What the iPhone plugin sends (GymWatchBridgeCore `PhoneEnvelope`): a snapshot (application
/// context and live message) or an ack of handled event ids.
public enum PhoneMessage: Equatable, Sendable {
    case snapshot(WatchSnapshot)
    case ack([String])

    public init?(wire: [String: Any]) {
        switch wire["kind"] as? String {
        case "snapshot":
            guard let s = WireValue.dict(wire["snapshot"]).flatMap(WatchSnapshot.init(wire:)) else { return nil }
            self = .snapshot(s)
        case "ack":
            let ids = (wire["ids"] as? [Any] ?? []).compactMap { WireValue.string($0) }
            guard !ids.isEmpty else { return nil }
            self = .ack(ids)
        default:
            return nil
        }
    }
}

// MARK: Watch → phone

/// The phone's reducer events the watch may ask for (src/core/types.ts `WatchEventType`).
public enum WatchEventType: String, Sendable, Codable, CaseIterable {
    case setDone = "SET_DONE"
    case startSet = "START_SET"
    case extendRest = "EXTEND_REST"
    case pause = "PAUSE"
    case resume = "RESUME"
    case skipExercise = "SKIP_EXERCISE"
    case nextSide = "NEXT_SIDE"
}

/// A tap: its id (dedupe), the snapshot rev it was based on (stale check) and the watch clock
/// time of the tap in epoch ms (mapped to the phone clock there).
public struct WatchEvent: Equatable, Sendable, Codable {
    public let id: String
    public let type: WatchEventType
    public let basedOnRev: Int64
    public let watchT: Double

    public init(id: String, type: WatchEventType, basedOnRev: Int64, watchT: Double) {
        self.id = id
        self.type = type
        self.basedOnRev = basedOnRev
        self.watchT = watchT
    }

    var wire: [String: Any] {
        ["id": id, "type": type.rawValue, "basedOnRev": NSNumber(value: basedOnRev), "watchT": watchT]
    }
}

/// A heart-rate sample on the watch clock (epoch ms).
public struct HrSample: Equatable, Sendable {
    public let t: Double
    public let bpm: Double

    public init(t: Double, bpm: Double) {
        self.t = t
        self.bpm = bpm
    }

    var wire: [String: Any] { ["t": t, "bpm": bpm] }
}

/// Workout-write status on the watch (`hello.healthAccess`).
public enum HealthAccess: String, Sendable {
    case notAsked, granted, denied
}

/// Sent when the link comes up: the watch clock (for the phone's clock offset), the app version
/// and the Health access state.
public struct WatchHello: Equatable, Sendable {
    public let watchNow: Double
    public let appVersion: String
    public let healthAccess: HealthAccess?

    public init(watchNow: Double, appVersion: String, healthAccess: HealthAccess?) {
        self.watchNow = watchNow
        self.appVersion = appVersion
        self.healthAccess = healthAccess
    }
}

/// Everything the watch sends, as WatchConnectivity dictionaries (`parseWatchMessage` shapes).
public enum WatchWireMessage: Equatable, Sendable {
    case event(WatchEvent)
    case hr([HrSample])
    case hello(WatchHello)

    public var wire: [String: Any] {
        switch self {
        case let .event(e):
            return ["kind": "event", "event": e.wire]
        case let .hr(samples):
            return ["kind": "hr", "samples": samples.map(\.wire)]
        case let .hello(h):
            let version = h.appVersion.isEmpty ? "0" : String(h.appVersion.prefix(WatchWire.maxVersionChars))
            var out: [String: Any] = ["kind": "hello", "watchNow": h.watchNow, "appVersion": version]
            if let access = h.healthAccess { out["healthAccess"] = access.rawValue }
            return out
        }
    }
}
