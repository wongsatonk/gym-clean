import GymWatchCore
import SwiftUI

/// The second page (swipe up from Exercise or Rest): Pause / Resume, +30 s on a rest, and Skip
/// exercise behind a confirm. Only what the screen offers shows (the phone checks again).
struct ControlsView: View {
    let screen: WatchScreen
    let onTap: (WatchEventType) -> Void

    @State private var confirmSkip = PreviewPage.confirmSkip

    var body: some View {
        ScrollView {
            VStack(spacing: 8) {
                if screen.offers(.resume) {
                    ControlButton(title: Words.resume, symbol: "play.fill") { onTap(.resume) }
                }
                if screen.offers(.pause) {
                    ControlButton(title: Words.pause, symbol: "pause.fill") { onTap(.pause) }
                }
                if screen.offers(.extendRest) {
                    ControlButton(title: Words.plus30, symbol: "goforward.30", spoken: Words.plus30Spoken) { onTap(.extendRest) }
                }
                if screen.offers(.skipExercise) {
                    ControlButton(title: Words.skip, symbol: "forward.end.fill") { confirmSkip = true }
                }
            }
        }
        .confirmationDialog(Words.skipConfirm, isPresented: $confirmSkip, titleVisibility: .visible) {
            Button(Words.skip, role: .destructive) { onTap(.skipExercise) }
            Button(Words.cancel, role: .cancel) {}
        }
    }
}
