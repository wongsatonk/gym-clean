import Combine
import Foundation
import GymWatchCore
import WatchConnectivity
import WatchKit
#if DEBUG
import os
#endif

/// M14 tasks 15 + 18b: the watch end of the link. WatchConnectivity and the UI tick feed
/// `WatchRemote` (GymWatchCore, XCTested), which decides what to show and what to send; this class
/// only moves dictionaries, plays the haptic cues it is given and publishes the screen.
///
/// - Snapshots arrive as application context (the newest one is also read at launch) and as live
///   messages; acks as live messages or transferred user info.
/// - Taps go live when reachable, else as a stored transfer, and stay in the persisted queue
///   (UserDefaults, tap events only) until the phone acks them.
/// - Task 17: the workout session (`WorkoutController` decides, `HealthWorkoutBackend` calls
///   HealthKit) follows every snapshot; its heart rate goes live only and lives in memory.
/// - No network request; WatchConnectivity is the paired-device link. No workout mirroring.
/// - Everything below runs on the main queue; delegate callbacks hop there first.
final class WatchLink: NSObject, ObservableObject, WCSessionDelegate {
    @Published private(set) var screen: WatchScreen = .idle
    @Published private(set) var showNotConnected = false
    @Published private(set) var willSync = false
    /// The one-time Health explain screen (before the first workout session's Health sheet).
    @Published private(set) var showExplain = false
    /// The latest heart rate of the running workout session (memory only).
    @Published private(set) var heartRate: Double?

    private var remote: WatchRemote
    private let workout: WorkoutController
    private let backend: WorkoutBackend
    private var ticker: AnyCancellable?
    private var lastAccess: HealthAccess?
    private let isPreview: Bool
    #if DEBUG
    /// Debug builds, simulator round trip only (M14 task 27): the link counts as not reachable.
    fileprivate var debugLinkOff = false
    #endif

    convenience override init() {
        let backend = HealthWorkoutBackend()
        self.init(store: UserDefaultsEventStore(), backend: backend, askStore: UserDefaultsHealthAskStore(), isPreview: false)
        backend.onHeartRate = { [weak self] in self?.heartRateSamples($0) }
        backend.onFailed = { [weak self] in self?.workout.sessionFailed() }
    }

    init(store: EventStore, backend: WorkoutBackend, askStore: HealthAskStore, isPreview: Bool) {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
        remote = WatchRemote(store: store, appVersion: version)
        self.backend = backend
        workout = WorkoutController(backend: backend, store: askStore)
        self.isPreview = isPreview
        super.init()
        lastAccess = backend.access
        workout.onChange = { [weak self] in self?.workoutChanged() }
        publish()
    }

    private var session: WCSession? { WCSession.isSupported() ? WCSession.default : nil }

    private static var nowMs: Double { Date().timeIntervalSince1970 * 1000 }

    /// Once, at app start.
    func start() {
        guard !isPreview, let session, session.delegate == nil else { return }
        session.delegate = self
        session.activate()
        ticker = Timer.publish(every: 0.5, on: .main, in: .common).autoconnect().sink { [weak self] _ in self?.tick() }
        #if DEBUG
        DebugLinkControl.install(self)
        #endif
    }

    // MARK: From the UI and HealthKit

    func tap(_ type: WatchEventType) {
        guard let result = remote.tap(type, at: Self.nowMs, id: UUID().uuidString) else { return }
        if let cue = result.haptic { play(cue) }
        send(result.outgoing)
        publish()
    }

    /// The explain screen's Continue: the Health sheet comes next (task 17).
    func explainContinued() {
        workout.explainContinued()
    }

    /// Samples from the workout session (watch clock, epoch ms).
    func heartRateSamples(_ samples: [HrSample]) {
        workout.heartRateSamples(samples)
        send(remote.addHeartRate(samples, at: Self.nowMs))
    }

    // MARK: Internals

    private func tick() {
        guard screen.phase != .idle else { return }
        let result = remote.tick(at: Self.nowMs)
        result.haptics.forEach(play)
        send(result.outgoing)
    }

    private func receive(_ wire: [String: Any]) {
        #if DEBUG
        if debugLinkOff {
            WatchTrace.log("dropped (debug link off)", wire)
            return
        }
        WatchTrace.log("in", wire)
        #endif
        if remote.receive(wire: wire, at: Self.nowMs) { publish() }
    }

