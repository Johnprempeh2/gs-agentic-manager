import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct DecisionsTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    static func card(
        id: String, severity: String, at: String, actions: String, recommendation: String = "null", atDesk: String = "null"
    ) -> String {
        """
        {"id":"\(id)","kind":"approval","task":null,"title":"T \(id)","decision":"Decide \(id)",
         "why":{"text":"Why","waitingSince":"\(at)"},"recommendation":\(recommendation),"questions":[],
         "reason":"r","waiting":null,"nextStep":"n","severity":"\(severity)","activityAt":"\(at)",
         "actions":\(actions),"atDesk":\(atDesk)}
        """
    }

    static let approve = """
    {"id":"approve","label":"Approve","description":"d","recommended":false,"disabledReason":null,"type":"request",
     "requests":[{"method":"POST","path":"/approvals/ap1/approve","body":{"decisionNote":null}}],"href":null,"input":null}
    """
    static let reject = """
    {"id":"reject","label":"Reject","description":"d","recommended":false,"disabledReason":null,"type":"request",
     "requests":[{"method":"POST","path":"/issues/i1/comments","body":{"reopen":true},"clientRequestId":true}],"href":null,
     "input":{"field":"body","type":"text","label":"Why not?","required":true,"options":null}}
    """
    static let notNow = """
    {"id":"not_now","label":"Not now","description":"d","recommended":false,"disabledReason":null,"type":"request",
     "requests":[{"method":"POST","path":"/issues/i1/snooze","body":{}}],"href":null,"input":null}
    """

    static func feed(_ cards: [String]) -> String {
        #"{"count":\#(cards.count),"assignableAgents":[{"id":"ag1","name":"Everest"}],"cards":[\#(cards.joined(separator: ","))]}"#
    }

    @Test func ordersBySeverityThenNewestAndKeepsDeskCardsApart() async {
        transport.on("GET /api/companies/c1/decisions-feed", json: Self.feed([
            Self.card(id: "low", severity: "low", at: "2026-12-15T12:00:00.000Z", actions: "[]"),
            Self.card(id: "old-high", severity: "high", at: "2026-12-14T12:00:00.000Z", actions: "[]"),
            Self.card(id: "new-high", severity: "high", at: "2026-12-15T11:00:00.000Z", actions: "[]"),
            Self.card(id: "desk", severity: "critical", at: "2026-12-15T11:00:00.000Z", actions: "[]", atDesk: #"{"command":"gh auth login"}"#),
        ]))
        let model = DecisionsModel(session: session)

        await model.load()

        #expect(model.phoneCards.map(\.card.id) == ["new-high", "old-high", "low"])
        #expect(model.deskCards.map(\.card.id) == ["desk"])
        #expect(model.count == 3)
        #expect(model.phoneCards.first?.agents.map(\.name) == ["Everest"])
    }

    @Test func picksTheRecommendedActionAsTheOneFilledButton() throws {
        let json = Self.card(
            id: "a", severity: "high", at: "2026-12-15T12:00:00.000Z",
            actions: "[\(Self.approve),\(Self.reject),\(Self.notNow)]",
            recommendation: #"{"by":null,"text":"Reject it","actionId":"reject"}"#
        )
        let card = try GSAMClient.decoder.decode(DecisionCard.self, from: Data(json.utf8))
        #expect(card.primaryAction?.id == "reject")
        #expect(card.notNowAction?.id == "not_now")
        #expect(card.otherActions.map(\.id) == ["approve"])

        let plain = try GSAMClient.decoder.decode(DecisionCard.self, from: Data(Self.card(
            id: "b", severity: "high", at: "2026-12-15T12:00:00.000Z", actions: "[\(Self.notNow),\(Self.reject),\(Self.approve)]"
        ).utf8))
        #expect(plain.primaryAction?.id == "approve")
    }

    @Test func anActionSendsTheServersRequestWithTheAnswerAndDropsTheCard() async throws {
        transport.on("GET /api/companies/c1/decisions-feed",
                     .init(body: Self.feed([Self.card(id: "a", severity: "high", at: "2026-12-15T12:00:00.000Z", actions: "[\(Self.reject)]")])),
                     .init(body: Self.feed([])))
        transport.on("POST /api/issues/i1/comments", json: "{}")
        let model = DecisionsModel(session: session)
        await model.load()
        let decision = try #require(model.phoneCards.first)

        let ok = await model.run(decision.card.actions[0], on: decision, value: "Not this week")

        #expect(ok)
        #expect(model.phoneCards.isEmpty)
        let post = try #require(transport.sent.first { $0.httpMethod == "POST" })
        #expect(post.url?.path() == "/api/issues/i1/comments")
        let body = try #require(try JSONSerialization.jsonObject(with: post.httpBody ?? Data()) as? [String: Any])
        #expect(body["body"] as? String == "Not this week")
        #expect(body["reopen"] as? Bool == true)
        #expect((body["clientRequestId"] as? String)?.isEmpty == false)
    }

    @Test func aFailedActionKeepsTheCardAndSaysWhy() async throws {
        transport.on("GET /api/companies/c1/decisions-feed",
                     json: Self.feed([Self.card(id: "a", severity: "high", at: "2026-12-15T12:00:00.000Z", actions: "[\(Self.approve)]")]))
        transport.on("POST /api/approvals/ap1/approve", json: #"{"error":"Approval already resolved"}"#, status: 409)
        let model = DecisionsModel(session: session)
        await model.load()
        let decision = try #require(model.phoneCards.first)

        let ok = await model.run(decision.card.actions[0], on: decision)

        #expect(!ok)
        #expect(model.phoneCards.count == 1)
        #expect(model.actionError?.hasPrefix("Approve did not go through.") == true)
        #expect(model.working.isEmpty)
    }

    // MARK: Undo window

    func loadedApprovals(_ ids: [String] = ["a"]) async -> DecisionsModel {
        transport.on("GET /api/companies/c1/decisions-feed", json: Self.feed(ids.map {
            Self.card(id: $0, severity: "medium", at: "2026-12-15T12:00:00.000Z", actions: "[\(Self.approve)]")
        }))
        transport.on("POST /api/approvals/ap1/approve", json: "{}")
        let model = DecisionsModel(session: session)
        await model.load()
        return model
    }

    var posts: Int { transport.sent.filter { $0.httpMethod == "POST" }.count }

    @Test func aHeldDecisionHidesTheCardAndSendsWhenTheWindowRunsOut() async throws {
        let model = await loadedApprovals()
        model.holdDelay = .milliseconds(30)
        let decision = try #require(model.phoneCards.first)

        model.hold(decision.card.actions[0], on: decision)

        #expect(model.phoneCards.isEmpty)
        #expect(model.held?.decision.id == decision.id)
        #expect(posts == 0)
        await eventually { posts > 0 }
        #expect(posts == 1)
        #expect(model.held == nil)
    }

    @Test func undoBringsTheCardBackAndSendsNothing() async throws {
        let model = await loadedApprovals()
        model.holdDelay = .milliseconds(30)
        let decision = try #require(model.phoneCards.first)

        model.hold(decision.card.actions[0], on: decision)
        #expect(model.undo()?.id == decision.id)
        // Deliberate fixed pause: well past the 30 ms hold, so a send would have gone.
        try await Task.sleep(for: .milliseconds(300))

        #expect(posts == 0)
        #expect(model.held == nil)
        #expect(model.phoneCards.map(\.id) == [decision.id])
    }

    @Test func flushSendsNowAndOnlyOnce() async throws {
        let model = await loadedApprovals(["a", "b"])
        model.holdDelay = .milliseconds(40)
        let first = try #require(model.phoneCards.first)
        let second = try #require(model.phoneCards.last)

        model.hold(first.card.actions[0], on: first)
        // A newer hold sends the earlier one at once rather than dropping it.
        model.hold(second.card.actions[0], on: second)
        #expect(model.held?.decision.id == second.id)
        await model.flush()?.value
        #expect(model.flush() == nil)
        await eventually { posts >= 2 }
        // Deliberate fixed pause: well past the 40 ms hold, so a third send would have gone.
        try await Task.sleep(for: .milliseconds(300))

        #expect(posts == 2)
        #expect(model.held == nil)
    }

    @Test func waitingAgeUsesWaitingSinceLikeToday() throws {
        let card = try GSAMClient.decoder.decode(DecisionCard.self, from: Data(Self.card(
            id: "a", severity: "low", at: "2026-12-15T12:00:00.000Z", actions: "[]"
        ).utf8))
        let now = try #require(card.why.waitingSince).addingTimeInterval(2 * 3600 + 120)
        #expect(card.waitingLabel(now: now).hasPrefix("Waiting 2"))
        #expect(!card.waitingLabel(now: now).contains("ago"))
    }
}
