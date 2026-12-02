import Foundation
import Security
import XCTest
@testable import GymClaudeCore

// Made-up keys and bodies only; a fake Keychain and a fake transport, so nothing touches the
// network or the real Keychain.

final class KeyShapeTests: XCTestCase {
    func testAcceptsFakeKeyAndTrimsPastedWhitespace() {
        XCTAssertEqual(KeyShape.normalized(fakeKey), fakeKey)
        XCTAssertEqual(KeyShape.normalized("  \(fakeKey)\n"), fakeKey)
    }

    func testRejectsBadShapes() {
        let bad = [
            "",
            "sk-ant-",                                  // too short
            "sk-ant-short",                             // 12 < 20
            "sk-test-0000000000000000000000",           // wrong prefix
            "SK-ANT-test-0000000000000000",             // prefix is case-sensitive
            "sk-ant-test-0000 0000000000000",           // inner space
            "sk-ant-test-0000\t000000000000",           // tab
            "sk-ant-test-0000\u{7}000000000000",        // control character
            "sk-ant-test-0000é00000000000000",          // non-ASCII
            "sk-ant-" + String(repeating: "a", count: 294), // 301 > 300
        ]
        for b in bad { XCTAssertNil(KeyShape.normalized(b), "accepted \(b.debugDescription)") }
        XCTAssertNotNil(KeyShape.normalized("sk-ant-" + String(repeating: "a", count: 293))) // 300
        XCTAssertNotNil(KeyShape.normalized("sk-ant-" + String(repeating: "a", count: 13)))  // 20
    }
}

final class KeychainItemTests: XCTestCase {
    func testAddAttributesAreThisDeviceOnlyAndNeverSynced() {
        let q = KeychainItem.addAttributes(keyData: Data(fakeKey.utf8))
        XCTAssertEqual(q[kSecClass as String] as? String, kSecClassGenericPassword as String)
        XCTAssertEqual(q[kSecAttrService as String] as? String, "com.wongsaton.gymclean.claude")
        XCTAssertEqual(q[kSecAttrAccount as String] as? String, "anthropic-api-key")
        XCTAssertEqual(q[kSecAttrAccessible as String] as? String, kSecAttrAccessibleWhenUnlockedThisDeviceOnly as String)
        XCTAssertEqual(q[kSecAttrSynchronizable as String] as? Bool, false)
        XCTAssertEqual(q[kSecValueData as String] as? Data, Data(fakeKey.utf8))
    }

    func testBaseQueryHasNoValueAndAsksForNoSyncedItems() {
        let q = KeychainItem.baseQuery()
        XCTAssertNil(q[kSecValueData as String])
        XCTAssertNil(q[kSecReturnData as String])
        XCTAssertEqual(q[kSecAttrSynchronizable as String] as? Bool, false)
    }
}

final class KeyLifecycleTests: XCTestCase {
    func testRoundTripReplaceAndRemove() async throws {
        let (service, store, transport) = makeService(key: nil)
        XCTAssertFalse(service.hasKey().hasKey)
        XCTAssertNil(service.hasKey().savedAt)

        try service.setKey(" \(fakeKey) ")
        XCTAssertEqual(store.key.get(), fakeKey)
        XCTAssertTrue(service.hasKey().hasKey)
        XCTAssertNotNil(service.hasKey().savedAt)

        try service.setKey(otherFakeKey) // overwrite
        _ = await service.send(ClaudeSendRequest(body: sampleBody, timeoutMs: nil, refusalFallback: false))
        XCTAssertEqual(transport.sent.get().last?.request.value(forHTTPHeaderField: "x-api-key"), otherFakeKey)

        try service.removeKey()
        XCTAssertFalse(service.hasKey().hasKey)
        XCTAssertNil(store.key.get())
    }

    func testBadShapeIsRejectedAndKeepsTheOldKey() {
        let (service, store, _) = makeService()
        XCTAssertThrowsError(try service.setKey("hello")) { XCTAssertEqual($0 as? ClaudeFailure, .invalidKey) }
        XCTAssertThrowsError(try service.setKey("sk-ant-has space-000000000")) { XCTAssertEqual($0 as? ClaudeFailure, .invalidKey) }
        XCTAssertEqual(store.key.get(), fakeKey)
    }