    /// The workout session or Health access moved: show it, and tell the phone a new access state.
    private func workoutChanged() {
        if showExplain != workout.showExplain { showExplain = workout.showExplain }
        if heartRate != workout.heartRate { heartRate = workout.heartRate }
        let access = backend.access
        guard access != lastAccess else { return }
        lastAccess = access
        send([remote.hello(at: Self.nowMs, healthAccess: access)])
    }

    fileprivate func linkChanged() {
        guard let session else { return }
        let reported: LinkState = session.activationState != .activated ? .inactive : (session.isReachable ? .reachable : .notReachable)
        #if DEBUG
        let state: LinkState = debugLinkOff && reported == .reachable ? .notReachable : reported
        WatchTrace.logger.notice("link \(String(describing: state), privacy: .public), queued taps \(self.remote.pending.count, privacy: .public)")
        #else
        let state = reported
        #endif
        send(remote.setLink(state, at: Self.nowMs, healthAccess: backend.access))
        publish()
    }

    private func send(_ outgoing: [Outgoing]) {
        guard let session, session.activationState == .activated else { return }
        for o in outgoing {
            #if DEBUG
            WatchTrace.log("out \(o.route == .live ? "sendMessage" : "transferUserInfo")", o.message.wire)
            #endif
            switch o.route {
            case .live:
                let message = o.message
                session.sendMessage(message.wire, replyHandler: nil) { [weak self] _ in
                    DispatchQueue.main.async {
                        guard let self else { return }
                        #if DEBUG
                        WatchTrace.log("live send failed", message.wire)
                        #endif
                        self.send(self.remote.liveSendFailed(message))
                    }
                }
            case .queued:
                session.transferUserInfo(o.message.wire)
            }
        }
    }

    private func publish() {
        workout.update(snapshot: remote.snapshot, screen: remote.screen)
        if screen != remote.screen { screen = remote.screen }
        if showNotConnected != remote.showNotConnected { showNotConnected = remote.showNotConnected }
        if willSync != remote.willSync { willSync = remote.willSync }
    }

    private func play(_ cue: HapticCue) {
        let type: WKHapticType = switch cue {
        case .tenSecondsLeft: .notification
        case .restEnd: .start
        case .setDone: .click
        }
        WKInterfaceDevice.current().play(type)
    }

    // MARK: WCSessionDelegate (WatchConnectivity's queue → main)

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        let context = session.receivedApplicationContext
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            if !context.isEmpty { self.receive(context) }
            self.linkChanged()
            // Not reachable yet: the hello still goes (as a transfer) so the phone learns the
            // Health access state; coming into reach sends a live one.
            if activationState == .activated, !session.isReachable {
                self.send([self.remote.hello(at: Self.nowMs, healthAccess: self.backend.access)])
            }
        }
    }

    func sessionReachabilityDidChange(_ session: WCSession) {
        DispatchQueue.main.async { [weak self] in self?.linkChanged() }
    }

    func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        DispatchQueue.main.async { [weak self] in self?.receive(applicationContext) }
    }

    func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        DispatchQueue.main.async { [weak self] in self?.receive(message) }
    }

    func session(_ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void) {
        replyHandler([:])
        DispatchQueue.main.async { [weak self] in self?.receive(message) }
    }

    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        DispatchQueue.main.async { [weak self] in self?.receive(userInfo) }
    }
}

#if DEBUG
// MARK: Trace (Debug builds only; M14 task 27 simulator round trip)

/// One line per message in or out: kind, event type, id, rev, phase, ack count. No heart-rate
/// values (only how many samples), nothing else from the session. Debug builds only.
enum WatchTrace {
    static let logger = Logger(subsystem: Bundle.main.bundleIdentifier ?? "GymWatch", category: "GymWatchTrace")

    static func log(_ what: String, _ wire: [String: Any]) {
        logger.notice("\(what, privacy: .public) \(summary(wire), privacy: .public)")
    }

