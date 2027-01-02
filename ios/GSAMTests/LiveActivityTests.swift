import Foundation
import Testing
import UIKit
@testable import GSAM

@MainActor
@Suite struct LiveActivityTests {
    let company = Company(id: "c1", name: "Greatstone", issuePrefix: "GRE")
    let now = Date(timeIntervalSince1970: 1_800_000_000)

    func row(_ id: String, _ name: String, working: Bool = true, startedAgo: TimeInterval = 60, task: String = "Build it",
             lead: Bool = false) -> AgentRow {
        let agent = Agent(id: id, name: name, title: nil, role: nil, status: working ? "running" : "idle", reportsTo: nil)
        let item = TaskItem(id: "t-\(id)", companyId: "c1", identifier: nil, title: task, description: nil, status: "in_progress",
                            priority: nil, assigneeAgentId: id, assigneeUserId: nil, executionRunId: working ? "r-\(id)" : nil,
                            updatedAt: now.addingTimeInterval(-startedAgo), lastActivityAt: nil, isUnreadForMe: nil)
        return AgentRow(company: company, agent: agent, tasks: [TaskRow(company: company, task: item, agent: agent, names: [:])], isLead: lead)
    }

    @Test func showsTheThreeLongestWorkingAndCountsTheRest() {
        let rows = [
            row("a", "Ada", startedAgo: 60), row("b", "Bo", startedAgo: 600, lead: true), row("c", "Cy", startedAgo: 300),
            row("d", "Di", startedAgo: 30), row("e", "Ed", working: false, startedAgo: 9_000),
        ]
        let state = LiveActivityController.state(rows: rows, decisions: 2, now: now)
        #expect(state.workers.map(\.name) == ["Bo", "Cy", "Ada"])
        #expect(state.working == 4)
        #expect(state.decisions == 2)
        #expect(state.lead == "B")
        #expect(state.workers[0].since == now.addingTimeInterval(-600))
        #expect(!state.isDone)
    }

    @Test func bringsSmallPicturesForThoseItShowsAndTheLead() async throws {
        let gem = "/api/agent-avatars/gem-v1/deep-tide/refined.brilliant.rest.png"
        var rows = [row("a", "Ada"), row("b", "Bo"), row("c", "Cy"), row("d", "Di", startedAgo: 5), row("e", "Ed", working: false, lead: true)]
        for index in rows.indices where rows[index].id != "b" { rows[index].agent.avatarUrl = gem }
        let state = LiveActivityController.state(rows: rows, decisions: 0, now: now)
        let faces = await LiveActivityController.faces(state, rows: rows)
        // Bo has no picture and keeps the initial; Di is not shown; Ed leads without working.
        #expect(Set(faces.keys) == ["a", "c", "lead"])
        let image = try #require(faces["a"].flatMap(UIImage.init))
        #expect(image.size == CGSize(width: 80, height: 80))
        #expect(faces.values.allSatisfy { $0.count < 20_000 })
    }

    @Test func keepsWhenAnAgentStartedAcrossUpdates() {
        let started = now.addingTimeInterval(-3_600)
        let state = LiveActivityController.state(rows: [row("a", "Ada", startedAgo: 5)], decisions: 0, previous: ["a": started], now: now)
        #expect(state.workers[0].since == started)
    }

    @Test func shortensLongTaskTitles() {
        let state = LiveActivityController.state(rows: [row("a", "Ada", task: String(repeating: "x", count: 200))], decisions: 0, now: now)
        #expect(state.workers[0].task.count == LiveActivityController.maxTaskLength)
        #expect(state.workers[0].task.hasSuffix("…"))
    }

    @Test func startsUpdatesAndEndsOnAllDone() {
        let busy = LiveActivityController.state(rows: [row("a", "Ada")], decisions: 0, now: now)
        let waiting = LiveActivityController.state(rows: [row("a", "Ada", working: false)], decisions: 1, now: now)
        let done = LiveActivityController.state(rows: [row("a", "Ada", working: false)], decisions: 0, now: now)
        #expect(done.isDone && done.workers.isEmpty)
        #expect(LiveActivityController.step(busy, enabled: true, authorized: true, hasActivity: false) == .start)
        #expect(LiveActivityController.step(busy, enabled: true, authorized: true, hasActivity: true) == .update)
        #expect(LiveActivityController.step(busy, enabled: true, authorized: false, hasActivity: false) == .none)
        // Decisions alone keep a running activity but never start one.
        #expect(LiveActivityController.step(waiting, enabled: true, authorized: true, hasActivity: true) == .update)
        #expect(LiveActivityController.step(waiting, enabled: true, authorized: true, hasActivity: false) == .none)
        #expect(LiveActivityController.step(done, enabled: true, authorized: true, hasActivity: true) == .endDone)
        #expect(LiveActivityController.step(done, enabled: true, authorized: true, hasActivity: false) == .none)
    }

    @Test func theSettingStopsItStarting() {
        let busy = LiveActivityController.state(rows: [row("a", "Ada")], decisions: 3, now: now)
        #expect(LiveActivityController.step(busy, enabled: false, authorized: true, hasActivity: false) == .none)
        #expect(LiveActivityController.step(busy, enabled: false, authorized: true, hasActivity: true) == .endNow)
    }

    // MARK: The plan it follows

    func session(_ id: String, status: String = "in_progress") -> TaskItem {
        TaskItem(id: id, companyId: "c1", identifier: "GRE-\(id)", title: "Plan \(id)", description: nil, status: status,
                 priority: nil, assigneeAgentId: "a", assigneeUserId: nil, executionRunId: nil,
                 updatedAt: now, lastActivityAt: nil, isUnreadForMe: nil)
    }

