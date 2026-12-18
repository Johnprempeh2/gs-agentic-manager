import SwiftUI

extension AnyTransition {
    /// The given transition, or a plain fade when Reduce Motion is on.
    static func gs(_ transition: AnyTransition, reduceMotion: Bool) -> AnyTransition {
        reduceMotion ? .opacity : transition
    }
}

private struct GSTransition: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let transition: AnyTransition

    func body(content: Content) -> some View {
        content.transition(.gs(transition, reduceMotion: reduceMotion))
    }
}

extension View {
    /// `.transition(_:)` that becomes a fade under Reduce Motion, for views that slide in.
    func gsTransition(_ transition: AnyTransition) -> some View {
        modifier(GSTransition(transition: transition))
    }
}
