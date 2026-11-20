import GymWatchCore
import SwiftUI

/// Gym Clean on Apple Watch (M14). The iPhone app stays the brain: the watch shows what the phone
/// sends and passes taps back over WatchConnectivity (`WatchLink`, logic in GymWatchCore). The
/// workout session for heart rate follows the phone's session (task 17). No network request, no
/// rules or thresholds here. Screens: Views/ (`RootView`).
@main
struct GymWatchApp: App {
    @StateObject private var link = GymWatchApp.makeLink()

    var body: some Scene {
        WindowGroup {
            RootView(link: link)
                .onAppear { link.start() }
        }
    }

    private static func makeLink() -> WatchLink {
        #if DEBUG
        if let preview = WatchLink.preview() { return preview }
        #endif
        return WatchLink()
    }
}
