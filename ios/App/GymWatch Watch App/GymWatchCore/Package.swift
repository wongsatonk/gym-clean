// swift-tools-version: 6.2
import PackageDescription

// M14 task 15: the watch app's logic, kept out of SwiftUI and WatchConnectivity so it can be
// tested with made-up data: snapshot decoding (wire v1), the offline one-step lookahead, the
// persisted tap-event queue, the haptic schedule, the in-memory heart-rate buffer and the link
// state. No rules, thresholds or copy from the phone live here: the phone (src/core/watch) stays
// the brain. The watch target links the library; the tests run on the Mac: `swift test`
// (docs/ios-setup.md, "For developers"). They read the shared fixture fixtures/watch/wire-v1.json.
let package = Package(
    name: "GymWatchCore",
    platforms: [.watchOS(.v26), .iOS(.v26), .macOS(.v26)],
    products: [
        .library(name: "GymWatchCore", targets: ["GymWatchCore"])
    ],
    targets: [
        .target(name: "GymWatchCore"),
        .testTarget(name: "GymWatchCoreTests", dependencies: ["GymWatchCore"]),
    ]
)
