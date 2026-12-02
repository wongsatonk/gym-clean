import Foundation

/// Fixed values for the Claude request (docs/ios-setup.md "Slice 3 API notes", checked 2026-12-01).
/// None of these come from JavaScript: JS passes only the request body, a timeout and one flag.
public enum ClaudeConstants {
    /// The only host the plugin ever talks to.
    public static let host = "api.anthropic.com"
    /// `POST` with the Messages request body.
    public static let messagesURL = URL(string: "https://api.anthropic.com/v1/messages")!
    /// `GET` for Test key: lists one model, runs no model.
    public static let modelsURL = URL(string: "https://api.anthropic.com/v1/models?limit=1")!

    public static let apiVersion = "2026-10-21"
    /// Sent only when JS sets `refusalFallback` (Sonnet 5.5 / Opus 5.5 with `"fallbacks": "default"`).
    public static let fallbackBeta = "server-side-fallback-2026-07-01"

    /// Whole-request deadline (ours): JS's value clamped to 5–30 s, 15 s when missing.
    public static let defaultTimeout: TimeInterval = 15
    public static let minTimeout: TimeInterval = 5
    public static let maxTimeout: TimeInterval = 30

    /// A larger response is dropped as `other` (ours; a 2048-token reply is far smaller).
    public static let maxResponseBytes = 64 * 1024
    /// A larger request body is refused before sending (ours; our prompts are a few KB).
    public static let maxRequestBytes = 512 * 1024

    /// Seconds for a timeout given in milliseconds by JS.
    public static func clampTimeout(milliseconds: Double?) -> TimeInterval {
        guard let ms = milliseconds, ms.isFinite else { return defaultTimeout }
        return min(max(ms / 1000, minTimeout), maxTimeout)
    }
}

/// Why a call failed. Raw values are what JS sees as the rejection `code`
/// (`BrainErrorCode` in src/core/types.ts, plus the plugin-level `noKey`, `invalidKey`,
/// `invalidRequest`).
public enum ClaudeFailure: String, Error, Sendable, CaseIterable {
    case auth
    case rateLimited
    case busy
    case offline
    case timeout
    case other
    /// No key saved: nothing was sent.
    case noKey
    /// `setKey` got something that is not shaped like an Anthropic key.
    case invalidKey
    /// JS passed no body, a body that isn't a JSON object, or one that is too large.
    case invalidRequest
}
