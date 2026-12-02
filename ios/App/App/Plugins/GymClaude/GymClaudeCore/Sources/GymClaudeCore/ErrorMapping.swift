import Foundation

/// Status / error → code, and the error body JS is allowed to see
/// (docs/ios-setup.md "Slice 3 API notes", "Status → BrainErrorCode").
public enum ClaudeErrorMapping {
    /// Our own `error_code` for the 400 of a spend limit the user set (the API sends none).
    public static let specifiedSpendLimit = "specified_spend_limit_reached"
    /// The message prefix the docs give for that 400.
    static let specifiedSpendLimitPrefix = "You have reached your specified"

    /// Nil for a 2xx. `forTestKey`: on `GET /v1/models` a 400 can only be about the key
    /// (organization-scoped key without a workspace, organization on hold), so it is `auth`.
    public static func code(
        status: Int, errorType: String?, errorCode: String?, forTestKey: Bool = false
    ) -> ClaudeFailure? {
        if (200...299).contains(status) { return nil }
        if errorType == "timeout_error" { return .timeout }
        switch status {
        case 401, 403: return .auth
        case 429: return .rateLimited
        case 400 where errorCode == specifiedSpendLimit: return .rateLimited
        case 400 where forTestKey: return .auth
        case 504: return .timeout
        case 500, 502, 503, 529: return .busy
        default: return .other
        }
    }

    /// A thrown transport error → code. Only "no network" is `offline`, only our deadline is
    /// `timeout`; everything else (incl. a too-large reply) is `other`.
    public static func code(for error: Error) -> ClaudeFailure {
        if let e = error as? ClaudeFailure { return e }
        guard let url = error as? URLError else { return .other }
        switch url.code {
        case .notConnectedToInternet, .networkConnectionLost, .cannotFindHost, .cannotConnectToHost,
             .dnsLookupFailed, .dataNotAllowed, .internationalRoamingOff:
            return .offline
        case .timedOut:
            return .timeout
        default:
            return .other
        }
    }

    /// `error.type` / `error.details.error_code` only if they look like API identifiers.
    static func ident(_ v: Any?) -> String? {
        guard let s = v as? String, (1...64).contains(s.utf8.count),
              s.unicodeScalars.allSatisfy({ CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz_0123456789").contains($0) })
        else { return nil }
        return s
    }

    /// The parts of an API error body that may reach JS.
    public struct ErrorSummary: Equatable, Sendable {
        public let type: String?
        public let errorCode: String?
    }

    public static func summarize(status: Int, body: Data) -> ErrorSummary {
        guard let obj = try? JSONSerialization.jsonObject(with: body) as? [String: Any],
              let err = obj["error"] as? [String: Any]
        else { return ErrorSummary(type: nil, errorCode: nil) }
        let type = ident(err["type"])
        var code = ident((err["details"] as? [String: Any])?["error_code"])
        if code == nil, status == 400, let msg = err["message"] as? String,
           msg.hasPrefix(specifiedSpendLimitPrefix) {
            code = specifiedSpendLimit
        }
        return ErrorSummary(type: type, errorCode: code)
    }

    /// The error body handed to JS: the API's shape without `message` (it can echo the request)
    /// and without anything else. Always valid JSON.
    public static func sanitizedErrorBody(_ s: ErrorSummary) -> String {
        var error: [String: Any] = [:]
        if let t = s.type { error["type"] = t }
        if let c = s.errorCode { error["details"] = ["error_code": c] }
        let obj: [String: Any] = ["type": "error", "error": error]
        let data = (try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys])) ?? Data()
        return String(data: data, encoding: .utf8) ?? #"{"error":{},"type":"error"}"#
    }

    /// `request-id` header (`req_…`) if it looks like one.
    public static func requestId(_ headers: [String: String]) -> String? {
        guard let v = headers["request-id"], (1...128).contains(v.utf8.count),
              v.unicodeScalars.allSatisfy({ CharacterSet.alphanumerics.contains($0) || $0 == "_" || $0 == "-" }),
              v.unicodeScalars.allSatisfy({ $0.isASCII })
        else { return nil }
        return v
    }
}
