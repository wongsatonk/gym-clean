import GymWatchCore
import SwiftUI

/// The end: sets done, minutes and average heart rate, as the phone counted them. After an offline
/// last Set done the numbers aren't known yet: Done plus the "will sync" line.
struct SummaryView: View {
    let screen: WatchScreen
    let notConnected: Bool
    let willSync: Bool

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                StatusLines(notConnected: notConnected, willSync: willSync)
                Label(Words.done, systemImage: "checkmark.circle.fill")
                    .font(Theme.body(.bold))
                    .accessibilityAddTraits(.isHeader)
                if let s = screen.summary {
                    number(String(s.sets), Words.setsDone, "number")
                    number(String(s.minutes), Words.minutes, "clock")
                    if let avg = WatchDisplay.heartRate(s.avgBpm, settings: screen.settings) {
                        number(avg, Words.avgHeartRate, "heart.fill")
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func number(_ value: String, _ label: String, _ symbol: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(value).font(Theme.number).lineLimit(1)
            Label(label, systemImage: symbol).font(Theme.body()).foregroundStyle(Theme.dim).lineLimit(2)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(label): \(value)")
    }
}
