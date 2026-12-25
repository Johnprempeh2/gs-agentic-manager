import SwiftUI
import WidgetKit

// The News widget's view. Also built into the app (see the GSAMWidgets
// folder's membership exceptions), so its tests can render every size.

struct NewsEntry: WidgetKit.TimelineEntry {
    enum State: Equatable, Sendable { case news(String), none, signedOut, failed }

    let date: Date
    let state: State

    static let sample = NewsEntry(date: .now, state: .news("Small teams win back a day a week with shared agents"))
}

struct NewsWidgetView: View {
    let entry: NewsEntry
    /// Set by the tests' renders; a widget reads its family from the environment.
    var family: WidgetFamily? = nil
    @Environment(\.widgetFamily) private var environmentFamily
    @Environment(\.colorScheme) private var scheme

    private var size: WidgetFamily { family ?? environmentFamily }
    private var headline: String? { if case let .news(text) = entry.state { text } else { nil } }
    private var text: String {
        switch entry.state {
        case let .news(headline): headline
        case .none: "No news from your agents today."
        case .signedOut: "Open GSAM to sign in."
        case .failed: "Can't reach GSAM. Is Tailscale on?"
        }
    }

    var body: some View {
        content
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(headline.map { "In the news: \($0)" } ?? text)
            .widgetURL(DeepLink.intelligence.url)
    }

    @ViewBuilder private var content: some View {
        switch size {
        case .accessoryInline:
            Label(text, systemImage: "newspaper")
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 1) {
                Text("News").font(W.font(13)).widgetAccentable()
                Text(text).font(W.font(12, "Montserrat-Medium")).lineLimit(3).minimumScaleFactor(0.85)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        default:
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    Image("GreatstoneMark").renderingMode(.template).resizable().scaledToFit()
                        .frame(height: 14).foregroundStyle(scheme == .dark ? W.lime : W.emerald)
                    Text("NEWS").font(W.font(10, "Montserrat-SemiBold")).kerning(1).foregroundStyle(.secondary)
                    Spacer(minLength: 0)
                }
                Spacer(minLength: 0)
                Text(text)
                    .font(headline == nil ? W.font(12, "Montserrat-Medium") : W.font(size == .systemMedium ? 20 : 15))
                    .foregroundStyle(headline == nil ? .secondary : .primary)
                    .lineLimit(size == .systemMedium ? 4 : 6)
                    .minimumScaleFactor(0.7)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
