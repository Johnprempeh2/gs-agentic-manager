import SwiftUI

/// Something that changes under the finger takes no tap for half a second: a tap that soon was meant
/// for what was there before. VoiceOver names a button before it presses it, so it does not wait.
private struct Settles<Key: Equatable>: ViewModifier {
    let key: Key
    @State private var settled: Key?

    func body(content: Content) -> some View {
        content
            .allowsHitTesting(settled == key)
            .task(id: key) {
                guard (try? await Task.sleep(for: .milliseconds(500))) != nil else { return }
                settled = key
            }
    }
}

extension View {
    /// `key`: what a tap here would act on. With a fixed key it waits only when it first shows.
    func settles(on key: some Equatable) -> some View { modifier(Settles(key: key)) }
}
