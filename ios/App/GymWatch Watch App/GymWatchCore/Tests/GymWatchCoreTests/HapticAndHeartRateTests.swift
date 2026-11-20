import Foundation
import XCTest
@testable import GymWatchCore

/// Haptics as data (SPEC M14 goal 2: a tap at 10 s left, a stronger one at rest end, a light one
/// confirming Set done) and the heart-rate buffer (memory only, batched about every 5 s).
final class HapticScheduleTests: XCTestCase {
    private let rest = RestCountdown(clock: .running(endsAt: 100_000), targetSec: 60)

    func testCuesOfARunningRest() {
        XCTAssertEqual(HapticSchedule.cues(for: rest), [
            HapticSchedule.Cue(at: 90_000, kind: .tenSecondsLeft),
            HapticSchedule.Cue(at: 100_000, kind: .restEnd),
        ])
    }

    func testNoTenSecondCueOnAShortRest() {
        let short = RestCountdown(clock: .running(endsAt: 100_000), targetSec: 10)
        XCTAssertEqual(HapticSchedule.cues(for: short).map(\.kind), [.restEnd])
    }

    func testFrozenRestHasNoCues() {
        XCTAssertEqual(HapticSchedule.cues(for: RestCountdown(clock: .frozen(remainingMs: 5000), targetSec: 60)), [])
    }

    func testDueFiresEachCueOnceWhenTheTickCrossesIt() {
        XCTAssertEqual(HapticSchedule.due(rest: rest, paused: false, from: 89_000, to: 89_900), [])
        XCTAssertEqual(HapticSchedule.due(rest: rest, paused: false, from: 89_900, to: 90_400), [.tenSecondsLeft])
        XCTAssertEqual(HapticSchedule.due(rest: rest, paused: false, from: 90_400, to: 91_000), [])
        XCTAssertEqual(HapticSchedule.due(rest: rest, paused: false, from: 99_500, to: 100_000), [.restEnd])
        XCTAssertEqual(HapticSchedule.due(rest: rest, paused: false, from: 100_000, to: 100_500), [])
    }

    func testPausedOrNoRestPlaysNothing() {
        XCTAssertEqual(HapticSchedule.due(rest: rest, paused: true, from: 89_900, to: 90_400), [])
        XCTAssertEqual(HapticSchedule.due(rest: nil, paused: false, from: 89_900, to: 90_400), [])
    }

    func testLateTicksDoNotPlayOldCues() {
        // The app was asleep: waking up a minute later must not buzz for the rest that ended.
        XCTAssertEqual(HapticSchedule.due(rest: rest, paused: false, from: 80_000, to: 160_000), [])
        // A slightly late tick still plays.
        XCTAssertEqual(HapticSchedule.due(rest: rest, paused: false, from: 99_000, to: 101_500), [.restEnd])
    }
}

final class HrBufferTests: XCTestCase {
    private func samples(_ ts: ClosedRange<Int>) -> [HrSample] {
        ts.map { HrSample(t: Double($0) * 1000, bpm: 100 + Double($0)) }
    }

    func testBatchesAboutEveryFiveSecondsWhenReachable() {
        var b = HrBuffer()
        b.add(samples(1...2))
        XCTAssertEqual(b.take(now: 10_000, reachable: true), [samples(1...2)], "first batch goes at once")
        b.add(samples(3...3))
        XCTAssertEqual(b.take(now: 12_000, reachable: true), [], "within 5 s of the last batch")
        XCTAssertEqual(b.take(now: 15_000, reachable: true), [samples(3...3)])
        XCTAssertEqual(b.take(now: 30_000, reachable: true), [], "nothing new")
    }

    func testKeptWhileNotReachableThenSentTogether() {
        var b = HrBuffer()
        b.add(samples(1...3))
        XCTAssertEqual(b.take(now: 10_000, reachable: false), [])
        b.add(samples(4...5))
        XCTAssertEqual(b.take(now: 11_000, reachable: true, force: true), [samples(1...5)])
        XCTAssertTrue(b.isEmpty)
    }

    func testBigBacklogIsSplitIntoMessages() {
        var b = HrBuffer()
        b.add(samples(1...(HrBuffer.maxPerMessage + 10)))
        let batches = b.take(now: 1, reachable: true)
        XCTAssertEqual(batches.map(\.count), [HrBuffer.maxPerMessage, 10])
    }

    func testBoundedInMemoryAndPutBack() {
        var b = HrBuffer()
        b.add(samples(0...(HrBuffer.maxSamples + 9)))
        XCTAssertEqual(b.count, HrBuffer.maxSamples)
        let sent = b.take(now: 1, reachable: true).flatMap { $0 }
        XCTAssertEqual(sent.first?.t, 10_000, "oldest dropped first")
        b.putBack(Array(sent.prefix(3)))
        XCTAssertEqual(b.count, 3)
        b.clear()
        XCTAssertTrue(b.isEmpty)
    }

    func testNonFiniteSamplesAreIgnored() {
        var b = HrBuffer()
        b.add([HrSample(t: .nan, bpm: 90), HrSample(t: 1, bpm: .infinity), HrSample(t: 2, bpm: 90)])
        XCTAssertEqual(b.count, 1)
    }
}
