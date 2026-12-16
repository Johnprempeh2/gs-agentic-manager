import ActivityKit
import Foundation

/// The "agents at work" Live Activity: on while any agent is running, ended
/// when none is. The app updates it whenever it loads the team.
/// ponytail: updates only while the app or its background refresh runs;
/// APNs live-activity pushes would keep it current with the app closed.
@MainActor
enum LiveActivityController {
    static let enabledKey = "gsam.liveActivity"

    static var enabled: Bool {
        UserDefaults.standard.object(forKey: enabledKey) as? Bool ?? true
    }

    static func state(rows: [AgentRow], decisions: Int) -> AgentActivityAttributes.ContentState {
        let workers = rows.filter(\.agent.isWorking).prefix(3).map {
            AgentActivityAttributes.Worker(
                name: $0.agent.name,
                task: $0.current?.task.title ?? "Working",
                since: $0.current?.task.activityAt ?? Date()
            )
        }
        return .init(workers: Array(workers), decisions: decisions)
    }

    static func sync(rows: [AgentRow], decisions: Int) {
        let state = state(rows: rows, decisions: decisions)
        let current = Activity<AgentActivityAttributes>.activities
        Task {
            guard enabled, ActivityAuthorizationInfo().areActivitiesEnabled, !state.workers.isEmpty else {
                for activity in current { await activity.end(nil, dismissalPolicy: .immediate) }
                return
            }
            let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(30 * 60))
            if let activity = current.first {
                await activity.update(content)
            } else {
                _ = try? Activity.request(attributes: AgentActivityAttributes(title: "Agents at work"), content: content)
            }
        }
    }

    static func endAll() {
        let current = Activity<AgentActivityAttributes>.activities
        Task { for activity in current { await activity.end(nil, dismissalPolicy: .immediate) } }
    }
}
