import Foundation
import Testing
import UIKit
@testable import GSAM

/// APP-17: Answer opens a native checklist of the card's asks, not the chat.
@MainActor
@Suite struct AnswerChecklistTests {
    let transport = FakeTransport()

    static func item(_ id: String, _ kind: String, issue: String = "i1") -> String {
        """
        {"id":"att-\(id)","companyId":"c1","sourceKind":"issue_thread_interaction",
         "subject":{"kind":"interaction","id":"\(id)","metadata":{"kind":"\(kind)","issueId":"\(issue)"}},
         "relatedIssue":{"id":"\(issue)"},"whyNow":"w","severity":"medium","activityAt":"2026-12-17T08:00:00.000Z"}
        """
    }

    static func decision(severity: String = "medium", items: [String]) throws -> CompanyDecision {
        let json = DecisionsTests.card(id: "q", severity: severity, at: "2026-12-17T08:00:00.000Z",
                                       actions: "[\(QuestionAnswerTests.openLink),\(DecisionsTests.notNow)]")
            .replacingOccurrences(of: #""kind":"approval""#, with: #""kind":"question""#)
            .replacingOccurrences(of: #""atDesk":null}"#, with: #""atDesk":null,"items":[\#(items.joined(separator: ","))]}"#)
        let card = try GSAMClient.decoder.decode(DecisionCard.self, from: Data(json.utf8))
        let company = try GSAMClient.decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]
        return CompanyDecision(company: company, card: card, agents: [])
    }

    /// Every kind the feed can raise as a question, as `GET /issues/:id/interactions` sends it.
    static let interactions = """
    [{"id":"int-q","kind":"ask_user_questions","status":"pending","payload":{"questions":[{"id":"q1","prompt":"Go?","options":[{"id":"y","label":"Yes"}]}]}},
     {"id":"int-c","kind":"request_confirmation","status":"pending","payload":{"version":1,"prompt":"Ship it?","acceptLabel":"Ship","rejectLabel":"Hold",
       "rejectRequiresReason":true,"allowDeclineReason":true,"detailsMarkdown":"Because.","target":null,"atDesk":null}},
     {"id":"int-b","kind":"request_checkbox_confirmation","status":"pending","payload":{"version":1,"prompt":"Which?",
       "options":[{"id":"a","label":"A","description":null},{"id":"b","label":"B"}],"defaultSelectedOptionIds":["a"],"minSelected":1,"maxSelected":null}},
     {"id":"int-t","kind":"suggest_tasks","status":"pending","summary":"Finish the launch.","payload":{"version":1,"defaultParentId":null,"tasks":[
       {"clientKey":"p","title":"Parent","description":null,"priority":"high"},{"clientKey":"c","parentClientKey":"p","title":"Child"},{"clientKey":"x","title":"Other"}]}},
     {"id":"int-v","kind":"request_item_verdicts","status":"pending","payload":{"version":1,"prompt":"Review these","items":[{"id":"i-1","label":"One"},{"id":"i-2","label":"Two"}]}},
     {"id":"int-d","kind":"request_draft_review","status":"pending","payload":{"version":1,"purpose":"Email to Northwind","body":"Hello","subject":"Hi","recipients":["a@b.c"]}},
     {"id":"int-s","kind":"request_steps","status":"pending","payload":{"version":1,"title":"Add the DNS record","why":"Mail needs it.","minutes":5,"risk":"money_or_live",
       "steps":[{"text":"Open the DNS page","link":{"label":"DNS","url":"https://example.com"},"copy":["v=spf1"]}],"secret":null,"progress":{"tickedSteps":[0]}}},
     {"id":"int-desk","kind":"request_confirmation","status":"pending","payload":{"version":1,"prompt":"Run it","atDesk":{"command":"gh auth login"}}},
     {"id":"int-done","kind":"request_confirmation","status":"accepted","payload":{"version":1,"prompt":"Old"}}]
    """

    func client(token: String? = "board-token") -> GSAMClient {
        GSAMClient(baseURL: Fixtures.baseURL, token: token, transport: transport)
    }

    func body(_ request: URLRequest?) -> [String: Any]? {
        guard let data = request?.httpBody else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }

    // MARK: The document it is about

    @Test func aPlanToApproveCanBeReadFromItsApproval() async throws {
        func ask(_ target: String) throws -> AgentQuestionSet {
            let json = #"{"id":"p","kind":"request_checkbox_confirmation","status":"pending","payload":{"version":1,"prompt":"Approve this plan","options":[{"id":"a","label":"A"}],"target":\#(target)}}"#
            return try GSAMClient.decoder.decode(AgentQuestionSet.self, from: Data(json.utf8))
        }
        let plan = try #require(AnswerDocument(try ask(#"{"type":"issue_document","key":"plan","revisionId":"r1","label":"Plan v2"}"#), issueId: "i1"))
        #expect(plan.title == "Read the plan")
        #expect(plan.issueId == "i1")
        let brief = try #require(AnswerDocument(try ask(#"{"type":"issue_document","issueId":"i9","key":"brief","label":"Launch brief"}"#), issueId: "i1"))
        #expect(brief.title == "Read Launch brief")
        #expect(brief.issueId == "i9")
        // A connection to approve is not a document.
        #expect(AnswerDocument(try ask(#"{"type":"custom","key":"connection:gmail","label":"Gmail"}"#), issueId: "i1") == nil)

        transport.on("GET /api/issues/i1/documents/plan", json: #"{"id":"d1","key":"plan","title":"Launch","body":"Go"}"#)
        #expect(try await client().taskDocument(issueId: plan.issueId, key: plan.key).body == "Go")
    }

    /// The card stays in plain words and names one saved version of a document with the exact change.
    @Test func theExactChangeIsTheVersionTheCardNames() async throws {
        func ask(_ extra: String) throws -> AgentQuestionSet {
            let json = #"{"id":"p","kind":"request_confirmation","status":"pending","payload":{"version":1,"prompt":"Change the rule?"\#(extra)}}"#
            return try GSAMClient.decoder.decode(AgentQuestionSet.self, from: Data(json.utf8))
        }
        let change = try #require(AnswerDocument(exactChangeIn: try ask(#","proofDocument":{"key":"exact-change","revisionId":"r1"}"#), issueId: "i1"))
        #expect(change.title == "Open the exact change")
        #expect(change.issueId == "i1")
        #expect(change.revisionId == "r1")
        // Without one, a card looks as it did.
        #expect(AnswerDocument(exactChangeIn: try ask(""), issueId: "i1") == nil)
        #expect(AnswerDocument(exactChangeIn: try ask(#","proofDocument":null"#), issueId: "i1") == nil)

        // Edited since: still the version the card names. Gone: nothing, and never the newest.
        transport.on("GET /api/issues/i1/documents/exact-change/revisions", json: #"[{"id":"r2","body":"Later"},{"id":"r1","body":"Approved"}]"#)
        #expect(try await client().taskDocumentText(issueId: "i1", key: "exact-change", revisionId: "r1") == "Approved")
        #expect(try await client().taskDocumentText(issueId: "i1", key: "exact-change", revisionId: "r0") == nil)
        #expect(!transport.sent.contains { $0.url?.path().hasSuffix("/documents/exact-change") == true })
    }

    // MARK: Decoding

    @Test func decodesEveryKind() throws {
        let all = try GSAMClient.decoder.decode([AgentQuestionSet].self, from: Data(Self.interactions.utf8))
        let byId = Dictionary(uniqueKeysWithValues: all.map { ($0.id, $0) })
        #expect(byId["int-q"]?.openQuestions?.first?.prompt == "Go?")
        #expect(byId["int-c"]?.payload?.acceptLabel == "Ship")
        #expect(byId["int-c"]?.payload?.riskWarning == nil)
        #expect(byId["int-s"]?.payload?.riskWarning == "These steps involve money or a live system.")
        #expect(byId["int-c"]?.payload?.rejectRequiresReason == true)
        #expect(byId["int-c"]?.whyText == "Because.")
        #expect(byId["int-b"]?.payload?.options?.map(\.id) == ["a", "b"])
        #expect(byId["int-b"]?.payload?.minSelected == 1)
        #expect(byId["int-t"]?.payload?.tasks?.map(\.clientKey) == ["p", "c", "x"])
        #expect(byId["int-t"]?.whyText == "Finish the launch.")
        #expect(byId["int-v"]?.payload?.items?.map(\.label) == ["One", "Two"])
        #expect(byId["int-d"]?.payload?.body == "Hello")
        #expect(byId["int-s"]?.payload?.steps?.first?.link?.label == "DNS")
        #expect(byId["int-s"]?.headline == "Add the DNS record")
        // Neither is about a document.
        #expect(AnswerDocument(try #require(byId["int-c"]), issueId: "i1") == nil)
        #expect(AnswerDocument(try #require(byId["int-b"]), issueId: "i1") == nil)
        // Desk asks and answered ones are not answered here.
        #expect(all.filter(\.isAnswerableHere).map(\.id) == ["int-q", "int-c", "int-b", "int-t", "int-v", "int-d", "int-s"])
    }

    @Test func everyFeedQuestionKindIsAnsweredInTheApp() throws {
        let kinds = ["ask_user_questions", "request_confirmation", "request_checkbox_confirmation", "suggest_tasks",
                     "request_item_verdicts", "request_draft_review", "request_steps"]
        for kind in kinds {
            let decision = try Self.decision(items: [Self.item("int", kind)])
            #expect(decision.card.answerRefs == [QuestionRef(issueId: "i1", interactionId: "int", kind: kind)])
            #expect(decision.card.primaryAction?.label == "Answer")
            #expect(decision.card.swipeYes == nil)
            #expect(TriageStep.for(decision.card.primaryAction) == .ask(.answerQuestions))
        }
        // Only a kind the app does not know falls back, and says so.
        let unknown = try Self.decision(items: [Self.item("int", "future_kind")])
        #expect(unknown.card.answerRefs.isEmpty)
        #expect(unknown.card.primaryAction?.label == "Open chat")
        #expect(unknown.card.primaryAction?.type == "link")
    }

    // MARK: Requests

    @Test func eachAnswerHitsItsEndpointWithItsBody() async throws {
        transport.on("POST /api/issues/i1/interactions/", json: "{}")
        let client = client()
        func ref(_ id: String) -> QuestionRef { QuestionRef(issueId: "i1", interactionId: id) }

        try await client.answer(ref("int-c"), with: .accept())
        #expect(transport.sent.last?.url?.path == "/api/issues/i1/interactions/int-c/accept")
        #expect(body(transport.sent.last)?.isEmpty == true)

        try await client.answer(ref("int-t"), with: .accept(selectedClientKeys: ["p", "c"]))
        #expect(transport.sent.last?.url?.path == "/api/issues/i1/interactions/int-t/accept")
        #expect(body(transport.sent.last)?["selectedClientKeys"] as? [String] == ["p", "c"])

        try await client.answer(ref("int-b"), with: .accept(selectedOptionIds: ["a"]))
        #expect(body(transport.sent.last)?["selectedOptionIds"] as? [String] == ["a"])

        try await client.answer(ref("int-c"), with: .decline(reason: "Not this week"))
        #expect(transport.sent.last?.url?.path == "/api/issues/i1/interactions/int-c/reject")
        #expect(body(transport.sent.last)?["reason"] as? String == "Not this week")

        try await client.answer(ref("int-d"), with: .decline(reason: nil))
        #expect(body(transport.sent.last)?.isEmpty == true)

        try await client.answer(ref("int-v"), with: .verdicts([ItemVerdict(id: "i-1", verdict: "approve")]))
        #expect(transport.sent.last?.url?.path == "/api/issues/i1/interactions/int-v/verdicts")
        let verdicts = body(transport.sent.last)?["verdicts"] as? [[String: String]]
        #expect(verdicts == [["id": "i-1", "verdict": "approve"]])
        try await client.answer(ref("int-v"), with: .verdicts([ItemVerdict(id: "i-1", verdict: "reject", reason: "Too long")]))
        #expect(body(transport.sent.last)?["verdicts"] as? [[String: String]] == [["id": "i-1", "verdict": "reject", "reason": "Too long"]])

        try await client.answer(ref("int-q"), with: .questions([QuestionAnswer(questionId: "q1", optionIds: ["y"])]))
        #expect(transport.sent.last?.url?.path == "/api/issues/i1/interactions/int-q/respond")
        #expect(transport.sent.allSatisfy { $0.httpMethod == "POST" })
    }

    /// As the server checks: a reject needs a reason unless the agent says otherwise.
    @Test func aRejectNeedsAReasonUnlessTheAgentSaysOtherwise() {
        var payload = AgentQuestionSet.Payload()
        #expect(payload.needsReason("reject") && !payload.needsReason("approve") && !payload.needsReason(nil))
        payload.requireReasonOn = ["defer"]
        #expect(!payload.needsReason("reject") && payload.needsReason("defer"))
    }

    @Test func childTasksNeedTheirParent() {
        let tasks: [AgentQuestionSet.Payload.SuggestedTask] = [
            .init(clientKey: "p", title: "Parent"), .init(clientKey: "c", parentClientKey: "p", title: "Child"), .init(clientKey: "x", title: "Other"),
        ]
        // Unticking the parent unticks its child; ticking the child ticks the parent.
        #expect(SuggestedTaskRules.toggled("p", in: tasks, selected: ["p", "c", "x"]) == ["x"])
        #expect(SuggestedTaskRules.toggled("c", in: tasks, selected: ["x"]) == ["c", "p", "x"])
        #expect(SuggestedTaskRules.depth(tasks[1], in: tasks) == 1)
    }

    // MARK: The checklist

    @Test func severalAsksOnOneTaskAreOneChecklistTickedOffInTurn() async throws {
        transport.on("GET /api/issues/i1/interactions", json: Self.interactions)
        transport.on("POST /api/issues/i1/interactions/", json: "{}")
        let decision = try Self.decision(items: [
            Self.item("int-c", "request_confirmation"), Self.item("int-t", "suggest_tasks"),
            Self.item("int-q", "ask_user_questions"), Self.item("int-desk", "request_confirmation"),
        ])
        let model = AnswerChecklistModel(decision: decision, client: client(), authenticator: FakeAuthenticator(.approved))
        model.isUnlocked = { true }

        await model.load()
        #expect(model.items.map(\.id) == ["int-c", "int-t", "int-q"])
        #expect(model.title == "3 things to answer")
        // One GET for the task, however many asks it holds.
        #expect(transport.sent.filter { $0.httpMethod == "GET" }.count == 1)

        model.send(.accept(), for: model.items[0], label: "Ship")
        await model.lastSend?.value
        #expect(model.answered == ["int-c"])
        #expect(model.remaining.map(\.id) == ["int-t", "int-q"])
        #expect(!model.allAnswered)

        model.send(.accept(selectedClientKeys: ["x"]), for: model.items[1], label: "Create 1 task")
        await model.lastSend?.value
        model.send(.questions([QuestionAnswer(questionId: "q1", optionIds: ["y"])]), for: model.items[2], label: "Send answers")
        await model.lastSend?.value
        #expect(model.allAnswered)
        #expect(transport.sent.filter { $0.httpMethod == "POST" }.map { $0.url?.lastPathComponent } == ["accept", "accept", "respond"])

        // An answered ask never sends twice.
        #expect(model.send(.accept(), for: model.items[0], label: "Ship") == nil)
        #expect(transport.sent.filter { $0.httpMethod == "POST" }.count == 3)
    }

    @Test func aRetryAfterALostAnswerTicksItOff() async throws {
        transport.on("POST /api/issues/i1/interactions/int-c/accept", FakeTransport.Reply(status: 409, body: #"{"error":"Interaction is no longer pending"}"#))
        transport.on("GET /api/issues/i1/interactions",
                     FakeTransport.Reply(body: Self.interactions),
                     FakeTransport.Reply(body: Self.interactions.replacingOccurrences(of: #""id":"int-c","kind":"request_confirmation","status":"pending""#,
                                                                                    with: #""id":"int-c","kind":"request_confirmation","status":"accepted""#)))
        let model = AnswerChecklistModel(decision: try Self.decision(items: [Self.item("int-c", "request_confirmation")]), client: client(),
                                         authenticator: FakeAuthenticator(.approved))
        model.isUnlocked = { true }
        await model.load()

        model.send(.accept(), for: model.items[0], label: "Ship")
        await model.lastSend?.value
        #expect(model.answered == ["int-c"])
        #expect(model.error == nil)
    }

    @Test func aDraftGoesBackEditedAndAStepSendsItsSecret() async throws {
        transport.on("POST /api/issues/i1/interactions/", json: "{}")
        try await client().answer(QuestionRef(issueId: "i1", interactionId: "int-d"), with: .accept(editedBody: "Hello all", learnFromEdits: false))
        let edited = body(transport.sent.last)
        #expect(edited?.count == 2)
        #expect(edited?["editedBody"] as? String == "Hello all")
        #expect(edited?["learnFromEdits"] as? Bool == false)

        try await client().answer(QuestionRef(issueId: "i1", interactionId: "int-s"), with: .accept(secretValue: "typed"))
        #expect(body(transport.sent.last) as? [String: String] == ["secretValue": "typed"])
    }

    /// Someone else answered while the person was editing: never say their edits went.
    @Test(arguments: [("Hello", false), ("Hello all", true)])
    func editsCountAsSentOnlyWhenTheServerHasThem(final: String, sent: Bool) async throws {
        transport.on("POST /api/issues/i1/interactions/int-d/accept", FakeTransport.Reply(status: 409, body: #"{"error":"Interaction is no longer pending"}"#))
        transport.on("GET /api/issues/i1/interactions",
                     FakeTransport.Reply(body: Self.interactions),
                     FakeTransport.Reply(body: #"[{"id":"int-d","kind":"request_draft_review","status":"accepted","payload":{"body":"Hello"},"result":{"version":1,"outcome":"accepted","draft":{"originalBody":"Hello","finalBody":"\#(final)","edited":true}}}]"#))
        let model = AnswerChecklistModel(decision: try Self.decision(items: [Self.item("int-d", "request_draft_review")]), client: client(),
                                         authenticator: FakeAuthenticator(.approved))
        model.isUnlocked = { true }
        await model.load()
        model.drafts["int-d"] = "Hello all"
        #expect(model.hasUnsentEdits)

        model.send(.accept(editedBody: "Hello all", learnFromEdits: true), for: model.items[0], label: "Send edits")
        await model.lastSend?.value
        #expect(model.answered.contains("int-d") == sent)
        #expect((model.error == nil) == sent)
        #expect(model.drafts["int-d"] == "Hello all")
        #expect(model.hasUnsentEdits == !sent)
    }

    // MARK: Safety

    @Test func nothingSendsWhileLockedOrSignedOut() async throws {
        transport.on("GET /api/issues/i1/interactions", json: Self.interactions)
        transport.on("POST /api/issues/i1/interactions/", json: "{}")
        let decision = try Self.decision(items: [Self.item("int-c", "request_confirmation")])

        let locked = AnswerChecklistModel(decision: decision, client: client(), authenticator: FakeAuthenticator(.approved))
        locked.isUnlocked = { false }
        await locked.load()
        #expect(locked.send(.accept(), for: locked.items[0], label: "Ship") == nil)
        #expect(locked.error == "Unlock your \(UIDevice.current.model) to answer.")

        let noToken = AnswerChecklistModel(decision: decision, client: client(token: nil), authenticator: FakeAuthenticator(.approved))
        noToken.isUnlocked = { true }
        await noToken.load()
        noToken.send(.accept(), for: noToken.items[0], label: "Ship")
        #expect(noToken.error == "Sign in again to answer.")
        #expect(transport.sent.allSatisfy { $0.httpMethod == "GET" })

        // The server ended the sign-in: the app signs out, and says nothing else.
        let expired = FakeTransport()
        expired.on("GET /api/issues/i1/interactions", json: Self.interactions)
        expired.on("POST /api/issues/i1/interactions/", json: #"{"error":"Unauthorized"}"#, status: 401)
        final class Ended { var count = 0 }
        let ended = Ended()
        let signedOut = AnswerChecklistModel(decision: decision, client: GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: expired),
                                             authenticator: FakeAuthenticator(.approved), onSessionEnded: { ended.count += 1 })
        signedOut.isUnlocked = { true }
        await signedOut.load()
        signedOut.send(.accept(), for: signedOut.items[0], label: "Ship")
        await signedOut.lastSend?.value
        #expect(ended.count == 1)
        #expect(signedOut.answered.isEmpty)
        #expect(signedOut.error == nil)
    }

    @Test func highRiskAnswersAskForFaceIDFirst() async throws {
        transport.on("GET /api/issues/i1/interactions", json: Self.interactions)
        transport.on("POST /api/issues/i1/interactions/", json: "{}")
        let high = try Self.decision(severity: "high", items: [Self.item("int-c", "request_confirmation")])

        let cancelled = FakeAuthenticator(.cancelled)
        let held = AnswerChecklistModel(decision: high, client: client(), authenticator: cancelled)
        held.isUnlocked = { true }
        await held.load()
        await held.send(.accept(), for: held.items[0], label: "Ship")?.value
        #expect(cancelled.reasons.count == 1)
        #expect(held.lastSend == nil)
        #expect(!transport.sent.contains { $0.httpMethod == "POST" })

        let approved = FakeAuthenticator(.approved)
        let model = AnswerChecklistModel(decision: high, client: client(), authenticator: approved)
        model.isUnlocked = { true }
        await model.load()
        await model.send(.decline(reason: "No"), for: model.items[0], label: "Hold")?.value
        await model.lastSend?.value
        #expect(approved.reasons.count == 1)
        #expect(model.answered == ["int-c"])

        // Medium cards send straight away.
        let medium = FakeAuthenticator(.approved)
        let quick = AnswerChecklistModel(decision: try Self.decision(items: [Self.item("int-t", "suggest_tasks")]), client: client(), authenticator: medium)
        quick.isUnlocked = { true }
        await quick.load()
        #expect(quick.send(.accept(selectedClientKeys: ["x"]), for: quick.items[0], label: "Create") == nil)
        await quick.lastSend?.value
        #expect(medium.reasons.isEmpty)
        #expect(quick.answered == ["int-t"])
    }
}
