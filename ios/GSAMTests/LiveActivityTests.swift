import Foundation
import Testing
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
