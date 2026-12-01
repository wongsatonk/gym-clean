import GymWatchCore
import SwiftUI

/// Watch layout (SPEC M14 goal 2, CLAUDE.md "readable at 2 m" in points): main numbers ≥ 64 pt,
/// other text ≥ 20 pt, the primary button ≥ 56 pt tall, white or the brand orange on black, state
/// never by colour alone (every state has a word and a glyph). SF Symbols only.
enum Theme {
    /// The app's `--accent-orange` (#ff7a1a); black text on it.
    static let orange = Color(red: 1, green: 122 / 255, blue: 26 / 255)
    static let secondaryFill = Color(white: 0.2)
    static let dim = Color(white: 0.78)

    static let text: CGFloat = 20
    static let bigNumber: CGFloat = 64
    static let buttonHeight: CGFloat = 56
    /// Trimmed off the top and bottom of a big number's line box (digits have no descenders).
    static let numberTrim: CGFloat = 12
    /// The primary button's gap to the screen's bottom edge (it sits in the bottom safe area).
    static let buttonBottomGap: CGFloat = 2
    /// How far a button screen's content starts above the top safe-area line: the empty band
    /// under the clock (the safe area is 46 pt on 41 mm and 53 pt on 46 mm; the clock ends
    /// near 28 / 32 pt).
    static let topReclaim: CGFloat = 18

    static func body(_ weight: Font.Weight = .regular) -> Font { .system(size: text, weight: weight).leading(.tight) }
    static var number: Font { .system(size: bigNumber, weight: .bold, design: .rounded).monospacedDigit() }
}

/// The fixed words on watch controls (SPEC M14 goal 1 names). Everything else shown comes from
/// the phone's snapshot, including the first side's "Next arm" / "Next leg".
enum Words {
    static let setDone = "Set done"
    static let startNow = "Start now"
    static let pause = "Pause"
    static let resume = "Resume"
    static let plus30 = "+30 s"
    static let plus30Spoken = "Add 30 seconds"
    static let skip = "Skip exercise"
    static let skipConfirm = "Skip this exercise?"
    static let cancel = "Cancel"
    static let `continue` = "Continue"
    static let notConnected = "Not connected"
    static let willSync = "Will sync"
    static let paused = "Paused"
    static let warmup = "Warm-up"
    static let rest = "Rest"
    static let next = "Next"
    static let heartRate = "Heart rate"
    static let bpm = "bpm"
    static let done = "Done"
    static let setsDone = "Sets done"
    static let minutes = "Minutes"
    static let avgHeartRate = "Average heart rate"
    static let waiting = "Waiting for your iPhone"

    /// SPEC M14 goal 4, word for word.
    static let healthExplain = "To show your heart rate, Gym Clean runs a workout on your watch. Health will ask for access. The workout is saved to Health only if you turn on Save to Apple Health."

    static func set(_ view: WatchSetView) -> String {
        "Set \(view.setNo) of \(view.setCount)"
    }
}

/// The one big button of a screen: orange, full width, ≥ 56 pt, a glyph and a word.
struct PrimaryButton: View {
    let title: String
    let symbol: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Image(systemName: symbol).accessibilityHidden(true)
                Text(title).lineLimit(1)
            }
            .font(Theme.body(.bold))
            .foregroundStyle(.black)
            .frame(maxWidth: .infinity, minHeight: Theme.buttonHeight)
            .background(Theme.orange, in: Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityAddTraits(.isButton)
    }
}

/// A Controls-page button: grey, full width, ≥ 56 pt, a glyph and a word.
struct ControlButton: View {
    let title: String
    let symbol: String
    var spoken: String?
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) {
                Image(systemName: symbol).frame(width: 24).accessibilityHidden(true)
                Text(title).lineLimit(2).multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .font(Theme.body(.semibold))
            .foregroundStyle(.white)
            .padding(.horizontal, 14)
            .frame(maxWidth: .infinity, minHeight: Theme.buttonHeight)
            .background(Theme.secondaryFill, in: RoundedRectangle(cornerRadius: 16))
            .contentShape(RoundedRectangle(cornerRadius: 16))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(spoken ?? title)
        .accessibilityAddTraits(.isButton)
    }
}

/// "Not connected", "Will sync" and "Paused": words with glyphs, never a colour alone.
struct StatusLines: View {
    let notConnected: Bool
    let willSync: Bool
    var paused = false

    var body: some View {
        if notConnected || willSync || paused {
            VStack(alignment: .leading, spacing: 2) {
                if paused { line(Words.paused, "pause.circle") }
                if notConnected { line(Words.notConnected, "iphone.slash") }
                if willSync { line(Words.willSync, "arrow.triangle.2.circlepath") }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
        }
    }

    private func line(_ text: String, _ symbol: String) -> some View {
        Label(text, systemImage: symbol)
            .font(Theme.body(.semibold))
            .foregroundStyle(Theme.dim)
            .lineLimit(2)
    }
}

/// Current heart rate, small (still ≥ 20 pt). Shown only when Heart rate in the app is on.
struct HeartRateLine: View {
    let text: String

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: "heart.fill").foregroundStyle(Theme.orange).accessibilityHidden(true)
            Text(text).font(Theme.body(.semibold).monospacedDigit())
            Text(Words.bpm).font(Theme.body()).foregroundStyle(Theme.dim)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(Words.heartRate) \(text) beats per minute")
    }
}

/// Set x of y (+ Warm-up), then the rep target and the weight, as the phone wrote them.
struct SetLines: View {
    let view: WatchSetView

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(Words.set(view)).font(Theme.body()).lineLimit(2)
            if view.warmup {
                Label(Words.warmup, systemImage: "flame").font(Theme.body(.semibold)).lineLimit(1)
            }
            let target = [view.repsText, view.weightText].filter { !$0.isEmpty }.joined(separator: " · ")
            if !target.isEmpty {
                Text(target).font(Theme.body()).foregroundStyle(Theme.dim).lineLimit(2)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}

/// A screen whose content scrolls above one pinned big button (always on screen, ≥ 56 pt).
/// The content is clipped above the button (never under it). To fit each screen's key status
/// line above the button without scrolling on a 41 mm watch, the screen uses two bands the
/// system otherwise leaves empty: the bottom edge (the button sits there) and the gap between
/// the clock and the top safe-area line (`topReclaim`; the clock stays clear).
struct ButtonScreen<Content: View, Bottom: View>: View {
    private static var end: String { "end" }
    @ViewBuilder let content: Content
    @ViewBuilder let button: Bottom

    var body: some View {
        GeometryReader { geo in
            VStack(spacing: 2) {
                ScrollViewReader { proxy in
                    ScrollView {
                        content.frame(maxWidth: .infinity, alignment: .leading)
                        Color.clear.frame(height: 1).id(Self.end)
                    }
                    .clipped()
                    .onAppear { if PreviewPage.scrollToEnd { proxy.scrollTo(Self.end, anchor: .bottom) } }
                }
                button.padding(.bottom, Theme.buttonBottomGap)
            }
            .padding(.top, max(0, geo.safeAreaInsets.top - Theme.topReclaim))
            .ignoresSafeArea(.container, edges: [.top, .bottom])
        }
    }
}
