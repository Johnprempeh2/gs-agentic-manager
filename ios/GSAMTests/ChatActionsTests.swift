import Foundation
import Testing
import UIKit
@testable import GSAM

@MainActor
@Suite struct ChatActionsTests {
    let transport = FakeTransport()
    static let server = Fixtures.baseURL

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))
        )
    }

    static let company = Company(id: "c1", name: "Greatstone International", issuePrefix: "GRE")

    static func conversation(agent: String? = "ag1", issue: String? = "chat1", kind: Conversation.Kind = .agent, company: Company = company) -> Conversation {
        Conversation(id: "agent:\(agent ?? "-")", kind: kind, company: company, name: "Everest", agentId: agent, issueId: issue,
                     lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false, unreadCount: 0, muted: false, names: [:])
    }

    /// A card from `waiting`, about `task`, raised at `at`.
    static func card(_ id: String, waiting: String? = nil, task: String? = nil, severity: String = "medium",
                     at: String = "2026-12-15T12:00:00.000Z", actions: String = "[\(DecisionsTests.approve)]", items: String = "[]") -> String {
        let who = waiting.map { #"{"id":"\#($0)","name":"\#($0)"}"# } ?? "null"
        let subject = task.map { #"{"kind":"issue","id":"\#($0)","title":"T","identifier":"GRE-1","status":"todo","href":"/GRE/issues/GRE-1"}"# } ?? "null"
        return """
        {"id":"\(id)","kind":"approval","task":\(subject),"title":"T \(id)","decision":"Decide \(id)",
         "why":{"text":"Why","waitingSince":"\(at)"},"recommendation":null,"questions":[],
         "reason":"r","waiting":\(who),"nextStep":"n","severity":"\(severity)","activityAt":"\(at)",
         "actions":\(actions),"atDesk":null,"items":\(items)}
        """
    }

    static func decision(_ json: String, company: Company = company) throws -> CompanyDecision {
        CompanyDecision(company: company, card: try GSAMClient.decoder.decode(DecisionCard.self, from: Data(json.utf8)), agents: [])
    }

    // MARK: Links

    @Test func taskIdsAndServerLinksBecomeCards() {
        let text = "Done: GRE-12, see https://gsam.example.ts.net:3100/GRE/projects/p1 and [the plan](/GRE/goals/g1). Not ABC-9."
        let links = ChatLinkCards.cards(in: text, server: Self.server, prefixes: ["GRE"])
        #expect(links.map(\.kind) == [.task, .project, .goal])
        #expect(links[0].target == .task(prefix: "GRE", id: "GRE-12"))
        // A bare id is never the card's title (APP-18): "Task" until its title is known.
        #expect(links[0].title == "Task")
        #expect(links[0].subtitle == "GRE-12")
        #expect(links[0].taskRef == "GRE-12")
        #expect(links[2].title == "the plan")
    }

    @Test func otherHostsSchemesAndPortsStayOrdinaryLinks() {
        for text in [
            "https://evil.example.com/GRE/issues/GRE-1",
            "https://gsam.example.ts.net:4444/GRE/issues/GRE-1",
            "http://gsam.example.ts.net:3100/GRE/issues/GRE-1",
            "[x](//evil.example.com/GRE/issues/GRE-1)",
            "[x](javascript:alert(1))",
            "gsam://decisions",
        ] {
            #expect(ChatLinkCards.cards(in: text, server: Self.server, prefixes: []).isEmpty, "\(text)")
        }
    }

    @Test func settingsLinksOpenTheAppsSettings() {
        let links = ChatLinkCards.cards(in: "Turn on gsam://settings/notifications, or gsam://settings/shake.", server: Self.server, prefixes: [])
        #expect(links.map(\.target) == [.settings("notifications"), .settings("shake")])
        #expect(links.map(\.title) == ["Notification settings", "Shake to report"])
        // The website's notification page maps to the same native screen.
        #expect(ChatLinkCards.cards(in: "https://gsam.example.ts.net:3100/GRE/notifications", server: Self.server, prefixes: [])
            .map(\.target) == [.settings("notifications")])
        // The default lead opens the native lead picker.
        let lead = ChatLinkCards.cards(in: "gsam://settings/lead", server: Self.server, prefixes: [])
        #expect(lead.map(\.target) == [.lead])
        #expect(lead.first?.title == "Default lead")
        // And as a link from outside, through the same routing.
        #expect(DeepLink(url: URL(string: "gsam://settings/notifications")!) == .open("gsam://settings/notifications"))
        #expect(AppLink(opening: URL(string: "gsam://settings/notifications")!, server: Self.server) == .settings("notifications"))
    }

    @Test func deliverablesAndApprovals() {
        let links = ChatLinkCards.cards(
            in: "[Launch post](/GRE/issues/GRE-4210#work-product-wp1) and /GRE/approvals/ap1 and [ok](https://gsam.example.ts.net:3100/GRE/approvals/ap2)",
            server: Self.server, prefixes: ["GRE"]
        )
        #expect(links.first?.kind == .deliverable)
        #expect(links.first?.title == "Launch post")
        #expect(links.first?.target == .deliverable(prefix: "GRE", id: "wp1", taskId: "GRE-4210"))
        // A bare approval path is a link too, like the server URL. Each opens its own card.
        #expect(links.dropFirst().map(\.kind) == [.approval, .approval])
        #expect(links.dropFirst().map(\.target) == [.approval("ap1"), .approval("ap2")])
        // Not inside another URL or path.
        #expect(ChatLinkCards.cards(in: "https://other.example.com/GRE/approvals/ap3 x/GRE/approvals/ap4", server: Self.server, prefixes: []).isEmpty)
    }

    @Test func myOwnMessagesAndRepeatsMakeNoExtraCards() {
        let mine = ChatModel.Message(id: "m", body: "GRE-1", createdAt: .now, fromMe: true, author: nil)
        #expect(ChatLinkCards.cards(for: mine, server: Self.server, prefixes: ["GRE"]).isEmpty)
        let many = "GRE-1 GRE-1 GRE-2 GRE-3 GRE-4"
        #expect(ChatLinkCards.cards(in: many, server: Self.server, prefixes: ["GRE"]).map(\.taskRef) == ["GRE-1", "GRE-2", "GRE-3"])
    }

    // MARK: Which cards belong

    @Test func cardsBelongByAgentOrTask() throws {
        let chat = Self.conversation()
        #expect(ChatActionsModel.belongs(try Self.decision(Self.card("a", waiting: "ag1")), to: chat))
        #expect(ChatActionsModel.belongs(try Self.decision(Self.card("b", task: "chat1")), to: chat))
        let asked = #"[{"sourceKind":"issue_thread_interaction","subject":{"id":"q","metadata":{"kind":"ask_user_questions","issueId":"chat1"}},"relatedIssue":null}]"#
        #expect(ChatActionsModel.belongs(try Self.decision(Self.card("c", items: asked)), to: chat))
        #expect(!ChatActionsModel.belongs(try Self.decision(Self.card("d", waiting: "ag2", task: "other")), to: chat))
        // Another company's card never shows, even from an agent with the same id.
        let other = Company(id: "c2", name: "Second Co", issuePrefix: "SEC")
        #expect(!ChatActionsModel.belongs(try Self.decision(Self.card("e", waiting: "ag1"), company: other), to: chat))
        // A group chat matches by its task only.
        let group = Self.conversation(agent: nil, issue: "g1", kind: .group)
        #expect(!ChatActionsModel.belongs(try Self.decision(Self.card("f", waiting: "ag1")), to: group))
        #expect(ChatActionsModel.belongs(try Self.decision(Self.card("g", task: "g1")), to: group))
    }

    @Test func loadsOnlyThisCompanysFeedAndKeepsItsCards() async {
        transport.on("GET /api/companies/c1/decisions-feed", json: DecisionsTests.feed([
            Self.card("mine", waiting: "ag1"), Self.card("theirs", waiting: "ag2"),
        ]))
        let model = ChatActionsModel(session: session, conversation: Self.conversation())

        await model.refresh()

        #expect(model.shown.map(\.card.id) == ["mine"])
        #expect(transport.sent.map { $0.url?.path() ?? "" } == ["/api/companies/c1/decisions-feed"])
    }

    // MARK: Placing

    @Test func cardsSitBetweenTheMessagesAroundTheirTime() async {
        transport.on("GET /api/companies/c1/decisions-feed", json: DecisionsTests.feed([
            Self.card("late", waiting: "ag1", at: "2026-12-15T12:30:00.000Z"),
            Self.card("early", waiting: "ag1", at: "2026-12-15T09:00:00.000Z"),
            Self.card("mid", waiting: "ag1", at: "2026-12-15T11:00:00.000Z"),
        ]))
        let model = ChatActionsModel(session: session, conversation: Self.conversation())
        await model.refresh()
        let ten = ISO8601DateFormatter().date(from: "2026-12-15T10:00:00Z")!
        let noon = ISO8601DateFormatter().date(from: "2026-12-15T12:00:00Z")!

        #expect(model.cards(after: .distantPast, before: ten).map(\.card.id) == ["early"])
        #expect(model.cards(after: ten, before: noon).map(\.card.id) == ["mid"])
        #expect(model.cards(after: noon, before: .distantFuture).map(\.card.id) == ["late"])
        #expect(model.cards(after: .distantPast, before: .distantFuture).map(\.card.id) == ["early", "mid", "late"])
    }

    // MARK: Deciding

    func loaded(severity: String = "medium", actions: String = "[\(DecisionsTests.approve),\(DecisionsTests.reject)]",
                authenticator: any DeviceAuthenticator = FakeAuthenticator(.approved)) async throws -> (ChatActionsModel, CompanyDecision) {
        transport.on("GET /api/companies/c1/decisions-feed", json: DecisionsTests.feed([Self.card("a", waiting: "ag1", severity: severity, actions: actions)]))
        let model = ChatActionsModel(session: session, conversation: Self.conversation(), authenticator: authenticator)
        model.isUnlocked = { true }
        model.decisions.holdDelay = .milliseconds(30)
        await model.refresh()
        return (model, try #require(model.shown.first))
    }

    var posts: [URLRequest] { transport.sent.filter { $0.httpMethod == "POST" } }

    @Test func approvingHoldsWithUndoThenSendsOnceAndLeavesAReceipt() async throws {
        transport.on("POST /api/approvals/ap1/approve", json: "{}")
        let (model, decision) = try await loaded()
        let approve = try #require(decision.card.primaryAction)

        // Suggested replies give way to a card under the last message, and to an answer
        // given since; a newer message gets them back.
        let raised = decision.card.waitingSinceOrActivity
        #expect(model.answers(messageAt: raised) && !model.answers(messageAt: raised.addingTimeInterval(3_600)))

        await model.handle(approve, on: decision)?.value
        #expect(model.answers(messageAt: raised.addingTimeInterval(3_600)) && !model.answers(messageAt: .now.addingTimeInterval(60)))
        // The same card again while held: never twice.
        await model.handle(approve, on: decision)?.value

        #expect(model.isHeld(decision))
        #expect(model.receipt(for: decision)?.sending == true)
        #expect(model.receipt(for: decision)?.line.hasPrefix("You approved · ") == true)
        #expect(!model.isLatestAnswer(decision)) // still undoable: no offer of alerts yet
        #expect(model.shown.map(\.id) == [decision.id])
        await model.decisions.flush()?.value
        #expect(posts.count == 1)
        #expect(model.receipt(for: decision)?.sending == false)
        #expect(model.isLatestAnswer(decision))
        #expect(!model.isHeld(decision))
    }

    @Test func undoBringsTheCardBack() async throws {
        let (model, decision) = try await loaded()
        await model.handle(try #require(decision.card.primaryAction), on: decision)?.value

        model.undo()
        // Deliberate fixed pause: well past the 30 ms hold, so a send would have gone.
        try await Task.sleep(for: .milliseconds(300))

        #expect(posts.isEmpty)
        #expect(model.receipt(for: decision) == nil)
        #expect(model.shown.map(\.id) == [decision.id])
    }

    @Test func aRetryAfterAFailureSendsTheSameRequestId() async throws {
        transport.on("POST /api/issues/i1/comments", FakeTransport.Reply(status: 500, body: "{}"), FakeTransport.Reply(status: 200, body: "{}"))
        let (model, decision) = try await loaded()
        let reject = try #require(decision.card.actions.first { $0.id == "reject" })

        model.handle(reject, on: decision)
        #expect(model.pending?.action.id == "reject")
        await model.submit("Not this week", action: reject, on: decision)
        #expect(model.receipt(for: decision) == nil)
        #expect(model.decisions.actionError != nil)
        await model.submit("Not this week", action: reject, on: decision)

        let ids = try posts.map { try #require(JSONSerialization.jsonObject(with: $0.httpBody ?? Data()) as? [String: Any])["clientRequestId"] as? String }
        #expect(ids.count == 2)
        #expect(ids[0] != nil && ids[0] == ids[1])
        #expect(model.receipt(for: decision)?.verb == "declined")
    }

    @Test func highRiskAsksForFaceIDFirst() async throws {
        let fake = FakeAuthenticator(.failed)
        let (model, decision) = try await loaded(severity: "high", authenticator: fake)

        await model.handle(try #require(decision.card.primaryAction), on: decision)?.value

        #expect(fake.reasons == ["Approve \"T a\""])
        #expect(model.gate.notApproved)
        #expect(model.receipt(for: decision) == nil)
        #expect(!model.isHeld(decision))
    }

    @Test func nothingSendsWhileLocked() async throws {
        let (model, decision) = try await loaded()
        model.isUnlocked = { false }

        await model.handle(try #require(decision.card.primaryAction), on: decision)?.value

        #expect(model.receipt(for: decision) == nil)
        #expect(model.decisions.held == nil)
        #expect(model.decisions.actionError == "Unlock your \(UIDevice.current.model) to decide.")
    }

    @Test func cardPicturesBecomeAttachments() throws {
        let items = #"[{"sourceKind":"approval","subject":{"id":"ap1","metadata":null},"relatedIssue":null,"detail":{"kind":"approval","summaryExcerpt":null,"images":[{"assetId":"x1","alt":"Home"}],"deliverables":[{"id":"d1","title":"Deck","contentType":"application/pdf","contentPath":"/api/attachments/d1/content","originalFilename":"deck.pdf"}]}}]"#
        let files = try Self.decision(Self.card("a", items: items)).card.previewAttachments
        #expect(files.map(\.contentPath) == ["/api/assets/x1/content", "/api/attachments/d1/content"])
        #expect(files.map(\.isImage) == [true, false])
        #expect(files.first?.displayName == "Home.png")
    }
}
