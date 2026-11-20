import Foundation

/// The head-motion stream for one set, without Core Motion: samples in, events out.
///
/// idle → `begin()` → streaming → `end()` (stop) or an error (denied / failed) → idle.
/// While idle, samples are ignored (the plugin may run Core Motion briefly just to show the
/// permission prompt). A disconnect is not an end: Core Motion resumes when the AirPods come back.
///
/// Not thread-safe: the plugin calls it from one serial queue only.
public final class HeadMotionSession {
    public private(set) var isStreaming = false
    /// Last connect / disconnect the manager reported; nil until the first one.
    public private(set) var connected: Bool?

    private var clock = ClockMapper()
    private var batcher: FrameBatcher
    private let emit: (HeadMotionEvent) -> Void

    public init(batcher: FrameBatcher = FrameBatcher(), emit: @escaping (HeadMotionEvent) -> Void) {
        self.batcher = batcher
        self.emit = emit
    }

    /// A set starts: a fresh clock anchor and frame order.
    public func begin() {
        clock.reset()
        batcher.reset()
        isStreaming = true
    }

    /// One Core Motion callback. Returns true when the plugin must stop Core Motion updates
    /// (the stream ended by an error).
    @discardableResult
    public func receive(
        sample: MotionSample?, error: (domain: String, code: Int)?, receivedUptime: Double, receivedEpochMs: Double
    ) -> Bool {
        guard isStreaming else { return false }
        if let error {
            flush()
            isStreaming = false
            emit(.state(HeadMotionStopReason.from(domain: error.domain, code: error.code)))
            return true
        }
        guard let sample else { return false }
        let t = clock.epochMs(
            sampleTime: sample.timestamp, receivedUptime: receivedUptime, receivedEpochMs: receivedEpochMs)
        guard let row = HeadFrameMapping.row(sample, epochMs: t) else { return false }
        if let batch = batcher.add(row, now: receivedUptime) { emit(.frames(batch)) }
        return false
    }

    /// The manager's connect / disconnect callback. Reported only when it changes; frames that were
    /// waiting go out first, so JavaScript sees them before the disconnect.
    public func connectionChanged(_ isConnected: Bool) {
        guard connected != isConnected else { return }
        connected = isConnected
        if !isConnected { flush() }
        emit(.connection(isConnected))
    }

    /// The set ends (stop): the frames still waiting go out, then nothing more.
    public func end() {
        flush()
        isStreaming = false
    }

    private func flush() {
        if let batch = batcher.flush() { emit(.frames(batch)) }
    }
}
