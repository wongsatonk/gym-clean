// swift-tools-version: 6.2
import PackageDescription

// M12 slice 3 task 9: the testable part of the GymClaude plugin (Claude coach, the user's own key).
// Key shape check, the Keychain item (behind a `KeyStore` protocol), the one fixed host and its two
// paths, the request headers, the timeout clamp, status / URLError mapping and error-body
// sanitizing, with the network behind a `ClaudeTransport` protocol. No Capacitor. The App target
// links the library; the tests use a fake Keychain and a fake transport (no network, no real key):
// `xcodebuild test` on an iOS simulator (docs/ios-setup.md "Slice 3 API notes") or `swift test`.
let package = Package(
    name: "GymClaudeCore",
    platforms: [.iOS(.v26), .macOS(.v26)],
    products: [
        .library(name: "GymClaudeCore", targets: ["GymClaudeCore"])
    ],
    targets: [
        .target(name: "GymClaudeCore"),
        .testTarget(name: "GymClaudeCoreTests", dependencies: ["GymClaudeCore"]),
    ]
)
