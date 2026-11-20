import GymWatchCore
import SwiftUI

/// Stand-in for the session screens until task 16 (Exercise, Rest, Controls, Summary, Not
/// connected): enough to see the link work in the Simulator (task 27). Layout only; every text
/// shown comes from the phone's snapshot except the button and status words.
struct SessionPlaceholderView: View {
    let screen: WatchScreen
    let notConnected: Bool
    let willSync: Bool
    let onTap: (WatchEventType) -> Void

    var body: some View {
        ScrollView {
            VStack(spacing: 8) {
                if notConnected {
                    Text(willSync ? "Not connected · will sync" : "Not connected")
                        .font(.system(size: 16, weight: .semibold))
                }
                if let cur = screen.current {
                    Text(cur.name).font(.system(size: 20, weight: .bold)).lineLimit(2).minimumScaleFactor(0.7)
                    Text("Set \(cur.setNo) of \(cur.setCount)\(cur.warmup ? " · warm-up" : "")")
                        .font(.system(size: 20))
                    if let side = cur.side { Text(side.label).font(.system(size: 20, weight: .semibold)) }
                }
                if screen.phase == .rest, let rest = screen.rest {
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        let ms = rest.remainingMs(at: context.date.timeIntervalSince1970 * 1000)
                        Text(Self.clock(ms))
                            .font(.system(size: 64, weight: .bold, design: .rounded).monospacedDigit())
                    }
                }
                if let action = screen.primaryAction {
                    Button(Self.label(action, screen: screen)) { onTap(action) }
                        .frame(minHeight: 56)
                        .accessibilityLabel(Self.label(action, screen: screen))
                }
            }
            .frame(maxWidth: .infinity)
        }
        .foregroundStyle(.white)
        .background(Color.black)
    }

    private static func clock(_ ms: Double) -> String {
        let sec = max(0, Int((ms / 1000).rounded(.up)))
        return String(format: "%d:%02d", sec / 60, sec % 60)
    }

    private static func label(_ action: WatchEventType, screen: WatchScreen) -> String {
        switch action {
        case .setDone: "Set done"
        case .nextSide: screen.next?.view.side?.label ?? "Next side"
        case .startSet: "Start now"
        case .resume: "Resume"
        case .pause: "Pause"
        case .extendRest: "+30 s"
        case .skipExercise: "Skip exercise"
        }
    }
}
