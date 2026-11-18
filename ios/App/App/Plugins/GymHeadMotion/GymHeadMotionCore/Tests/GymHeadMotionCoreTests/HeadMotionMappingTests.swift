import Foundation
import XCTest
@testable import GymHeadMotionCore

/// Made-up samples only. Rows are [t, q.x, q.y, q.z, q.w, acc.x, acc.y, acc.z, grav.x, grav.y, grav.z].
final class HeadMotionMappingTests: XCTestCase {
    private func sample(
        _ t: Double, q: [Double] = [0, 0, 0.3, 0.9539392014169456], acc: [Double] = [0.01, 0, -0.02],
        grav: [Double] = [0, 0.05, -0.99]
    ) -> MotionSample {
        MotionSample(timestamp: t, q: q, acc: acc, grav: grav)
    }

    // MARK: Sample → row

    func testRowOrderAndUnits() throws {
        let row = try XCTUnwrap(HeadFrameMapping.row(sample(12.5), epochMs: 1_000_040))
        XCTAssertEqual(row.count, HeadFrameMapping.rowLength)
        XCTAssertEqual(HeadFrameMapping.rowLength, 11)
        XCTAssertEqual(row[0], 1_000_040)
        XCTAssertEqual(row[1], 0)
        XCTAssertEqual(row[2], 0)
        XCTAssertEqual(row[3], 0.3, accuracy: 1e-9)
        XCTAssertEqual(row[4], 0.9539392014169456, accuracy: 1e-9)
        XCTAssertEqual(Array(row[5...7]), [0.01, 0, -0.02])
        XCTAssertEqual(Array(row[8...10]), [0, 0.05, -0.99])
    }

    func testQuaternionIsNormalisedWhenSlightlyOff() throws {
        let row = try XCTUnwrap(HeadFrameMapping.row(sample(1, q: [0, 0, 0, 2]), epochMs: 0))
        XCTAssertEqual(Array(row[1...4]), [0, 0, 0, 1])
        let r2 = try XCTUnwrap(HeadFrameMapping.row(sample(1, q: [1, 1, 1, 1]), epochMs: 0))
        for i in 1...4 { XCTAssertEqual(r2[i], 0.5, accuracy: 1e-12) }
    }

    func testBadSamplesAreDropped() {
        XCTAssertNil(HeadFrameMapping.row(sample(1, q: [0, 0, 0, 0]), epochMs: 0), "zero quaternion")
        XCTAssertNil(HeadFrameMapping.row(sample(1, q: [0, 0, 1]), epochMs: 0), "3 numbers")
        XCTAssertNil(HeadFrameMapping.row(sample(1, acc: [0, .nan, 0]), epochMs: 0))
        XCTAssertNil(HeadFrameMapping.row(sample(1, grav: [0, 0, .infinity]), epochMs: 0))
        XCTAssertNil(HeadFrameMapping.row(sample(1, q: [.nan, 0, 0, 1]), epochMs: 0))
        XCTAssertNil(HeadFrameMapping.row(sample(1), epochMs: .nan))
    }

    // MARK: Clock

    func testClockUsesTheSharedUptimeBaseWhenSampleTimeLooksLikeUptime() {
        var clock = ClockMapper()
        // Sample measured 30 ms before it reached us; the phone's uptime clock is the same base.
        let t0 = clock.epochMs(sampleTime: 100.000, receivedUptime: 100.030, receivedEpochMs: 1_700_000_000_030)
        XCTAssertEqual(t0, 1_700_000_000_000, accuracy: 1e-6)
        // Later samples keep the same offset: differences are exact, whatever the arrival delay.
        let t1 = clock.epochMs(sampleTime: 100.040, receivedUptime: 100.500, receivedEpochMs: 1_700_000_000_999)
        XCTAssertEqual(t1 - t0, 40, accuracy: 1e-6)
    }

    func testClockFallsBackToArrivalWhenTheBasesDiffer() {
        var clock = ClockMapper()
        // A sample time on another base (e.g. a clock that kept counting through sleep).
        let t0 = clock.epochMs(sampleTime: 50_000, receivedUptime: 100, receivedEpochMs: 1_700_000_000_000)
        XCTAssertEqual(t0, 1_700_000_000_000, accuracy: 1e-6)
        let t1 = clock.epochMs(sampleTime: 50_000.025, receivedUptime: 101, receivedEpochMs: 1_700_000_001_000)
        XCTAssertEqual(t1 - t0, 25, accuracy: 1e-6)
    }

