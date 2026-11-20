import Foundation
import XCTest
@testable import GymWatchCore

/// The few numbers the SwiftUI views print: the rest clock and the heart rate.
final class WatchDisplayTests: XCTestCase {
    func testRestClockRoundsUpAndStopsAtZero() {
        XCTAssertEqual(WatchDisplay.clock(ms: 90_000), "1:30")
        XCTAssertEqual(WatchDisplay.clock(ms: 59_001), "1:00", "a part second still shows")
        XCTAssertEqual(WatchDisplay.clock(ms: 59_000), "0:59")
        XCTAssertEqual(WatchDisplay.clock(ms: 9_400), "0:10")
        XCTAssertEqual(WatchDisplay.clock(ms: 0), "0:00")
        XCTAssertEqual(WatchDisplay.clock(ms: -12_000), "0:00", "over time shows 0, the phone waits for Start")
        XCTAssertEqual(WatchDisplay.clock(ms: 600_000), "10:00")
        XCTAssertEqual(WatchDisplay.clock(ms: .nan), "0:00")
    }

    func testSecondsLeftForVoiceOver() {
        XCTAssertEqual(WatchDisplay.secondsLeft(ms: 83_200), 84)
        XCTAssertEqual(WatchDisplay.secondsLeft(ms: -1), 0)
    }

    func testHeartRateOnlyWithTheSwitchOnAndAValue() {
        let on = SnapshotSettings(hrInApp: true, recoveryHint: true, saveToHealth: false)
        let off = SnapshotSettings(hrInApp: false, recoveryHint: true, saveToHealth: false)
        XCTAssertEqual(WatchDisplay.heartRate(124.6, settings: on), "125")
        XCTAssertEqual(WatchDisplay.heartRate(124.4, settings: on), "124")
        XCTAssertNil(WatchDisplay.heartRate(124, settings: off), "Heart rate in the app off: none on the watch either")
        XCTAssertNil(WatchDisplay.heartRate(nil, settings: on))
        XCTAssertNil(WatchDisplay.heartRate(.infinity, settings: on))
        XCTAssertNil(WatchDisplay.heartRate(0, settings: on))
    }

    func testSummaryAverageFollowsTheSameSwitch() {
        let on = SnapshotSettings(hrInApp: true, recoveryHint: true, saveToHealth: false)
        let off = SnapshotSettings(hrInApp: false, recoveryHint: true, saveToHealth: false)
        XCTAssertEqual(WatchDisplay.heartRate(117, settings: on), "117")
        XCTAssertNil(WatchDisplay.heartRate(117, settings: off))
    }
}
