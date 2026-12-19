import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct TaskHubTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    static let products = """
    [{"id":"wp1","companyId":"c1","issueId":"t1","type":"artifact","provider":"paperclip","title":"Deck","url":null,"status":"active",
      "reviewState":"none","isPrimary":true,"summary":null,"createdByRunId":"r1","createdAt":"2026-12-18T10:00:00.000Z","updatedAt":"2026-12-18T11:00:00.000Z",
      "metadata":{"attachmentId":"a1","contentType":"application/pdf","contentPath":"/api/attachments/a1/content","byteSize":10}},
     {"id":"wp2","type":"pull_request","provider":"github","title":"PR 12","url":"https://github.com/x/y/pull/12","metadata":{"number":12}}]
    """
    static let documents = """
    [{"id":"d1","companyId":"c1","issueId":"t1","key":"plan","title":null,"format":"markdown","body":"# Plan","latestRevisionId":"r","latestRevisionNumber":2,
      "createdByAgentId":"ag1","createdByUserId":null,"updatedByAgentId":"ag2","updatedByUserId":null,"lockedAt":null,
      "createdAt":"2026-12-17T10:00:00.000Z","updatedAt":"2026-12-18T09:00:00.000Z"}]
    """
    static let attachments = """
    [{"id":"a1","companyId":"c1","issueId":"t1","issueCommentId":null,"assetId":"as1","provider":"local","objectKey":"k","contentType":"application/pdf",
      "byteSize":10,"sha256":"x","originalFilename":"deck.pdf","createdByAgentId":"ag1","createdByUserId":null,
      "createdAt":"2026-12-18T10:00:00.000Z","updatedAt":"2026-12-18T10:00:00.000Z","contentPath":"/api/attachments/a1/content"},
     {"id":"a2","contentType":"image/png","byteSize":20,"originalFilename":"shot.png","createdByAgentId":null,"createdByUserId":"u1",
      "createdAt":"2026-12-18T12:00:00.000Z","contentPath":"/api/attachments/a2/content"},
     {"id":"a3","contentType":"text/html; charset=utf-8","originalFilename":"page.html","contentPath":"/api/attachments/a3/content"}]
    """

    @Test func decodesAndCountsDeliverablesWithoutRepeatingAFile() async {
        transport.on("GET /api/issues/t1/work-products", json: Self.products)
        transport.on("GET /api/issues/t1/documents", json: Self.documents)
        transport.on("GET /api/issues/t1/attachments", json: Self.attachments)
        let model = TaskDeliverablesModel(issueId: "t1", session: session, onSessionEnded: {})

        await model.load()

        #expect(model.isLoading == false)
        #expect(model.problem == nil)
        // a1 is the artifact's own file: it shows once, as the work product.
        #expect(model.items.map(\.id) == ["wp:wp1", "wp:wp2", "doc:d1", "file:a2", "file:a3"])
        #expect(model.items.map(\.kind) == ["File", "Pull request", "Plan", "Image", "HTML"])
        #expect(model.items[0].filePath == "/api/attachments/a1/content")
        #expect(model.items[2].title == "Plan")
        #expect(model.items[2].agentId == "ag2")
        #expect(model.items[3].userId == "u1")
        #expect(model.items[3].isImage)
    }

    @Test func oneFailingListStillShowsTheOthersAndSaysWhy() async {
        transport.on("GET /api/issues/t1/work-products", json: "[]")
        transport.on("GET /api/issues/t1/documents", json: #"{"error":"Boom"}"#, status: 500)
        transport.on("GET /api/issues/t1/attachments", json: Self.attachments)
        let model = TaskDeliverablesModel(issueId: "t1", session: session, onSessionEnded: {})

        await model.load()

        #expect(model.items.count == 3)
        #expect(model.problem?.contains("Boom") == true)
    }

    @Test func emptyListsMeanNoDeliverables() async {
        transport.on("/work-products", json: "[]")
        transport.on("/documents", json: "[]")
        transport.on("/attachments", json: "[]")
        let model = TaskDeliverablesModel(issueId: "t1", session: session, onSessionEnded: {})

        await model.load()

        #expect(model.items.isEmpty)
        #expect(model.problem == nil)
    }

    @Test func signedOutEndsTheSession() async {
        transport.on("/api/issues/t1/", json: "{}", status: 401)
        var ended = false
        let model = TaskDeliverablesModel(issueId: "t1", session: session, onSessionEnded: { ended = true })

        await model.load()

        #expect(ended)
    }

    static let details = """
    {"id":"t1","title":"Ship it","description":null,"status":"todo","priority":"medium","assigneeAgentId":"ag1","assigneeUserId":null,
     "projectId":"p1","goalId":null,"parentId":null,"dueDate":null,"labelIds":["l1"],"blockedBy":[{"id":"t2","identifier":"GRE-2","title":"Other"}],
     "updatedAt":"2026-12-18T10:00:00.000Z"}
    """

    @Test func editSendsOnlyTheChangedFieldsByTheirServerNames() throws {
        let task = try GSAMClient.decoder.decode(TaskDetails.self, from: Data(Self.details.utf8))
        let original = TaskDraft(task)
        #expect(original.assignee == "agent:ag1")
        #expect(original.blockedByIds == ["t2"])
        #expect(original.changes(from: original).isEmpty)

        var draft = original
        draft.title = "  Ship it now "
        draft.assignee = "user:u9"
        draft.projectId = ""
        draft.labelIds = ["l2", "l1"]
        draft.dueDate = "2027-01-05"

        #expect(draft.changes(from: original) == [
            "title": .string("Ship it now"),
            "assigneeAgentId": .null,
            "assigneeUserId": .string("u9"),
            "projectId": .null,
            "labelIds": .array([.string("l1"), .string("l2")]),
            "dueDate": .string("2027-01-05"),
        ])

        var blockers = original
        blockers.blockedByIds = []
        blockers.description = "Details"
        #expect(blockers.changes(from: original) == ["blockedByIssueIds": .array([]), "description": .string("Details")])
    }

    @Test func aConflictKeepsOnlyTheEditsMadeHere() {
        var original = TaskDraft()
        original.title = "A"
        original.priority = "low"
        var mine = original
        mine.title = "Mine"
        var theirs = original
        theirs.priority = "high"
        theirs.title = "Theirs"

        let rebased = mine.rebased(from: original, onto: theirs)

        #expect(rebased.title == "Mine")
        #expect(rebased.priority == "high")
        #expect(rebased.changes(from: theirs) == ["title": .string("Mine")])
    }

    @Test func savePatchesTheTaskAndReadsItBack() async throws {
        transport.on("PATCH /api/issues/t1", json: TasksTests.task("t1", "Ship it now", at: "2026-12-18T11:00:00.000Z"))
        let saved = try await session.client.editTask(id: "t1", fields: ["title": .string("Ship it now")])

        #expect(saved.title == "Ship it now")
        let patch = try #require(transport.sent.first { $0.httpMethod == "PATCH" })
        let body = try JSONSerialization.jsonObject(with: patch.httpBody ?? Data()) as? [String: Any]
        #expect(body?.keys.sorted() == ["title"])
    }

    @Test func aRefusedSaveSaysWhy() async {
        transport.on("PATCH /api/issues/t1", json: #"{"error":"dueDate needs a plan goal"}"#, status: 422)
        await #expect(throws: GSAMError.server(status: 422, message: "dueDate needs a plan goal")) {
            _ = try await session.client.editTask(id: "t1", fields: ["dueDate": .string("2027-01-05")])
        }
    }
}
