import Capacitor
import Foundation

/// M14 task 18b: the Apple Watch link for src/native/watch.ts (`WatchBridge`). The session itself
/// lives in `GymWatchLink` (activated at app start); this plugin only exposes it to JavaScript.
///
/// - `status()` → `{ supported, activated, paired, installed, reachable }`.
/// - `sendSnapshot({ snapshot })` → `{ sent }` (application context + live message when reachable).
/// - `ack({ ids })` → `{ sent }`.
/// - Events: `message` (the watch's dictionary, in arrival order, kept until a listener is
///   attached) and `status` (the `status()` shape on every change).
///
/// No permission is asked here: Health access is asked on the watch (`hello.healthAccess`). No
/// network request, nothing stored.
@objc(GymWatchPlugin)
public class GymWatchPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "GymWatchPlugin"
    public let jsName = "GymWatch"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sendSnapshot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "ack", returnType: CAPPluginReturnPromise),
    ]

    override public func load() {
        GymWatchLink.shared.activate() // no-op if AppDelegate already did
        GymWatchLink.shared.attach(GymWatchLink.Handler(
            message: { [weak self] data in self?.emit("message", data, retain: true) },
            status: { [weak self] data in self?.emit("status", data, retain: false) }))
    }

    private func emit(_ event: String, _ data: [String: Any], retain: Bool) {
        DispatchQueue.main.async { [weak self] in
            self?.notifyListeners(event, data: data, retainUntilConsumed: retain)
        }
    }

    @objc func status(_ call: CAPPluginCall) {
        GymWatchLink.shared.status { call.resolve($0) }
    }

    @objc func sendSnapshot(_ call: CAPPluginCall) {
        guard let snapshot = call.getObject("snapshot") else { return call.resolve(["sent": false]) }
        GymWatchLink.shared.sendSnapshot(snapshot as [String: Any]) { call.resolve(["sent": $0]) }
    }

    @objc func ack(_ call: CAPPluginCall) {
        let ids = call.getArray("ids") ?? []
        GymWatchLink.shared.ack(ids.map { $0 as Any }) { call.resolve(["sent": $0]) }
    }
}
