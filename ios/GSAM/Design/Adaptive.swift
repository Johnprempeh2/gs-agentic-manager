import SwiftUI

/// Layout rules that let one screen work from an iPhone SE to a 13-inch iPad.
/// Screens lay out by width, never by device model, so Split View, Stage
/// Manager windows and new screen sizes are covered without extra code.
enum Adaptive {
    /// The widest a column of text or cards gets before lines become hard to read.
    static let readableWidth: CGFloat = 720
    /// The widest a deliverable under review gets: a page, centred.
    static let documentWidth: CGFloat = 760
}

extension View {
    /// Centres a List or ScrollView's content in a readable column on wide
    /// screens. The scroll area still spans the full width, so scrolling works
    /// anywhere; on a phone this does nothing.
    func gsReadableWidth(_ width: CGFloat = Adaptive.readableWidth) -> some View {
        modifier(ReadableWidth(width: width))
    }

    /// The large title of a page in a readable column. On a wide screen it would
    /// stand at the window's edge, left of the column: there it is centred in the bar.
    func gsColumnTitle() -> some View { modifier(ColumnTitle()) }
}

private struct ColumnTitle: ViewModifier {
    @Environment(\.horizontalSizeClass) private var width

    func body(content: Content) -> some View {
        content.navigationBarTitleDisplayMode(width == .regular ? .inline : .large)
    }
}

private struct ReadableWidth: ViewModifier {
    let width: CGFloat
    @State private var inset: CGFloat = 0

    func body(content: Content) -> some View {
        content
            .contentMargins(.horizontal, inset, for: .scrollContent)
            .onGeometryChange(for: CGFloat.self) { proxy in
                proxy.size.width
            } action: { available in
                inset = max(0, (available - width) / 2)
            }
    }
}
