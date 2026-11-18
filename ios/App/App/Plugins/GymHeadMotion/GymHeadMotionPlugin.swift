import AVFAudio
import Capacitor
import CoreMotion
import Foundation
import GymHeadMotionCore

/// M14 task 12: AirPods head motion (`CMHeadphoneMotionManager`) for the head hints and
/// head-counted reps in src/core/headmotion.
///
/// - Swift stays thin: it copies each Core Motion sample into plain numbers and hands them to
///   GymHeadMotionCore (clock mapping, batching, states; XCTested). Rules, thresholds, counting and
///   every word the app says are TypeScript's.
/// - Frames go only to the web view, in memory. Nothing is written to disk, kept or sent; the
///   plugin makes no network request.
/// - The motion prompt (Info.plist `NSMotionUsageDescription`) can appear only from `start` (a
///   set) or `requestAccess` (the Settings why page), and only while undecided. Loading the
///   plugin, `availability()` and `authorization()` never prompt; connect / disconnect callbacks are
///   only listened to once access is granted.
/// - Every Core Motion callback and all state run on one serial queue.
///
/// Events: `frames { frames: [[t, qx, qy, qz, qw, ax, ay, az, gx, gy, gz]] }` (t in epoch ms),
/// `connection { connected }`, `state { state: "denied" | "failed" }`.
@objc(GymHeadMotionPlugin)
public class GymHeadMotionPlugin: CAPPlugin, CAPBridgedPlugin, CMHeadphoneMotionManagerDelegate {
    public let identifier = "GymHeadMotionPlugin"
    public let jsName = "GymHeadMotion"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "availability", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authorization", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestAccess", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
    ]

    /// How long requestAccess waits for an answer to the iOS prompt.
    private static let promptWait: TimeInterval = 30
    private static let promptPoll: TimeInterval = 0.25

    private let manager = CMHeadphoneMotionManager()
    private let queue: OperationQueue = {
        let q = OperationQueue()
        q.name = "GymHeadMotion"
        q.maxConcurrentOperationCount = 1
        q.qualityOfService = .userInitiated
        return q
    }()
    private lazy var session = HeadMotionSession { [weak self] event in
        self?.notifyListeners(event.name, data: event.bridgeDictionary)
    }

    override public func load() {
        manager.delegate = self
        queue.addOperation { [weak self] in self?.listenForConnectionIfAllowed() }
    }

    deinit {
        manager.stopDeviceMotionUpdates()
        manager.stopConnectionStatusUpdates()
    }

    // MARK: Methods

    @objc func availability(_ call: CAPPluginCall) {
        queue.addOperation { [weak self] in
            guard let self else { return call.resolve(["status": "unsupported"]) }
            self.listenForConnectionIfAllowed()
            let connected = self.session.connected
            let status = HeadMotionAvailability.resolve(
                deviceMotionAvailable: self.manager.isDeviceMotionAvailable,
                connected: connected,
                headphoneRoute: Self.headphonesOnAudioRoute())
            call.resolve(status.bridgeDictionary(connected: connected))
        }
    }

    @objc func authorization(_ call: CAPPluginCall) {
        call.resolve(Self.currentAuthorization().bridgeDictionary)
    }

    /// The Settings why page: shows the iOS prompt if it was never answered, by starting Core
    /// Motion briefly (no frames go anywhere while no set is streaming), then reports the answer.
    @objc func requestAccess(_ call: CAPPluginCall) {
        queue.addOperation { [weak self] in
            guard let self else { return call.resolve(Self.currentAuthorization().bridgeDictionary) }
            guard Self.currentAuthorization() == .prompt, self.manager.isDeviceMotionAvailable else {
                return call.resolve(Self.currentAuthorization().bridgeDictionary)
            }
            self.startCoreMotion()
            self.waitForAnswer(call, until: Date().addingTimeInterval(Self.promptWait))
        }
    }

    @objc func start(_ call: CAPPluginCall) {
        queue.addOperation { [weak self] in
            guard let self else { return call.reject("Head motion did not start", "FAILED") }
            if let error = HeadMotionStartError.check(
                deviceMotionAvailable: self.manager.isDeviceMotionAvailable,
                authorization: Self.currentAuthorization())
            {
                return call.reject("Head motion did not start", error.bridgeCode)
            }
            self.session.begin()
            self.startCoreMotion()
            self.listenForConnectionIfAllowed()
            // Resolves at once: an undecided permission is answered later (a `state` event if denied).
            call.resolve()
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        queue.addOperation { [weak self] in
            if let self {
                self.session.end()
                self.manager.stopDeviceMotionUpdates()
            }
            call.resolve()
        }
    }

    // MARK: CMHeadphoneMotionManagerDelegate (main thread unless motion updates run on `queue`)

    public func headphoneMotionManagerDidConnect(_ manager: CMHeadphoneMotionManager) {
        queue.addOperation { [weak self] in self?.session.connectionChanged(true) }
    }

    public func headphoneMotionManagerDidDisconnect(_ manager: CMHeadphoneMotionManager) {
        queue.addOperation { [weak self] in self?.session.connectionChanged(false) }
    }

    // MARK: Helpers (run on `queue`)

    private func startCoreMotion() {
        guard !manager.isDeviceMotionActive else { return }
        manager.startDeviceMotionUpdates(to: queue) { [weak self] motion, error in
            guard let self else { return }
            let sample = motion.map {
                MotionSample(
                    timestamp: $0.timestamp,
                    q: [$0.attitude.quaternion.x, $0.attitude.quaternion.y, $0.attitude.quaternion.z,
                        $0.attitude.quaternion.w],
                    acc: [$0.userAcceleration.x, $0.userAcceleration.y, $0.userAcceleration.z],
                    grav: [$0.gravity.x, $0.gravity.y, $0.gravity.z])
            }
            let nsError = error as NSError?
            let stop = self.session.receive(
                sample: sample,
                error: nsError.map { (domain: $0.domain, code: $0.code) },
                receivedUptime: ProcessInfo.processInfo.systemUptime,
                receivedEpochMs: Date().timeIntervalSince1970 * 1000)
            if stop { self.manager.stopDeviceMotionUpdates() }
        }
    }

    /// Connect / disconnect callbacks without motion updates (iOS 17+). Only once access is
    /// granted, so this can never be what shows the prompt.
    private func listenForConnectionIfAllowed() {
        guard Self.currentAuthorization() == .granted, !manager.isConnectionStatusActive else { return }
        manager.startConnectionStatusUpdates()
    }

    private func waitForAnswer(_ call: CAPPluginCall, until deadline: Date) {
        let answer = Self.currentAuthorization()
        if answer != .prompt || Date() >= deadline {
            if !session.isStreaming { manager.stopDeviceMotionUpdates() }
            listenForConnectionIfAllowed()
            return call.resolve(answer.bridgeDictionary)
        }
        DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + Self.promptPoll) { [weak self] in
            guard let self else { return call.resolve(answer.bridgeDictionary) }
            self.queue.addOperation { self.waitForAnswer(call, until: deadline) }
        }
    }

    private static func currentAuthorization() -> HeadMotionAuthorization {
        HeadMotionAuthorization(coreMotionRawValue: CMHeadphoneMotionManager.authorizationStatus().rawValue)
    }

    /// Bluetooth or wired headphones on the current audio route. Reading the route needs no audio
    /// session of our own and doesn't touch the music another app is playing.
    private static func headphonesOnAudioRoute() -> Bool {
        let headphones: Set<AVAudioSession.Port> = [.bluetoothA2DP, .bluetoothLE, .bluetoothHFP, .headphones]
        return AVAudioSession.sharedInstance().currentRoute.outputs.contains { headphones.contains($0.portType) }
    }
}
