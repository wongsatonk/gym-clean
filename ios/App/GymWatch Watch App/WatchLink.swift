import Combine
import Foundation
import GymWatchCore
import HealthKit
import WatchConnectivity
import WatchKit

/// M14 tasks 15 + 18b: the watch end of the link. WatchConnectivity and the UI tick feed
/// `WatchRemote` (GymWatchCore, XCTested), which decides what to show and what to send; this class
/// only moves dictionaries, plays the haptic cues it is given and publishes the screen.
///
/// - Snapshots arrive as application context (the newest one is also read at launch) and as live
///   messages; acks as live messages or transferred user info.
/// - Taps go live when reachable, else as a stored transfer, and stay in the persisted queue
///   (UserDefaults, tap events only) until the phone acks them.
/// - Heart rate (task 17 feeds `heartRate(_:)`) goes live only and lives in memory.
/// - No network request; WatchConnectivity is the paired-device link. No workout mirroring.
/// - Everything below runs on the main queue; delegate callbacks hop there first.
final class WatchLink: NSObject, ObservableObject, WCSessionDelegate {
    @Published private(set) var screen: WatchScreen = .idle
    @Published private(set) var showNotConnected = false
    @Published private(set) var willSync = false

    private var remote: WatchRemote
    private var ticker: AnyCancellable?

    override init() {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
        remote = WatchRemote(store: UserDefaultsEventStore(), appVersion: version)
        super.init()
        publish()
    }

    private var session: WCSession? { WCSession.isSupported() ? WCSession.default : nil }

    private static var nowMs: Double { Date().timeIntervalSince1970 * 1000 }

    /// Once, at app start.
    func start() {
        guard let session, session.delegate == nil else { return }
        session.delegate = self
        session.activate()
        ticker = Timer.publish(every: 0.5, on: .main, in: .common).autoconnect().sink { [weak self] _ in self?.tick() }
    }

    // MARK: From the UI and HealthKit

    func tap(_ type: WatchEventType) {
        guard let result = remote.tap(type, at: Self.nowMs, id: UUID().uuidString) else { return }
        if let cue = result.haptic { play(cue) }
        send(result.outgoing)
        publish()
    }

    /// Task 17: samples from the workout session (watch clock, epoch ms).
    func heartRate(_ samples: [HrSample]) {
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
        if remote.receive(wire: wire, at: Self.nowMs) { publish() }
    }

    private func linkChanged() {
        guard let session else { return }
        let state: LinkState = session.activationState != .activated ? .inactive : (session.isReachable ? .reachable : .notReachable)
        send(remote.setLink(state, at: Self.nowMs, healthAccess: Self.healthAccess()))
        publish()
    }

    private func send(_ outgoing: [Outgoing]) {
        guard let session, session.activationState == .activated else { return }
        for o in outgoing {
            switch o.route {
            case .live:
                let message = o.message
                session.sendMessage(message.wire, replyHandler: nil) { [weak self] _ in
                    DispatchQueue.main.async {
                        guard let self else { return }
                        self.send(self.remote.liveSendFailed(message))
                    }
                }
            case .queued:
                session.transferUserInfo(o.message.wire)
            }
        }
    }

    private func publish() {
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

    /// Workout-write status for `hello.healthAccess` (task 17 asks; this only reads it).
    private static func healthAccess() -> HealthAccess? {
        guard HKHealthStore.isHealthDataAvailable() else { return nil }
        switch HKHealthStore().authorizationStatus(for: HKObjectType.workoutType()) {
        case .notDetermined: return .notAsked
        case .sharingAuthorized: return .granted
        case .sharingDenied: return .denied
        @unknown default: return nil
        }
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
                self.send([self.remote.hello(at: Self.nowMs, healthAccess: Self.healthAccess())])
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
