import Foundation
import Testing
@testable import GSAM

/// The Needs you widget's buttons: which actions it offers, and what a tap sends.
@Suite struct WidgetActionTests {
    static let cancelTask = """
    {"id":"cancel_task","label":"Cancel task","recommended":true,"disabledReason":null,"type":"request",
     "requests":[{"method":"POST","path":"/issues/i1/cancel","body":{}}],"input":null}
    """
    static let openLink = """
    {"id":"review","label":"Review","recommended":true,"disabledReason":null,"type":"link","requests":[],"input":null}
    """
    static let question = """
    [{"sourceKind":"issue_thread_interaction","subject":{"metadata":{"kind":"ask_user_questions","issueId":"i1"}},"relatedIssue":null}]
    """

    static func card(_ id: String, severity: String = "low", actions: [String], items: String = "null") -> String {
        """
        {"id":"\(id)","kind":"decision","title":"T \(id)","severity":"\(severity)","recommendation":null,"waiting":null,
         "actions":[\(actions.joined(separator: ","))],"atDesk":null,"items":\(items)}
        """
    }

    func card(_ json: String) throws -> WCard {
        try JSONDecoder().decode(WCard.self, from: Data(json.utf8))
    }

    @Test func offersOnlyAPlainLowStakesRequestAndNeverCancelTask() throws {
        // Cancel task is never a widget button, even when it is the recommendation.
        let plain = try card(Self.card("c", actions: [Self.cancelTask, DecisionsTests.approve, DecisionsTests.notNow]))
        #expect(plain.widgetOneTap?.id == "approve")
        #expect(plain.widgetNotNow?.id == "not_now")
        #expect(plain.widgetAction("cancel_task") == nil)

        // Something to type: open the app.
        #expect(try card(Self.card("t", actions: [DecisionsTests.reject])).widgetOneTap == nil)
        // Not a request (a link): open the app.
        #expect(try card(Self.card("l", actions: [Self.openLink, DecisionsTests.approve])).widgetOneTap == nil)
        // Only Cancel task and Not now: no yes, but Not now still goes.
        let ending = try card(Self.card("e", actions: [Self.cancelTask, DecisionsTests.notNow]))
        #expect(ending.widgetOneTap == nil)
        #expect(ending.widgetNotNow?.id == "not_now")

        // High and critical ask first in the app, so no yes in the widget; Not now never asks.
        for severity in ["high", "critical"] {
            let stakes = try card(Self.card(severity, severity: severity, actions: [DecisionsTests.approve, DecisionsTests.notNow]))
            #expect(stakes.needsConfirmation)
            #expect(stakes.widgetOneTap == nil)
            #expect(stakes.widgetAction("approve") == nil)
            #expect(stakes.widgetAction("not_now")?.id == "not_now")
        }
    }

    @Test func questionCardsAnswerInTheAppNotFromTheWidget() throws {
        let question = try card(Self.card("q", actions: [DecisionsTests.approve], items: Self.question))
        #expect(question.isQuestion)
        #expect(question.widgetOneTap == nil)
        #expect(question.widgetAction("approve") == nil)
        #expect(try !card(Self.card("p", actions: [DecisionsTests.approve])).isQuestion)
    }

