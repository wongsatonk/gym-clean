import Capacitor
import Foundation
import GymClaudeCore

/// M12 slice 3 task 9: the opt-in Claude coach with the user's own Anthropic key.
///
/// - The key lives only in the iPhone Keychain (this device, while unlocked, never backed up or
///   synced). JS can save, replace or remove it and ask whether one exists; **no method returns it**.
/// - The only network requests are `POST https://api.anthropic.com/v1/messages` (`send`) and
///   `GET https://api.anthropic.com/v1/models?limit=1` (`testKey`). The URL, `anthropic-version` and
///   the beta header value are Swift constants; JS passes only the body, a timeout and one flag.
/// - Swift stays thin: building the prompt, parsing the reply, usage, the daily limit and the
///   router are TypeScript's (src/core/trainer/claude/**, src/data/brain/claude.ts).
/// - Nothing here prints or logs, and native Capacitor logging is off while `send` resolves, so
///   the reply never lands in the Debug console (docs/ios-setup.md "Slice 3 API notes").
///
/// Methods: `hasKey()` → `{ hasKey, savedAt? }` (ms); `setKey({ key })` (rejects `invalidKey`);
/// `removeKey()`; `testKey()` → `{ ok: true }` or `{ ok: false, code }`; `send({ body, timeoutMs,
/// refusalFallback })` → `{ status, body, requestId? }` or a rejection whose code is `noKey`,
/// `invalidRequest`, `offline`, `timeout` or `other`.
@objc(GymClaudePlugin)
public class GymClaudePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "GymClaudePlugin"
    public let jsName = "GymClaude"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "hasKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "testKey", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "send", returnType: CAPPluginReturnPromise),
    ]

    private let service = ClaudeService(store: KeychainKeyStore(), transport: URLSessionTransport())

    private func reject(_ call: CAPPluginCall, _ failure: ClaudeFailure) {
        // A fixed message: never the key, the body or the API's error text.
        call.reject("Claude request failed", failure.rawValue, nil, ["code": failure.rawValue])
    }

    @objc func hasKey(_ call: CAPPluginCall) {
        let state = service.hasKey()
        var out: [String: Any] = ["hasKey": state.hasKey]
        if let at = state.savedAt { out["savedAt"] = (at.timeIntervalSince1970 * 1000).rounded() }
        call.resolve(out)
    }

    @objc func setKey(_ call: CAPPluginCall) {
        guard let key = call.getString("key") else { return reject(call, .invalidKey) }
        do {
            try service.setKey(key)
            call.resolve()
        } catch {
            reject(call, error)
        }
    }

    @objc func removeKey(_ call: CAPPluginCall) {
        do {
            try service.removeKey()
            call.resolve()
        } catch {
            reject(call, error)
        }
    }

    @objc func testKey(_ call: CAPPluginCall) {
        let service = self.service
        Task {
            switch await service.testKey() {
            case .success:
                call.resolve(["ok": true])
            case .failure(let failure):
                call.resolve(["ok": false, "code": failure.rawValue])
            }
        }
    }

    @objc func send(_ call: CAPPluginCall) {
        guard let body = call.getString("body") else { return reject(call, .invalidRequest) }
        let request = ClaudeSendRequest(
            body: body,
            timeoutMs: call.getDouble("timeoutMs"),
            refusalFallback: call.getBool("refusalFallback") ?? false)
        let service = self.service
        Task { @MainActor in
            switch await service.send(request) {
            case .success(let reply):
                var out: [String: Any] = ["status": reply.status, "body": reply.body]
                if let id = reply.requestId { out["requestId"] = id }
                // Capacitor prints the first 256 characters of every result in Debug builds
                // (CapacitorBridge.toJs, synchronous inside resolve): not for this one.
                let wasLogging = CAPLog.enableLogging
                CAPLog.enableLogging = false
                call.resolve(out)
                CAPLog.enableLogging = wasLogging
            case .failure(let failure):
                self.reject(call, failure)
            }
        }
    }
}
