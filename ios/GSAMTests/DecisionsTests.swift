import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite(.timeLimit(.minutes(5))) struct DecisionsTests {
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

    /// GRE-9516: these tests waited out a real 30 ms window, then gave up after
    /// 15 s of wall clock; a CI runner that stalled every test for about 40 s
    /// failed the first one on each run. The window is now run out by hand
    /// and the tests await the window and the send, so no clock decides.
    @Test func aHeldDecisionHidesTheCardAndSendsWhenTheWindowRunsOut() async throws {
        let model = await loadedApprovals()
        let timer = HoldTimer()
        model.holdTimer = { try await timer.sleep($0) }
        let decision = try #require(model.phoneCards.first)

        model.hold(decision.card.actions[0], on: decision)
        let window = try #require(model.holdTask)

        #expect(model.phoneCards.isEmpty)
        #expect(model.held?.decision.id == decision.id)
        #expect(posts == 0)
        timer.runOut()
        await window.value
        await model.sending?.value
        #expect(posts == 1)
        #expect(model.held == nil)
    }

    @Test func undoBringsTheCardBackAndSendsNothing() async throws {
        let model = await loadedApprovals()
        let timer = HoldTimer()
        model.holdTimer = { try await timer.sleep($0) }
        let decision = try #require(model.phoneCards.first)

        model.hold(decision.card.actions[0], on: decision)
        let window = try #require(model.holdTask)
        #expect(model.undo()?.id == decision.id)
        // The window runs out after the undo: nothing may go.
        timer.runOut()
        await window.value

        #expect(model.sending == nil)
        #expect(posts == 0)
        #expect(model.held == nil)
        #expect(model.phoneCards.map(\.id) == [decision.id])
    }

    @Test func flushSendsNowAndOnlyOnce() async throws {
        let model = await loadedApprovals(["a", "b"])
        let timer = HoldTimer()
        model.holdTimer = { try await timer.sleep($0) }
        let first = try #require(model.phoneCards.first)
        let second = try #require(model.phoneCards.last)

        model.hold(first.card.actions[0], on: first)
        let firstWindow = try #require(model.holdTask)
        // A newer hold sends the earlier one at once rather than dropping it.
        model.hold(second.card.actions[0], on: second)
        let firstSend = try #require(model.sending)
        let secondWindow = try #require(model.holdTask)
        #expect(model.held?.decision.id == second.id)
        await model.flush()?.value
        #expect(model.flush() == nil)
        await firstSend.value
        // Both windows run out after their sends: no third send.
        timer.runOut()
        await firstWindow.value
        await secondWindow.value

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

/// The Undo window's timer, run by the test: no window runs out until
/// `runOut()`, and every one started after it runs out at once.
final class HoldTimer: @unchecked Sendable {
    private let lock = NSLock()
    private var ranOut = false
    private var waiting: [CheckedContinuation<Void, Never>] = []

    func sleep(_ duration: Duration) async throws {
        await withCheckedContinuation { continuation in
            let now = lock.withLock { () -> Bool in
                if ranOut { return true }
                waiting.append(continuation)
                return false
            }
            if now { continuation.resume() }
        }
    }

    func runOut() {
        let all = lock.withLock { () -> [CheckedContinuation<Void, Never>] in
            ranOut = true
            defer { waiting = [] }
            return waiting
        }
        for continuation in all { continuation.resume() }
    }
}
