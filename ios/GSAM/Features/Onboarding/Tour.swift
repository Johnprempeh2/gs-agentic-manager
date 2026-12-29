import Foundation

/// The five-card tour shown once after the first sign-in. Settings replays it.
enum Tour {
    static let seenKey = "gsam.tour.seen"

    static func shouldShow(defaults: UserDefaults = .standard) -> Bool {
        !defaults.bool(forKey: seenKey)
    }

    static func markSeen(defaults: UserDefaults = .standard) {
        defaults.set(true, forKey: seenKey)
    }

    struct Page: Identifiable, Equatable {
        struct Chip: Equatable {
            let symbol: String
            let label: String
        }

        let id: Int
        let eyebrow: String
        let symbol: String
        let title: String
        let message: String
        let chips: [Chip]
        /// This card's chips are the themes, to choose from.
        var picksTheme = false
        /// The last card asks to turn on alerts.
        var asksForAlerts: Bool { id == Tour.pages.count - 1 }
    }

    static let pages: [Page] = [
        Page(id: 0, eyebrow: "Today", symbol: "sun.horizon.fill",
             title: "Your day at a glance",
             message: "See what moved, what waits on you, and listen to a one-minute briefing.",
             chips: [.init(symbol: "sun.max", label: "Your day"), .init(symbol: "waveform", label: "Briefing")]),
        Page(id: 1, eyebrow: "Desk", symbol: "checkmark.seal.fill",
             title: "Decide in a tap",
             message: "Answer a question, approve the work, or swipe through the cards. Your agents carry on at once.",
             chips: [.init(symbol: "text.bubble", label: "Answer"), .init(symbol: "checkmark", label: "Approve"),
                     .init(symbol: "hand.draw", label: "Swipe")]),
        Page(id: 2, eyebrow: "Messages", symbol: "bubble.left.and.bubble.right.fill",
             title: "Talk to your agents",
             message: "Chat, send a voice note, or call an agent and talk it through.",
             chips: [.init(symbol: "bubble.left", label: "Chat"), .init(symbol: "mic", label: "Voice notes"),
                     .init(symbol: "phone", label: "Calls")]),
        Page(id: 3, eyebrow: "Your colours", symbol: "paintpalette.fill",
             title: "Pick your look",
             message: "Tap one to try it. Settings has backgrounds and app icons too.",
             chips: [], picksTheme: true),
        Page(id: 4, eyebrow: "Make it yours", symbol: "sparkles",
             title: "GSAM, your way",
             message: "Add widgets to your Home Screen. Say \u{201C}Brief me in GSAM\u{201D} or \u{201C}Tell an agent in GSAM\u{201D} to Siri. Turn on alerts to know when you're needed.",
             chips: [.init(symbol: "square.grid.2x2", label: "Widgets"), .init(symbol: "waveform.circle", label: "Siri"),
                     .init(symbol: "bell.badge", label: "Alerts")]),
    ]
}
