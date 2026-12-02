import Foundation
import Synchronization
@testable import GymClaudeCore

// Fake keys only (the repo is public). Never a real key here.
let fakeKey = "sk-ant-test-0000000000000000"
let otherFakeKey = "sk-ant-test-1111111111111111"

/// Thread-safe box for test state.
final class Locked<Value: Sendable>: Sendable {
    private let m: Mutex<Value>
    init(_ value: Value) { m = Mutex(value) }
    func get() -> Value { m.withLock { $0 } }
    func set(_ new: Value) { m.withLock { $0 = new } }
    func update(_ body: (inout Value) -> Void) { m.withLock { body(&$0) } }
}

struct FakeStoreError: Error {}

/// In-memory Keychain stand-in.
final class FakeKeyStore: KeyStore {
    let key = Locked<String?>(nil)
    let at = Locked<Date?>(nil)
    let failing = Locked(false)

    func save(_ k: String) throws {
        if failing.get() { throw FakeStoreError() }
        key.set(k)
        at.set(Date(timeIntervalSince1970: 1_764_547_200))
    }
    func read() throws -> String? {
        if failing.get() { throw FakeStoreError() }
        return key.get()
    }
    func savedAt() throws -> Date? {
        if failing.get() { throw FakeStoreError() }
        return key.get() == nil ? nil : at.get()
    }
    func delete() throws {
        if failing.get() { throw FakeStoreError() }
        key.set(nil)
        at.set(nil)
    }
}

/// Records every request and answers with a canned reply or error. It also checks the allow-list,
/// as the real transport does.
final class FakeTransport: ClaudeTransport {
    struct Sent: Sendable {
        let request: URLRequest
        let timeout: TimeInterval
    }
    let sent = Locked<[Sent]>([])
    let reply = Locked<Result<HTTPReply, URLError>>(.success(HTTPReply(status: 200, body: Data(#"{"type":"message"}"#.utf8))))

    func perform(_ request: URLRequest, timeout: TimeInterval) async throws -> HTTPReply {
        sent.update { $0.append(Sent(request: request, timeout: timeout)) }
        guard ClaudeAllowList.allows(request) else { throw ClaudeTransportError.notAllowed }
        return try reply.get().get()
    }

    func respond(_ status: Int, _ body: String, headers: [String: String] = [:]) {
        reply.set(.success(HTTPReply(status: status, headers: headers, body: Data(body.utf8))))
    }

    func fail(_ code: URLError.Code) {
        reply.set(.failure(URLError(code)))
    }
}

func makeService(key: String? = fakeKey) -> (ClaudeService, FakeKeyStore, FakeTransport) {
    let store = FakeKeyStore()
    if let key { try? store.save(key) }
    let transport = FakeTransport()
    return (ClaudeService(store: store, transport: transport), store, transport)
}

let sampleBody = #"{"model":"claude-sonnet-5-5","max_tokens":2048,"messages":[{"role":"user","content":"Can I skip legs today?"}]}"#
