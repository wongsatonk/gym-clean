import Foundation
import GymWatchCore
import HealthKit

/// M14 task 17: the real HealthKit calls behind `WorkoutBackend` (when to call them is decided in
/// GymWatchCore's `WorkoutController`, XCTested with a fake). One strength-training
/// `HKWorkoutSession` with its `HKLiveWorkoutBuilder`, on the watch only:
/// - no mirroring to the iPhone (`startMirroringToCompanionDevice` is not used);
/// - Health access: read heart rate + active energy, write workouts + heart rate + active energy
///   (the builder collects only those; anything else it would collect is switched off);
/// - heart rate goes to `onHeartRate` (memory only, via `WatchLink` to the phone);
/// - `finish` saves the workout record, `discard` doesn't (samples already added stay in Health,
///   as the Save to Apple Health copy says).
/// No network request. Callbacks arrive on the main queue.
final class HealthWorkoutBackend: NSObject, WorkoutBackend {
    var onHeartRate: (([HrSample]) -> Void)?
    var onFailed: (() -> Void)?

    private let store = HKHealthStore()
    private var session: HKWorkoutSession?
    private var builder: HKLiveWorkoutBuilder?

    private static let heartRate = HKQuantityType(.heartRate)
    private static let activeEnergy = HKQuantityType(.activeEnergyBurned)
    private static let bpmUnit = HKUnit.count().unitDivided(by: .minute())

    static var shareTypes: Set<HKSampleType> { [HKObjectType.workoutType(), heartRate, activeEnergy] }
    static var readTypes: Set<HKObjectType> { [heartRate, activeEnergy] }

    var access: HealthAccess? {
        guard HKHealthStore.isHealthDataAvailable() else { return nil }
        switch store.authorizationStatus(for: HKObjectType.workoutType()) {
        case .notDetermined: return .notAsked
        case .sharingAuthorized: return .granted
        case .sharingDenied: return .denied
        @unknown default: return nil
        }
    }

    func requestAccess(_ done: @escaping () -> Void) {
        store.requestAuthorization(toShare: Self.shareTypes, read: Self.readTypes) { _, _ in
            DispatchQueue.main.async(execute: done)
        }
    }

    func start() -> Bool {
        guard session == nil, HKHealthStore.isHealthDataAvailable() else { return false }
        let config = HKWorkoutConfiguration()
        config.activityType = .traditionalStrengthTraining
        config.locationType = .indoor
        let session: HKWorkoutSession
        do {
            session = try HKWorkoutSession(healthStore: store, configuration: config)
        } catch {
            return false // e.g. workout write denied: the watch stays a remote without heart rate
        }
        let builder = session.associatedWorkoutBuilder()
        let source = HKLiveWorkoutDataSource(healthStore: store, workoutConfiguration: config)
        let allowed = Set(Self.shareTypes.map(\.identifier))
        for type in source.typesToCollect where !allowed.contains(type.identifier) {
            source.disableCollection(for: type)
        }
        builder.dataSource = source
        session.delegate = self
        builder.delegate = self
        self.session = session
        self.builder = builder

        let startDate = Date()
        session.startActivity(with: startDate)
        #if DEBUG
        WatchTrace.logger.notice("workout start (strength training)")
        #endif
        builder.beginCollection(withStart: startDate) { [weak self] ok, _ in
            #if DEBUG
            WatchTrace.logger.notice("workout beginCollection ok=\(ok, privacy: .public)")
            #endif
            guard !ok else { return }
            DispatchQueue.main.async { self?.failed(session) }
        }
        return true
    }

    func pause() { session?.pause() }

    func resume() { session?.resume() }

    func finish() { end(save: true) }

    func discard() { end(save: false) }

    // MARK: Internals

    private func end(save: Bool) {
        guard let session, let builder else { return }
        self.session = nil
        self.builder = nil
        session.end()
        #if DEBUG
        WatchTrace.logger.notice("workout end save=\(save, privacy: .public) → \(save ? "finishWorkout" : "discardWorkout", privacy: .public)")
        #endif
        builder.endCollection(withEnd: Date()) { _, _ in
            if save {
                builder.finishWorkout { workout, error in
                    _ = session
                    #if DEBUG
                    WatchTrace.logger.notice("finishWorkout done saved=\(workout != nil, privacy: .public) error=\(error.map { String(describing: type(of: $0)) } ?? "none", privacy: .public)")
                    #endif
                }
            } else {
                builder.discardWorkout()
                _ = session
                #if DEBUG
                WatchTrace.logger.notice("discardWorkout called")
                #endif
            }
        }
    }

    /// The session stopped without the phone ending it (or never began collecting): clean up
    /// without a workout record and tell the controller, which keeps the remote going.
    private func failed(_ failing: HKWorkoutSession) {
        guard failing === session else { return }
        #if DEBUG
        WatchTrace.logger.notice("workout failed / stopped: remote without heart rate")
        #endif
        let builder = self.builder
        session = nil
        self.builder = nil
        if failing.state != .ended { failing.end() }
        builder?.discardWorkout()
        onFailed?()
    }

    private func latestHeartRate(_ builder: HKLiveWorkoutBuilder) -> HrSample? {
        guard let stats = builder.statistics(for: Self.heartRate),
              let quantity = stats.mostRecentQuantity() else { return nil }
        let at = stats.mostRecentQuantityDateInterval()?.end ?? Date()
        return HrSample(t: (at.timeIntervalSince1970 * 1000).rounded(), bpm: quantity.doubleValue(for: Self.bpmUnit))
    }
}

extension HealthWorkoutBackend: HKWorkoutSessionDelegate {
    func workoutSession(_ workoutSession: HKWorkoutSession, didChangeTo toState: HKWorkoutSessionState,
                        from fromState: HKWorkoutSessionState, date: Date) {
        guard toState == .ended || toState == .stopped else { return }
        DispatchQueue.main.async { [weak self] in self?.failed(workoutSession) }
    }

    func workoutSession(_ workoutSession: HKWorkoutSession, didFailWithError error: Error) {
        DispatchQueue.main.async { [weak self] in self?.failed(workoutSession) }
    }
}

extension HealthWorkoutBackend: HKLiveWorkoutBuilderDelegate {
    func workoutBuilder(_ workoutBuilder: HKLiveWorkoutBuilder, didCollectDataOf collectedTypes: Set<HKSampleType>) {
        guard collectedTypes.contains(Self.heartRate), let sample = latestHeartRate(workoutBuilder) else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self, workoutBuilder === self.builder else { return }
            self.onHeartRate?([sample])
        }
    }

    func workoutBuilderDidCollectEvent(_ workoutBuilder: HKLiveWorkoutBuilder) {}
}
