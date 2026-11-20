import SwiftUI

/// Shown once, before the first workout session's Health sheet (SPEC M14 goal 4), whatever Save
/// to Apple Health says. The text is SPEC's, word for word; Continue opens the Health sheet.
struct HealthExplainView: View {
    let onContinue: () -> Void

    var body: some View {
        ButtonScreen {
            VStack(alignment: .leading, spacing: 8) {
                Image(systemName: "heart.text.square")
                    .font(.system(size: 30, weight: .semibold))
                    .foregroundStyle(Theme.orange)
                    .accessibilityHidden(true)
                Text(Words.healthExplain)
                    .font(Theme.body())
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        } button: {
            PrimaryButton(title: Words.continue, symbol: "arrow.right", action: onContinue)
        }
    }
}

#Preview("Health explain") {
    HealthExplainView(onContinue: {})
        .foregroundStyle(.white)
        .background(Color.black)
}
