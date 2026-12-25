import SwiftUI

/// What is being read aloud, above the tab bar on every tab, so the briefing
/// or the news can be paused wherever you are.
@available(iOS 26.1, *)
private struct MiniPlayer: View {
    /// Goes to where it is read; nil when it has no page (an agent's answer).
    let open: (() -> Void)?
    private let player = BriefingPlayer.shared
    /// Beside a shrunk tab bar there is room only for play and the title.
    @Environment(\.tabViewBottomAccessoryPlacement) private var placement

    var body: some View {
        // The caption follows the clock, which nothing observes.
        TimelineView(.animation(minimumInterval: 0.5, paused: player.phase != .playing)) { _ in
            HStack(spacing: GS.Space.xs) {
                if player.phase == .preparing {
                    ProgressView().frame(width: GS.Size.control, height: GS.Size.control)
                } else {
                    button(player.phase == .playing ? "pause.fill" : "play.fill", label: player.phase == .playing ? "Pause" : "Carry on") {
                        player.phase == .playing ? player.pause() : player.resume()
                    }
                }
                Button { open?() } label: {
                    VStack(alignment: .leading, spacing: 0) {
                        Text(player.title).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                        if placement != .inline, let caption = player.phase == .preparing ? "Getting it ready…" : player.caption {
                            Text(caption).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                        }
                    }
                    .lineLimit(1)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(open == nil)
                .accessibilityLabel(player.title)
                .accessibilityHint(open == nil ? "" : "Opens it")
                if placement != .inline {
                    Button { player.nextSpeed() } label: {
                        Text(Self.label(player.speed))
                            .font(GS.font(.footnote, .bold)).monospacedDigit()
                            .foregroundStyle(GS.foreground)
                            .frame(minWidth: GS.Size.control, minHeight: GS.Size.control)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Speed")
                    .accessibilityValue("\(player.speed.formatted()) times")
                }
                if placement != .inline || player.phase == .paused {
                    button("xmark", label: "Stop") { player.stop() }
                }
            }
            // The strip is one line high; the words stay whole up to this size.
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            .padding(.horizontal, GS.Space.xs)
        }
        .sensoryFeedback(.selection, trigger: player.speed)
    }

    /// "1.25×"
    private static func label(_ speed: Double) -> String { "\(speed.formatted())×" }

    private func button(_ symbol: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(GS.font(.body, .bold))
                .foregroundStyle(GS.foreground)
                .contentTransition(.symbolEffect(.replace))
                .frame(width: GS.Size.control, height: GS.Size.control)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

extension View {
    /// The player above the tab bar while something is read aloud.
    // ponytail: iOS 26.1 and later; before that the lock screen and the page it started on pause it.
    @ViewBuilder
    func gsMiniPlayer(open: (() -> Void)?) -> some View {
        #if compiler(>=6.2.1)
        if #available(iOS 26.1, *) {
            tabViewBottomAccessory(isEnabled: BriefingPlayer.shared.phase == .preparing || BriefingPlayer.shared.isActive) { MiniPlayer(open: open) }
        } else {
            self
        }
        #else
        self
        #endif
    }
}
