import ActivityKit
import Foundation

// Keep identical to GSAM/Notifications/AgentActivityAttributes.swift: the app
// starts the activity, the widget extension draws it.
struct AgentActivityAttributes: ActivityAttributes {
    struct Worker: Codable, Hashable, Sendable {
        var name: String
        var task: String
        var since: Date
    }

    struct ContentState: Codable, Hashable, Sendable {
        var workers: [Worker]
        var decisions: Int
    }

    var title: String
}