    func testKeychainFailuresMapToOtherAndHasKeyFalse() {
        let (service, store, _) = makeService()
        store.failing.set(true)
        XCTAssertThrowsError(try service.setKey(fakeKey)) { XCTAssertEqual($0 as? ClaudeFailure, .other) }
        XCTAssertThrowsError(try service.removeKey()) { XCTAssertEqual($0 as? ClaudeFailure, .other) }
        XCTAssertFalse(service.hasKey().hasKey)
    }

    func testHasKeyGivesOnlyABooleanAndATime() {
        let (service, _, _) = makeService()
        let r = service.hasKey()
        // The tuple has exactly two members, neither a String: the key can't travel through it.
        let labels = Mirror(reflecting: r).children.map(\.label)
        XCTAssertEqual(labels, ["hasKey", "savedAt"])
        XCTAssertFalse(Mirror(reflecting: r).children.contains { $0.value is String })
    }
}

final class RequestTests: XCTestCase {
    func testSendPostsOnlyToTheFixedURLWithFixedHeaders() async throws {
        let (service, _, transport) = makeService()
        let result = await service.send(ClaudeSendRequest(body: sampleBody, timeoutMs: 15_000, refusalFallback: false))
        XCTAssertEqual(try result.get().status, 200)

        let sent = try XCTUnwrap(transport.sent.get().first)
        let r = sent.request
        XCTAssertEqual(r.url?.absoluteString, "https://api.anthropic.com/v1/messages")
        XCTAssertEqual(r.httpMethod, "POST")
        XCTAssertTrue(ClaudeAllowList.allows(r))
        XCTAssertEqual(r.value(forHTTPHeaderField: "x-api-key"), fakeKey)
        XCTAssertEqual(r.value(forHTTPHeaderField: "anthropic-version"), "2026-10-21")
        XCTAssertEqual(r.value(forHTTPHeaderField: "content-type"), "application/json")
        XCTAssertNil(r.value(forHTTPHeaderField: "anthropic-beta"))
        XCTAssertNil(r.value(forHTTPHeaderField: "authorization"))
        XCTAssertEqual(Set(r.allHTTPHeaderFields?.keys.map { $0.lowercased() } ?? []),
                       ["x-api-key", "anthropic-version", "content-type"])
        XCTAssertFalse(r.httpShouldHandleCookies)
        XCTAssertEqual(r.httpBody, Data(sampleBody.utf8))
    }

    func testTheKeyIsOnlyInTheHeader() async throws {
        let (service, _, transport) = makeService()
        _ = await service.send(ClaudeSendRequest(body: sampleBody, timeoutMs: nil, refusalFallback: true))
        _ = await service.testKey()
        for sent in transport.sent.get() {
            let r = sent.request
            XCTAssertFalse(r.url!.absoluteString.contains(fakeKey))
            XCTAssertFalse(String(decoding: r.httpBody ?? Data(), as: UTF8.self).contains(fakeKey))
            let otherHeaders = (r.allHTTPHeaderFields ?? [:]).filter { $0.key.lowercased() != "x-api-key" }
            XCTAssertFalse(otherHeaders.values.contains { $0.contains(fakeKey) })
        }
    }

    func testBetaHeaderOnlyWithTheFlag() async throws {
        let (service, _, transport) = makeService()
        _ = await service.send(ClaudeSendRequest(body: sampleBody, timeoutMs: nil, refusalFallback: true))
        _ = await service.send(ClaudeSendRequest(body: sampleBody, timeoutMs: nil, refusalFallback: false))
        let sent = transport.sent.get()
        XCTAssertEqual(sent[0].request.value(forHTTPHeaderField: "anthropic-beta"), "server-side-fallback-2026-07-01")
        XCTAssertNil(sent[1].request.value(forHTTPHeaderField: "anthropic-beta"))
    }