    func progress(_ done: Int, of total: Int, running: Bool = true) -> SessionProgress? {
        SessionProgress((0..<total).map { index in
            TaskItem(id: "w\(index)", companyId: "c1", identifier: nil, title: "Work", description: nil, status: index < done ? "done" : "todo",
                     priority: nil, assigneeAgentId: "a", assigneeUserId: nil, executionRunId: running && index == done ? "r" : nil,
                     updatedAt: now, lastActivityAt: nil, isUnreadForMe: nil)
        })
    }

    @Test func followsThePlanYouOpenedLast() throws {
        let defaults = try #require(UserDefaults(suiteName: "FollowedPlanTests"))
        defaults.removePersistentDomain(forName: "FollowedPlanTests")
        func note(_ id: String, _ progress: SessionProgress?, opened: Bool = false, after: TimeInterval = 0, status: String = "in_progress") -> FollowedPlan? {
            FollowedPlan.note(session(id, status: status), progress: progress, prefix: "GRE", opened: opened, now: now.addingTimeInterval(after), defaults)
            return FollowedPlan.current(defaults)
        }
        // Only a plan someone is on fills an empty place.
        #expect(note("1", progress(0, of: 3, running: false)) == nil)
        #expect(note("1", progress(1, of: 3))?.href == "/GRE/issues/GRE-1")
        // Another one does not push it out, until you open it.
        #expect(note("2", progress(0, of: 2))?.taskId == "1")
        #expect(note("2", progress(0, of: 2, running: false), opened: true)?.taskId == "2")
        // Seen again without moving, it keeps its age; one more done counts as moving.
        #expect(note("2", progress(0, of: 2), after: 60)?.movedAt == now)
        #expect(note("2", progress(1, of: 2), after: 60)?.movedAt == now.addingTimeInterval(60))
        // Finished, it stays for a quarter of an hour; opening a finished one does not follow it.
        let finished = try #require(note("2", progress(2, of: 2), after: 120))
        #expect(finished.isShown(now.addingTimeInterval(180)) && !finished.isShown(now.addingTimeInterval(3_600)))
        #expect(note("3", progress(1, of: 1), opened: true)?.taskId == "2")
        // Closing the session drops it.
        #expect(note("2", progress(2, of: 2), status: "done") == nil)
    }

    @Test func aPlanTakesOneWorkersPlace() throws {
        let rows = [row("a", "Ada", startedAgo: 600), row("b", "Bo", startedAgo: 300), row("c", "Cy")]
        let plan = FollowedPlan(taskId: "1", companyId: "c1", href: "/GRE/issues/GRE-1", title: "Getting started", done: 1, total: 3, movedAt: now)
        let state = LiveActivityController.state(rows: rows, decisions: 0, plan: plan, now: now)
        #expect(state.workers.count == 2 && state.working == 3)
        #expect(state.plan?.count == "1 of 3 done")
        #expect(try DeepLink(url: #require(state.plan?.link)) == .open("/GRE/issues/GRE-1"))
        // One nobody has touched for a day is left off.
        #expect(LiveActivityController.state(rows: rows, decisions: 0, plan: plan, now: now.addingTimeInterval(90_000)).plan == nil)
    }

    @Test func aBackgroundRefreshBringsThePlanUpToDate() async throws {
        let defaults = try #require(UserDefaults(suiteName: "FollowedPlanRefreshTests"))
        defaults.removePersistentDomain(forName: "FollowedPlanRefreshTests")
        FollowedPlan.note(session("1"), progress: progress(0, of: 2), prefix: "GRE", opened: true, now: now, defaults)
        let tasks = ["done", "todo"].enumerated().map { #"{"id":"w\#($0.offset)","companyId":"c1","title":"Work","status":"\#($0.element)","updatedAt":"2026-12-25T10:00:00Z","parentId":"1"}"# }
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/issues", .init(status: 500), .init(body: "[\(tasks.joined(separator: ","))]"))
        let client = GSAMClient(baseURL: URL(string: "https://gsam.test")!, token: "t", transport: transport)
        await FollowedPlan.refresh(client: client, now: now.addingTimeInterval(60), defaults)
        #expect(FollowedPlan.current(defaults)?.done == 0)
        await FollowedPlan.refresh(client: client, now: now.addingTimeInterval(60), defaults)
        #expect(FollowedPlan.current(defaults)?.done == 1)
        #expect(FollowedPlan.current(defaults)?.movedAt == now.addingTimeInterval(60))
    }

    @Test func goesStaleAfterTenMinutes() {
        #expect(LiveActivityController.staleDate(now) == now.addingTimeInterval(600))
    }

    @Test func linksToTheAgentsChatAndDecisions() throws {
        let worker = LiveActivityController.state(rows: [row("ag 7", "Ada")], decisions: 0, now: now).workers[0]
        #expect(worker.link.absoluteString == "gsam://agent/ag%207")
        #expect(DeepLink(url: worker.link) == .agent("ag 7"))
        #expect(AgentActivityAttributes.decisionsLink.absoluteString == "gsam://decisions")
        #expect(DeepLink(url: AgentActivityAttributes.decisionsLink) == .decisions)
    }

    @Test func staysWellUnderTheFourKilobyteLimit() throws {
        let rows = (0..<10).map { row("agent-\($0)", String(repeating: "N", count: 40), task: String(repeating: "t", count: 300)) }
        let state = LiveActivityController.state(rows: rows, decisions: 99, now: now)
        #expect(try JSONEncoder().encode(state).count < 1_024)
    }
}
