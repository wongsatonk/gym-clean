import Foundation
import XCTest
@testable import GymHeadMotionCore

/// The stream's states: idle → streaming → (stop | denied | failed), disconnects, flushing.
final class HeadMotionSessionTests: XCTestCase {
    private var events: [HeadMotionEvent] = []
    private var session: HeadMotionSession!

    override func setUp() {
        super.setUp()
        events = []
        session = HeadMotionSession(batcher: FrameBatcher(maxFrames: 3, maxDelay: 10, minIntervalMs: 0)) {
            [unowned self] in self.events.append($0)
        }
    }

    private func sample(_ t: Double) -> MotionSample {
        MotionSample(timestamp: t, q: [0, 0, 0, 1], acc: [0, 0, 0.05], grav: [0, 0, -1])
    }

    /// Feeds one sample that arrives 20 ms after it was measured, on a shared uptime base.
    @discardableResult
    private func feed(_ t: Double) -> Bool {
        session.receive(sample: sample(t), error: nil, receivedUptime: t + 0.02, receivedEpochMs: 1_000_000 + (t + 0.02) * 1000)
    }

    private var frameTimes: [Double] {
        events.flatMap { e -> [Double] in
            if case let .frames(rows) = e { return rows.map { $0[0] } }
            return []
        }
    }

    func testIdleSessionSendsNothing() {
        XCTAssertFalse(session.isStreaming)
        XCTAssertFalse(feed(1))
        session.end()
        XCTAssertEqual(events, [])
    }

    func testStreamsFramesWithMappedTimestampsInBatches() {
        session.begin()
        XCTAssertTrue(session.isStreaming)
        for t in [1.00, 1.04, 1.08, 1.12] { XCTAssertFalse(feed(t)) }
        XCTAssertEqual(events.count, 1, "one batch of 3, one frame pending")
        session.end()
        XCTAssertEqual(events.count, 2, "stop flushes the rest")
        let times = frameTimes
        XCTAssertEqual(times.count, 4)
        XCTAssertEqual(times[0], 1_001_000, accuracy: 1e-6)
        XCTAssertEqual(times[3] - times[0], 120, accuracy: 1e-6)
        XCTAssertFalse(session.isStreaming)
    }

    func testEachSetTakesAFreshClockAndOrder() {
        session.begin()
        feed(100)
        session.end()
        session.begin()
        feed(5)  // earlier sample time than the last set: a new set accepts it
        session.end()
        XCTAssertEqual(frameTimes.count, 2)
    }

    func testDeniedAtThePromptEndsTheStreamOnce() {
        session.begin()
        let stop = session.receive(
            sample: nil, error: (domain: "CMErrorDomain", code: 111), receivedUptime: 1, receivedEpochMs: 1)
        XCTAssertTrue(stop, "the plugin must stop Core Motion updates")
        XCTAssertFalse(session.isStreaming)
        XCTAssertEqual(events, [.state(.denied)])
        // Late samples and repeated errors after the end are ignored.
        XCTAssertFalse(feed(2))
        XCTAssertFalse(
            session.receive(sample: nil, error: (domain: "CMErrorDomain", code: 111), receivedUptime: 2, receivedEpochMs: 2))
        XCTAssertEqual(events, [.state(.denied)])
    }

    func testOtherErrorsEndAsFailedAfterFlushing() {
        session.begin()
        feed(1)
        XCTAssertTrue(
            session.receive(sample: nil, error: (domain: "CMErrorDomain", code: 103), receivedUptime: 2, receivedEpochMs: 2))
        XCTAssertEqual(events.count, 2)
        XCTAssertEqual(events.last, .state(.failed))
        XCTAssertEqual(frameTimes.count, 1, "frames before the error still go out, first")
    }

    func testDisconnectFlushesThenReportsAndTheStreamGoesOn() {
        session.begin()
        feed(1)
        session.connectionChanged(false)
        XCTAssertEqual(events.count, 2)
        XCTAssertEqual(events.last, .connection(false))
        XCTAssertTrue(session.isStreaming, "a disconnect is not an end: frames resume when the AirPods are back")
        session.connectionChanged(true)
        feed(5)
        session.end()
        XCTAssertEqual(frameTimes.count, 2)
        XCTAssertEqual(session.connected, true)
    }

    func testConnectionIsReportedOnlyWhenItChanges() {
        session.connectionChanged(true)
        session.connectionChanged(true)
        session.connectionChanged(false)
        session.connectionChanged(false)
        XCTAssertEqual(events, [.connection(true), .connection(false)])
    }

    func testBadSamplesNeverReachJavaScript() {
        session.begin()
        session.receive(
            sample: MotionSample(timestamp: 1, q: [0, 0, 0, 0], acc: [0, 0, 0], grav: [0, 0, -1]), error: nil,
            receivedUptime: 1, receivedEpochMs: 1)
        session.receive(sample: nil, error: nil, receivedUptime: 1, receivedEpochMs: 1)
        session.end()
        XCTAssertEqual(events, [])
    }
}
