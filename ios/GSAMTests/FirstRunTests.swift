import Foundation
import Testing
import UserNotifications
@testable import GSAM

@MainActor
@Suite struct FirstRunTests {
    static let northwind = Company(id: "c1", name: "Northwind Logistics", issuePrefix: "NWL")
    static let greatstone = Company(id: "c9", name: "Greatstone International", issuePrefix: "GRE")
    static let emptyFeed = #"{"count":0,"assignableAgents":[],"cards":[]}"#
    static let gmail = #"{"connections":[{"id":"a","companyId":"c1","name":"Gmail","authKind":"oauth","status":"active","healthStatus":"ok","enabled":true}]}"#
    static let ceo = #"{"id":"ag1","name":"Atlas","title":"Lead","role":"ceo","status":"idle","reportsTo":null}"#

    let transport = FakeTransport()
    let defaults = UserDefaults.fresh

    func session(_ companies: [Company] = [northwind]) -> Session {
        Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: transport),
            account: Account(user: .init(id: "u1", name: "Ama", email: "ama@example.com"), userId: "u1", companyIds: companies.map(\.id)),
            companies: companies
        )
    }

    func model(_ companies: [Company] = [northwind], alerts: UNAuthorizationStatus = .notDetermined) -> FirstRunModel {
        FirstRunModel(session: session(companies), defaults: defaults, alertStatus: { alerts })
    }

    /// A company's answers; anything left out is empty.
    func serve(_ id: String = "c1", agents: String = "[]", projects: String = "[]", approvals: String = "[]",
               feed: String = emptyFeed, connectors: String = #"{"connections":[]}"#) {
        transport.on("GET /api/companies/\(id)/agents", json: agents)
        transport.on("GET /api/companies/\(id)/projects", json: projects)
        transport.on("GET /api/companies/\(id)/approvals", json: approvals)
        transport.on("GET /api/companies/\(id)/decisions-feed", json: feed)
        transport.on("GET /api/companies/\(id)/tools/connections", json: connectors)
    }

    static func facts(agents: Int = 0, lead: Bool = false, connector: Bool = false, projects: Int = 0, decisions: Int = 0, alerts: Bool = false) -> FirstRunFacts {
        FirstRunFacts(liveAgents: agents, hasLead: lead, hasConnector: connector, projects: projects, decisionsEver: decisions, alertsOn: alerts)
    }

    // MARK: The "new company" rule

    @Test func quickStartsNeverSendAnythingUnseen() {
        let all = QuickStart.groups.flatMap(\.items)
        #expect(all.count == 12)
        #expect(Set(all.map(\.id)).count == all.count)
        for item in all where item.message.contains("raft") || item.message.contains("posts") {
            #expect(item.message.contains("before anything goes out"), "\(item.title)")
        }
    }

    @Test func theRuleForANewCompany() {
        #expect(FirstRun.isNewCompany(Self.facts(), isOwnCompany: false))
        #expect(FirstRun.isNewCompany(Self.facts(agents: 1, lead: true), isOwnCompany: false))
        // Several agents but nobody leads yet: still new.
        #expect(FirstRun.isNewCompany(Self.facts(agents: 4, lead: false), isOwnCompany: false))
        // A team with a lead is under way.
        #expect(!FirstRun.isNewCompany(Self.facts(agents: 2, lead: true), isOwnCompany: false))
        #expect(!FirstRun.isNewCompany(Self.facts(projects: 1), isOwnCompany: false))
        #expect(!FirstRun.isNewCompany(Self.facts(decisions: 1), isOwnCompany: false))
        #expect(!FirstRun.isNewCompany(Self.facts(), isOwnCompany: true))
    }

    @Test func aNewCompanyShowsTheCard() async {
        serve(connectors: Self.gmail)
        let model = model()
        await model.load()
        #expect(model.phase == .steps)
        #expect(model.company?.id == "c1")
        #expect(model.doneCount == 1)
        #expect(model.isDone(.connector))
        #expect(!model.isDone(.lead))
    }

    @Test func anEstablishedCompanyDoesNot() async {
        let team = "[\(Self.ceo),{\"id\":\"ag2\",\"name\":\"Mica\",\"role\":\"designer\",\"status\":\"running\",\"reportsTo\":\"ag1\"}]"
        serve(agents: team, projects: #"[{"id":"p1","name":"Launch"}]"#, approvals: #"[{"id":"ap1"}]"#)
        let model = model()
        await model.load()
        #expect(model.phase == .hidden)
        // The team alone answered: one request, and none again this session.
        #expect(transport.sent.count == 1)
        let before = transport.sent.count
        await model.load()
        #expect(transport.sent.count == before)
    }

    @Test func greatstonesOwnCompanyNeverDoes() async {
        // One agent, nothing else: new by the numbers, but it is Greatstone.
        serve("c9", agents: "[\(Self.ceo)]")
        let model = model([Self.greatstone])
        await model.load()
        #expect(model.phase == .hidden)
        #expect(transport.sent.isEmpty)
    }

    @Test func aCompanyTheServerCannotAnswerForIsLeftAlone() async {
        transport.on("GET /api/companies/c1/agents", json: #"{"error":"down"}"#, status: 500)
        let model = model()
        await model.load()
        #expect(model.phase == .hidden)
    }

    // MARK: Each step from the server

    @Test func theLeadIsADefaultLeadOrACEO() {
        func agent(_ id: String, role: String = "general", status: String = "idle") -> Agent {
            Agent(id: id, name: id, title: nil, role: role, status: status, reportsTo: nil)
        }
        #expect(!FirstRun.hasLead(agents: [], defaultChatAgentId: nil))
        #expect(!FirstRun.hasLead(agents: [agent("a")], defaultChatAgentId: nil))
        #expect(FirstRun.hasLead(agents: [agent("a")], defaultChatAgentId: "a"))
        #expect(FirstRun.hasLead(agents: [agent("a", role: "ceo")], defaultChatAgentId: nil))
        // A default lead that cannot chat, or a gone CEO, does not count.
        #expect(!FirstRun.hasLead(agents: [agent("a", status: "paused")], defaultChatAgentId: "a"))
        #expect(!FirstRun.hasLead(agents: [agent("a", role: "ceo", status: "terminated")], defaultChatAgentId: nil))
    }

    @Test func aConnectorCountsWhenActive() async throws {
        transport.on("GET /api/companies/c1/tools/connections", json: ConnectorsTests.list)
        let all = try await session().client.connectors(companyId: "c1")
        #expect(FirstRun.hasActiveConnector(all))
        let notActive = all.filter { ["Linear", "Netlify", "Notion"].contains($0.name) }
        #expect(!FirstRun.hasActiveConnector(notActive))
        #expect(!FirstRun.hasActiveConnector([]))
    }

    @Test func alertsCountWhenAllowed() {
        #expect(FirstRun.alertsOn(.authorized))
        #expect(FirstRun.alertsOn(.provisional))
        #expect(!FirstRun.alertsOn(.denied))
        #expect(!FirstRun.alertsOn(.notDetermined))
    }

    @Test func eachStepTicksFromTheServer() async {
        serve(agents: "[\(Self.ceo)]", connectors: Self.gmail)
        let model = model(alerts: .authorized)
        await model.load()
        #expect(model.phase == .steps)
        #expect(model.facts?.done == [.lead, .connector, .alerts])
        #expect(model.doneCount == 3)
        #expect(!model.isDone(.project))
    }

    @Test func aChosenLeadComesFromTheCompany() async {
        var company = Self.northwind
        company.defaultChatAgentId = "ag5"
        serve(agents: #"[{"id":"ag5","name":"Juno","role":"general","status":"idle","reportsTo":null}]"#)
        let model = model([company])
        await model.load()
        #expect(model.isDone(.lead))
    }

    @Test func aPastDecisionOrAPendingCardEndsNew() async {
        serve(approvals: #"[{"id":"ap1","status":"approved"}]"#)
        let model = model()
        await model.load()
        #expect(model.phase == .hidden)
    }

    // MARK: Dismiss and done

    @Test func dismissIsKeptPerCompany() async {
        let other = Company(id: "c2", name: "Harbour Foods", issuePrefix: "HAR")
        serve()
        serve("c2")
        let first = model([Self.northwind, other])
        await first.load()
        #expect(first.company?.id == "c1")
        first.dismiss()
        #expect(first.phase == .hidden)
        #expect(defaults.bool(forKey: FirstRunModel.dismissedKey("c1")))

        // A new launch: Northwind stays hidden; the other company still gets it.
        let next = model([Self.northwind, other])
        await next.load()
        #expect(next.company?.id == "c2")
        let northwindOnly = model()
        await northwindOnly.load()
        #expect(northwindOnly.phase == .hidden)
    }

    @Test func startingAProjectKeepsTheCardUntilItIsDone() async {
        // No project at first; one after the New project sheet.
        transport.on("GET /api/companies/c1/projects", .init(body: "[]"), .init(body: #"[{"id":"p1","name":"Launch"}]"#))
        serve()
        let first = model()
        await first.load()
        #expect(first.phase == .steps)
        #expect(!first.isDone(.project))

        // A project ends "new", but the card started: it stays and ticks.
        await first.load()
        #expect(first.phase == .steps)
        #expect(first.isDone(.project))
        #expect(first.doneCount == 1)
    }

    @Test func allDoneShowsYoureSetUpForTheSessionThenGoes() async {
        defaults.set(true, forKey: FirstRunModel.startedKey("c1"))
        serve(agents: "[\(Self.ceo)]", projects: #"[{"id":"p1","name":"Launch"}]"#, connectors: Self.gmail)
        let model = model(alerts: .authorized)
        await model.load()
        #expect(model.phase == .allDone)
        #expect(model.doneCount == 4)
        // Still there for the rest of the session...
        await model.load()
        #expect(model.phase == .allDone)
        // ...and gone on the next launch.
        let next = self.model(alerts: .authorized)
        await next.load()
        #expect(next.phase == .hidden)
    }

    // MARK: The first conversation

    static func task(_ status: String = "todo", agent: String = "ag1") -> String {
        #"{"id":"t1","companyId":"c1","identifier":"NWL-1","title":"GS Agentic Manager onboarding","status":"\#(status)","assigneeAgentId":"\#(agent)","updatedAt":"2026-12-25T10:00:00.000Z"}"#
    }

    @Test func startingAProjectBeginsWithTheLeadsQuestions() async throws {
        serve(agents: "[\(Self.ceo)]")
        transport.on("GET /api/companies/c1/issues", json: "[]")
        transport.on("POST /api/companies/c1/projects", json: #"{"id":"p1","name":"Onboarding"}"#)
        transport.on("POST /api/companies/c1/issues", json: Self.task())
        let model = model()
        await model.load()
        #expect(FirstRunStep.project.action(liveAgents: 1, hasLead: model.facts?.lead != nil) == .firstConversation)
        #expect(await model.startConversation()?.id == "t1")
        // As the website asks for it (ui/src/lib/onboarding-launch.ts).
        let sent = try #require(transport.sent.last { $0.httpMethod == "POST" }?.httpBody)
        let body = try JSONDecoder().decode([String: JSONValue].self, from: sent)
        #expect(body["onboardingFirstTask"] == .bool(true) && body["assigneeAgentId"] == .string("ag1") && body["projectId"] == .string("p1"))
    }

    @Test func theConversationIsOpenedAgainAndNeverStartedInABusyCompany() async throws {
        let client = session().client
        transport.on("GET /api/companies/c1/issues",
                     .init(body: "[\(Self.task())]"), .init(body: "[\(Self.task("done"))]"), .init(body: "[\(Self.task(agent: "gone"))]"),
                     .init(body: "[]"), .init(body: "[\(Self.task())]"))
        #expect(try await client.firstConversation(companyId: "c1", leadId: "ag1")?.id == "t1")
        #expect(try await client.firstConversation(companyId: "c1", leadId: "ag1") == nil, "finished")
        #expect(try await client.firstConversation(companyId: "c1", leadId: "ag1") == nil, "another agent's")
        #expect(try await client.firstConversation(companyId: "c1", leadId: "ag1") == nil, "other work")
        #expect(transport.sent.allSatisfy { $0.httpMethod == "GET" })
    }

    @Test func anOpenQuestionDoesNotEndGetStarted() async {
        func feed(_ kind: String) -> String {
            #"{"count":1,"assignableAgents":[],"cards":[{"id":"q","kind":"\#(kind)","title":"T","decision":"D","why":{"text":"w","waitingSince":null},"recommendation":null,"questions":[],"reason":"r","waiting":null,"nextStep":"n","severity":"medium","activityAt":"2026-12-25T10:00:00.000Z","actions":[],"items":[]}]}"#
        }
        serve(agents: "[\(Self.ceo)]", feed: feed("question"))
        serve("c2", feed: feed("approval"))
        let asked = model()
        await asked.load()
        #expect(asked.phase == .steps)
        let decided = model([Company(id: "c2", name: "Harbour Foods", issuePrefix: "HAR")])
        await decided.load()
        #expect(decided.phase == .hidden)
    }

    // MARK: Where the buttons go

    @Test func stepsAndEmptyScreensRouteToTheRightPlaces() {
        #expect(FirstRunStep.lead.action(liveAgents: 0) == .hireAgent)
        #expect(FirstRunStep.lead.action(liveAgents: 1) == .chooseLead)
        #expect(FirstRunStep.connector.action(liveAgents: 1) == .addConnector)
        #expect(FirstRunStep.project.action(liveAgents: 1) == .newProject)
        #expect(FirstRunStep.alerts.action(liveAgents: 1) == .turnOnAlerts)

        #expect(FirstRunAction.chooseLead.link(prefix: "NWL") == .settings("lead"))
        #expect(FirstRunAction.hireAgent.link(prefix: "NWL") == .settings("hire"))
        #expect(FirstRunAction.addConnector.link(prefix: "NWL") == .settings("add-connector"))
        #expect(FirstRunAction.invite.link(prefix: "NWL") == .settings("invites"))
        #expect(FirstRunAction.newProject.link(prefix: "NWL") == nil)

        // Messages: hire with no agents, else pick the lead.
        #expect(FirstRun.messagesAction(hasAgents: false) == .hireAgent)
        #expect(FirstRun.messagesAction(hasAgents: true) == .chooseLead)
        // Decisions: alerts only while they are off.
        #expect(FirstRun.decisionsAction(alertsOn: false) == .turnOnAlerts)
        #expect(FirstRun.decisionsAction(alertsOn: true) == nil)

        // The links land: the Default lead page, and Settings › Connectors › Add.
        #expect(SettingsView.path(forSection: "lead") == [.lead])
        #expect(AppLink(href: "gsam://settings/add-connector") == .settings("add-connector"))
        #expect(SettingsView.path(forSection: "add-connector") == [.connectors, .connectorCatalog])
        #expect(SettingsView.path(forSection: nil).isEmpty)
    }
}
