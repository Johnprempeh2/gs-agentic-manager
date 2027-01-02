import Foundation
import Testing
@testable import GSAM

@Suite struct ChatHeaderTests {
    let company = Company(id: "c1", name: "G", issuePrefix: "GRE")

    func task(_ id: String, _ title: String, _ status: String, run: String? = nil) throws -> TaskItem {
        try GSAMClient.decoder.decode(TaskItem.self, from: Data("""
        {"id":"\(id)","companyId":"c1","identifier":"GRE-\(id)","title":"\(title)","description":null,"status":"\(status)","priority":"medium",
         "assigneeAgentId":"x","assigneeUserId":null,"executionRunId":\(run.map { "\"\($0)\"" } ?? "null"),"updatedAt":"2026-12-18T10:00:00Z","lastActivityAt":null,"isUnreadForMe":false}
        """.utf8))
    }

    func row(_ id: String, status: String, tasks: [TaskItem]) -> AgentRow {
        let agent = Agent(id: id, name: id.capitalized, title: nil, role: nil, status: status, reportsTo: nil)
        return AgentRow(company: company, agent: agent, tasks: tasks.map { TaskRow(company: company, task: $0, agent: agent, names: [:]) }, isLead: false)
    }

    @Test func idleSaysIdle() {
        #expect(ChatHeader.subtitle(isWorking: false, task: nil) == "Idle")
        #expect(ChatHeader.subtitle(isWorking: false, task: nil, status: "Paused") == "Paused")
        #expect(ChatHeader.subtitle(isWorking: false, task: "Verify the December invoices") == "Idle")
    }

    @Test func workingWithATaskNamesIt() {
        #expect(ChatHeader.subtitle(isWorking: true, task: "Verify the December invoices") == "Working on Verify the December invoices")
    }

    @Test func workingWithoutATask() {
        #expect(ChatHeader.subtitle(isWorking: true, task: nil) == "Working now")
        #expect(ChatHeader.subtitle(isWorking: true, task: "  \n ") == "Working now")
    }

    @Test func longTitleStaysOneLineAndWhole() {
        let title = "Reconcile every supplier invoice from December\nagainst the purchase orders and flag the mismatches"
        let line = ChatHeader.subtitle(isWorking: true, task: title)
        #expect(!line.contains("\n"))
        #expect(line == "Working on Reconcile every supplier invoice from December against the purchase orders and flag the mismatches")
    }

    @Test func picksTheWorkingAgentsTaskInProgress() throws {
        let rows = [
            row("everest", status: "running", tasks: [try task("1", "Release notes", "in_review"), try task("2", "Verify the December invoices", "in_progress")]),
            row("mica", status: "running", tasks: [try task("3", "Header", "in_progress")]),
        ]
        #expect(ChatHeader.currentTask(agentId: "everest", in: rows)?.task.title == "Verify the December invoices")
        #expect(ChatHeader.currentTask(agentId: "mica", in: rows)?.task.title == "Header")
    }

    @Test func noTaskWhenIdleUnknownOrNothingStarted() throws {
        let rows = [
            row("ridge", status: "idle", tasks: [try task("4", "Backups", "in_progress")]),
            row("slate", status: "running", tasks: [try task("5", "Draft", "todo")]),
        ]
        #expect(ChatHeader.currentTask(agentId: "ridge", in: rows) == nil)
        #expect(ChatHeader.currentTask(agentId: "slate", in: rows) == nil)
        #expect(ChatHeader.currentTask(agentId: "nobody", in: rows) == nil)
    }

    @Test func fallsBackToTheTaskWithALiveRun() throws {
        let rows = [row("everest", status: "running", tasks: [try task("6", "Todo", "todo"), try task("7", "Live one", "todo", run: "r1")])]
        #expect(ChatHeader.currentTask(agentId: "everest", in: rows)?.task.title == "Live one")
    }
}
