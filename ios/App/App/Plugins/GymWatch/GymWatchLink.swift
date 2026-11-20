import Foundation
import GymWatchBridgeCore
import WatchConnectivity

/// The compile-time check for M14 task 18b (Decision "M14 task 1 findings" 7): the iPhone WCSession
/// delegate must handle all three lifecycle callbacks, or iOS can end the app in the background
/// after a watch switch. `GymWatchLink` conforms below, so dropping one fails the build.
protocol GymWatchSessionLifecycle: AnyObject {
    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?)
    func sessionDidBecomeInactive(_ session: WCSession)
    func sessionDidDeactivate(_ session: WCSession)
}

/// M14 task 18b: the iPhone's one WatchConnectivity session, activated once at app start
/// (AppDelegate), before the web view exists, and kept for the life of the app. The GymWatch
/// plugin attaches to it when Capacitor loads it.
///
/// - Thin: flags and dictionaries are copied in and out; decisions are in GymWatchBridgeCore
///   (XCTested), validation in src/native/watch.ts, protocol rules in src/core/watch/protocol.ts.
/// - Paired-device link only: no network request, nothing written to disk. Heart rate passes
///   through to the web view in memory.
/// - All state on one serial queue; WatchConnectivity calls the delegate on its own queue.
final class GymWatchLink: NSObject, WCSessionDelegate, GymWatchSessionLifecycle {
    static let shared = GymWatchLink()

    /// Receives watch messages (already shaped for JavaScript) and status changes.
    struct Handler {
        let message: ([String: Any]) -> Void
        let status: ([String: Any]) -> Void
    }

    private let queue = DispatchQueue(label: "GymWatchLink")
    private var handler: Handler?
    private var inbox = WatchInbox()
    private var started = false

    private var session: WCSession? { WCSession.isSupported() ? WCSession.default : nil }

    /// Activates the session once (AppDelegate at launch). Safe to call again.
    func activate() {
        queue.async { [weak self] in
            guard let self, !self.started, let session = self.session else { return }
            self.started = true
            session.delegate = self
            session.activate()
        }
    }

    /// The plugin attaches; messages that came before it are handed over in order.
    func attach(_ handler: Handler) {
        queue.async { [weak self] in
            guard let self else { return }
            self.handler = handler
            for m in self.inbox.drain() { handler.message(m) }
            handler.status(self.statusNow().bridgeDictionary)
        }
    }

    /// The current flags (call on `queue`).
    private func statusNow() -> WatchLinkStatus {
        guard let s = session else {
            return WatchLinkStatus(WatchLinkFlags(supported: false, activation: .notActivated, paired: false, installed: false, reachable: false))
        }
        let activation = WatchActivation(sessionState: s.activationState.rawValue)
        let active = activation == .activated
        return WatchLinkStatus(WatchLinkFlags(
            supported: true, activation: activation,
            paired: active && s.isPaired, installed: active && s.isWatchAppInstalled, reachable: active && s.isReachable))
    }

    func status(_ done: @escaping ([String: Any]) -> Void) {
        queue.async { [weak self] in
            done((self?.statusNow() ?? WatchLinkStatus(supported: false, activated: false, paired: false, installed: false, reachable: false)).bridgeDictionary)
        }
    }

    /// Application context always (the watch app gets the newest one when it opens), plus a live
    /// message when reachable. `done(true)` when WatchConnectivity took it.
    func sendSnapshot(_ raw: [String: Any], done: @escaping (Bool) -> Void) {
        queue.async { [weak self] in
            guard let self, let s = self.session, let envelope = PhoneEnvelope.snapshot(raw) else { return done(false) }
            let st = self.statusNow()
            guard st.installed else { return done(false) }
            var sent = false
            for route in PhoneEnvelope.snapshotRoutes(reachable: st.reachable) {
                switch route {
                case .applicationContext:
                    do {
                        try s.updateApplicationContext(envelope)
                        sent = true
                    } catch {
                        // Not paired / not installed right now: the next snapshot tries again.
                    }
                case .message:
                    s.sendMessage(envelope, replyHandler: nil, errorHandler: nil)
                    sent = true
                case .userInfo:
                    break
                }
            }
            done(sent)
        }
    }

    /// Tells the watch it may drop these queued taps.
    func ack(_ ids: [Any], done: @escaping (Bool) -> Void) {
        queue.async { [weak self] in
            guard let self, let s = self.session, let envelope = PhoneEnvelope.ack(ids) else { return done(false) }
            let st = self.statusNow()
            guard st.installed else { return done(false) }
            switch PhoneEnvelope.ackRoute(reachable: st.reachable) {
            case .message:
                s.sendMessage(envelope, replyHandler: nil) { _ in
                    // Fell out of reach meanwhile: let the system deliver it later.
                    s.transferUserInfo(envelope)
                }
            case .userInfo, .applicationContext:
                s.transferUserInfo(envelope)
            }
            done(true)
        }
    }

    // MARK: Inbound

    private func deliver(_ raw: [String: Any]) {
        queue.async { [weak self] in
            guard let self, let message = WatchInbound.message(raw) else { return }
            if let h = self.handler { h.message(message) } else { self.inbox.append(message) }
        }
    }

    private func lifecycle(_ event: SessionLifecycleEvent) {
        let action = SessionLifecycle.action(for: event)
        queue.async { [weak self] in
            guard let self else { return }
            if action.activateAgain { self.session?.activate() }
            if action.publishStatus { self.handler?.status(self.statusNow().bridgeDictionary) }
        }
    }

    // MARK: WCSessionDelegate

    func session(_ session: WCSession, activationDidCompleteWith activationState: WCSessionActivationState, error: Error?) {
        lifecycle(.activationCompleted(WatchActivation(sessionState: activationState.rawValue)))
    }

    func sessionDidBecomeInactive(_ session: WCSession) {
        lifecycle(.becameInactive)
    }

    func sessionDidDeactivate(_ session: WCSession) {
        lifecycle(.deactivated)
    }

    func sessionReachabilityDidChange(_ session: WCSession) {
        lifecycle(.reachabilityChanged)
    }

    func sessionWatchStateDidChange(_ session: WCSession) {
        lifecycle(.watchStateChanged)
    }

    func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        deliver(message)
    }

    func session(_ session: WCSession, didReceiveMessage message: [String: Any], replyHandler: @escaping ([String: Any]) -> Void) {
        deliver(message)
        replyHandler([:])
    }

    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        deliver(userInfo)
    }
}
