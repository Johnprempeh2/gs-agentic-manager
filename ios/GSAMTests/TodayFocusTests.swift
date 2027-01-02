import Foundation
import Testing
@testable import GSAM

/// Today refocused on John's own work (19 Dec): the order, the folded team
/// card, the header, and starred projects first.
@MainActor
@Suite struct TodayFocusTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [Company(id: "c1", name: "Greatstone International", issuePrefix: "GRE")]
        )
    }

    @Test func sectionsPutJohnsWorkFirst() {
        #expect(TodaySection.order == [
            .header, .firstRun, .hero, .decideNext, .plan, .pickUp, .year, .briefing, .away, .stuck, .team, .tasks, .meetings, .deals, .goals, .intelligence, .week, .alerts,
            .unread, .workspace, .spend,
        ])
    }

    @Test func planNoticeSaysOnlyWhatTheDeskDoesNot() throws {
        let now = Date(timeIntervalSince1970: 1_798_156_800) // 25 December 2026
        func notice(_ json: String) throws -> PlanNotice? { PlanNotice.of(try JSONDecoder().decode(BillingView.self, from: Data(json.utf8)), now: now) }
        #expect(try notice(#"{"account":null,"status":null,"invoices":[]}"#) == nil)
        #expect(try notice(#"{"status":{"state":"active","renewsOn":"2027-01-01"},"invoices":[{"status":"paid"}],"usage":{"usedPercent":120}}"#) == nil)
        #expect(try notice(#"{"status":{"state":"cancel_pending","accessEndsOn":"2027-03-31"}}"#) == nil)
        #expect(try notice(#"{"status":{"state":"cancel_pending","accessEndsOn":"2027-01-10"}}"#)?.title == "Your plan ends on \(BillingSettingsView.day("2027-01-10"))")
        #expect(try notice(#"{"status":{"state":"ended","accessEndsOn":"2026-12-01"},"invoices":[{"status":"overdue"}]}"#)?.title == "Your plan has ended")
        let one = try notice(#"{"status":{"state":"active"},"invoices":[{"reference":"A-1","amountCents":120000,"currency":"GBP","status":"overdue"}]}"#)
        #expect(one?.title == "An invoice is overdue")
        #expect(one?.detail.hasPrefix("A-1 · ") == true)
        #expect(try notice(#"{"invoices":[{"reference":"A-1","status":"overdue"},{"reference":"A-2","status":"overdue"}]}"#)?.detail == "A-1, A-2")
    }

    /// Team, tasks and meetings share one card when they sit together, in any order.
    @Test func groupedRowsShareOneCardWhenAdjacent() {
        #expect(TodaySection.blocks(TodaySection.order) == [
            [.header], [.firstRun], [.hero], [.decideNext], [.plan], [.pickUp], [.year], [.briefing], [.away, .stuck, .team, .tasks, .meetings, .deals, .goals, .intelligence],
            [.week], [.alerts], [.unread], [.workspace], [.spend],
        ])
        #expect(TodaySection.blocks([.meetings, .hero, .tasks, .team]) == [[.meetings], [.hero], [.tasks, .team]])
        #expect(TodaySection.blocks([]) == [])
    }

    /// The hero: a waiting decision, then a session the lead is on, then the briefing.
    @Test func heroIsWhatNeedsJohnNow() throws {
        func session(_ id: String, running: Bool, status: String = "in_progress") throws -> FocusSession {
            FocusSession(task: try GSAMClient.decoder.decode(TaskItem.self, from: Data(FocusAnywhereTests.task(id, status: status, running: running).utf8)))
        }
        let idle = try session("s1", running: false)
        let running = try session("s2", running: true)
        let finished = try session("s3", running: true, status: "done")
        #expect(TodayHero.pick(decisions: 2, sessions: [running]) == .decision)
        #expect(TodayHero.pick(decisions: 0, sessions: [idle, running]) == .session("s2"))
        #expect(TodayHero.pick(decisions: 0, sessions: [idle, finished]) == .briefing)
        #expect(TodayHero.pick(decisions: 0, sessions: []) == .briefing)
    }

    @Test func teamSummaryCountsWithPluralsAndZeros() {
        #expect(TeamToday.summary(working: 3, moved: 12, blocked: 2) == "3 agents working · 12 tasks moved today · 2 blocked")
        #expect(TeamToday.summary(working: 1, moved: 1, blocked: 1) == "1 agent working · 1 task moved today · 1 blocked")
        #expect(TeamToday.summary(working: 0, moved: 0, blocked: 0) == "No agents working")
        #expect(TeamToday.summary(working: 2, moved: 0, blocked: 4) == "2 agents working · 4 blocked")
        #expect(TeamToday.summary(working: 0, moved: 5, blocked: 0) == "No agents working · 5 tasks moved today")
    }

    @Test func whoNeedsHelpIsNamedAndComesFirst() {
        #expect(TeamToday.stuckLine([]) == nil)
        #expect(TeamToday.stuckLine(["Ridge"])?.title == "Ridge needs help")
        #expect(TeamToday.stuckLine(["Ridge", "Mica"])?.title == "2 agents need help")
        #expect(TeamToday.stuckLine(["Ridge", "Mica"])?.detail == "Ridge and Mica")
        let company = Company(id: "c", name: "C", issuePrefix: "C")
        let rows = [("Ada", "idle"), ("Mica", "running"), ("Ridge", "error")].map { name, status in
            AgentRow(company: company, agent: Agent(id: name, name: name, title: nil, role: nil, status: status, reportsTo: nil), tasks: [], isLead: false)
        }
        #expect(TeamToday.ordered(rows).map(\.agent.name) == ["Ridge", "Mica", "Ada"])
    }

    @Test func movedTodayCountsTodaysUpdatesOnly() async {
        let now = ISO8601DateFormatter().string(from: Date())
        transport.on("GET /api/companies/c1/agents", json: "[]")
        transport.on("GET /api/companies/c1/issues", json: """
        [{"id":"t1","companyId":"c1","identifier":"GRE-1","title":"Today","description":null,"status":"todo","priority":"low",
          "assigneeAgentId":null,"assigneeUserId":null,"executionRunId":null,"updatedAt":"\(now)","lastActivityAt":null},
         {"id":"t2","companyId":"c1","identifier":"GRE-2","title":"Old","description":null,"status":"todo","priority":"low",
          "assigneeAgentId":null,"assigneeUserId":null,"executionRunId":null,"updatedAt":"2020-12-01T10:00:00.000Z","lastActivityAt":null}]
        """)
        let inbox = InboxModel(session: session)
        #expect(TeamToday.movedToday(inbox) == 0)
        await inbox.load()
        #expect(TeamToday.movedToday(inbox) == 1)
    }

    @Test func teamCardIsFoldedByDefaultAndSavedOnlyOnTap() {
        let defaults = UserDefaults.fresh
        var writes = 0
        let watch = NotificationCenter.default.addObserver(forName: UserDefaults.didChangeNotification, object: defaults, queue: nil) { _ in writes += 1 }
        defer { NotificationCenter.default.removeObserver(watch) }
        for _ in 0 ..< 3 { #expect(TeamToday.isOpen(defaults) == false) }
        #expect(writes == 0)
        #expect(TeamToday.toggle(false, defaults: defaults) == true)
        #expect(writes == 1)
        #expect(TeamToday.isOpen(defaults))
        #expect(TeamToday.toggle(true, defaults: defaults) == false)
        #expect(TeamToday.isOpen(defaults) == false)
    }

    @Test func headerPutsJohnFirstAndAgentsLast() {
        #expect(TodayBrief.sentence(decisions: 2, working: 3, blocked: 1, unread: 1, sessions: 2)
            == "2 decisions wait on you, 1 unread message, 2 focus sessions are open, 3 agents are working and 1 task is blocked.")
        #expect(TodayBrief.sentence(decisions: 0, working: 0, blocked: 0, unread: 0, sessions: 1) == "1 focus session is open.")
        #expect(TodayBrief.sentence(decisions: 0, working: 0, blocked: 0, unread: 0, sessions: 0) == "All quiet. Your agents have nothing for you.")
    }

    @Test func pinnedFirstKeepsEachGroupsOrder() {
        let items = [("a", "p2"), ("b", "p1"), ("c", nil), ("d", "p3"), ("e", "p1")]
        let ordered = DeskFilter.pinnedFirst(items, starred: ["p1", "p3"]) { $0.1 }
        #expect(ordered.map(\.0) == ["b", "d", "e", "a", "c"])
        #expect(DeskFilter.pinnedFirst(items, starred: []) { $0.1 }.map(\.0) == ["a", "b", "c", "d", "e"])
    }

    /// Messages' memberships call (already made at launch) carries the starred projects.
    @Test func starredProjectsComeWithTheChatPins() async {
        transport.on("GET /api/companies/c1/resource-memberships/me", json: #"{"starredAgentIds":["ag1"],"starredProjectIds":["pr1","pr3"]}"#)
        transport.on("GET /api/companies/c1/agents", json: "[]")
        transport.on("GET /api/companies/c1/chats", json: "[]")
        transport.on("GET /api/companies/c1/team-chats", json: "[]")
        transport.on("GET /api/sidebar-preferences", json: "{}")
        let model = ConversationsModel(session: session)
        await model.load()
        #expect(model.starredProjects == ["pr1", "pr3"])
        #expect(transport.sent.filter { $0.url?.path().hasSuffix("/resource-memberships/me") == true }.count == 1)
    }

    @Test func pickUpPutsPinnedSessionsFirst() async throws {
        transport.on("GET /api/companies/c1/issues", json: "[" + [
            Self.task("s1", project: "pr1", age: 10),
            Self.task("s2", project: "pr2", age: 100),
            Self.task("s3", project: "pr2", age: 500),
        ].joined(separator: ",") + "]")
        transport.on("GET /api/companies/c1/projects", json: "[\(Self.project("pr1")),\(Self.project("pr2"))]")
        transport.on("/comments", json: "[]")
        let model = PickUpModel(session: session)
        await model.load()
        #expect(model.shown.map(\.id) == ["s1", "s2", "s3"])
        #expect(model.shown(pinned: ["pr2"]).map(\.id) == ["s2", "s3", "s1"])
        #expect(model.shown(pinned: []).map(\.id) == ["s1", "s2", "s3"])
    }

    static func task(_ id: String, project: String, age: TimeInterval) -> String {
        let at = ISO8601DateFormatter().string(from: Date().addingTimeInterval(-age))
        return """
        {"id":"\(id)","companyId":"c1","identifier":"GRE-\(id)","title":"Session \(id)","description":null,"status":"todo","priority":"low",
         "assigneeAgentId":"ag1","assigneeUserId":null,"executionRunId":null,"updatedAt":"\(at)","lastActivityAt":"\(at)",
         "isUnreadForMe":false,"projectId":"\(project)","parentId":null,"originKind":"manual","createdByUserId":"u1"}
        """
    }

    static func project(_ id: String) -> String {
        ##"{"id":"\##(id)","urlKey":null,"name":"Project \##(id)","description":null,"status":"in_progress","leadAgentId":"ag1","targetDate":null,"color":"#10B981","taskCount":1,"doneTaskCount":0,"archivedAt":null,"updatedAt":null}"##
    }
}
