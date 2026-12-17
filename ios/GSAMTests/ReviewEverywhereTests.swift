import Foundation
import Testing
@testable import GSAM

/// A review card opens the review screen wherever it shows (one rule,
/// `ReviewCard.opensReview`): Today, Triage, alerts, widgets; Siri refuses it.
@MainActor
@Suite struct ReviewEverywhereTests {
    /// The server's review card, low stakes so nothing else holds back a one-tap yes.
    static let reviewJSON = ReviewTests.card().replacingOccurrences(of: #""severity":"high""#, with: #""severity":"low""#)
    static let approvalJSON = DecisionAlertsTests.json("ok", severity: "low")

    let transport = FakeTransport()
    var client: GSAMClient { GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: transport) }

    func decisionCard(_ json: String) throws -> DecisionCard {
        try GSAMClient.decoder.decode(DecisionCard.self, from: Data(json.utf8))
    }

    func widgetCard(_ json: String) throws -> WCard {
        try JSONDecoder().decode(WCard.self, from: Data(json.utf8))
    }

    @Test func theAppAndTheWidgetsAgreeOnWhatIsAReview() throws {
        for json in [Self.reviewJSON, Self.approvalJSON, ReviewTests.card(actions: "[]")] {
            #expect(try decisionCard(json).opensReview == widgetCard(json).opensReview)
        }
        #expect(try decisionCard(Self.reviewJSON).opensReview)
        #expect(try !widgetCard(Self.approvalJSON).opensReview)
    }

    @Test func todaysFilledButtonIsReview() throws {
        let card = try decisionCard(Self.reviewJSON)
        #expect(card.primaryAction?.type == "review")
        #expect(card.primaryAction?.label == "Review")
        #expect(card.primaryAction?.requests.isEmpty == true)
        #expect(try decisionCard(Self.approvalJSON).primaryAction?.id == "approve")
    }

    @Test func triageYesOpensTheReviewInsteadOfApproving() throws {
        let card = try decisionCard(Self.reviewJSON)
        #expect(TriageStep.for(card.primaryAction) == .review)
        #expect(TriageStep.for(card.notNowAction) == .run(try #require(card.notNowAction)))
    }

    @Test func aReviewAlertHasNoApproveAndOpensTheReview() async throws {
        let card = try decisionCard(Self.reviewJSON)
        #expect(DecisionAlerts.oneTapAction(card) == nil)
        #expect(DecisionAlerts.content(for: card, company: nil).categoryIdentifier == ReviewCard.notificationCategory)
        let actions = DecisionAlerts.reviewCategory().actions
        #expect(actions.map(\.identifier) == [DecisionAlerts.reviewAction, DecisionAlerts.notNowAction])
        #expect(actions.first?.options.contains(.foreground) == true)

        // The server push's Approve button, pressed anyway: nothing is sent.
        transport.on("GET /api/companies/c1/decisions-feed", json: NotificationActionTests.feed(Self.reviewJSON))
        transport.on("PATCH", json: "{}")
        #expect(await DecisionAlerts.approve(cardId: "task:i1", companyId: "c1", client: client) == nil)
        #expect(transport.sent.allSatisfy { $0.httpMethod == "GET" })
    }

    @Test func theWidgetOffersReviewNotApprove() async throws {
        let card = try widgetCard(Self.reviewJSON)
        #expect(card.opensReview)
        #expect(card.widgetOneTap == nil)
        #expect(card.widgetAction("approve") == nil)
        #expect(card.widgetNotNow?.id == "not_now")
        #expect(DeepLink(url: DeepLink.decision(card.id).url) == .decision("task:i1"))

        transport.on("GET /api/companies/c1/decisions-feed", json: WidgetActionTests.feed([Self.reviewJSON]))
        transport.on("PATCH", json: "{}")
        let send: WidgetActionRunner.Send = { [transport] in try await transport.send($0) }
        // GSAMNotify reads the card the same way to drop a push's Approve.
        let fresh = await WidgetActionRunner.card(cardId: "task:i1", companyId: "c1", server: Fixtures.baseURL, token: "t", send: send)
        #expect(fresh?.opensReview == true)
        #expect(await WidgetActionRunner.run(actionId: "approve", cardId: "task:i1", companyId: "c1", server: Fixtures.baseURL, token: "t", send: send) == false)
        #expect(transport.sent.allSatisfy { $0.httpMethod == "GET" })
    }

    @Test func siriRefusesToApproveAReview() async throws {
        transport.on("GET /api/companies/c1/decisions-feed", json: NotificationActionTests.feed(Self.reviewJSON))
        transport.on("PATCH", json: "{}")
        // Last: it matches every company path.
        transport.on("GET /api/companies", json: #"[{"id":"c1","name":"Greatstone International","issuePrefix":"GRE"}]"#)
        let commands = SiriCommands(client: client)

        let top = try #require(try await commands.topApprovable())
        #expect(top.card.opensReview)
        #expect(try await commands.approve(top) == "Write the brief. \(SiriCommands.reviewRefusal)")
        #expect(SiriCommands.reviewRefusal == "Open GSAM to review it.")
        #expect(transport.sent.allSatisfy { $0.httpMethod == "GET" })
    }
}