    /// The server heads a card "GRE-12 Fix the header": the app and the widget name the task alone (APP-71).
    @Test func decisionsNameTheirTaskWithoutItsNumber() throws {
        let json = """
        {"count":1,"assignableAgents":[],"cards":[{"id":"task:1","kind":"question",
         "task":{"kind":"issue","id":"i1","title":"Ask the vendor (from GRE-9)","identifier":"GRE-12","status":"todo","href":"/GRE/issues/GRE-12"},
         "title":"GRE-12 Ask the vendor (from GRE-9)","decision":"May I close GRE-12 now?",
         "why":{"text":"It holds up GRE-13 Launch the site and GRE-14 Tell the client.","waitingSince":null,
                "holdsUp":[{"identifier":"GRE-13","title":"Launch the site"},{"identifier":"GRE-14","title":"Tell the client"}]},
         "recommendation":null,"questions":[],"reason":"","waiting":null,"nextStep":"","severity":"low",
         "activityAt":"2026-12-24T01:00:00.000Z","actions":[],"atDesk":null}]}
        """
        let card = try #require(try GSAMClient.decoder.decode(DecisionsFeed.self, from: Data(json.utf8)).cards.first)
        #expect(card.title == "Ask the vendor")
        #expect(card.why.text == "It holds up Launch the site and Tell the client.")
        // A number in someone's own sentence is theirs, and the link keeps its number.
        #expect(card.decision == "May I close GRE-12 now?")
        #expect(card.task?.identifier == "GRE-12")
        #expect(try JSONDecoder().decode(WFeed.self, from: Data(json.utf8)).cards.first?.title == card.title)
        #expect("Pay the invoice".namingTask(number: nil, title: nil) == "Pay the invoice")
    }