    func testClockResetTakesANewAnchor() {
        var clock = ClockMapper()
        _ = clock.epochMs(sampleTime: 10, receivedUptime: 10, receivedEpochMs: 5_000)
        clock.reset()
        let t = clock.epochMs(sampleTime: 20, receivedUptime: 20, receivedEpochMs: 99_000)
        XCTAssertEqual(t, 99_000, accuracy: 1e-6)
    }

    // MARK: Batching (bridge rate limit)

    private func row(_ t: Double) -> [Double] { [t, 0, 0, 0, 1, 0, 0, 0, 0, 0, -1] }

    func testBatchSendsWhenFull() {
        var b = FrameBatcher(maxFrames: 3, maxDelay: 10, minIntervalMs: 0)
        XCTAssertNil(b.add(row(1), now: 0))
        XCTAssertNil(b.add(row(2), now: 0))
        XCTAssertEqual(b.add(row(3), now: 0), [row(1), row(2), row(3)])
        XCTAssertTrue(b.pending.isEmpty)
    }

    func testBatchSendsWhenTheOldestHasWaitedLongEnough() {
        var b = FrameBatcher(maxFrames: 100, maxDelay: 0.1, minIntervalMs: 0)
        XCTAssertNil(b.add(row(0), now: 5.00))
        XCTAssertNil(b.add(row(40), now: 5.04))
        XCTAssertNil(b.add(row(80), now: 5.09))
        XCTAssertEqual(b.add(row(120), now: 5.10), [row(0), row(40), row(80), row(120)])
        // The next batch's clock starts at its own first row.
        XCTAssertNil(b.add(row(160), now: 5.15))
        XCTAssertEqual(b.add(row(200), now: 5.25)?.count, 2)
    }

    func testAt25HzBatchesGoOutAtMostTenTimesASecond() {
        var b = FrameBatcher()
        var batches = 0
        var frames = 0
        for k in 0..<250 {  // 10 s at 25 Hz
            let now = Double(k) / 25
            if let out = b.add(row(now * 1000), now: now) {
                batches += 1
                frames += out.count
            }
        }
        frames += b.flush()?.count ?? 0
        XCTAssertEqual(frames, 250, "every frame forwarded")
        XCTAssertLessThanOrEqual(batches, 100, "≤ 10 bridge calls a second")
        XCTAssertGreaterThanOrEqual(batches, 50, "no frame waits much longer than 0.1 s")
    }

    func testEveryFrameIsForwardedAtAHigherRateToo() {
        var b = FrameBatcher()
        var frames = 0
        for k in 0..<1000 {  // 10 s at 100 Hz
            let now = Double(k) / 100
            frames += b.add(row(now * 1000), now: now)?.count ?? 0
        }
        frames += b.flush()?.count ?? 0
        XCTAssertEqual(frames, 1000)
    }

    func testRepeatedLateOrFloodingTimestampsAreDropped() {
        var b = FrameBatcher(maxFrames: 100, maxDelay: 10, minIntervalMs: 4)
        _ = b.add(row(100), now: 0)
        _ = b.add(row(100), now: 0)  // same time
        _ = b.add(row(90), now: 0)  // back in time
        _ = b.add(row(102), now: 0)  // closer than 4 ms (a flood above 250 Hz)
        _ = b.add(row(104), now: 0)
        XCTAssertEqual(b.flush()?.map { $0[0] }, [100, 104])
        XCTAssertNil(b.flush(), "nothing pending")
    }

    func testResetForgetsPendingFramesAndTheLastTime() {
        var b = FrameBatcher(maxFrames: 100, maxDelay: 10, minIntervalMs: 0)
        _ = b.add(row(500), now: 0)
        b.reset()
        XCTAssertNil(b.flush())
        _ = b.add(row(10), now: 0)
        XCTAssertEqual(b.flush()?.map { $0[0] }, [10])
    }

    // MARK: Permission, availability, start checks, errors

