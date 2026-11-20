import SwiftUI

/// No session running on the phone: say where to start, plus the day's name once the phone has
/// sent it (the idle snapshot's `dayName`, via `WatchLink`). Layout only; the words are SPEC M14's.
struct IdleView: View {
    let dayName: String?

    var body: some View {
        VStack(spacing: 6) {
            Image(systemName: "iphone")
                .font(.system(size: 30, weight: .semibold))
                .accessibilityHidden(true)
            if let dayName, !dayName.isEmpty {
                Text(dayName)
                    .font(.system(size: 28, weight: .bold, design: .rounded))
                    .lineLimit(2)
                    .minimumScaleFactor(0.75)
            }
            Text("Start on your iPhone")
                .font(.system(size: 20, weight: .semibold))
                .fixedSize(horizontal: false, vertical: true)
        }
        .multilineTextAlignment(.center)
        .foregroundStyle(.white)
        .padding(.horizontal, 6)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.black)
        .accessibilityElement(children: .combine)
    }

    /// Screenshot aid only (Debug builds): launch with `-GymWatchPreviewDayName "Push A"`; used
    /// only while no snapshot has given a day name. Release builds show none until the phone sends one.
    static var launchDayName: String? {
        #if DEBUG
        return UserDefaults.standard.string(forKey: "GymWatchPreviewDayName")
        #else
        return nil
        #endif
    }
}

#Preview("Idle with day") {
    IdleView(dayName: "Push A")
}

#Preview("Idle") {
    IdleView(dayName: nil)
}
