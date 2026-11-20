import Foundation
import XCTest

/// The shared wire fixture (fixtures/watch/wire-v1.json), also read by src/native/watch.test.ts and
/// the GymWatchBridgeCore tests. Found by walking up from this file to the repo root.
enum WireFixture {
    static func load(file: StaticString = #filePath) throws -> [String: Any] {
        var dir = URL(fileURLWithPath: "\(file)").deletingLastPathComponent()
        for _ in 0..<10 {
            let candidate = dir.appendingPathComponent("fixtures/watch/wire-v1.json")
            if FileManager.default.fileExists(atPath: candidate.path) {
                let data = try Data(contentsOf: candidate)
                return try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
            }
            dir = dir.deletingLastPathComponent()
        }
        throw XCTSkip("fixtures/watch/wire-v1.json not found above \(file)")
    }

    static func snapshots() throws -> [(name: String, wire: [String: Any])] {
        let all = try XCTUnwrap(try load()["snapshots"] as? [[String: Any]])
        return try all.map { (try XCTUnwrap($0["name"] as? String), try XCTUnwrap($0["wire"] as? [String: Any])) }
    }

    static func snapshotWire(named prefix: String) throws -> [String: Any] {
        try XCTUnwrap(try snapshots().first { $0.name.hasPrefix(prefix) }?.wire, "no snapshot \(prefix)")
    }

    static func watchToPhone(named prefix: String) throws -> [String: Any] {
        let all = try XCTUnwrap(try load()["watchToPhone"] as? [[String: Any]])
        let m = try XCTUnwrap(all.first { ($0["name"] as? String)?.hasPrefix(prefix) == true }, "no message \(prefix)")
        return try XCTUnwrap(m["wire"] as? [String: Any])
    }
}

/// Plist / JSON dictionaries compared as Foundation objects (1 == 1.0, key order ignored).
func XCTAssertWireEqual(_ a: [String: Any], _ b: [String: Any], _ message: String = "", file: StaticString = #filePath, line: UInt = #line) {
    XCTAssertEqual(a as NSDictionary, b as NSDictionary, message, file: file, line: line)
}
