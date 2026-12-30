import SwiftUI
import TipKit

/// What no screen can show by itself: the holds and swipes. Each is said once,
/// where it works, from the third visit on and never two new ones in a day.
enum GSTips {
    fileprivate static let visits = Tips.Event(id: "gsam.visits")

    /// Signed in and on screen: once each time the app starts.
    static func visited() { visits.sendDonation() }

    /// Once, as the app starts.
    static func start() {
        #if DEBUG
        // Demo screens have none, for screenshots; `-GSAMTips YES` shows them all,
        // `-GSAMTips real` keeps to the rules below.
        if DemoMode.fromLaunchArguments() != nil {
            guard let tips = UserDefaults.standard.string(forKey: "GSAMTips") else { return }
            if tips == "YES" { Tips.showAllTipsForTesting() }
        }
        #endif
        try? Tips.configure([.displayFrequency(.daily)])
    }

    struct HoldToTalk: Tip {
        var title: Text { Text("Hold to talk") }
        var message: Text? { Text("Touch and hold the bar below, then say what you need.") }
        var image: Image? { Image(systemName: "waveform") }
        var rules: [Rule] { #Rule(GSTips.visits) { $0.donations.count >= 3 } }
        var options: [any TipOption] { MaxDisplayCount(3) }
    }

    struct HoldMessage: Tip {
        var title: Text { Text("Hold a message") }
        var message: Text? { Text("Touch and hold it to react, pin, copy or share.") }
        var image: Image? { Image(systemName: "hand.tap") }
        var rules: [Rule] { #Rule(GSTips.visits) { $0.donations.count >= 3 } }
        var options: [any TipOption] { MaxDisplayCount(3) }
    }

    struct SwipeDecision: Tip {
        var title: Text { Text("Swipe to decide") }
        var message: Text? { Text("Swipe a card right to say yes, or left for not now.") }
        var image: Image? { Image(systemName: "hand.draw") }
        var rules: [Rule] { #Rule(GSTips.visits) { $0.donations.count >= 3 } }
        var options: [any TipOption] { MaxDisplayCount(3) }
    }
}

/// A tip on the app's own glass, in the person's theme.
struct GSTipStyle: TipViewStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: GS.Space.m) {
            configuration.image?
                .font(.title3).foregroundStyle(GS.primary)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: GS.Space.xs) {
                configuration.title?.font(GS.font(.subheadline, .bold)).foregroundStyle(GS.foreground)
                configuration.message?.font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            Button { configuration.tip.invalidate(reason: .tipClosed) } label: {
                Image(systemName: "xmark").font(.footnote.weight(.bold)).foregroundStyle(GS.mutedForeground).gsIconButton()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Close tip")
        }
        // Over a page it must leave room for, so it stops growing first.
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .padding(.leading, GS.Space.l)
        .padding(.trailing, GS.Space.xs)
        .padding(.vertical, GS.Space.s)
        .gsGlass(cornerRadius: GS.Radius.card)
    }
}

extension View {
    /// For a `TipView`: the app's glass, without iOS's own grey behind it.
    func gsTip() -> some View { tipViewStyle(GSTipStyle()).tipBackground(Color.clear) }
}