    func testTestKeyIsAGetOfOneModelWithNoBody() async throws {
        let (service, _, transport) = makeService()
        transport.respond(200, #"{"data":[],"has_more":true}"#)
        guard case .success = await service.testKey() else { return XCTFail("expected success") }
        let r = try XCTUnwrap(transport.sent.get().first?.request)
        XCTAssertEqual(r.url?.absoluteString, "https://api.anthropic.com/v1/models?limit=1")
        XCTAssertEqual(r.httpMethod, "GET")
        XCTAssertNil(r.httpBody)
        XCTAssertEqual(r.value(forHTTPHeaderField: "x-api-key"), fakeKey)
        XCTAssertEqual(r.value(forHTTPHeaderField: "anthropic-version"), "2026-10-21")
        XCTAssertNil(r.value(forHTTPHeaderField: "anthropic-beta"))
    }

    func testNoRequestWithoutAKey() async {
        let (service, _, transport) = makeService(key: nil)
        let send = await service.send(ClaudeSendRequest(body: sampleBody, timeoutMs: nil, refusalFallback: false))
        XCTAssertEqual(send.failure, .noKey)
        guard case .failure(.noKey) = await service.testKey() else { return XCTFail("expected noKey") }
        XCTAssertTrue(transport.sent.get().isEmpty)
    }

    func testNoRequestForABadBody() async {
        let (service, _, transport) = makeService()
        for body in ["", "not json", "[1,2]", "\"text\"",
                     #"{"a":""# + String(repeating: "x", count: ClaudeConstants.maxRequestBytes) + #""}"#] {
            let r = await service.send(ClaudeSendRequest(body: body, timeoutMs: nil, refusalFallback: false))
            XCTAssertEqual(r.failure, .invalidRequest)
        }
        XCTAssertTrue(transport.sent.get().isEmpty)
    }

    func testTimeoutClamp() async {
        XCTAssertEqual(ClaudeConstants.clampTimeout(milliseconds: nil), 15)
        XCTAssertEqual(ClaudeConstants.clampTimeout(milliseconds: .nan), 15)
        XCTAssertEqual(ClaudeConstants.clampTimeout(milliseconds: .infinity), 15)
        XCTAssertEqual(ClaudeConstants.clampTimeout(milliseconds: 0), 5)
        XCTAssertEqual(ClaudeConstants.clampTimeout(milliseconds: -1000), 5)
        XCTAssertEqual(ClaudeConstants.clampTimeout(milliseconds: 4_999), 5)
        XCTAssertEqual(ClaudeConstants.clampTimeout(milliseconds: 12_000), 12)
        XCTAssertEqual(ClaudeConstants.clampTimeout(milliseconds: 600_000), 30)

        let (service, _, transport) = makeService()
        _ = await service.send(ClaudeSendRequest(body: sampleBody, timeoutMs: 120_000, refusalFallback: false))
        _ = await service.send(ClaudeSendRequest(body: sampleBody, timeoutMs: 1, refusalFallback: false))
        _ = await service.send(ClaudeSendRequest(body: sampleBody, timeoutMs: nil, refusalFallback: false))
        XCTAssertEqual(transport.sent.get().map(\.timeout), [30, 5, 15])
        XCTAssertEqual(transport.sent.get().map(\.request.timeoutInterval), [30, 5, 15])
    }
}

final class AllowListTests: XCTestCase {
    private func req(_ url: String, _ method: String, body: Data? = nil) -> URLRequest {
        var r = URLRequest(url: URL(string: url)!)
        r.httpMethod = method
        r.httpBody = body
        return r
    }

    func testOnlyTheTwoRequestsAreAllowed() {
        XCTAssertTrue(ClaudeAllowList.allows(req("https://api.anthropic.com/v1/messages", "POST")))
        XCTAssertTrue(ClaudeAllowList.allows(req("https://api.anthropic.com/v1/models?limit=1", "GET")))
        let denied = [
            req("http://api.anthropic.com/v1/messages", "POST"),
            req("https://api.anthropic.com.evil.example/v1/messages", "POST"),
            req("https://evil.example/v1/messages", "POST"),
            req("https://api.anthropic.com:8443/v1/messages", "POST"),
            req("https://user@api.anthropic.com/v1/messages", "POST"),
            req("https://api.anthropic.com/v1/messages?beta=true", "POST"),
            req("https://api.anthropic.com/v1/messages#x", "POST"),
            req("https://api.anthropic.com/v1/messages", "GET"),
            req("https://api.anthropic.com/v1/messages/batches", "POST"),
            req("https://api.anthropic.com/v1/files", "POST"),
            req("https://api.anthropic.com/v1/models", "GET"),
            req("https://api.anthropic.com/v1/models?limit=1", "POST"),
            req("https://api.anthropic.com/v1/models?limit=1", "GET", body: Data("{}".utf8)),
        ]
        for r in denied { XCTAssertFalse(ClaudeAllowList.allows(r), r.url!.absoluteString) }
    }

