import SwiftUI

/// Something worth a smile: a deal won, a goal reached.
struct GoodMoment: Equatable {
    let id = UUID()
    let title: String
    let detail: String
    let companyId: String
}

extension View {
    /// The lead's gem, pleased, over this page with splinters flying out from behind. It leaves by itself, or at a tap.
    func goodMoment(_ moment: Binding<GoodMoment?>) -> some View { modifier(GoodMomentShown(moment: moment)) }
}

private struct GoodMomentShown: ViewModifier {
    @Binding var moment: GoodMoment?
    @Environment(AskAboutPresenter.self) private var askAbout: AskAboutPresenter?
    @Environment(\.motion) private var motion
    /// A board under its open deal leaves it to the deal's page.
    @State private var isOnTop = false

    func body(content: Content) -> some View {
        content
            .overlay {
                if isOnTop, let moment {
                    let lead = askAbout?.lead(companyId: moment.companyId)?.0
                    card(moment, lead: lead)
                        .background { if motion.allows(visible: true) { SplinterBurst(palette: lead?.avatarUrl.flatMap(GemLook.init(path:))?.palette) } }
                        .gsTransition(.scale(scale: 0.8).combined(with: .opacity))
                        .id(moment.id)
                }
            }
            .animation(.snappy, value: moment)
            .onAppear { isOnTop = true }
            .onDisappear { (isOnTop, moment) = (false, nil) }
            .task(id: moment?.id) {
                guard isOnTop, let moment else { return }
                AccessibilityNotification.Announcement("\(moment.title). \(moment.detail)").post()
                try? await Task.sleep(for: .seconds(4))
                if !Task.isCancelled { self.moment = nil }
            }
    }

    private func card(_ moment: GoodMoment, lead: Agent?) -> some View {
        Button { self.moment = nil } label: {
            VStack(spacing: 12) {
                Avatar(name: lead?.name ?? "", symbol: lead == nil ? "checkmark.seal.fill" : nil, imagePath: lead?.picture("succeeded"), size: 112)
                    .accessibilityHidden(true)
                Text(moment.title).font(GS.font(.title2, .bold)).foregroundStyle(GS.foreground)
                Text(moment.detail).font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
            }
            .multilineTextAlignment(.center)
            .padding(24)
            .frame(minWidth: 220)
            // Larger, and it would cover Undo.
            .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            .gsGlass(cornerRadius: 28)
        }
        .buttonStyle(.plain)
        .accessibilityHint("Closes this")
        .padding(32)
    }
}

/// A piece of gem, flung out from the middle and falling.
struct Splinter: Equatable {
    var x = 0.0, y = 0.0, turn = 0.0, size = 0.0, opacity = 0.0
    static let seconds = 2.2

    /// All of them, `time` seconds in. The same every time: an even fan with an uneven reach.
    static func burst(at time: Double, count: Int = 36) -> [Splinter] {
        guard (0..<seconds).contains(time) else { return [] }
        let out = 1 - exp(-3.2 * time)
        return (0..<count).map { index in
            let angle = Double(index) * 2.39996, mix = Double((index * 37) % 17) / 16
            let reach = 140 + 160 * mix
            return Splinter(x: cos(angle) * reach * out, y: sin(angle) * reach * out + 90 * time * time,
                            turn: angle + time * (2 + 5 * mix), size: 7 + 9 * (1 - mix), opacity: min(1, (seconds - time) / 0.9))
        }
    }
}

private struct SplinterBurst: View {
    let palette: String?
    @State private var start = Date()

    var body: some View {
        let own = GemLook.palettes.first { $0.id == palette }
        let shades = [own?.a ?? 0xC8FF00, own?.b ?? 0x26724F, 0xC8FF00].map { Color(rgb: $0) }
        TimelineView(.animation) { timeline in
            Canvas { context, size in
                for (index, piece) in Splinter.burst(at: timeline.date.timeIntervalSince(start)).enumerated() {
                    var one = context
                    one.translateBy(x: size.width / 2 + piece.x, y: size.height / 2 + piece.y)
                    one.rotate(by: .radians(piece.turn))
                    one.opacity = piece.opacity
                    let side = piece.size
                    let whole = Path { $0.addLines([CGPoint(x: 0, y: -side), CGPoint(x: side * 0.7, y: side * 0.2), CGPoint(x: -side * 0.2, y: side * 0.8), CGPoint(x: -side * 0.6, y: -side * 0.1)]); $0.closeSubpath() }
                    // One side catches the light, as on the gems.
                    let lit = Path { $0.addLines([CGPoint(x: 0, y: -side), CGPoint(x: side * 0.1, y: 0), CGPoint(x: -side * 0.2, y: side * 0.8), CGPoint(x: -side * 0.6, y: -side * 0.1)]); $0.closeSubpath() }
                    one.fill(whole, with: .color(shades[index % shades.count]))
                    one.fill(lit, with: .color(.white.opacity(0.4)))
                }
            }
        }
        .frame(width: 560, height: 700)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}
