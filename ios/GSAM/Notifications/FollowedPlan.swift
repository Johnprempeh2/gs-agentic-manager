import Foundation

/// The one plan the Lock Screen follows: the session with tasks you opened
/// last, or the one an agent is working on. Kept on the phone, so a background
/// refresh can bring it up to date with the app closed.
struct FollowedPlan: Codable, Equatable, Sendable {
    let taskId: String
    let companyId: String
    /// The session's web path, which the app opens as the session.
    let href: String
    let title: String
    var done: Int
    var total: Int
    /// When it was last opened or got further.
    var movedAt: Date

    static let key = "gsam.followedPlan"
    /// An unfinished plan nobody opened and that has not moved leaves the Lock Screen.
    static let forgottenAfter: TimeInterval = 24 * 60 * 60

    var isAllDone: Bool { done == total }

    func isShown(_ now: Date) -> Bool {
        now.timeIntervalSince(movedAt) < (isAllDone ? LiveActivityController.doneLingers : Self.forgottenAfter)
    }

    static func current(_ defaults: UserDefaults = .standard) -> FollowedPlan? {
        defaults.data(forKey: key).flatMap { try? JSONDecoder().decode(FollowedPlan.self, from: $0) }
    }

    static func forget(_ taskId: String? = nil, _ defaults: UserDefaults = .standard) {
        if taskId == nil || current(defaults)?.taskId == taskId { defaults.removeObject(forKey: key) }
    }

    /// `opened`: this session is on screen, so it becomes the one to follow.
    /// Elsewhere it only brings the followed one up to date, or fills an empty place.
    static func note(_ task: TaskItem, progress: SessionProgress?, prefix: String?, opened: Bool,
                     now: Date = Date(), _ defaults: UserDefaults = .standard) {
        let before = current(defaults)
        guard let progress, !task.isFinished else { return forget(task.id, defaults) }
        let same = before?.taskId == task.id
        guard same || (!progress.isAllDone && (opened || (progress.working != nil && before?.isShown(now) != true))) else { return }
        let moved = !same || before?.done != progress.done || before?.total != progress.total || (opened && !progress.isAllDone)
        let plan = FollowedPlan(taskId: task.id, companyId: task.companyId,
                                href: "/\(prefix.map { "\($0)/" } ?? "")issues/\(task.identifier ?? task.id)", title: task.title,
                                done: progress.done, total: progress.total, movedAt: moved ? now : before?.movedAt ?? now)
        if let data = try? JSONEncoder().encode(plan) { defaults.set(data, forKey: key) }
    }

    /// Asks the server how far it is now; a failure keeps what was known.
    static func refresh(client: GSAMClient, now: Date = Date(), _ defaults: UserDefaults = .standard) async {
        guard var plan = current(defaults), plan.isShown(now), !plan.isAllDone,
              let tasks = try? await client.tasksUnder(plan.taskId, companyId: plan.companyId),
              let progress = SessionProgress(tasks), current(defaults)?.taskId == plan.taskId,
              (plan.done, plan.total) != (progress.done, progress.total) else { return }
        (plan.done, plan.total, plan.movedAt) = (progress.done, progress.total, now)
        if let data = try? JSONEncoder().encode(plan) { defaults.set(data, forKey: key) }
    }
}
