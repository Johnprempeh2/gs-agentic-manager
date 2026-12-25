import ActivityKit
import Foundation

// Compiled into the app (which starts and updates the activity) and the widget
// extension (which draws it); see the GSAMWidgets folder's exceptions. Keep it
// small: ActivityKit caps a state at 4 KB.
struct AgentActivityAttributes: ActivityAttributes {
    struct Worker: Codable, Hashable, Sendable {
        var id: String
        var name: String
        /// The current task's title, already shortened.
        var task: String
        /// When we first saw it working.
        var since: Date
        /// The avatar tint on a dark background, 0xRRGGBB (AvatarTint's dark fill and ink).
        var fill: UInt32
        var ink: UInt32

        var initial: String { name.first.map { String($0).uppercased() } ?? "?" }
        /// Its chat.
        var link: URL { DeepLink.agent(id).url }
    }

    /// How far the followed plan has come.
    struct Plan: Codable, Hashable, Sendable {
        /// Already shortened.
        var title: String
        var done: Int
        var total: Int
        var href: String

        var link: URL { DeepLink.open(href).url }
        var count: String { done == total ? "All \(total) done" : "\(done) of \(total) done" }
    }

    struct ContentState: Codable, Hashable, Sendable {
        /// Up to three (two beside a plan), longest working first.
        var workers: [Worker]
        /// Everyone working, shown or not.
        var working: Int
        var decisions: Int
        /// The lead agent's initial, for the compact Dynamic Island.
        var lead: String?
        var updatedAt: Date
        var plan: Plan?

        /// The final "All done" state.
        var isDone: Bool { working == 0 && decisions == 0 }
    }

    var title: String

    static let decisionsLink = DeepLink.decisions.url
}
