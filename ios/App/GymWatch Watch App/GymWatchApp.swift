import GymWatchCore
import SwiftUI

/// Gym Clean on Apple Watch (M14). The iPhone app stays the brain: the watch shows what the phone
/// sends and passes taps back over WatchConnectivity (`WatchLink`, logic in GymWatchCore). No
/// network request, no rules or thresholds here.
@main
struct GymWatchApp: App {
    @StateObject private var link = WatchLink()

    var body: some Scene {
        WindowGroup {
            RootView(link: link)
                .onAppear { link.start() }
        }
    }
}

/// Picks the screen for the phase. Task 16 replaces `SessionPlaceholderView` with the real
/// Exercise / Rest / Controls / Summary screens.
struct RootView: View {
    @ObservedObject var link: WatchLink

    var body: some View {
        switch link.screen.phase {
        case .idle:
            IdleView(dayName: link.screen.dayName ?? IdleView.launchDayName)
        case .exercise, .rest, .summary, .waiting:
            SessionPlaceholderView(screen: link.screen, notConnected: link.showNotConnected,
                                   willSync: link.willSync, onTap: link.tap)
        }
    }
}
