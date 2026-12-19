import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct ReviewTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [company]
        )
    }

    var company: Company { try! GSAMClient.decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0] }

    /// The server's review card (decisions-feed.ts): the reviewer's PATCH verdicts.
    static let reviewActions = """
    [{"id":"approve","label":"Approve","description":"Approve the review.","recommended":false,"disabledReason":null,"type":"request",
      "requests":[{"method":"PATCH","path":"/api/issues/i1","body":{"status":"done","comment":"Approved from Decisions."}}],"href":null,"input":null},
     {"id":"request_changes","label":"Request changes","description":"Send it back.","recommended":false,"disabledReason":null,"type":"request",
      "requests":[{"method":"PATCH","path":"/api/issues/i1","body":{"status":"in_progress"}}],"href":null,
      "input":{"field":"comment","type":"text","label":"What must change","required":true,"options":null}},
     {"id":"not_now","label":"Not now","description":"d","recommended":false,"disabledReason":null,"type":"request",
      "requests":[{"method":"POST","path":"/issues/i1/snooze","body":{}}],"href":null,"input":null}]
    """

    /// A stalled review: the board decides through the stalled-review endpoint, with a note.
    static let stalledActions = """
    [{"id":"approve","label":"Approve","description":"The task is marked done.","recommended":false,"disabledReason":null,"type":"request",
      "requests":[{"method":"POST","path":"/api/issues/i1/stalled-review-decision","body":{"action":"approve"}}],"href":null,"input":null},
     {"id":"request_changes","label":"Request changes","description":"Write a note first.","recommended":false,"disabledReason":null,"type":"request",
      "requests":[{"method":"POST","path":"/api/issues/i1/stalled-review-decision","body":{"action":"request_changes"}}],"href":null,
      "input":{"field":"note","type":"text","label":"What must change","required":true,"options":null}}]
    """

    static func card(kind: String = "review", actions: String = reviewActions, detail: String = "null", task: String = "i1") -> String {
        """
        {"id":"task:\(task)","kind":"\(kind)","task":{"kind":"issue","id":"\(task)","title":"Write the brief","identifier":"GRE-1","status":"in_review","href":"/GRE/issues/GRE-1"},
         "title":"Write the brief","decision":"Review it","why":{"text":"w","waitingSince":null},"recommendation":null,"questions":[],
         "reason":"r","waiting":{"id":"ag2","name":"Mica"},"nextStep":"n","severity":"high","activityAt":"2026-12-15T12:00:00.000Z",
         "actions":\(actions),"atDesk":null,
         "items":[{"sourceKind":"review","subject":{"id":"\(task)","metadata":null},"relatedIssue":null,"detail":\(detail)}]}
        """
    }

    static let deliverable = """
    {"id":"d1","title":"Run of show","kind":"brief","stage":"in_review","version":2,"versionCount":2,"summary":"Shorter agenda.",
     "openPath":"/api/attachments/a1/content","contentType":"text/markdown","originalFilename":"run.md",
     "issue":{"id":"i1","identifier":"GRE-1","title":"Write the brief"},"createdByAgent":{"id":"ag2","name":"Mica"},"updatedAt":"2026-12-15T12:00:00.000Z"}
    """

    func decision(_ json: String) throws -> CompanyDecision {
        CompanyDecision(company: company, card: try GSAMClient.decoder.decode(DecisionCard.self, from: Data(json.utf8)), agents: [])
    }

    func body(_ request: URLRequest?) throws -> [String: String] {
        try JSONDecoder().decode([String: String].self, from: request?.httpBody ?? Data())
    }

    // MARK: Requests

    @Test func approveSendsTheCardsPatchAsTheWebsiteDoes() async throws {
        transport.on("PATCH /api/issues/i1", json: "{}")
        let model = ReviewModel(company: company, decision: try decision(Self.card()), session: session)

        #expect(await model.approve())

        let sent = try #require(transport.sent.last)
        #expect(sent.httpMethod == "PATCH")
        #expect(sent.url?.path() == "/api/issues/i1")
        #expect(try body(sent) == ["status": "done", "comment": "Approved from Decisions."])
    }

    @Test func requestChangesPutsTheNoteInTheCommentField() async throws {
        transport.on("PATCH /api/issues/i1", json: "{}")
        let model = ReviewModel(company: company, decision: try decision(Self.card()), session: session)

        #expect(await model.requestChanges(note: "  Move the panel before lunch.  "))

        let sent = try #require(transport.sent.last)
        #expect(sent.httpMethod == "PATCH")
        #expect(sent.url?.path() == "/api/issues/i1")
        #expect(try body(sent) == ["status": "in_progress", "comment": "Move the panel before lunch."])
    }

    @Test func stalledReviewSendsTheNoteToTheStalledDecision() async throws {
        transport.on("POST /api/issues/i1/stalled-review-decision", json: "{}")
        let model = ReviewModel(company: company, decision: try decision(Self.card(actions: Self.stalledActions)), session: session)

        #expect(await model.requestChanges(note: "Fix the dates"))
        let sent = try #require(transport.sent.last)
        #expect(sent.httpMethod == "POST")
        #expect(try body(sent) == ["action": "request_changes", "note": "Fix the dates"])

        #expect(await model.approve())
        #expect(try body(transport.sent.last) == ["action": "approve"])
    }

    @Test func anEmptyNoteSendsNothing() async throws {
        let model = ReviewModel(company: company, decision: try decision(Self.card()), session: session)
        #expect(await model.requestChanges(note: "   ") == false)
        #expect(transport.sent.isEmpty)
    }

    @Test func aRefusalSaysWhy() async throws {
        transport.on("PATCH /api/issues/i1", json: #"{"error":"Only the reviewer can approve"}"#, status: 422)
        let model = ReviewModel(company: company, decision: try decision(Self.card()), session: session)
        #expect(await model.approve() == false)
        #expect(model.actionError?.contains("Only the reviewer can approve") == true)
    }

    // MARK: Card → screen

    @Test func aReviewCardOpensTheReviewScreenInsteadOfABareApprove() throws {
        let card = try decision(Self.card()).card
        #expect(card.opensReview)
        #expect(card.primaryAction?.id == DecisionCard.reviewActionId)
        #expect(card.primaryAction?.type == "review")
        #expect(card.otherActions.map(\.id) == ["approve", "request_changes"])
    }

    @Test func anApprovalOrAReviewWithNoVerdictIsNotAReview() throws {
        let approval = try decision(DecisionsTests.card(id: "a", severity: "high", at: "2026-12-15T12:00:00.000Z", actions: "[\(DecisionsTests.approve)]")).card
        #expect(!approval.opensReview)
        #expect(approval.primaryAction?.id == "approve")

        let waitingOnSomeoneElse = try decision(Self.card(actions: "[]")).card
        #expect(!waitingOnSomeoneElse.opensReview)
    }

    @Test func theScreenShowsTheHandOffFromTheReviewDetail() throws {
        let detail = """
        {"kind":"review","lastUpdate":{"commentId":"c9","authorAgentId":"ag2","excerpt":"Done: six sessions.","createdAt":"2026-12-15T12:00:00.000Z","kind":"handoff"},
         "workProduct":{"type":"pull_request","title":"Brief","url":"https://github.com/x/y/pull/1"},"images":[]}
        """
        let model = ReviewModel(company: company, decision: try decision(Self.card(detail: detail)), session: session)
        #expect(model.agentNote == "Done: six sessions.")
        #expect(model.agentName == "Mica")
        #expect(model.workProduct?.type == "pull_request")
        #expect(model.taskTitle == "Write the brief")
    }

    @Test func aDeliverableFindsItsReviewCardAndFile() async throws {
        transport.on("GET /api/companies/c1/decisions-feed", json: DecisionsTests.feed([
            DecisionsTests.card(id: "other", severity: "low", at: "2026-12-15T12:00:00.000Z", actions: "[]"),
            Self.card(),
        ]))
        transport.on("GET /api/attachments/a1/content", json: "# Run of show\n\n- 09:00 Welcome")
        transport.on("/opened", json: "{}")
        let item = try GSAMClient.decoder.decode(WSDeliverable.self, from: Data(Self.deliverable.utf8))
        let model = ReviewModel(company: company, deliverable: item, session: session)

        await model.load()

        #expect(model.card?.id == "task:i1")
        #expect(model.canDecide)
        #expect(model.previewKind == .markdown)
        #expect(model.fileText?.hasPrefix("# Run of show") == true)
        #expect(model.versionLabel == "Version 2")
        #expect(model.agentNote == "Shorter agenda.")
    }

    @Test func aCardFindsItsTasksNewestDeliverable() async throws {
        transport.on("GET /api/companies/c1/deliverables", json: #"{"deliverables":[\#(Self.deliverable)],"total":1}"#)
        transport.on("GET /api/attachments/a1/content", json: "text")
        transport.on("/opened", json: "{}")
        let model = ReviewModel(company: company, decision: try decision(Self.card()), session: session)

        await model.load()

        #expect(model.deliverable?.id == "d1")
        #expect(model.title == "Run of show")
    }

    // MARK: Screenshots

    static let eightShots = "[" + (1 ... 8).map { n in
        #"{"id":"img\#(n)","issueCommentId":null,"assetId":"as\#(n)","contentType":"image/png","byteSize":1000,"originalFilename":"step-\#(n).png","contentPath":"/api/attachments/img\#(n)/content"}"#
    }.joined(separator: ",") + "]"

    /// Artifacts for the first four (the same files) and a pull request.
    static let artifacts = "[" + (1 ... 4).map { n in
        #"{"id":"wp\#(n)","type":"artifact","provider":"paperclip","title":"step-\#(n).png","metadata":{"attachmentId":"img\#(n)","contentType":"image/png","contentPath":"/api/attachments/img\#(n)/content","originalFilename":"step-\#(n).png"}}"#
    }.joined(separator: ",") + #",{"id":"pr","type":"pull_request","provider":"github","title":"PR 12","url":"https://example.com/pr/12"}]"#

    /// Build 86: GRE-9253 handed over no file, but 8 screenshots; Review showed none.
    @Test func aReviewWithNoFileShowsTheTasksEightScreenshotsOnce() async throws {
        transport.on("GET /api/issues/i1/attachments", json: Self.eightShots)
        transport.on("GET /api/issues/i1/work-products", json: Self.artifacts)
        let detail = #"{"kind":"generic","summaryExcerpt":null,"images":[{"assetId":"as1","alt":"step-1.png"},{"assetId":"as2","alt":"step-2.png"}]}"#
        let model = ReviewModel(company: company, decision: try decision(Self.card(detail: detail)), session: session)

        await model.load()

        #expect(model.deliverable == nil)
        #expect(model.screenshots.count == 8)
        #expect(Set(model.screenshots.map(\.contentPath)).count == 8)
        #expect(model.screenshots.allSatisfy { $0.isImage })
    }

    @Test func screenshotsComeFromArtifactsAndTheCardWhenTheListFails() throws {
        let products = try GSAMClient.decoder.decode([TaskWorkProduct].self, from: Data(Self.artifacts.utf8))
        let card = try decision(Self.card(detail: #"{"kind":"generic","summaryExcerpt":null,"images":[{"assetId":"as9","alt":"extra"}]}"#)).card
        let shots = ReviewModel.screenshots(attachments: [], products: products, cardImages: card.previewAttachments, excluding: nil)
        #expect(shots.map(\.id) == ["img1", "img2", "img3", "img4", "asset-as9"])
    }

    @Test func theHandedOverFileIsNotShownTwice() throws {
        let files = try GSAMClient.decoder.decode([ChatAttachment].self, from: Data(Self.eightShots.utf8))
        let shots = ReviewModel.screenshots(attachments: files, products: [], cardImages: [], excluding: "/api/attachments/img3/content")
        #expect(shots.count == 7)
        #expect(!shots.contains { $0.id == "img3" })
    }

    // MARK: Preview type

    @Test(arguments: [
        ("application/pdf", nil, ReviewPreviewKind.pdf),
        (nil, "report.PDF", .pdf),
        ("image/png", nil, .image),
        (nil, "mockup.jpg", .image),
        ("text/markdown; charset=utf-8", nil, .markdown),
        ("application/octet-stream", "brief.md", .markdown),
        ("text/plain", nil, .text),
        ("application/json", nil, .text),
        ("text/html", nil, .other),
        (nil, "deck.pptx", .other),
        (nil, nil, .other),
    ] as [(String?, String?, ReviewPreviewKind)])
    func detectsThePreview(contentType: String?, filename: String?, expected: ReviewPreviewKind) {
        #expect(ReviewPreviewKind.detect(contentType: contentType, filename: filename) == expected)
    }

    @Test func aLiveSiteIsALink() {
        #expect(ReviewPreviewKind.detect(contentType: "application/pdf", filename: nil, isLink: true) == .link)
    }

    // MARK: Links

    @Test func deliverableAndWorkProductLinksOpenTheReview() {
        #expect(AppLink(href: "/GRE/deliverables?open=d1") == .deliverable(prefix: "GRE", id: "d1"))
        #expect(AppLink(href: "/GRE/issues/GRE-1#work-product-d1") == .deliverable(prefix: "GRE", id: "d1", taskId: "GRE-1"))
        #expect(AppLink(href: "https://gsam.example.ts.net:3100/GRE/deliverables?open=d1", server: Fixtures.baseURL) == .deliverable(prefix: "GRE", id: "d1"))
        #expect(AppLink(href: "/GRE/issues/GRE-1") == .task(prefix: "GRE", id: "GRE-1"))
        #expect(!AppLink.deliverable(prefix: "GRE", id: "d1").isScreen)
    }

    @Test func markdownBecomesBlocks() {
        let blocks = MarkdownDocument.blocks("# Title\n\nOne\ntwo\n\n- a\n* b\n```\ncode\n```")
        #expect(blocks == [.heading(level: 1, "Title"), .paragraph("One two"), .bullet("a"), .bullet("b"), .code("code")])
    }
}
