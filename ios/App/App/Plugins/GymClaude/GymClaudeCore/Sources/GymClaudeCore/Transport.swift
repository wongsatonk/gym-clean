import Foundation

/// One HTTP response as the service sees it. Header names are lower-cased.
public struct HTTPReply: Sendable {
    public let status: Int
    public let headers: [String: String]
    public let body: Data

    public init(status: Int, headers: [String: String] = [:], body: Data) {
        self.status = status
        self.headers = Dictionary(headers.map { ($0.key.lowercased(), $0.value) }, uniquingKeysWith: { a, _ in a })
        self.body = body
    }
}

public enum ClaudeTransportError: Error, Sendable {
    /// The request was not one of the two allowed ones (never sent).
    case notAllowed
    /// The response was larger than `ClaudeConstants.maxResponseBytes`.
    case tooLarge
    /// No HTTP response came back.
    case noResponse
}

/// The network, behind a protocol so the tests never touch it.
public protocol ClaudeTransport: Sendable {
    func perform(_ request: URLRequest, timeout: TimeInterval) async throws -> HTTPReply
}

/// The two requests the plugin may make: `POST /v1/messages` and `GET /v1/models?limit=1`, both on
/// `https://api.anthropic.com` with no port, user, fragment or other query.
public enum ClaudeAllowList {
    public static func allows(_ request: URLRequest) -> Bool {
        guard let url = request.url,
              let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme == "https",
              parts.host == ClaudeConstants.host,
              parts.port == nil, parts.user == nil, parts.password == nil, parts.fragment == nil
        else { return false }
        switch (request.httpMethod ?? "GET", parts.path, parts.query) {
        case ("POST", "/v1/messages", nil): return true
        case ("GET", "/v1/models", "limit=1"): return request.httpBody == nil
        default: return false
        }
    }
}

/// Refuses every redirect: the 3xx comes back as the response and maps to `other`.
final class RedirectBlocker: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(
        _ session: URLSession, task: URLSessionTask,
        willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest
    ) async -> URLRequest? {
        nil
    }
}

/// The real transport: a fresh ephemeral `URLSession` per request (no cookies, no URL cache, no
/// credential store) whose request and resource timeouts are the clamped deadline, so a slow
/// answer ends in `URLError.timedOut`. Logs nothing.
public struct URLSessionTransport: ClaudeTransport {
    public init() {}

    public func perform(_ request: URLRequest, timeout: TimeInterval) async throws -> HTTPReply {
        guard ClaudeAllowList.allows(request) else { throw ClaudeTransportError.notAllowed }
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.httpShouldSetCookies = false
        config.httpCookieAcceptPolicy = .never
        config.urlCache = nil
        config.urlCredentialStorage = nil
        config.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        config.timeoutIntervalForRequest = timeout
        config.timeoutIntervalForResource = timeout
        config.waitsForConnectivity = false
        let session = URLSession(configuration: config, delegate: RedirectBlocker(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }

        var req = request
        req.timeoutInterval = timeout
        let (data, response) = try await session.data(for: req)
        guard let http = response as? HTTPURLResponse else { throw ClaudeTransportError.noResponse }
        guard data.count <= ClaudeConstants.maxResponseBytes else { throw ClaudeTransportError.tooLarge }
        var headers: [String: String] = [:]
        for (k, v) in http.allHeaderFields {
            if let k = k as? String, let v = v as? String { headers[k.lowercased()] = v }
        }
        return HTTPReply(status: http.statusCode, headers: headers, body: data)
    }
}
