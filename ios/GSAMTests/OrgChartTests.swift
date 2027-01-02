import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct OrgChartTests {
    let transport = FakeTransport()

    func agent(_ id: String, _ reportsTo: String?, role: String? = nil, status: String = "idle") -> Agent {
        Agent(id: id, name: id, title: nil, role: role, status: status, reportsTo: reportsTo)
    }

    @Test func treeRunsFromTheTopOfTheLeadsChainWithOrphansUnderNoManager() {
        let members = [
            agent("everest", nil, role: "ceo"), agent("mica", "everest"), agent("quill", "mica"),
            agent("ridge", "everest"), agent("sable", "gone"), agent("hermes", nil), agent("helper", "hermes"),
        ]
        let chart = OrgChart.build(members, leadId: "everest")
        #expect(chart.tree.map(\.id) == ["everest", "mica", "quill", "ridge"])
        #expect(chart.tree.map(\.depth) == [0, 1, 2, 1])
        #expect(chart.unmanaged.map(\.id) == ["sable", "hermes", "helper"])
        #expect(chart.unmanaged.map(\.depth) == [0, 0, 1])

        // A lead lower down still shows the whole chain above it.
        #expect(OrgChart.build(members, leadId: "quill").tree.first?.id == "everest")
    }

    @Test func loopsEndAndEveryoneIsPlacedOnce() {
        let members = [
            agent("a", "b"), agent("b", "c"), agent("c", "a"), agent("self", "self"),
            agent("lead", nil), agent("x", "y"), agent("y", "x"),
        ]
        let chart = OrgChart.build(members, leadId: "a")
        #expect(Set(chart.tree.map(\.id)) == ["a", "b", "c"])
        #expect(chart.tree.count == 3)
        let all = (chart.tree + chart.unmanaged).map(\.id)
        #expect(all.count == members.count)
        #expect(Set(all) == Set(members.map(\.id)))

        // No lead at all: everyone lands under No manager, still once.
        let none = OrgChart.build(members, leadId: nil)
        #expect(none.tree.isEmpty)
        #expect(none.unmanaged.count == members.count)
    }

    @Test func leadPrefersTheCompanysChoiceWhenItCanChat() {
        let everest = agent("everest", nil, role: "ceo")
        let mica = agent("mica", "everest")
        let paused = agent("paused", "everest", status: "paused")
        let team = [everest, mica, paused, agent("gone", "everest", status: "terminated")]
        #expect(team.lead(preferring: "mica")?.id == "mica")
        #expect(team.lead(preferring: nil)?.id == "everest")
        #expect(team.lead(preferring: "paused")?.id == "everest")
        #expect(team.lead(preferring: "gone")?.id == "everest")
        #expect(team.lead(preferring: "missing")?.id == "everest")
    }

    @Test func companyDecodesWithAndWithoutTheSetting() throws {
        let companies = try GSAMClient.decoder.decode([Company].self, from: Data("""
        [{"id":"c1","name":"G","issuePrefix":"GRE","defaultChatAgentId":"ag2"},{"id":"c2","name":"Old","issuePrefix":null}]
        """.utf8))
        #expect(companies.map(\.defaultChatAgentId) == ["ag2", nil])
    }

    var session: Session {
        Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! GSAMClient.decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! GSAMClient.decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    @Test func makeLeadSavesTheChoiceAndMovesTheLead() async throws {
        transport.on("GET /api/companies/c1/default-chat-agent", json: #"{"agent":null,"source":"lead","defaultChatAgentId":null}"#)
        transport.on("PATCH /api/companies/c1", json: #"{"id":"c1","name":"Greatstone International","issuePrefix":"GRE","defaultChatAgentId":"ag2"}"#)
        transport.on("GET /api/companies/c1/agents", json: AgentsTests.agents)
        transport.on("GET /api/companies/c1/issues", json: "[]")
        let model = AgentsModel(session: session)
        await model.load()
        let mica = try #require(model.row(id: "ag2"))

        try await model.makeLead(mica)

        #expect(model.row(id: "ag2")?.isLead == true)
        #expect(model.row(id: "ag1")?.isLead == false)
        let patch = try #require(transport.sent.first { $0.httpMethod == "PATCH" })
        #expect(patch.url?.path() == "/api/companies/c1")
        let body = try JSONSerialization.jsonObject(with: patch.httpBody ?? Data()) as? [String: String]
        #expect(body == ["defaultChatAgentId": "ag2"])
    }

    @Test func anOlderServerSaysItNeedsAnUpdateAndNothingChanges() async throws {
        transport.on("GET /api/companies/c1/default-chat-agent", json: #"{"error":"Not found"}"#, status: 404)
        transport.on("GET /api/companies/c1/agents", json: AgentsTests.agents)
        transport.on("GET /api/companies/c1/issues", json: "[]")
        let model = AgentsModel(session: session)
        await model.load()
        let mica = try #require(model.row(id: "ag2"))

        await #expect(throws: LeadChangeError.serverTooOld) { try await model.makeLead(mica) }

        #expect(LeadChangeError.serverTooOld.localizedDescription == "Your server needs an update to change the lead.")
        #expect(model.row(id: "ag1")?.isLead == true)
        #expect(!transport.sent.contains { $0.httpMethod == "PATCH" })
    }

    @Test func messagesFollowTheNewLead() async throws {
        let session = session
        transport.on("GET /api/companies/c1/default-chat-agent", json: "{}")
        transport.on("PATCH /api/companies/c1", json: "{}")
        transport.on("GET /api/companies/c1/agents", json: AgentsTests.agents)
        transport.on("GET /api/companies/c1/chats", json: "[]")
        transport.on("GET /api/companies/c1/team-chats", json: "[]")
        let model = ConversationsModel(session: session)
        await model.load()
        #expect(model.visible.compactMap(\.agentId) == ["ag1"])

        // Chosen on any page: every copy of the session knows it, and Home does not start again.
        let home = model.session.homeID
        try await session.client.makeLead("ag2", companyId: "c1")
        #expect(session.companies[0].defaultChatAgentId == "ag2" && session.homeID == home)
        await model.load()

        #expect(model.visible.compactMap(\.agentId) == ["ag2"])
        model.pendingAgentId = DeepLink.lead
        #expect(model.takePendingChat()?.agentId == "ag2")
    }
}
