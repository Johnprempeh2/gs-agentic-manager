import AppIntents
import SwiftUI

/// What people can say to Siri, in the words Siri listens for. `SiriSettingsTests`
/// checks each phrase against the ones built into the app.
struct SiriSettingsView: View {
    struct Phrase: Identifiable {
        let id: String
        let symbol: String
        let detail: String

        init(_ id: String, _ symbol: String, _ detail: String) {
            self.id = id
            self.symbol = symbol
            self.detail = detail
        }
    }

    static let groups: [(title: String, phrases: [Phrase])] = [
        ("Catch up", [
            Phrase("Brief me in GSAM", "waveform", "Your day in a minute, in your lead agent's voice"),
            Phrase("What's happening in GSAM", "sun.horizon", "Today in one or two sentences"),
            Phrase("Look up a client in GSAM", "building.2", "Before a meeting: open deals, your last contact and who to ask for"),
            Phrase("What's the news in GSAM", "newspaper", "The day's headline from Intelligence"),
            Phrase("GSAM status", "gauge.with.needle", "How much needs you, what is blocked, who is stuck and the longest wait"),
        ]),
        ("Get things done", [
            Phrase("What needs my approval in GSAM", "checkmark.seal", "Reads the first three items"),
            Phrase("Approve the top decision in GSAM", "checkmark.circle", "Asks you to confirm first. High-risk ones stay in the app."),
            Phrase("Ask GSAM a question", "questionmark.bubble", "An agent answers, and you hear the reply"),
            Phrase("Tell an agent in GSAM", "bubble.left.and.text.bubble.right", "Sends a message to one of your agents"),
            Phrase("Add a GSAM task", "plus.circle", "Asks for the title, then adds it"),
        ]),
    ]

    var body: some View {
        SettingsScroll {
            ForEach(Self.groups, id: \.title) { group in
                SettingsSection {
                    ForEach(group.phrases) { phrase in
                        SettingsLabel(title: "\u{201C}\(phrase.id)\u{201D}", symbol: phrase.symbol, subtitle: phrase.detail)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .accessibilityElement(children: .combine)
                    }
                } header: { Text(group.title) }
            }
            SettingsSection {
                if UIDevice.current.userInterfaceIdiom == .phone {
                    SettingsLabel(title: "Action button", symbol: "button.horizontal.top.press",
                                  subtitle: "On an iPhone that has one: in Settings, tap Action Button, choose Shortcut or Controls and pick one from GSAM.")
                }
                SettingsLabel(title: "In the car or with headphones", symbol: "headphones",
                              subtitle: "Looking up a client or changing something asks you to unlock first.")
            } header: { Text("Good to know") }

            ShortcutsLink()
                .shortcutsLinkStyle(.automaticOutline)
                .frame(maxWidth: .infinity)
                .accessibilityHint("Opens GSAM's page in the Shortcuts app")
        }
        .settingsPage("Siri")
    }
}
