import SwiftUI

/// Gym Clean on Apple Watch (M14). The iPhone app stays the brain: the watch shows what the phone
/// sends and passes taps back (WatchConnectivity, tasks 15–18). Task 14 is the skeleton: the idle
/// screen only. No network request, no rules or thresholds here.
@main
struct GymWatchApp: App {
    var body: some Scene {
        WindowGroup {
            IdleView(dayName: IdleView.launchDayName)
        }
    }
}
