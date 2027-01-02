import Foundation
import Testing
import WidgetKit
@testable import GSAM

/// The widgets' rules (GSAMWidgets/WidgetShared.swift, also built into the app)
/// and the app's side of their links.
@MainActor
@Suite struct WidgetsTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    static func card(_ id: String, kind: String, severity: String, actions: String = "[\(DecisionsTests.approve)]") -> String {
        """
        {"id":"\(id)","kind":"\(kind)","title":"T \(id)","severity":"\(severity)","recommendation":null,"waiting":null,
         "actions":\(actions),"atDesk":null}
        """
    }

    func cards(_ json: [String]) throws -> [WCard] {
        try JSONDecoder().decode([WCard].self, from: Data("[\(json.joined(separator: ","))]".utf8))
    }

    @Test func theGalleryShowsTheButtonsItPromises() throws {
        let sample = try #require(WCard.sample)
        #expect(sample.widgetOneTap?.label == "Approve")
        #expect(sample.widgetNotNow?.label == "Not now")
        #expect(!sample.opensReview && !sample.isQuestion)
    }

    @Test func aWidgetSaysWhereItIs() {
        #expect(WidgetsSettingsView.places([.systemSmall, .systemMedium]) == "On your Home Screen")
        #expect(WidgetsSettingsView.places([.accessoryInline]) == "On your Lock Screen")
        #expect(WidgetsSettingsView.places([.systemLarge, .accessoryCircular]) == "On your Home and Lock Screens")
        #expect(WidgetsSettingsView.places([]) == nil)
    }

    @Test func deepLinksRoundTrip() {
        for link in [DeepLink.decisions, .inbox, .messages, .tasks, .today, .agent("ag-1"), .agent(DeepLink.lead)] {
            #expect(DeepLink(url: link.url) == link)
        }
        #expect(DeepLink.agent("ag1").url.absoluteString == "gsam://agent/ag1")
        #expect(DeepLink(url: URL(string: "gsam://agent")!) == .messages)
        #expect(DeepLink(url: URL(string: "gsam://whatever")!) == .today)
    }

    @Test func approvalsWidgetKeepsOnlyApprovalsMostUrgentFirst() throws {
        let all = try cards([
            Self.card("q", kind: "question", severity: "critical"),
            Self.card("a-low", kind: "approval", severity: "low"),
            Self.card("a-high", kind: "approval", severity: "high"),
        ])
        #expect(WCard.ordered(all).filter(\.isApproval).map(\.id) == ["a-high", "a-low"])
    }

    @Test func oneTapFromAWidgetOnlyForLowAndMediumStakes() throws {
        let all = try cards([
            Self.card("low", kind: "approval", severity: "low"),
            Self.card("medium", kind: "approval", severity: "medium"),
            Self.card("high", kind: "approval", severity: "high"),
            Self.card("critical", kind: "approval", severity: "critical"),
            Self.card("typed", kind: "approval", severity: "low", actions: "[\(DecisionsTests.reject)]"),
        ])
        #expect(all.filter { $0.widgetOneTap != nil }.map(\.id) == ["low", "medium"])
    }

    @Test func leadIsTheCeoEvenWhenAnotherAgentHasNoManagerAndIsListedFirst() {
        // John's Today showed Hermes: a second top-level agent listed before Everest.
        let hermes = Agent(id: "h", name: "Hermes", title: nil, role: "general", status: "idle", reportsTo: nil)
        let everest = Agent(id: "e", name: "Everest", title: nil, role: "ceo", status: "idle", reportsTo: nil)
        let mica = Agent(id: "m", name: "Mica", title: nil, role: "engineer", status: "idle", reportsTo: "e")
        #expect([hermes, everest, mica].lead?.name == "Everest")
        // With no ceo, the top of the chart with the most reports.
        let plain = [hermes, Agent(id: "e", name: "Everest", title: nil, role: nil, status: "idle", reportsTo: nil), mica]
        #expect(plain.lead?.name == "Everest")
    }

    @Test func widgetsShowHowAnAgentIs() {
        func path(_ status: String, _ url: String) -> String? {
            WAgent(id: "a", name: "A", title: nil, status: status, reportsTo: nil, avatarUrl: url).avatarPath
        }
        let gem = "/api/agent-avatars/gem-v1/gs-lime/refined.round.rest.png"
        #expect(path("idle", gem) == gem + "?size=96&scale=2")
        #expect(path("paused", gem) == "/api/agent-avatars/gem-v1/gs-lime/refined.round.sleepy.png?size=96&scale=2")
        #expect(path("error", gem)?.contains("refined.round.confused.png?") == true)
        #expect(path("running", gem)?.contains("refined.round.working.png?") == true)
        #expect(path("paused", "/api/assets/p1/content")?.hasPrefix("/api/assets/p1/content?") == true)
    }

    @Test func leadIsTheLiveAgentNobodyManagesAndStatusSaysWhatItIsOn() throws {
        let agents = try JSONDecoder().decode([WAgent].self, from: Data("""
        [{"id":"old","name":"Old","status":"terminated","reportsTo":null},
         {"id":"ag2","name":"Mica","status":"running","reportsTo":"ag1"},
         {"id":"ag1","name":"Everest","status":"paused","reportsTo":null}]
        """.utf8))
        let tasks = [
            WTask(id: "t1", title: "Logo", status: "todo", assigneeAgentId: "ag2", executionRunId: "run1"),
            WTask(id: "t2", title: "Homepage", status: "in_progress", assigneeAgentId: "ag2", executionRunId: nil),
        ]
        #expect(WAgent.lead(of: agents)?.name == "Everest")
        #expect(agents[1].statusLine(task: WTask.current(for: "ag2", in: tasks)) == "Working on Homepage")
        #expect(agents[1].statusLine(task: WTask.current(for: "ag2", in: [tasks[0]])) == "Working on Logo")
        #expect(agents[2].statusLine(task: nil) == "Paused")
    }

    @Test func agentLinkOpensThatChatOrTheLeads() async {
        transport.on("GET /api/companies/c1/agents", json: MessagesTests.agents)
        transport.on("GET /api/companies/c1/chats", json: MessagesTests.agentChats)
        transport.on("GET /api/companies/c1/team-chats", json: MessagesTests.teamChats)
        let model = ConversationsModel(session: session)

        model.pendingAgentId = "ag2"
        #expect(model.takePendingChat() == nil, "waits until agents are loaded")
        await model.load()
        #expect(model.takePendingChat()?.issueId == "chat2")
        #expect(model.pendingAgentId == nil)

        model.pendingAgentId = "everest"
        #expect(model.takePendingChat()?.name == "Everest", "the website's link to a chat")
        #expect(ConversationsModel.urlKey(" Data & Ops (EU) ") == "data-ops-eu")

        model.pendingAgentId = "chat:chat2"
        #expect(model.takePendingChat()?.agentId == "ag2", "a message alert knows only the chat's task")

        model.pendingAgentId = DeepLink.lead
        #expect(model.takePendingChat()?.name == "Everest")
    }

    @Test func aChatWithAnAgentHiredAMomentAgoOpens() async {
        let hired = MessagesTests.agents.replacingOccurrences(of: "[{\"id\":\"ag1\"", with: #"[{"id":"ag9","name":"Sage","role":"general","status":"idle"},{"id":"ag1""#)
        transport.on("GET /api/companies/c1/agents", .init(body: MessagesTests.agents), .init(body: hired))
        transport.on("GET /api/companies/c1/chats", json: MessagesTests.agentChats)
        transport.on("GET /api/companies/c1/team-chats", json: MessagesTests.teamChats)
        let model = ConversationsModel(session: session)
        model.pendingAgentId = "ag9"
        #expect(await model.findPendingChat() == nil)
        #expect(model.pendingAgentId == "ag9", "still loading: it waits")

        await model.load()
        #expect(await model.findPendingChat()?.name == "Sage", "not in the list yet, so it asks again")

        model.pendingAgentId = "nobody"
        #expect(await model.findPendingChat() == nil)
        #expect(model.pendingAgentId == nil, "asks once, then gives up")
    }

    @Test func theFirstAgentLeads() {
        func agent(_ status: String) -> Agent {
            Agent(id: status, name: "A", title: nil, role: "general", status: status, reportsTo: nil)
        }
        #expect(HireDraft.isFirst(in: []))
        #expect(HireDraft.isFirst(in: [agent("terminated")]))
        #expect(!HireDraft.isFirst(in: [agent("terminated"), agent("idle")]))
    }
}
