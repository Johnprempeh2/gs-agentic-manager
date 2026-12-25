import SwiftUI

extension EnvironmentValues {
    /// The path of the `GSStack` a page is in, for `opens`.
    @Entry fileprivate var stackPath: Binding<NavigationPath>?
}

/// A page opened from code. The stack knows every one of them from the start,
/// so none waits for the screen that opens it to register its own.
private struct OpenedPage: Hashable {
    let id = UUID()
    let page: () -> AnyView

    static func == (a: Self, b: Self) -> Bool { a.id == b.id }
    func hash(into hasher: inout Hasher) { hasher.combine(id) }
}

/// A NavigationStack whose pages can open others from code with `opens`.
/// A sheet or cover with such pages needs its own, or they open under it.
struct GSStack<Root: View>: View {
    private let path: Binding<NavigationPath>?
    private let root: () -> Root
    @State private var own = NavigationPath()

    init(path: Binding<NavigationPath>? = nil, @ViewBuilder root: @escaping () -> Root) {
        self.path = path
        self.root = root
    }

    var body: some View {
        let path = path ?? $own
        NavigationStack(path: path) {
            root().navigationDestination(for: OpenedPage.self) { $0.page() }
        }
        .environment(\.stackPath, path)
    }
}

extension View {
    /// Opens a page when `item` is set, on the stack's own path, and clears `item`.
    /// `navigationDestination(item:)` lays its page over the path instead, so a
    /// link on that page opens under it, out of sight.
    func opens<Item: Hashable>(_ item: Binding<Item?>, @ViewBuilder page: @escaping (Item) -> some View) -> some View {
        modifier(Opens(item: item, page: page))
    }
}

private struct Opens<Item: Hashable, Page: View>: ViewModifier {
    @Binding var item: Item?
    let page: (Item) -> Page
    @Environment(\.stackPath) private var path

    func body(content: Content) -> some View {
        if let path {
            content.onChange(of: item, initial: true) { _, new in
                guard let new else { return }
                item = nil
                path.wrappedValue.append(OpenedPage { AnyView(page(new)) })
            }
        } else {
            content.navigationDestination(item: $item, destination: page)
        }
    }
}
