import Foundation
import GymWatchCore

#if DEBUG
/// Debug builds only: a stand-in for HealthKit while `-GymWatchPreviewScreen` shows a made-up
/// screen for the watch screenshots. Nothing is started, saved or read.
/// (`-GymWatchPreviewRealHealth YES` uses `HealthWorkoutBackend` instead, to see the real
/// explain → Health sheet order in the Simulator.)
final class PreviewWorkoutBackend: WorkoutBackend {
    private(set) var access: HealthAccess?

    init(access: HealthAccess?) {
        self.access = access
    }

    func requestAccess(_ done: @escaping () -> Void) {
        access = .granted
        DispatchQueue.main.async(execute: done)
    }

    func start() -> Bool { true }
    func pause() {}
    func resume() {}
    func finish() {}
    func discard() {}
}
#endif
