import SwiftUI
import Testing
@testable import GSAM

@MainActor
struct StackTests {
    @Observable final class Box {
        var path = NavigationPath()
        var item: String?
    }

    private struct Screen: View {
        @Bindable var box: Box

        var body: some View {
            GSStack(path: $box.path) {
                Text("Root").opens($box.item) { Text($0) }
            }
        }
    }

    /// A page opened from code joins the stack's path, so a link on it opens on
    /// top. Laid over the path, "Message" on Watch it work opened out of sight.
    @Test func aPageOpenedFromCodeJoinsThePath() async throws {
        let box = Box()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = UIHostingController(rootView: Screen(box: box))
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        try await Task.sleep(for: .milliseconds(200))

        box.item = "Watch it work"
        for _ in 0 ..< 100 where box.path.isEmpty { try await Task.sleep(for: .milliseconds(20)) }

        #expect(box.path.count == 1)
        #expect(box.item == nil)
    }
}