    func testTheRealTransportRefusesOtherRequestsWithoutSending() async {
        do {
            _ = try await URLSessionTransport().perform(req("https://example.com/", "GET"), timeout: 5)
            XCTFail("expected notAllowed")
        } catch {
            guard case ClaudeTransportError.notAllowed = error else { return XCTFail("\(error)") }
        }
    }
}

final class MappingTests: XCTestCase {
    func testStatusMapping() {
        func code(_ status: Int, _ type: String? = nil, _ ec: String? = nil, testKey: Bool = false) -> ClaudeFailure? {
            ClaudeErrorMapping.code(status: status, errorType: type, errorCode: ec, forTestKey: testKey)
        }
        XCTAssertNil(code(200))
        XCTAssertEqual(code(401, "authentication_error"), .auth)
        XCTAssertEqual(code(403, "permission_error"), .auth)
        XCTAssertEqual(code(429, "rate_limit_error"), .rateLimited)
        XCTAssertEqual(code(429, "rate_limit_error", "enforced_spend_limit_reached"), .rateLimited)
        XCTAssertEqual(code(429, "rate_limit_error", "ramp_limit_exceeded"), .rateLimited)
        XCTAssertEqual(code(400, "invalid_request_error", "specified_spend_limit_reached"), .rateLimited)
        XCTAssertEqual(code(500, "api_error"), .busy)
        XCTAssertEqual(code(529, "overloaded_error"), .busy)
        XCTAssertEqual(code(504, "timeout_error"), .timeout)
        XCTAssertEqual(code(500, "timeout_error"), .timeout)
        XCTAssertEqual(code(402, "billing_error"), .other)
        XCTAssertEqual(code(400, "invalid_request_error"), .other)
        XCTAssertEqual(code(404, "not_found_error"), .other)
        XCTAssertEqual(code(409, "conflict_error"), .other)
        XCTAssertEqual(code(413, "request_too_large"), .other)
        XCTAssertEqual(code(302), .other) // a refused redirect
        XCTAssertEqual(code(400, "invalid_request_error", testKey: true), .auth)
        XCTAssertEqual(code(404, "not_found_error", testKey: true), .other)
    }

    func testURLErrorMapping() {
        let offline: [URLError.Code] = [
            .notConnectedToInternet, .networkConnectionLost, .cannotFindHost, .cannotConnectToHost,
            .dnsLookupFailed, .dataNotAllowed, .internationalRoamingOff,
        ]
        for c in offline { XCTAssertEqual(ClaudeErrorMapping.code(for: URLError(c)), .offline, "\(c)") }
        XCTAssertEqual(ClaudeErrorMapping.code(for: URLError(.timedOut)), .timeout)
        XCTAssertEqual(ClaudeErrorMapping.code(for: URLError(.cancelled)), .other)
        XCTAssertEqual(ClaudeErrorMapping.code(for: URLError(.serverCertificateUntrusted)), .other)
        XCTAssertEqual(ClaudeErrorMapping.code(for: ClaudeTransportError.tooLarge), .other)
        XCTAssertEqual(ClaudeErrorMapping.code(for: ClaudeTransportError.notAllowed), .other)
    }

    func testSendRejectsOfflineAndTimeout() async {
        let (service, _, transport) = makeService()
        let cases: [(URLError.Code, ClaudeFailure)] = [
            (.notConnectedToInternet, .offline), (.networkConnectionLost, .offline),
            (.cannotFindHost, .offline), (.timedOut, .timeout), (.badServerResponse, .other),
        ]
        for (err, expected) in cases {
            transport.fail(err)
            let r = await service.send(ClaudeSendRequest(body: sampleBody, timeoutMs: nil, refusalFallback: false))
            XCTAssertEqual(r.failure, expected, "\(err)")
            guard case .failure(let f) = await service.testKey() else { return XCTFail() }
            XCTAssertEqual(f, expected)
        }
    }

