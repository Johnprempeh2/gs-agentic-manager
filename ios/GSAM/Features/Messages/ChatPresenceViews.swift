import SwiftUI

/// The typing bubble where the next reply will appear. ("Seen" sits beside
/// the time under your last bubble.)
struct ChatPresenceRows: View {
    let model: ChatModel

    var body: some View {
        if !model.typingNames.isEmpty {
            TypingBubble(names: model.typingNames, showsNames: model.conversation.kind != .agent)
                .padding(.top, ChatLayout.gapAbove(startsRun: true, startsDay: false) / 2)
                .transition(.opacity)
        }
    }
}

/// Three dots where the reply will appear while someone else writes: no
/// bubble, as replies have none, just a soft pill at the reply's margin.
struct TypingBubble: View {
    let names: [String]
    /// In group chats say who; an agent chat has only the agent.
    var showsNames = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var label: String {
        "\(names.joined(separator: ", ")) \(names.count > 1 ? "are" : "is") typing"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if showsNames {
                Text(label)
                    .font(GS.font(size: 11, relativeTo: .caption2))
                    .foregroundStyle(GS.mutedForeground)
                    .padding(.horizontal, 4)
            }
            dots
                .padding(.horizontal, 14)
                .frame(height: 32)
                .background(Capsule().fill(GS.muted))
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
    }

    @ViewBuilder
    private var dots: some View {
        if reduceMotion {
            HStack(spacing: 5) {
                ForEach(0 ..< 3, id: \.self) { _ in dot(opacity: 0.6) }
            }
        } else {
            MotionTimeline(fps: 30) { date in
                let time = date.timeIntervalSinceReferenceDate
                HStack(spacing: 5) {
                    ForEach(0 ..< 3, id: \.self) { index in
                        // A wave across the three dots, about once a second.
                        let phase = (sin((time * 2 * .pi) - Double(index) * 0.9) + 1) / 2
                        dot(opacity: 0.35 + 0.65 * phase).offset(y: -3 * phase)
                    }
                }
            }
        }
    }

    private func dot(opacity: Double) -> some View {
        Circle()
            .fill(GS.mutedForeground.opacity(opacity))
            .frame(width: 7, height: 7)
    }
}
