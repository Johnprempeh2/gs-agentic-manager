import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct BlockedTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))
        )
    }

    private func item(_ id: String, owner: String, user: String? = nil, tidy: String? = nil) -> String {
        #"{"issue":{"id":"\#(id)","identifier":null,"title":"\#(id)","status":"blocked"},"waitingSince":null,"owner":{"type":"\#(owner)","agentId":null,"userId":\#(user.map { "\"\($0)\"" } ?? "null")},"tidyReason":\#(tidy.map { "\"\($0)\"" } ?? "null")}"#
    }

    @Test func listsEachTaskOnceUnderWhoCanMoveIt() async throws {
        let items = [item("root", owner: "board"), item("held", owner: "board"), item("mine", owner: "user", user: "me"),
                     item("theirs", owner: "user", user: "them"), item("agent", owner: "agent"), item("free", owner: "nobody"),
                     item("done", owner: "nobody", tidy: "waiting_on_finished_work")]
        transport.on("GET /api/companies/c1/blocked-work", json: """
        {"totalBlocked":7,"oldestWaitingSince":null,"truncated":false,"items":[\(items.joined(separator: ","))],
         "rootCauses":[{"issue":{"id":"root","identifier":null,"title":"root","status":"blocked"},"owner":{"type":"board","agentId":null,"userId":null},
                        "action":"Pay for it.","heldIssueIds":["held"],"oldestWaitingSince":null}]}
        """)
        transport.on("GET /api/companies/c2/blocked-work", json: Fixtures.emptyBlocked)
        let model = BlockedModel(session: session)

        await model.load()

        #expect(model.roots.map(\.cause.action) == ["Pay for it."])
        let groups = model.groups(me: "me")
        #expect(groups.map(\.group) == [.you, .ready, .nobody, .people, .agents])
        #expect(groups.map { $0.items.map(\.item.id) } == [["mine"], ["done"], ["free"], ["theirs"], ["agent"]])
    }

    /// An older server sends no causes: every task is in a group.
    @Test func withoutCausesNothingIsLost() async {
        transport.on("GET /api/companies/c1/blocked-work", json: #"{"totalBlocked":1,"oldestWaitingSince":null,"truncated":false,"items":[\#(item("a", owner: "board"))]}"#)
        transport.on("GET /api/companies/c2/blocked-work", json: Fixtures.emptyBlocked)
        let model = BlockedModel(session: session)

        await model.load()

        #expect(model.roots.isEmpty)
        #expect(model.groups(me: nil).flatMap { $0.items.map(\.item.id) } == ["a"])
    }

    /// No answer is not "Nothing is blocked".
    @Test func aFailedLoadSaysSoUntilOneWorks() async {
        transport.on("GET /api/companies/c1/blocked-work", .init(status: 500), .init(body: Fixtures.blocked))
        transport.on("GET /api/companies/c2/blocked-work", json: Fixtures.emptyBlocked)
        let model = BlockedModel(session: session)

        #expect(model.knownTotal == nil)
        await model.load()
        #expect(model.loaded && model.failed && model.knownTotal == nil)

        await model.load()
        #expect(!model.failed && model.knownTotal == 1)
    }

    /// Today's other two numbers: zero is only said when it is known.
    @Test func todaysNumbersAreUnknownUntilTheyLoad() async {
        for company in ["c1", "c2"] {
            transport.on("GET /api/companies/\(company)/decisions-feed", .init(status: 500), .init(body: #"{"count":0,"assignableAgents":[],"cards":[]}"#))
            transport.on("GET /api/companies/\(company)/agents", .init(status: 500), .init(body: "[]"))
            transport.on("GET /api/companies/\(company)/issues", json: "[]")
        }
        let decisions = DecisionsModel(session: session), agents = AgentsModel(session: session)
        #expect(decisions.knownCount == nil && agents.knownWorking == nil)

        await decisions.load()
        await agents.load()
        #expect(decisions.knownCount == nil && agents.knownWorking == nil)

        // The first failure may stop the second company's question before it is sent.
        for _ in 0..<2 { await decisions.load(); await agents.load() }
        #expect(decisions.knownCount == 0 && agents.knownWorking == 0)
    }
}
