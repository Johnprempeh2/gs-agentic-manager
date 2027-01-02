import Foundation
import Testing
import UserNotifications
@testable import GSAM

@Suite struct DecisionAlertsTests {
    static func card(
        _ id: String, desk: Bool = false, input: Bool = false, severity: String = "high",
        actionId: String = "approve", question: Bool = false
    ) throws -> DecisionCard {
        let json = json(id, desk: desk, input: input, severity: severity, actionId: actionId, question: question)
        return try GSAMClient.decoder.decode(DecisionCard.self, from: Data(json.utf8))
    }

    static func json(
        _ id: String, desk: Bool = false, input: Bool = false, severity: String = "high",
        actionId: String = "approve", question: Bool = false
    ) -> String {
        let items = question
            ? #","items":[{"sourceKind":"issue_thread_interaction","subject":{"id":"q1","metadata":{"kind":"ask_user_questions","issueId":"i1"}},"relatedIssue":null}]"#
            : ""
        return """
        {"id":"\(id)","kind":"approval","task":null,"title":"Ship \(id)","decision":"Approve it.","why":{"text":"x","waitingSince":null},
         "recommendation":{"by":{"id":"ag1","name":"Everest"},"text":"Approve. Checks passed.","actionId":"\(actionId)"},
         "questions":[],"reason":"r","waiting":{"id":"ag1","name":"Everest"},"nextStep":"n","severity":"\(severity)",
         "activityAt":"2026-12-15T10:00:00.000Z","atDesk":\(desk ? #"{"command":"gh auth login"}"# : "null"),
         "actions":[{"id":"\(actionId)","label":"Approve","description":"d","recommended":true,"disabledReason":null,"type":"request",
           "requests":[{"method":"POST","path":"/approvals/a/approve","body":{}}],"href":null,
           "input":\(input ? #"{"field":"note","type":"text","label":"Why","required":true,"options":null}"# : "null")}]\(items)}
        """
    }

    @Test func firstCheckOnlyRemembers() throws {
        #expect(DecisionAlerts.newCards([try Self.card("a")], seen: nil).isEmpty)
    }

    @Test func alertsOnlyNewPhoneCards() throws {
        let cards = [try Self.card("a"), try Self.card("b"), try Self.card("c", desk: true)]
        #expect(DecisionAlerts.newCards(cards, seen: ["a"]).map(\.id) == ["b"])
    }

    @Test func approveButtonOnlyWhenOneTapCanDecide() throws {
        let tap = DecisionAlerts.content(for: try Self.card("a", severity: "low"), company: nil)
        #expect(tap.categoryIdentifier == "\(DecisionAlerts.category):Approve")
        #expect(tap.body == "Approve it.\nEverest: Approve. Checks passed.")
        #expect(tap.interruptionLevel == .active)
        // A high-stakes yes asks "are you sure" in the app, so the alert has no button.
        let high = DecisionAlerts.content(for: try Self.card("h"), company: nil)
        #expect(high.categoryIdentifier.isEmpty)
        #expect(high.interruptionLevel == .timeSensitive)
        let needsInput = DecisionAlerts.content(for: try Self.card("b", input: true, severity: "low"), company: nil)
        #expect(needsInput.categoryIdentifier.isEmpty)
    }

    @Test func oneTapRunsOnlyAPlainSafeRequest() throws {
        #expect(DecisionAlerts.oneTapAction(try Self.card("a", severity: "low"))?.id == "approve")
        #expect(DecisionAlerts.oneTapAction(try Self.card("h", severity: "high")) == nil)
        #expect(DecisionAlerts.oneTapAction(try Self.card("c", severity: "critical")) == nil)
        #expect(DecisionAlerts.oneTapAction(try Self.card("i", input: true, severity: "low")) == nil)
        #expect(DecisionAlerts.oneTapAction(try Self.card("q", severity: "low", question: true)) == nil)
        #expect(DecisionAlerts.oneTapAction(try Self.card("x", severity: "low", actionId: "cancel_task")) == nil)
    }
}

