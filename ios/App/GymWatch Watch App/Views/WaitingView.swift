import GymWatchCore
import SwiftUI

/// An offline tap went past what the watch knows (Skip exercise, or a second Set done): the phone's
/// next snapshot says what comes next. The taps are kept until then.
struct WaitingView: View {
    let notConnected: Bool
    let willSync: Bool

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                StatusLines(notConnected: notConnected, willSync: willSync)
                VStack(spacing: 6) {
                    Image(systemName: "iphone").font(.system(size: 30, weight: .semibold)).accessibilityHidden(true)
                    ProgressView().frame(width: 30, height: 30).accessibilityHidden(true)
                }
                .frame(maxWidth: .infinity)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(Words.waiting)
    }
}
