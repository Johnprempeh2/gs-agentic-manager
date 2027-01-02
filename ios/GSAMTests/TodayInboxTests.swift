import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct TodayInboxTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    @Test func briefReadsAsOneSentence() {
        #expect(TodayBrief.sentence(decisions: 0, working: 0, blocked: 0, unread: 0) == "All quiet. Your agents have nothing for you.")
        #expect(TodayBrief.sentence(decisions: 0, working: 0, blocked: 0, unread: 0, hasAgents: false) == "Hire your first agent, and its work shows here.")
        #expect(TodayBrief.sentence(decisions: 1, working: 0, blocked: 0, unread: 0, hasAgents: false) == "1 decision waits on you.")
        #expect(TodayBrief.sentence(decisions: 1, working: 0, blocked: 0, unread: 0) == "1 decision waits on you.")
        #expect(TodayBrief.sentence(decisions: 2, working: 1, blocked: 3, unread: 0)
            == "2 decisions wait on you, 1 agent is working and 3 tasks are blocked.")
    }

    @Test func spendPaceFollowsTheMonth() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "UTC")!
        let midMonth = try #require(calendar.date(from: DateComponents(year: 2026, month: 12, day: 15)))
        #expect(Money.pace(share: 0.48, now: midMonth, calendar: calendar) == "On pace for the month.")
        #expect(Money.pace(share: 0.9, now: midMonth, calendar: calendar) == "Ahead of pace for this point in the month.")
        #expect(Money.pace(share: 1.2, now: midMonth, calendar: calendar).hasPrefix("Over budget"))
        #expect(Money.dollars(312_00) == "$312")
    }

    @Test func inboxAsksForTouchedTasksAndArchivesWithUndo() async throws {
        transport.on("GET /api/companies/c1/agents", json: "[]")
        transport.on("GET /api/companies/c1/issues", json: """
        [{"id":"t1","companyId":"c1","identifier":"GRE-1","title":"New","description":null,"status":"todo","priority":"low",
          "assigneeAgentId":null,"assigneeUserId":null,"executionRunId":null,"updatedAt":"2026-12-15T10:00:00.000Z","lastActivityAt":null,"isUnreadForMe":true},
         {"id":"t2","companyId":"c1","identifier":"GRE-2","title":"Old","description":null,"status":"done","priority":"low",
          "assigneeAgentId":null,"assigneeUserId":null,"executionRunId":null,"updatedAt":"2026-12-01T10:00:00.000Z","lastActivityAt":null,"isUnreadForMe":false}]
        """)
        transport.on("POST /api/issues/t1/inbox-archive", json: "{}")
        transport.on("DELETE /api/issues/t1/inbox-archive", json: "{}")
        let model = InboxModel(session: session)

        await model.load()
        #expect(model.unreadCount == 1)
        let query = try #require(transport.sent.first { $0.url?.path() == "/api/companies/c1/issues" }?.url?.query())
        #expect(query.contains("touchedByUserId=me"))
        #expect(query.contains("inboxArchivedByUserId=me"))

        guard case let .loaded(rows) = model.state else { Issue.record("not loaded"); return }
        await model.archive(rows[0])
        #expect(model.unreadCount == 0)
        #expect(model.lastArchived?.id == "t1")
        await model.undoArchive()
        #expect(model.unreadCount == 1)
        #expect(transport.sent.contains { $0.httpMethod == "DELETE" && $0.url?.path() == "/api/issues/t1/inbox-archive" })
    }

    @Test func anUndoThatDidNotReachGSAMSaysSo() async throws {
        transport.on("GET /api/companies/c1/agents", json: "[]")
        let one = """
        [{"id":"t1","companyId":"c1","identifier":"GRE-1","title":"New","description":null,"status":"todo","priority":"low",
          "assigneeAgentId":null,"assigneeUserId":null,"executionRunId":null,"updatedAt":"2026-12-15T10:00:00.000Z","lastActivityAt":null,"isUnreadForMe":true}]
        """
        transport.on("GET /api/companies/c1/issues", .init(body: one), .init(body: "[]"))
        let (held, answer) = AsyncStream<Void>.makeStream()
        transport.on("POST /api/issues/t1/inbox-archive", .init(body: "{}", hold: held))
        transport.on("DELETE /api/issues/t1/inbox-archive", .init(error: URLError(.notConnectedToInternet)))
        let model = InboxModel(session: session)
        await model.load()
        guard case let .loaded(rows) = model.state else { Issue.record("not loaded"); return }

        let archived = Task { await model.archive(rows[0]) }
        while model.lastArchived == nil { await Task.yield() }
        let undone = Task { await model.undoArchive() }
        while model.lastArchived != nil { await Task.yield() }
        for _ in 0..<50 { await Task.yield() }
        // The archive is still on its way: Undo waits for it, or it would lose.
        #expect(!transport.sent.contains { $0.httpMethod == "DELETE" })
        answer.finish()
        await archived.value
        await undone.value

        #expect(model.actionError?.hasPrefix("Could not bring it back.") == true)
        // The list is as GSAM has it: still archived.
        guard case let .loaded(now) = model.state else { Issue.record("not loaded"); return }
        #expect(now.isEmpty)
    }

    @Test func groupsByDay() throws {
        let now = Date()
        func row(_ id: String, _ ago: TimeInterval) -> TaskRow {
            let company = Company(id: "c1", name: "G", issuePrefix: "GRE")
            let item = TaskItem(id: id, companyId: "c1", identifier: nil, title: id, description: nil, status: "todo", priority: nil,
                                assigneeAgentId: nil, assigneeUserId: nil, executionRunId: nil,
                                updatedAt: now.addingTimeInterval(-ago), lastActivityAt: nil, isUnreadForMe: nil)
            return TaskRow(company: company, task: item, agent: nil, names: [:])
        }
        let groups = InboxModel.grouped([row("a", 60), row("b", 30 * 86_400)], now: now)
        #expect(groups.map(\.title) == ["Today", "Earlier"])
    }
}