/// The server's Apple push: Approve and Reply act without opening the app.
@MainActor
@Suite struct NotificationActionTests {
    let transport = FakeTransport()
    var client: GSAMClient { GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: transport) }

    static func feed(_ cards: String...) -> String {
        #"{"count":\#(cards.count),"assignableAgents":[],"cards":[\#(cards.joined(separator: ","))]}"#
    }

    @Test func registersReplyAndServerDecisionCategories() {
        let categories = Dictionary(uniqueKeysWithValues: DecisionAlerts.allCategories.map { ($0.identifier, $0) })
        #expect(Set(categories.keys) == ["DECISION:Approve", "GSAM_DECISION", "GSAM_DECISION_REVIEW", "GSAM_AGENT_MESSAGE", "GSAM_AGENT_STUCK", MeetingReminder.categoryId])
        #expect(categories["GSAM_DECISION"]?.actions.map(\.identifier) == ["APPROVE", "NOT_NOW", "OPEN"])
        #expect(categories["GSAM_DECISION"]?.actions.first?.options.contains(.authenticationRequired) == true)
        let stuck = categories["GSAM_AGENT_STUCK"]?.actions
        #expect(stuck?.map(\.title) == ["Try again", "Open"])
        #expect(stuck?.first?.options == .authenticationRequired)
        let reply = categories["GSAM_AGENT_MESSAGE"]?.actions.first as? UNTextInputNotificationAction
        #expect(reply?.identifier == RemotePush.replyAction)
        #expect(reply?.textInputPlaceholder == "Reply…")
        #expect(reply?.options.contains(.authenticationRequired) == true)
        #expect(categories["GSAM_AGENT_MESSAGE"]?.actions.last?.options.contains(.foreground) == true)
    }

    @Test func readsTheServerPayload() {
        let chat = PushInfo(["aps": ["category": "GSAM_AGENT_MESSAGE"], "url": "/GRE/chats/GRE-9", "companyId": "c1", "issueId": "i9"])
        #expect(chat.issueId == "i9" && chat.url == "/GRE/chats/GRE-9" && chat.cardId.isEmpty)
        let decision = PushInfo(["aps": ["category": "GSAM_DECISION"], "url": "/GRE/decisions", "companyId": "c1", "cardId": "task:b"])
        #expect(decision.cardId == "task:b" && decision.companyId == "c1" && decision.issueId.isEmpty)
        #expect(PushInfo([:]) == PushInfo(["cardId": 5]))
    }

    @Test func replyPostsTheChatMessage() async throws {
        transport.on("POST /api/issues/i9/comments", json: """
        {"id":"m1","issueId":"i9","authorType":"user","authorAgentId":null,"authorUserId":"u1","body":"Go ahead","createdAt":"2026-12-17T12:00:00.000Z"}
        """)
        #expect(await RemotePush.reply("  Go ahead\n", issueId: "i9", client: client, requestId: "r1"))
        let post = try #require(transport.sent.last)
        #expect(post.httpMethod == "POST")
        #expect(post.url?.path() == "/api/issues/i9/comments")
        let body = try JSONSerialization.jsonObject(with: post.httpBody ?? Data()) as? [String: String]
        #expect(body == ["body": "Go ahead", "clientRequestId": "r1"])
    }

    @Test func tryAgainStartsTheFailedWorkAndSaysHowItWent() async throws {
        let info = PushInfo(["url": "/GRE/agents/ag3", "companyId": "c1", "agentId": "ag3", "agentName": "Ridge"])
        func run(_ status: String) -> String { #"[{"id":"r7","status":"\#(status)","createdAt":"2027-01-01T12:00:00.000Z"}]"# }
        transport.on("GET /api/companies/c1/heartbeat-runs", [.init(body: run("running")), .init(body: run("failed"))])
        transport.on("POST /api/agents/ag3/wakeup", [.init(body: #"{"id":"r8","status":"queued"}"#), .init(status: 403, body: #"{"error":"no"}"#)])

        // The alert can be old: an agent that works again is left alone.
        #expect(await RemotePush.retry(info, client: client).title == "Ridge is not stuck any more")
        #expect(transport.sent.allSatisfy { $0.httpMethod == "GET" })

        let started = await RemotePush.retry(info, client: client)
        #expect(started.title == "Ridge is trying again")
        #expect(started.userInfo["url"] as? String == "/GRE/agents/ag3")
        let post = try #require(transport.sent.last)
        let body = try JSONSerialization.jsonObject(with: post.httpBody ?? Data()) as? [String: String]
        #expect(body?["failedRunId"] == "r7")

        let refused = await RemotePush.retry(info, client: client)
        #expect(refused.title == "Ridge did not start again")
        #expect(refused.body == "Your role can't change this. Ask an owner or admin.")
        #expect(await RemotePush.retry(info, client: nil).title == "Ridge did not start again")
    }

    @Test func approveReadsTheCardAgainAndRunsOnlyASafeAction() async {
        typealias T = DecisionAlertsTests
        transport.on("GET /api/companies/c1/decisions-feed", json: Self.feed(
            T.json("low", severity: "low"), T.json("high"), T.json("ask", severity: "low", question: true)
        ))
        transport.on("POST /api/approvals/a/approve", json: "{}")
        #expect(await DecisionAlerts.approve(cardId: "high", companyId: "c1", client: client) == nil)
        #expect(await DecisionAlerts.approve(cardId: "ask", companyId: "c1", client: client) == nil)
        #expect(await DecisionAlerts.approve(cardId: "gone", companyId: "c1", client: client) == nil)
        #expect(await DecisionAlerts.approve(cardId: "low", companyId: "", client: client) == nil)
        #expect(!transport.sent.contains { $0.httpMethod == "POST" })
        #expect(await DecisionAlerts.approve(cardId: "low", companyId: "c1", client: client) == "Approve")
        #expect(transport.sent.filter { $0.httpMethod == "POST" }.map { $0.url?.path() } == ["/api/approvals/a/approve"])
    }

    @Test func aFailedReplySaysSoAndAnEmptyOneSendsNothing() async {
        transport.on("POST /api/issues/i9/comments", .init(status: 500, body: #"{"error":"down"}"#))
        #expect(await RemotePush.reply("Hi", issueId: "i9", client: client) == false)
        #expect(await RemotePush.reply("Hi", issueId: "", client: client) == false)
        let sent = transport.sent.count
        #expect(await RemotePush.reply("   ", issueId: "i9", client: client))
        #expect(transport.sent.count == sent)
    }
}
@Suite struct RemotePushTests {
    @Test func tokenIsLowercaseHex() {
        #expect(RemotePush.hex(Data([0x0a, 0xff, 0x00])) == "0aff00")
    }

    @Test func webLinksOpenTheMatchingScreen() {
        #expect(RemotePush.deepLink(forWebPath: "/GRE/inbox/mine").absoluteString == "gsam://inbox")
        // A single task or deal opens that screen, through gsam://open.
        #expect(DeepLink(url: RemotePush.deepLink(forWebPath: "/GRE/issues/GRE-12")) == .open("/GRE/issues/GRE-12"))
        #expect(RemotePush.deepLink(forWebPath: "/GRE/issues").absoluteString == "gsam://tasks")
        #expect(RemotePush.deepLink(forWebPath: "/GRE/decisions").absoluteString == "gsam://decisions")
        #expect(DeepLink(url: RemotePush.deepLink(forWebPath: "/GRE/pipelines/p1/cases/c1")) == .open("/GRE/pipelines/p1/cases/c1"))
        #expect(RemotePush.deepLink(forWebPath: "/GRE/today").absoluteString == "gsam://today")
    }

    /// Every link the server puts in an alert, and the app's own screen for it.
    @Test func everyAlertHasItsScreen() {
        for (path, link) in [
            "/GRE/morning": DeepLink.today, "/GRE/morning?window=day": .today, "/GRE/weekly-report": .week,
            "/GRE/chats/everest#comment-c1": .agent("everest"), "/GRE/approvals/ap1": .open("/GRE/approvals/ap1"),
            "/GRE/billing": .open("/GRE/billing"), "/GRE/costs": .open("/GRE/costs"), "/GRE/settings/access": .open("/GRE/settings/access"),
            "/GRE/apps/x1": .open("/GRE/apps/x1"), "/GRE/agents/a1/runs/r1": .open("/GRE/agents/a1/runs/r1"),
            // No screen in the app: Today, not a website that asks for a sign-in.
            "/": .today, "/GRE/something-new": .today,
        ] { #expect(DeepLink(url: RemotePush.deepLink(forWebPath: path)) == link, "\(path)") }
    }
}
