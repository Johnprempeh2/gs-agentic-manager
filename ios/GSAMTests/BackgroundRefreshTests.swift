import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct BackgroundRefreshTests {
    let transport = FakeTransport()
    let now = Date(timeIntervalSince1970: 1_800_000_000)
    var client: GSAMClient { GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport) }

    @Test func loadsTheTeamAndDecisionsAndBuildsTheActivityState() async {
        transport.on("GET /api/companies/c1/agents", json: AgentsTests.agents)
        transport.on("GET /api/companies/c1/issues", json: AgentsTests.tasks)
        transport.on("GET /api/companies/c1/decisions-feed", json: NotificationActionTests.feed(
            DecisionAlertsTests.json("k1"), DecisionAlertsTests.json("k2"), DecisionAlertsTests.json("k3", desk: true)
        ))
        transport.on("/agents", json: "[]")
        transport.on("/issues", json: "[]")
        transport.on("/decisions-feed", json: NotificationActionTests.feed())
        transport.on("GET /api/companies", json: Fixtures.companies)

        let outcome = await BackgroundRefresh.load(client: client, now: now)

        guard case let .refreshed(rows, decisions, state) = outcome else {
            Issue.record("Expected refreshed, got \(outcome)")
            return
        }
        #expect(rows.map(\.agent.name) == ["Everest", "Mica", "Zed"])
        #expect(decisions.count == 3)
        // Desk cards are not counted: the same number as the badge.
        #expect(state.decisions == 2)
        #expect(state.working == 1)
        #expect(state.workers.map(\.task) == ["Header"])
        #expect(state.lead == "E")
        #expect(state.updatedAt == now)
    }

    @Test func noNetworkFinishesQuietly() async {
        transport.on("GET /api/companies", FakeTransport.Reply(error: URLError(.notConnectedToInternet)))

        let outcome = await BackgroundRefresh.load(client: client, now: now)

        guard case .offline = outcome else {
            Issue.record("Expected offline, got \(outcome)")
            return
        }
    }

    @Test func aSignedOutTokenEndsTheActivity() async {
        transport.on("/agents", json: AgentsTests.agents)
        transport.on("/issues", json: "[]")
        transport.on("/decisions-feed", json: #"{"error":"Unauthorized"}"#, status: 401)
        transport.on("GET /api/companies", json: Fixtures.companies)

        let outcome = await BackgroundRefresh.load(client: client, now: now)

        guard case .signedOut = outcome else {
            Issue.record("Expected signedOut, got \(outcome)")
            return
        }
    }
}