    func testAuthorizationFromCoreMotionRawValues() {
        XCTAssertEqual(HeadMotionAuthorization(coreMotionRawValue: 0), .prompt)
        XCTAssertEqual(HeadMotionAuthorization(coreMotionRawValue: 1), .denied, "restricted")
        XCTAssertEqual(HeadMotionAuthorization(coreMotionRawValue: 2), .denied)
        XCTAssertEqual(HeadMotionAuthorization(coreMotionRawValue: 3), .granted)
        XCTAssertEqual(HeadMotionAuthorization(coreMotionRawValue: 42), .denied, "unknown is never granted")
        XCTAssertEqual(HeadMotionAuthorization.prompt.rawValue, "prompt")
        XCTAssertEqual(HeadMotionAuthorization.granted.bridgeDictionary as NSDictionary, ["authorization": "granted"])
    }

    func testAvailability() {
        typealias A = HeadMotionAvailability
        for connected in [true, false, nil] as [Bool?] {
            for route in [true, false] {
                XCTAssertEqual(
                    A.resolve(deviceMotionAvailable: false, connected: connected, headphoneRoute: route), .unsupported)
            }
        }
        // A known connection state wins over the audio route.
        XCTAssertEqual(A.resolve(deviceMotionAvailable: true, connected: true, headphoneRoute: false), .available)
        XCTAssertEqual(A.resolve(deviceMotionAvailable: true, connected: false, headphoneRoute: true), .noAirPods)
        // Unknown (permission not given yet): headphones on the audio route are the best guess.
        XCTAssertEqual(A.resolve(deviceMotionAvailable: true, connected: nil, headphoneRoute: true), .available)
        XCTAssertEqual(A.resolve(deviceMotionAvailable: true, connected: nil, headphoneRoute: false), .noAirPods)
        XCTAssertEqual(A.available.bridgeDictionary(connected: true) as NSDictionary, ["status": "available", "connected": true])
        XCTAssertEqual(A.noAirPods.bridgeDictionary(connected: nil) as NSDictionary, ["status": "noAirPods"])
    }

    func testStartCheck() {
        XCTAssertEqual(HeadMotionStartError.check(deviceMotionAvailable: false, authorization: .granted), .unsupported)
        XCTAssertEqual(HeadMotionStartError.check(deviceMotionAvailable: true, authorization: .denied), .denied)
        XCTAssertNil(HeadMotionStartError.check(deviceMotionAvailable: true, authorization: .granted))
        XCTAssertNil(
            HeadMotionStartError.check(deviceMotionAvailable: true, authorization: .prompt),
            "undecided: starting shows the iOS prompt (the only place it appears)")
        XCTAssertEqual(HeadMotionStartError.denied.bridgeCode, "DENIED")
        XCTAssertEqual(HeadMotionStartError.unsupported.bridgeCode, "UNSUPPORTED")
    }

    func testCoreMotionErrorsMapToStopReasons() {
        XCTAssertEqual(HeadMotionStopReason.from(domain: "CMErrorDomain", code: 105), .denied)
        XCTAssertEqual(HeadMotionStopReason.from(domain: "CMErrorDomain", code: 111), .denied)
        XCTAssertEqual(HeadMotionStopReason.from(domain: "CMErrorDomain", code: 109), .failed)
        XCTAssertEqual(HeadMotionStopReason.from(domain: "CMErrorDomain", code: 103), .failed)
        XCTAssertEqual(HeadMotionStopReason.from(domain: "NSOSStatusErrorDomain", code: 105), .failed)
    }

    func testEventNamesAndPayloads() {
        XCTAssertEqual(HeadMotionEvent.frames([row(1)]).name, "frames")
        XCTAssertEqual(HeadMotionEvent.frames([row(1)]).bridgeDictionary as NSDictionary, ["frames": [row(1)]])
        XCTAssertEqual(HeadMotionEvent.connection(false).name, "connection")
        XCTAssertEqual(HeadMotionEvent.connection(false).bridgeDictionary as NSDictionary, ["connected": false])
        XCTAssertEqual(HeadMotionEvent.state(.denied).name, "state")
        XCTAssertEqual(HeadMotionEvent.state(.denied).bridgeDictionary as NSDictionary, ["state": "denied"])
    }
}
