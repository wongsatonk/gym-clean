// swift-tools-version: 6.2
import PackageDescription

// M14 task 18b: the pure part of the iPhone GymWatch plugin: link status mapping, the envelopes
// the phone sends the watch (snapshot, ack), what is passed on to JavaScript, the WCSession
// lifecycle actions, and the small inbox that holds watch messages until the plugin loads. No
// Capacitor, no WatchConnectivity. Tests: `swift test` on the Mac; they read the shared fixture
// fixtures/watch/wire-v1.json (also read by src/native/watch.test.ts and GymWatchCore).
let package = Package(
    name: "GymWatchBridgeCore",
    platforms: [.iOS(.v26), .macOS(.v26)],
    products: [
        .library(name: "GymWatchBridgeCore", targets: ["GymWatchBridgeCore"])
    ],
    targets: [
        .target(name: "GymWatchBridgeCore"),
        .testTarget(name: "GymWatchBridgeCoreTests", dependencies: ["GymWatchBridgeCore"]),
    ]
)
