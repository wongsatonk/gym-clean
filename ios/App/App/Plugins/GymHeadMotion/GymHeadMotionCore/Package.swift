// swift-tools-version: 6.2
import PackageDescription

// M14 task 12: the pure part of the GymHeadMotion plugin (sample → frame mapping, clock mapping,
// batching to JavaScript, availability / permission / error mapping, the stream's state). No
// Capacitor, no CoreMotion, no AirPods, nothing stored. The App target links the library; the tests
// run with made-up samples: `swift test` (macOS) or `xcodebuild test` on an iOS simulator
// (docs/ios-setup.md, "For developers").
let package = Package(
    name: "GymHeadMotionCore",
    platforms: [.iOS(.v26), .macOS(.v26)],
    products: [
        .library(name: "GymHeadMotionCore", targets: ["GymHeadMotionCore"])
    ],
    targets: [
        .target(name: "GymHeadMotionCore"),
        .testTarget(name: "GymHeadMotionCoreTests", dependencies: ["GymHeadMotionCore"]),
    ]
)