    func testTestKeyMapsEachStatus() async {
        let (service, _, transport) = makeService()
        let cases: [(Int, String, ClaudeFailure)] = [
            (401, "authentication_error", .auth), (403, "permission_error", .auth),
            (400, "invalid_request_error", .auth), (429, "rate_limit_error", .rateLimited),
            (529, "overloaded_error", .busy), (500, "api_error", .busy), (404, "not_found_error", .other),
        ]
        for (status, type, expected) in cases {
            transport.respond(status, #"{"type":"error","error":{"type":"\#(type)","message":"x"}}"#)
            guard case .failure(let f) = await service.testKey() else { return XCTFail("\(status)") }
            XCTAssertEqual(f, expected, "\(status)")
        }
    }

    func testSendResolvesHTTPErrorsWithASanitizedBody() async throws {
        let (service, _, transport) = makeService()
        let apiBody = #"{"type":"error","error":{"type":"rate_limit_error","message":"You have reached your API usage limits: echo of Can I skip legs today?","details":{"error_code":"enforced_spend_limit_reached"}},"request_id":"req_018EeWyXxfu5pfWkrYcMdjWG"}"#
        transport.respond(429, apiBody, headers: ["Request-Id": "req_018EeWyXxfu5pfWkrYcMdjWG"])
        let reply = try await service.send(ClaudeSendRequest(body: sampleBody, timeoutMs: nil, refusalFallback: false)).get()
        XCTAssertEqual(reply.status, 429)
        XCTAssertEqual(reply.requestId, "req_018EeWyXxfu5pfWkrYcMdjWG")
        XCTAssertEqual(reply.body, #"{"error":{"details":{"error_code":"enforced_spend_limit_reached"},"type":"rate_limit_error"},"type":"error"}"#)
        XCTAssertFalse(reply.body.contains("skip legs"))
        XCTAssertFalse(reply.body.contains("message"))
    }

    func testOwnSpendLimitGetsOurCode() async throws {
        let (service, _, transport) = makeService()
        transport.respond(400, #"{"type":"error","error":{"type":"invalid_request_error","message":"You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC."}}"#)
        let reply = try await service.send(ClaudeSendRequest(body: sampleBody, timeoutMs: nil, refusalFallback: false)).get()
        XCTAssertEqual(reply.body, #"{"error":{"details":{"error_code":"specified_spend_limit_reached"},"type":"invalid_request_error"},"type":"error"}"#)
        XCTAssertEqual(ClaudeErrorMapping.code(status: 400, errorType: "invalid_request_error", errorCode: "specified_spend_limit_reached"), .rateLimited)
    }

    func testJunkErrorBodiesAndOddIdentifiersAreDropped() async throws {
        let (service, _, transport) = makeService()
        for junk in ["<html>bad gateway</html>", "", #"{"error":"x"}"#,
                     #"{"error":{"type":"Bad Type!","details":{"error_code":"sk-ant-test-0000000000000000"}}}"#] {
            transport.respond(502, junk, headers: ["request-id": "not a request id!"])
            let reply = try await service.send(ClaudeSendRequest(body: sampleBody, timeoutMs: nil, refusalFallback: false)).get()
            XCTAssertEqual(reply.status, 502)
            XCTAssertEqual(reply.body, #"{"error":{},"type":"error"}"#)
            XCTAssertNil(reply.requestId)
        }
    }

    func testSuccessBodyPassesThroughAndTooLargeIsOther() async throws {
        let (service, _, transport) = makeService()
        let ok = #"{"id":"msg_1","type":"message","model":"claude-sonnet-5-5","stop_reason":"end_turn","content":[{"type":"text","text":"Rest is fine."}],"usage":{"input_tokens":900,"output_tokens":40}}"#
        transport.respond(200, ok, headers: ["request-id": "req_011CSHoEeqs5C35K2UUqR7Fy"])
        let reply = try await service.send(ClaudeSendRequest(body: sampleBody, timeoutMs: nil, refusalFallback: false)).get()
        XCTAssertEqual(reply, ClaudeSendReply(status: 200, body: ok, requestId: "req_011CSHoEeqs5C35K2UUqR7Fy"))
        XCTAssertFalse(reply.body.contains(fakeKey))

        transport.respond(200, String(repeating: "a", count: ClaudeConstants.maxResponseBytes + 1))
        let big = await service.send(ClaudeSendRequest(body: sampleBody, timeoutMs: nil, refusalFallback: false))
        XCTAssertEqual(big.failure, .other)
    }
}

extension Result {
    var failure: Failure? {
        if case .failure(let f) = self { return f }
        return nil
    }
}
