import ActivityKit
import Foundation
import UIKit

/// The "agents at work" Live Activity: starts when an agent is working, updates
/// whenever the app loads the team, and ends on a short "All done" when nobody
/// works and nothing needs you.
/// ponytail: updates while the app runs and on background refresh (when iOS
/// allows, often 15-60 min); after `staleAfter` the activity says when it was
/// last updated. APNs live-activity pushes would keep it current.
@MainActor
enum LiveActivityController {
    static let enabledKey = "gsam.liveActivity"
    /// Past this, the activity shows "Updated 10:42" rather than a stale picture.
    static let staleAfter: TimeInterval = 10 * 60
    /// How long "All done" stays on the Lock Screen.
    nonisolated static let doneLingers: TimeInterval = 15 * 60
    static let maxWorkers = 3
    static let maxTaskLength = 60

    static var enabled: Bool {
        UserDefaults.standard.object(forKey: enabledKey) as? Bool ?? true
    }

    /// What `sync` does with the activity.
    enum Step: Equatable { case none, start, update, endNow, endDone }

    static func state(rows: [AgentRow], decisions: Int, plan: FollowedPlan? = nil, previous: [String: Date] = [:], now: Date = Date())
        -> AgentActivityAttributes.ContentState {
        let working = rows.filter(\.agent.isWorking)
        let workers = working.map { row -> AgentActivityAttributes.Worker in
            let tint = AvatarTint.palette[AvatarTint.index(for: row.agent.name)]
            let since = previous[row.id] ?? min(row.current?.task.activityAt ?? now, now)
            return .init(id: row.id, name: row.agent.name, task: short(row.current?.task.title ?? "Working"),
                         since: since, fill: tint.darkFill, ink: tint.darkInk)
        }
        .sorted { ($0.since, $0.name) < ($1.since, $1.name) }
        let plan = plan.flatMap { $0.isShown(now) ? $0 : nil }
        // The plan takes one worker's place: the Lock Screen gives 160 points in all.
        return .init(workers: Array(workers.prefix(plan == nil ? maxWorkers : maxWorkers - 1)), working: working.count, decisions: decisions,
                     lead: rows.first(where: \.isLead).map { String($0.agent.name.prefix(1)).uppercased() },
                     updatedAt: now, plan: plan.map { .init(title: short($0.title), done: $0.done, total: $0.total, href: $0.href) })
    }

    /// The lead's picture and each shown worker's, small. A photo comes from what the app
    /// already loaded: this never goes online, and without one the initial stays.
    static func faces(_ state: AgentActivityAttributes.ContentState, rows: [AgentRow], cache: AvatarCache = .shared) async -> [String: Data] {
        var faces: [String: Data] = [:]
        for row in rows where row.isLead || state.workers.contains(where: { $0.id == row.id }) {
            guard let path = row.agent.avatarPath else { continue }
            let look = GemLook(path: path)
            let full = if let look { await cache.draw(look, pixels: 96) } else { cache.images.object(forKey: path as NSString) }
            guard let full, let data = small(full, look: look).pngData() else { continue }
            if state.workers.contains(where: { $0.id == row.id }) { faces[row.id] = data }
            if row.isLead { faces[WorkerFaces.lead] = data }
        }
        return faces
    }

    /// 80 pixels: a gem without its empty edges (no stone comes closer than 8 of 96), a photo cut round.
    private static func small(_ image: UIImage, look: GemLook?) -> UIImage {
        let side: CGFloat = 80, format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { _ in
            var size = CGSize(width: side, height: side)
            if let look {
                if look.style != .badge { size = CGSize(width: 96, height: 96) }
            } else {
                UIBezierPath(ovalIn: CGRect(origin: .zero, size: size)).addClip()
                let scale = side / max(1, min(image.size.width, image.size.height))
                size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
            }
            image.draw(in: CGRect(x: (side - size.width) / 2, y: (side - size.height) / 2, width: size.width, height: size.height))
        }
    }

    static func step(_ state: AgentActivityAttributes.ContentState, enabled: Bool, authorized: Bool, hasActivity: Bool) -> Step {
        if !enabled { return hasActivity ? .endNow : .none }
        if state.isDone { return hasActivity ? .endDone : .none }
        if hasActivity { return .update }
        return state.working > 0 && authorized ? .start : .none
    }

    static func staleDate(_ now: Date) -> Date { now.addingTimeInterval(staleAfter) }

    /// Answers the update's task; a background refresh waits for it before iOS suspends the app.
    @discardableResult
    static func sync(rows: [AgentRow], decisions: Int, now: Date = Date()) -> Task<Void, Never> {
        guard !SampleCompany.isOpen else { return Task {} }
        let activities = Activity<AgentActivityAttributes>.activities
        let previous = Dictionary((activities.first?.content.state.workers ?? []).map { ($0.id, $0.since) }, uniquingKeysWith: min)
        let state = state(rows: rows, decisions: decisions, plan: FollowedPlan.current(), previous: previous, now: now)
        let content = ActivityContent(state: state, staleDate: staleDate(now))
        let step = step(state, enabled: enabled, authorized: ActivityAuthorizationInfo().areActivitiesEnabled,
                        hasActivity: !activities.isEmpty)
        // Synchronous, so two quick syncs never start two activities.
        if step == .start {
            _ = try? Activity.request(attributes: AgentActivityAttributes(title: "Agents at work"), content: content)
        }
        return Task {
            let newFaces = step == .start || step == .update ? WidgetBridge.publish(faces: await faces(state, rows: rows)) : false
            for extra in activities.dropFirst() { await extra.end(nil, dismissalPolicy: .immediate) }
            switch step {
            case .none: break
            // Started before its pictures were ready: drawn again with them.
            case .start: if newFaces { await Activity<AgentActivityAttributes>.activities.first?.update(content) }
            case .update: await activities.first?.update(content)
            case .endDone: await activities.first?.end(content, dismissalPolicy: .after(now.addingTimeInterval(doneLingers)))
            case .endNow: await activities.first?.end(nil, dismissalPolicy: .immediate)
            }
        }
    }

    @discardableResult
    static func endAll() -> Task<Void, Never> {
        let current = Activity<AgentActivityAttributes>.activities
        return Task { for activity in current { await activity.end(nil, dismissalPolicy: .immediate) } }
    }

    private static func short(_ title: String) -> String {
        title.count <= maxTaskLength ? title : String(title.prefix(maxTaskLength - 1)) + "…"
    }
}
