import Foundation
import Testing
@testable import GSAM

/// Question cards: Answer is the default, never Cancel task (John, 17 Dec 2026).
@MainActor
@Suite struct QuestionAnswerTests {
    let transport = FakeTransport()

    static let cancelTask = """
    {"id":"cancel_task","label":"Cancel task","description":"d","recommended":false,"disabledReason":null,"type":"request",
     "requests":[{"method":"PATCH","path":"/issues/i1","body":{"status":"cancelled"}}],"href":null,"input":null}
    """

    static func questionCard(items: String) -> String {
        DecisionsTests.card(id: "q", severity: "medium", at: "2026-12-17T08:00:00.000Z",
                            actions: "[\(cancelTask),\(DecisionsTests.notNow)]")
            .replacingOccurrences(of: #""atDesk":null}"#, with: #""atDesk":null,"items":\#(items)}"#)
    }

    static let questionItem = """
    [{"id":"att1","companyId":"c1","sourceKind":"issue_thread_interaction",
      "subject":{"kind":"interaction","id":"int1","metadata":{"kind":"ask_user_questions","issueId":"i1"}},
      "relatedIssue":{"id":"i1"},"whyNow":"w","severity":"medium","activityAt":"2026-12-17T08:00:00.000Z"}]
    """

    @Test func questionCardOffersAnswerAndNeverCancelsByDefault() throws {
        let card = try GSAMClient.decoder.decode(DecisionCard.self, from: Data(Self.questionCard(items: Self.questionItem).utf8))
        #expect(card.questionRef == QuestionRef(issueId: "i1", interactionId: "int1"))
        #expect(card.primaryAction?.id == "answer_questions")
        #expect(TriageStep.for(card.primaryAction) == .ask(.answerQuestions))
        #expect(card.otherActions.map(\.id) == ["cancel_task"])

        // No question to answer here: still never cancel or table by default.
        let bare = try GSAMClient.decoder.decode(DecisionCard.self, from: Data(Self.questionCard(items: "[]").utf8))
        #expect(bare.primaryAction == nil)
    }

    @Test func oldServersWithoutItemsStillDecode() throws {
        let json = DecisionsTests.card(id: "a", severity: "low", at: "2026-12-17T08:00:00.000Z", actions: "[\(Self.cancelTask)]")
        let card = try GSAMClient.decoder.decode(DecisionCard.self, from: Data(json.utf8))
        #expect(card.items == nil)
        #expect(card.primaryAction == nil)
    }

    @Test func answersFollowTheWebsiteRules() throws {
        let set = try GSAMClient.decoder.decode(AgentQuestionSet.self, from: Data("""
        {"id":"int1","kind":"ask_user_questions","status":"pending","payload":{"questions":[
          {"id":"q1","prompt":"Which deck?","selectionMode":"single","required":true,"allowOther":false,
           "options":[{"id":"a","label":"Short"},{"id":"b","label":"Long"},{"id":"o","label":"Other","freeText":true}]},
          {"id":"q2","prompt":"Anything else?","selectionMode":"single","options":[]}]}}
        """.utf8))
        let questions = try #require(set.openQuestions)
        #expect(!QuestionRules.takesNote(questions[0], QuestionDraft(optionIds: ["a"])))
        #expect(QuestionRules.takesNote(questions[0], QuestionDraft(optionIds: ["o"])))
        let answers = QuestionRules.answers(questions, [
            "q1": QuestionDraft(optionIds: ["a"], note: "ignored"),
            "q2": QuestionDraft(note: "  Ship it Friday "),
        ])
        #expect(answers == [QuestionAnswer(questionId: "q1", optionIds: ["a"]),
                            QuestionAnswer(questionId: "q2", optionIds: [], otherText: "Ship it Friday")])
    }

    @Test func loadsTheQuestionsAndSendsAllAnswersAtOnce() async throws {
        transport.on("GET /api/issues/i1/interactions", json: """
        [{"id":"other","kind":"request_confirmation","status":"pending"},
         {"id":"int1","kind":"ask_user_questions","status":"pending","payload":{"questions":[{"id":"q1","prompt":"Go?","options":[{"id":"y","label":"Yes"}]}]}}]
        """)
        transport.on("POST /api/issues/i1/interactions/int1/respond", json: #"{"id":"int1","kind":"ask_user_questions","status":"answered"}"#)
        let client = GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport)
        let ref = QuestionRef(issueId: "i1", interactionId: "int1")

        let set = try await client.questionSet(ref)
        #expect(set?.openQuestions?.map(\.prompt) == ["Go?"])
        try await client.answerQuestions(ref, answers: [QuestionAnswer(questionId: "q1", optionIds: ["y"])])

        let sent = try #require(transport.sent.last)
        #expect(sent.httpMethod == "POST")
        let body = try JSONSerialization.jsonObject(with: try #require(sent.httpBody)) as? [String: Any]
        let answers = body?["answers"] as? [[String: Any]]
        #expect(answers?.first?["questionId"] as? String == "q1")
        #expect(answers?.first?["optionIds"] as? [String] == ["y"])
        #expect(answers?.first?["otherText"] == nil)
    }
}
