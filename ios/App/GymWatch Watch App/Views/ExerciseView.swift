import GymWatchCore
import SwiftUI

/// During a set: the exercise, Set x of y (warm-ups labelled), the rep target and weight, the side
/// on a one-sided set, heart rate (small) and one big button: Set done, or the phone's "Next arm" /
/// "Next leg" on a first side (Set done isn't offered there), or Resume while paused.
struct ExerciseView: View {
    let screen: WatchScreen
    let heartRate: Double?
    let notConnected: Bool
    let willSync: Bool
    let onTap: (WatchEventType) -> Void

    var body: some View {
        ButtonScreen {
            VStack(alignment: .leading, spacing: 3) {
                StatusLines(notConnected: notConnected, willSync: willSync, paused: screen.paused)
                if let cur = screen.current {
                    Text(cur.name)
                        .font(Theme.body(.bold))
                        .lineLimit(3)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityAddTraits(.isHeader)
                    if let side = cur.side {
                        Label(side.label, systemImage: side.now == .right ? "circle.righthalf.filled" : "circle.lefthalf.filled")
                            .font(Theme.body(.bold))
                            .foregroundStyle(Theme.orange)
                            .lineLimit(1)
                    }
                    SetLines(view: cur)
                }
                if let hr = WatchDisplay.heartRate(heartRate, settings: screen.settings) {
                    HeartRateLine(text: hr)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } button: {
            if let action = screen.primaryAction {
                PrimaryButton(title: title(action), symbol: symbol(action)) { onTap(action) }
            }
        }
    }

    private func title(_ action: WatchEventType) -> String {
        switch action {
        case .nextSide: screen.sideButton ?? Words.setDone
        case .resume: Words.resume
        default: Words.setDone
        }
    }

    private func symbol(_ action: WatchEventType) -> String {
        switch action {
        case .nextSide: "arrow.left.arrow.right"
        case .resume: "play.fill"
        default: "checkmark"
        }
    }
}

#Preview("Exercise") {
    ExerciseView(
        screen: WatchScreen(
            phase: .exercise, sessionId: "s", paused: false, dayName: "Push A",
            current: WatchSetView(name: "Barbell Bench Press", setNo: 2, setCount: 4, repsText: "8 reps", weightText: "60 kg"),
            next: nil, lookaheadKnown: true, rest: nil, summary: nil, settings: .defaults, isLocal: false),
        heartRate: 128, notConnected: false, willSync: false, onTap: { _ in })
}