    static func summary(_ wire: [String: Any]) -> String {
        let kind = wire["kind"] as? String ?? "?"
        var parts = [kind]
        if let e = wire["event"] as? [String: Any] {
            parts.append("\(e["type"] ?? "?") id=\(e["id"] ?? "?") basedOnRev=\(e["basedOnRev"] ?? "?")")
        }
        if let s = wire["snapshot"] as? [String: Any] {
            parts.append("rev=\(s["rev"] ?? "?") phase=\(s["phase"] ?? "?") paused=\(s["paused"] ?? "?")")
            if let c = s["current"] as? [String: Any] { parts.append("set \(c["setNo"] ?? "?")/\(c["setCount"] ?? "?")") }
        }
        if let ids = wire["ids"] as? [Any] { parts.append("ids=\(ids)") }
        if let samples = wire["samples"] as? [Any] { parts.append("samples=\(samples.count)") }
        if let access = wire["healthAccess"] { parts.append("healthAccess=\(access)") }
        return parts.joined(separator: " ")
    }
}

/// Debug builds, and only when launched with `-GymWatchDebugLinkControl YES` (the simulator round
/// trip, M14 task 27; nothing on a watch posts these): two Darwin notifications turn the link off
/// and on, so the offline queue and its replay over `sendMessage` can be driven in the Simulator,
/// where taking a paired watch out of range isn't possible. While off, the link reports
/// `notReachable` (taps go to the persisted queue and a stored transfer, exactly as on a device)
/// and messages from the phone are dropped.
///   xcrun simctl spawn <watch id> notifyutil -p <watch bundle id>.debug.linkOff
///   xcrun simctl spawn <watch id> notifyutil -p <watch bundle id>.debug.linkOn
enum DebugLinkControl {
    private static weak var link: WatchLink?

    static func install(_ link: WatchLink) {
        guard UserDefaults.standard.bool(forKey: "GymWatchDebugLinkControl"),
              let id = Bundle.main.bundleIdentifier else { return }
        self.link = link
        let center = CFNotificationCenterGetDarwinNotifyCenter()
        for (suffix, off) in [("debug.linkOff", true), ("debug.linkOn", false)] {
            let callback: CFNotificationCallback = off
                ? { _, _, _, _, _ in DispatchQueue.main.async { DebugLinkControl.set(off: true) } }
                : { _, _, _, _, _ in DispatchQueue.main.async { DebugLinkControl.set(off: false) } }
            CFNotificationCenterAddObserver(center, nil, callback, "\(id).\(suffix)" as CFString, nil, .deliverImmediately)
        }
        WatchTrace.logger.notice("debug link control on")
    }

    private static func set(off: Bool) {
        guard let link else { return }
        link.debugLinkOff = off
        WatchTrace.logger.notice("debug link \(off ? "OFF" : "ON", privacy: .public)")
        link.linkChanged()
    }
}

// MARK: Screenshots (Debug builds only)

extension WatchLink {
    /// Debug builds: `-GymWatchPreviewScreen <name>` shows a made-up session screen without a
    /// phone (`PreviewScreens`), for the watch screenshots. Nil when the argument is absent.
    static func preview() -> WatchLink? {
        guard let name = PreviewScreens.requested else { return nil }
        let realHealth = UserDefaults.standard.bool(forKey: "GymWatchPreviewRealHealth")
        let backend: WorkoutBackend
        if realHealth {
            let real = HealthWorkoutBackend()
            backend = real
            let link = WatchLink(store: MemoryEventStore(), backend: backend, askStore: MemoryHealthAskStore(), isPreview: true)
            real.onHeartRate = { [weak link] in link?.heartRateSamples($0) }
            real.onFailed = { [weak link] in link?.workout.sessionFailed() }
            link.loadPreview(name)
            return link
        }
        backend = PreviewWorkoutBackend(access: name == "explain" ? .notAsked : .granted)
        let link = WatchLink(store: MemoryEventStore(), backend: backend, askStore: MemoryHealthAskStore(), isPreview: true)
        link.loadPreview(name)
        return link
    }

    private func loadPreview(_ name: String) {
        let now = Self.nowMs
        for step in PreviewScreens.steps(name, now: now) {
            switch step {
            case let .snapshot(wire):
                remote.receive(wire: ["kind": "snapshot", "snapshot": wire], at: now)
            case let .link(state):
                _ = remote.setLink(state, at: now)
            case let .tap(type):
                _ = remote.tap(type, at: now, id: UUID().uuidString)
            case let .heartRate(bpm):
                publish()
                workout.heartRateSamples([HrSample(t: now, bpm: bpm)])
            }
        }
        publish()
    }
}
#endif
