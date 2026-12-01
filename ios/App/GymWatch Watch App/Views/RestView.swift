import GymWatchCore
import SwiftUI

/// Between sets: the countdown (the largest thing on screen, always first), Paused / Not
/// connected, the phone's back-down line when it fired, heart rate, then the next set (the
/// status lines come before it so they show without scrolling on 41 mm), and Start now (Resume
/// while paused). Over time the clock stays at 0:00; the phone waits for Start, as it does today.
struct RestView: View {
    let screen: WatchScreen
    let heartRate: Double?
    let notConnected: Bool
    let willSync: Bool
    let onTap: (WatchEventType) -> Void

    var body: some View {
        ButtonScreen {
            VStack(alignment: .leading, spacing: 3) {
                if let rest = screen.rest {
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        let ms = rest.remainingMs(at: context.date.timeIntervalSince1970 * 1000)
                        countdown(ms)
                    }
                }
                StatusLines(notConnected: notConnected, willSync: willSync, paused: screen.paused)
                if let line = screen.readyLine {
                    Label(line, systemImage: "checkmark.circle")
                        .font(Theme.body(.semibold))
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let hr = WatchDisplay.heartRate(heartRate, settings: screen.settings) {
                    HeartRateLine(text: hr)
                }
                if let next = screen.current {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("\(Words.next): \(next.name)")
                            .font(Theme.body(.bold))
                            .lineLimit(3)
                            .fixedSize(horizontal: false, vertical: true)
                        SetLines(view: next)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } button: {
            if let action = screen.primaryAction {
                PrimaryButton(title: action == .resume ? Words.resume : Words.startNow,
                              symbol: action == .resume ? "play.fill" : "figure.strengthtraining.traditional") {
                    onTap(action)
                }
            }
        }
    }

    private func countdown(_ ms: Double) -> some View {
        let sec = WatchDisplay.secondsLeft(ms: ms)
        return Text(WatchDisplay.clock(ms: ms))
            .font(Theme.number)
            .lineLimit(1)
            // The 64 pt line box has room for ascenders/descenders digits don't use; trim it.
            .padding(.vertical, -Theme.numberTrim)
            .frame(maxWidth: .infinity, alignment: .center)
            .accessibilityLabel(Words.rest)
            .accessibilityValue(Duration.seconds(sec).formatted(.units(allowed: [.minutes, .seconds], width: .wide)) + " left")
    }
}
