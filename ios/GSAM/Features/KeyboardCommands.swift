import SwiftUI

/// Shortcuts for a keyboard, listed in the iPad's menu bar and by holding Command.
/// Each one opens a link, so it asks before leaving typed words, and waits while GSAM is locked.
struct KeyboardCommands: Commands {
    let isSignedIn: Bool

    var body: some Commands {
        CommandGroup(replacing: .appSettings) { go("Settings…", .open("gsam://settings"), ",") }
        CommandGroup(replacing: .newItem) {
            go("New task", .newTask, "n")
            go("New message", .newMessage, "n", [.command, .shift])
        }
        CommandMenu("Go") {
            ForEach(Array(HomeView.Tab.allCases.enumerated()), id: \.element) { index, tab in
                go(tab.title, tab.link, KeyEquivalent(Character("\(index + 1)")))
            }
            Divider()
            go("Search", .search, "k")
            go("Intelligence", .intelligence, "i", [.command, .shift])
            go("Play your briefing", .briefing, "b", [.command, .shift])
        }
    }

    private func go(_ title: String, _ link: DeepLink, _ key: KeyEquivalent, _ modifiers: EventModifiers = .command) -> some View {
        Button(title) { NotificationRouter.shared.openFromOutside(link) }
            .keyboardShortcut(key, modifiers: modifiers)
            .disabled(!isSignedIn)
    }
}
