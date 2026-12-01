import Foundation

/// What JS asks `send` to do: the Messages body, a timeout in ms and one flag. No URL and no header
/// text ever come from JS.
public struct ClaudeSendRequest: Sendable {
    public let body: String
    public let timeoutMs: Double?
    public let refusalFallback: Bool

    public init(body: String, timeoutMs: Double?, refusalFallback: Bool) {
        self.body = body
        self.timeoutMs = timeoutMs
        self.refusalFallback = refusalFallback
    }
}

/// What `send` gives JS: the HTTP status, the body (the API's JSON for a 2xx, the sanitized error
/// for anything else) and the request id.
public struct ClaudeSendReply: Equatable, Sendable {
    public let status: Int
    public let body: String
    public let requestId: String?
}

/// The GymClaude plugin's logic. The key is read from the store only to build the `x-api-key`
/// header; no method returns it, and nothing here prints or logs.
public final class ClaudeService: Sendable {
    let store: any KeyStore
    let transport: any ClaudeTransport

    public init(store: any KeyStore, transport: any ClaudeTransport) {
        self.store = store
        self.transport = transport
    }

    // MARK: Key

    /// Whether a key is saved and when. A Keychain error reads as "no key".
    public func hasKey() -> (hasKey: Bool, savedAt: Date?) {
        guard let at = try? store.savedAt() else { return (false, nil) }
        return (true, at)
    }

    /// Checks the shape, then saves (replacing any old key).
    public func setKey(_ raw: String) throws(ClaudeFailure) {
        guard let key = KeyShape.normalized(raw) else { throw .invalidKey }
        do { try store.save(key) } catch { throw .other }
    }

    public func removeKey() throws(ClaudeFailure) {
        do { try store.delete() } catch { throw .other }
    }

    private func loadKey() -> Result<String, ClaudeFailure> {
        do {
            guard let key = try store.read(), KeyShape.normalized(key) == key else { return .failure(.noKey) }
            return .success(key)
        } catch {
            return .failure(.noKey)
        }
    }

    // MARK: Requests

    /// The only Messages request: fixed URL, fixed headers, the key only in `x-api-key`.
    public static func messagesRequest(key: String, body: Data, refusalFallback: Bool, timeout: TimeInterval) -> URLRequest {
        var r = URLRequest(url: ClaudeConstants.messagesURL, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: timeout)
        r.httpMethod = "POST"
        r.httpShouldHandleCookies = false
        r.setValue(key, forHTTPHeaderField: "x-api-key")
        r.setValue(ClaudeConstants.apiVersion, forHTTPHeaderField: "anthropic-version")
        r.setValue("application/json", forHTTPHeaderField: "content-type")
        if refusalFallback {
            r.setValue(ClaudeConstants.fallbackBeta, forHTTPHeaderField: "anthropic-beta")
        }
        r.httpBody = body
        return r
    }

    /// Test key: `GET /v1/models?limit=1`, no body.
    public static func modelsRequest(key: String, timeout: TimeInterval) -> URLRequest {
        var r = URLRequest(url: ClaudeConstants.modelsURL, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: timeout)
        r.httpMethod = "GET"
        r.httpShouldHandleCookies = false
        r.setValue(key, forHTTPHeaderField: "x-api-key")
        r.setValue(ClaudeConstants.apiVersion, forHTTPHeaderField: "anthropic-version")
        return r
    }

    /// The body must be a JSON object of at most `maxRequestBytes`.
    static func validBody(_ body: String) -> Data? {
        let data = Data(body.utf8)
        guard !data.isEmpty, data.count <= ClaudeConstants.maxRequestBytes,
              (try? JSONSerialization.jsonObject(with: data)) is [String: Any]
        else { return nil }
        return data
    }

    /// Test key. Resolves `.success` on a 2xx; no key → `noKey` without a request.
    public func testKey(timeoutMs: Double? = nil) async -> Result<Void, ClaudeFailure> {
        let key: String
        switch loadKey() {
        case .success(let k): key = k
        case .failure(let f): return .failure(f)
        }
        let timeout = ClaudeConstants.clampTimeout(milliseconds: timeoutMs)
        do {
            let reply = try await transport.perform(Self.modelsRequest(key: key, timeout: timeout), timeout: timeout)
            let s = ClaudeErrorMapping.summarize(status: reply.status, body: reply.body)
            if let code = ClaudeErrorMapping.code(status: reply.status, errorType: s.type, errorCode: s.errorCode, forTestKey: true) {
                return .failure(code)
            }
            return .success(())
        } catch {
            return .failure(ClaudeErrorMapping.code(for: error))
        }
    }

    /// Sends one Messages request. HTTP errors resolve (status + sanitized body) so the TS adapter
    /// can record them; no key, a bad body, no network, the deadline and transport failures fail.
    public func send(_ req: ClaudeSendRequest) async -> Result<ClaudeSendReply, ClaudeFailure> {
        guard let body = Self.validBody(req.body) else { return .failure(.invalidRequest) }
        let key: String
        switch loadKey() {
        case .success(let k): key = k
        case .failure(let f): return .failure(f)
        }
        let timeout = ClaudeConstants.clampTimeout(milliseconds: req.timeoutMs)
        let request = Self.messagesRequest(key: key, body: body, refusalFallback: req.refusalFallback, timeout: timeout)
        let reply: HTTPReply
        do {
            reply = try await transport.perform(request, timeout: timeout)
        } catch {
            return .failure(ClaudeErrorMapping.code(for: error))
        }
        guard reply.body.count <= ClaudeConstants.maxResponseBytes else { return .failure(.other) }
        let requestId = ClaudeErrorMapping.requestId(reply.headers)
        if (200...299).contains(reply.status) {
            guard let text = String(data: reply.body, encoding: .utf8) else { return .failure(.other) }
            return .success(ClaudeSendReply(status: reply.status, body: text, requestId: requestId))
        }
        let summary = ClaudeErrorMapping.summarize(status: reply.status, body: reply.body)
        return .success(ClaudeSendReply(
            status: reply.status, body: ClaudeErrorMapping.sanitizedErrorBody(summary), requestId: requestId))
    }
}