    /// Beside a button that decides in one tap, the widget says what is asked, as plain words.
    @Test func theWidgetAndSiriSayWhatIsAsked() throws {
        func cards(_ decision: String) -> String {
            """
            {"count":1,"assignableAgents":[],"cards":[{"id":"task:1","kind":"approval",
             "task":{"kind":"issue","id":"i1","title":"Sort the post","identifier":"GRE-12","status":"todo","href":"/GRE/issues/GRE-12"},
             "title":"GRE-12 Sort the post","decision":"\(decision)","why":{"text":"","waitingSince":null,"holdsUp":[]},
             "recommendation":null,"questions":[],"reason":"","waiting":null,"nextStep":"","severity":"low",
             "activityAt":"2026-12-24T01:00:00.000Z","actions":[],"atDesk":null}]}
            """
        }
        func widget(_ decision: String) throws -> String? {
            try #require(try JSONDecoder().decode(WFeed.self, from: Data(cards(decision).utf8)).cards.first).ask
        }
        func app(_ decision: String) throws -> DecisionCard {
            try #require(try GSAMClient.decoder.decode(DecisionsFeed.self, from: Data(cards(decision).utf8)).cards.first)
        }
        #expect(try widget("May Cairn **manage** the inbox?") == "May Cairn manage the inbox?")
        #expect(try app("May Cairn **manage** the inbox?").ask == "May Cairn manage the inbox?")
        #expect(try SiriCommands.confirmation("Approve", app("May Cairn manage the inbox?")) == "Sort the post. May Cairn manage the inbox? Approve?")
        // The widget approves in one tap only what it can show in full.
        for (words, oneTap) in [(20, true), (40, false)] {
            let long = Self.card("p", actions: [DecisionsTests.approve]).replacingOccurrences(of: #""title":"#, with: #""decision":"\#(String(repeating: "word ", count: words))","title":"#)
            #expect(try (JSONDecoder().decode(WCard.self, from: Data(long.utf8)).widgetOneTap != nil) == oneTap)
        }
        // A card that asks no more than its title says it once.
        for same in ["GRE-12 Sort the post", ""] {
            #expect(try widget(same) == nil)
            #expect(try SiriCommands.confirmation("Approve", app(same)) == "Approve Sort the post?")
        }
    }

    /// A list leaves out the note of other tasks' numbers at a title's end, and nothing else.
    @Test func aTitleInAListLeavesOutANoteOfTaskNumbers() {
        func list(_ title: String, _ number: String? = "GRE-12") -> String { title.withoutReference(like: number) }
        #expect(list("Fix the header (GRE-9 sweep)") == "Fix the header")
        #expect(list("Fix the header (vendor ask from GRE-9)") == "Fix the header")
        #expect(list("Fix the header (GRE-9 sw…") == "Fix the header")
        // Words of their own, other names with a dash, the middle of a title and another company's numbers stay.
        for title in ["Fix the header (by Friday)", "Renew the certificate (ISO-9001)", "Close GRE-9 first", "Fix (GRE-9) the header", "Fix the header (HAR-9)", "(GRE-9)",
                      "Fix the header (wait until the client has seen GRE-9 and agreed)"] {
            #expect(list(title) == title)
        }
        #expect(list("Fix the header (GRE-9)", nil) == "Fix the header (GRE-9)")
    }

    static func feed(_ cards: [String]) -> String { #"{"cards":[\#(cards.joined(separator: ","))]}"# }

    @Test func aTapRereadsTheCardAndSendsItsRequestsInOrder() async throws {
        let transport = FakeTransport()
        let twoSteps = """
        {"id":"approve","label":"Approve","recommended":true,"disabledReason":null,"type":"request","input":null,
         "requests":[{"method":"POST","path":"/approvals/ap1/approve","body":{"decisionNote":null}},
                     {"method":"POST","path":"/api/issues/i1/comments","body":{"body":"Approved"},"clientRequestId":true}]}
        """
        transport.on("GET /api/companies/c1/decisions-feed", json: Self.feed([Self.card("k1", actions: [twoSteps])]))
        transport.on("POST", json: "{}")

        let ok = await WidgetActionRunner.run(
            actionId: "approve", cardId: "k1", companyId: "c1", server: Fixtures.baseURL, token: "widget-token"
        ) { try await transport.send($0) }

        #expect(ok)
        let sent = transport.sent
        #expect(sent.map { "\($0.httpMethod ?? "") \($0.url?.path() ?? "")" } == [
            "GET /api/companies/c1/decisions-feed",
            "POST /api/approvals/ap1/approve",
            "POST /api/issues/i1/comments",
        ])
        #expect(sent.allSatisfy { $0.value(forHTTPHeaderField: "Authorization") == "Bearer widget-token" })
        let first = try JSONDecoder().decode([String: AnyJSON].self, from: try #require(sent[1].httpBody))
        #expect(first == ["decisionNote": .null])
        let second = try JSONDecoder().decode([String: AnyJSON].self, from: try #require(sent[2].httpBody))
        #expect(second["body"] == .string("Approved"))
        guard case let .string(requestId)? = second["clientRequestId"] else { Issue.record("no clientRequestId"); return }
        #expect(!requestId.isEmpty)
    }

    /// The widget says how a press went, for a moment only.
    @Test func aPressIsRememberedForAMoment() throws {
        let store = try #require(UserDefaults(suiteName: "widget-press-test"))
        defer { store.removePersistentDomain(forName: "widget-press-test") }
        let now = Date()
        #expect(WidgetPress.recent(now: now, in: store) == nil)
        WidgetPress.mark(worked: false, at: now, in: store)
        #expect(WidgetPress.recent(now: now.addingTimeInterval(2), in: store) == false)
        WidgetPress.mark(worked: true, at: now, in: store)
        #expect(WidgetPress.recent(now: now.addingTimeInterval(2), in: store) == true)
        #expect(WidgetPress.recent(now: now.addingTimeInterval(60), in: store) == nil)
    }

    @Test func aTapSendsNothingTheWidgetWouldNotOffer() async {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/decisions-feed", json: Self.feed([
            Self.card("low", actions: [Self.cancelTask, DecisionsTests.approve]),
            Self.card("high", severity: "high", actions: [DecisionsTests.approve]),
        ]))
        transport.on("POST", json: "{}")

        func run(_ action: String, _ card: String) async -> Bool {
            await WidgetActionRunner.run(actionId: action, cardId: card, companyId: "c1", server: Fixtures.baseURL, token: "t") {
                try await transport.send($0)
            }
        }
        #expect(await run("cancel_task", "low") == false)
        #expect(await run("approve", "high") == false, "now high stakes: the app asks first")
        #expect(await run("approve", "gone") == false, "decided elsewhere")
        #expect(transport.sent.allSatisfy { $0.httpMethod == "GET" })
    }
}
