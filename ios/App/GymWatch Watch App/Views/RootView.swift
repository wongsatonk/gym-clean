import GymWatchCore
import SwiftUI

/// Picks the screen: the one-time Health explain screen first when the workout session is about
/// to ask for Health access, else the screen for the phase the phone (or an offline step) set.
struct RootView: View {
    @ObservedObject var link: WatchLink

    var body: some View {
        Group {
            if link.showExplain {
                HealthExplainView(onContinue: link.explainContinued)
            } else {
                switch link.screen.phase {
                case .idle:
                    IdleView(dayName: link.screen.dayName ?? IdleView.launchDayName)
                case .exercise, .rest:
                    SessionPager(screen: link.screen, heartRate: link.heartRate, notConnected: link.showNotConnected,
                                 willSync: link.willSync, onTap: link.tap)
                case .summary:
                    SummaryView(screen: link.screen, notConnected: link.showNotConnected, willSync: link.willSync)
                case .waiting:
                    WaitingView(notConnected: link.showNotConnected, willSync: link.willSync)
                }
            }
        }
        .foregroundStyle(.white)
        .background(Color.black.ignoresSafeArea())
    }
}

/// Exercise or Rest on the first page; swipe (or turn the Digital Crown) to Controls.
struct SessionPager: View {
    enum Page: Hashable {
        case main, controls
    }

    let screen: WatchScreen
    let heartRate: Double?
    let notConnected: Bool
    let willSync: Bool
    let onTap: (WatchEventType) -> Void

    @State private var page: Page = PreviewPage.controls ? .controls : .main

    var body: some View {
        TabView(selection: $page) {
            Group {
                if screen.phase == .rest {
                    RestView(screen: screen, heartRate: heartRate, notConnected: notConnected, willSync: willSync,
                             onTap: tapAndShowMain)
                } else {
                    ExerciseView(screen: screen, heartRate: heartRate, notConnected: notConnected, willSync: willSync,
                                 onTap: tapAndShowMain)
                }
            }
            .tag(Page.main)
            ControlsView(screen: screen, onTap: tapAndShowMain)
                .tag(Page.controls)
        }
        .tabViewStyle(.verticalPage)
    }

    /// After a tap the main page shows what happened (a Controls tap goes back to it too).
    private func tapAndShowMain(_ type: WatchEventType) {
        onTap(type)
        if page != .main { withAnimation { page = .main } }
    }
}
