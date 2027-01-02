import Foundation
import Testing
import UIKit
@testable import GSAM

@MainActor
@Suite struct CreateTests {
    let transport = FakeTransport()
    var client: GSAMClient { GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport) }

    private func body(_ request: URLRequest?) throws -> [String: Any] {
        try #require(JSONSerialization.jsonObject(with: request?.httpBody ?? Data()) as? [String: Any])
    }

    @Test func requiredFieldsAreCheckedInOrder() {
        #expect(CreateCheck.problem([("a title", "  \n"), ("a client", "")]) == "Add a title.")
        #expect(CreateCheck.problem([("a title", "Deal"), ("a client", "")]) == "Add a client.")
        #expect(CreateCheck.problem([("a title", "Deal"), ("a client", "o1")]) == nil)
        #expect(CreateCheck.optional("  ") == nil)
        // Leaving a New sheet asks only when words would be lost.
        #expect(!CancelButton.typed("", " \n"))
        #expect(CancelButton.typed("", "Book the venue"))
        #expect(CreateCheck.optional(" Notes ") == "Notes")
    }

    @Test func aTaskCarriesItsAgentPriorityAndProject() async throws {
        transport.on("POST /api/companies/c2/issues", json: #"{"id":"i1","identifier":"SEC-1","title":"Ship it"}"#, status: 201)

        let created = try await client.createTask(
            companyId: "c2", title: "Ship it", description: "Tonight", assigneeAgentId: "ag1", priority: "high", projectId: "pr1"
        )

        #expect(created.id == "i1")
        let request = try #require(transport.sent.first)
        #expect(request.httpMethod == "POST")
        #expect(request.url?.path() == "/api/companies/c2/issues")
        #expect(try body(request) as? [String: String] == [
            "title": "Ship it", "description": "Tonight", "assigneeAgentId": "ag1", "priority": "high", "projectId": "pr1",
        ])
    }

    @Test func aTaskWithoutExtrasSendsOnlyTheTitle() async throws {
        transport.on("POST /api/companies/c1/issues", json: #"{"id":"i1","title":"Ship it"}"#, status: 201)
        _ = try await client.createTask(companyId: "c1", title: "Ship it", description: "", assigneeAgentId: nil)
        #expect(try body(transport.sent.first) as? [String: String] == ["title": "Ship it"])
    }

    @Test func aProjectIsPlannedWithItsLead() async throws {
        transport.on("POST /api/companies/c1/projects", json: #"{"id":"pr9","name":"Website","status":"planned","leadAgentId":"ag2"}"#, status: 201)

        let project = try await client.createProject(companyId: "c1", name: "Website", description: "The new site", leadAgentId: "ag2")

        #expect(project.id == "pr9")
        let request = try #require(transport.sent.first)
        #expect(request.url?.path() == "/api/companies/c1/projects")
        #expect(try body(request) as? [String: String] == [
            "name": "Website", "description": "The new site", "leadAgentId": "ag2", "status": "planned",
        ])
    }

    @Test func aGoalSendsItsTitleAndTargetDate() async throws {
        transport.on("POST /api/companies/c2/goals", json: #"{"id":"g9","title":"Win ten clients","status":"planned"}"#, status: 201)

        let goal = try await client.createGoal(companyId: "c2", title: "Win ten clients", description: nil, targetDate: "2027-03-31")

        #expect(goal.title == "Win ten clients")
        let request = try #require(transport.sent.first)
        #expect(request.url?.path() == "/api/companies/c2/goals")
        #expect(try body(request) as? [String: String] == ["title": "Win ten clients", "targetDate": "2027-03-31"])
    }

    @Test func aClientIsAnOrganisationWithAStatus() async throws {
        transport.on("POST /api/companies/c1/organisations", json: #"{"id":"o9","name":"Northwind","status":"prospect"}"#, status: 201)

        let org = try await client.createOrganisation(companyId: "c1", name: "Northwind", status: "prospect", website: "northwind.com")

        #expect(org.id == "o9")
        let request = try #require(transport.sent.first)
        #expect(request.url?.path() == "/api/companies/c1/organisations")
        #expect(try body(request) as? [String: String] == ["name": "Northwind", "status": "prospect", "website": "northwind.com"])
    }

    @Test func aContactGoesOnItsClient() async throws {
        transport.on("POST /api/companies/c1/organisations/o9/contacts", json: #"{"id":"ct1","name":"Ada Brook","role":null,"email":"ada@northwind.com","phone":null}"#, status: 201)

        var card = BusinessCard(lines: ["Ada Brook", "ada@northwind.com"])
        #expect(card.website == "northwind.com")
        card = card.person
        #expect(card.website.isEmpty)
        let org = try JSONDecoder().decode(WSOrganisation.self, from: Data(#"{"id":"o9","name":"Northwind","status":"client"}"#.utf8))
        let company = Company(id: "c1", name: "Acme", issuePrefix: nil)
        let contact = try await client.createContact(card, at: .client(WSLink(company: company, item: org)))

        #expect(contact.id == "ct1")
        let request = try #require(transport.sent.first)
        #expect(try body(request) as? [String: String] == ["name": "Ada Brook", "email": "ada@northwind.com"])
    }

    @Test func aBusinessCardFillsInTheRightFields() {
        let card = BusinessCard(lines: [
            "HARBOUR STUDIO", "ADA BROOK", "Creative Director", "T 020 7946 0018", "M 07700 900123", "F 020 7946 0019",
            "Ada.Brook@harbourstudio.co.uk", "www.harbourstudio.co.uk", "12 Dock Road, London",
        ])
        #expect(card.company == "HARBOUR STUDIO")
        #expect(card.name == "Ada Brook")
        #expect(card.role == "Creative Director")
        #expect(card.phone == "07700 900123")
        #expect(card.email == "ada.brook@harbourstudio.co.uk")
        #expect(card.website == "www.harbourstudio.co.uk")

        // The person first, no website, and a company known by its "Ltd".
        let small = BusinessCard(lines: ["Tom O'Neil", "Owner", "O'Neil Roofing Ltd", "tom@oneilroofing.com"])
        #expect(small.company == "O'Neil Roofing Ltd")
        #expect(small.name == "Tom O'Neil")
        #expect(small.role == "Owner")
        #expect(small.website == "oneilroofing.com")

        // A shared mail address says nothing about the company, so it is left to the person.
        let alone = BusinessCard(lines: ["Mia Stone", "mia.stone@gmail.com"])
        #expect(alone.website.isEmpty)
        #expect(alone.company.isEmpty)
        #expect(alone.name == "Mia Stone")
        #expect(BusinessCard(lines: ["", "  "]).isEmpty)
    }

    @Test func aDealGoesThroughTheBatchImportWithItsClient() async throws {
        transport.on("POST /api/pipelines/p1/cases/batch", json: """
        [{"ok":true,"created":true,"case":{"id":"d9","title":"Northwind rollout","stageId":"s1","version":1,"organisationId":"o9"}}]
        """)

        let deal = try await client.createDeal(pipelineId: "p1", ["title": .string("Northwind rollout"), "organisationId": .string("o9"), "stageKey": .string("lead")])

        #expect(deal.id == "d9")
        let request = try #require(transport.sent.first)
        #expect(request.url?.path() == "/api/pipelines/p1/cases/batch")
        let items = try #require(try body(request)["items"] as? [[String: String]])
        #expect(items == [["title": "Northwind rollout", "organisationId": "o9", "stageKey": "lead"]])
    }

    @Test func aRefusedDealSaysWhyInPlainWords() async throws {
        transport.on("POST /api/pipelines/p1/cases/batch", json: """
        [{"ok":false,"caseKey":null,"error":{"status":422,"message":"Budget is required"}}]
        """)
        await #expect(throws: GSAMError.server(status: 422, message: "Budget is required")) {
            try await client.createDeal(pipelineId: "p1", ["title": .string("Deal"), "organisationId": .string("o9")])
        }
        #expect(GSAMError.server(status: 422, message: "Budget is required").localizedDescription == "GSAM said: Budget is required")
    }

    @Test func aServerRefusalComesBackAsItsMessage() async throws {
        transport.on("POST /api/companies/c1/projects", json: #"{"error":"Lead agent not found"}"#, status: 422)
        await #expect(throws: GSAMError.server(status: 422, message: "Lead agent not found")) {
            try await client.createProject(companyId: "c1", name: "X", description: nil, leadAgentId: "gone")
        }
    }
}

@MainActor
@Suite struct ChatAttachmentTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    func chat() -> ChatModel {
        let conversation = Conversation(
            id: "agent:ag1", kind: .agent, company: session.companies[0], name: "Everest", agentId: "ag1", issueId: "chat1",
            lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false, unreadCount: 0, muted: false, names: ["ag1": "Everest"]
        )
        return ChatModel(conversation: conversation, session: session, outbox: .fresh)
    }

    static func picture(width: CGFloat, height: CGFloat) -> Data {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format).pngData { context in
            UIColor.systemGreen.setFill()
            context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        }
    }

    @Test func bigPhotosShrinkToJpegOf2048OnTheLongEdge() throws {
        let photo = try #require(ChatUpload.photo(Self.picture(width: 4000, height: 1000)))
        #expect(photo.contentType == "image/jpeg")
        #expect(photo.filename == "photo.jpg")
        let image = try #require(UIImage(data: photo.data))
        #expect(image.size == CGSize(width: 2048, height: 512))
        #expect(photo.data.starts(with: [0xFF, 0xD8]))

        // Small ones keep their size; non-pictures are refused.
        let small = try #require(ChatUpload.photo(Self.picture(width: 300, height: 600)))
        #expect(UIImage(data: small.data)?.size == CGSize(width: 300, height: 600))
        #expect(ChatUpload.photo(Data("not a picture".utf8)) == nil)
    }

    @Test func aPhotoGoesOnTheMessageItWasSentWith() async throws {
        transport.on("POST /api/issues/chat1/comments", json: """
        {"id":"m9","issueId":"chat1","authorType":"user","authorAgentId":null,"authorUserId":"u1","body":"See this","createdAt":"2026-12-15T12:00:00.000Z"}
        """)
        transport.on("POST /api/companies/c1/issues/chat1/attachments", json: """
        {"id":"att9","issueCommentId":"m9","contentType":"image/jpeg","byteSize":4,"originalFilename":"photo.jpg","contentPath":"/api/attachments/att9/content"}
        """, status: 201)
        let model = chat()
        model.draft = "See this"
        model.pending = [ChatUpload(data: Data("jpeg".utf8), filename: "photo.jpg", contentType: "image/jpeg")]
        #expect(model.canSend)

        await model.send()

        #expect(model.pending.isEmpty)
        #expect(model.messages.map(\.body) == ["See this"])
        #expect(model.messages.first?.status == .sent)
        #expect(model.messages.first?.files.map(\.id) == ["att9"])
        #expect(model.messages.first?.voiceNote == nil)
        // Find the upload by path: typing the draft pings "typing" in the
        // background, and under load that ping can land after the upload.
        let uploads = transport.sent.filter { $0.url?.path() == "/api/companies/c1/issues/chat1/attachments" }
        #expect(uploads.count == 1)
        let upload = try #require(uploads.first)
        #expect(upload.value(forHTTPHeaderField: "Content-Type")?.hasPrefix("multipart/form-data; boundary=") == true)
        let form = String(decoding: upload.httpBody ?? Data(), as: UTF8.self)
        #expect(form.contains("name=\"issueCommentId\"\r\n\r\nm9\r\n"))
        #expect(form.contains("name=\"file\"; filename=\"photo.jpg\"\r\nContent-Type: image/jpeg\r\n\r\njpeg\r\n"))
    }

    @Test func filesWithoutWordsAreNamedInTheMessage() async throws {
        transport.on("POST /api/issues/chat1/comments", json: """
        {"id":"m9","issueId":"chat1","authorType":"user","authorAgentId":null,"authorUserId":"u1","body":"📎 brief.pdf","createdAt":"2026-12-15T12:00:00.000Z"}
        """)
        transport.on("/attachments", json: #"{"id":"a1","issueCommentId":"m9","contentType":"application/pdf","contentPath":"/x"}"#, status: 201)
        let model = chat()
        model.pending = [ChatUpload(data: Data("%PDF".utf8), filename: "brief.pdf", contentType: "application/pdf")]

        await model.send()

        let comment = try #require(transport.sent.first)
        #expect((try JSONSerialization.jsonObject(with: comment.httpBody ?? Data()) as? [String: String])?["body"] == "📎 brief.pdf")
        #expect(model.messages.first?.files.first?.isImage == false)
    }

    @Test func aFailedUploadRetriesOnlyTheFile() async throws {
        transport.on("POST /api/issues/chat1/comments", json: """
        {"id":"m9","issueId":"chat1","authorType":"user","authorAgentId":null,"authorUserId":"u1","body":"Look","createdAt":"2026-12-15T12:00:00.000Z"}
        """)
        transport.on("POST /api/companies/c1/issues/chat1/attachments",
            .init(status: 422, body: #"{"error":"Attachment is larger than the 10 MB limit"}"#),
            .init(status: 201, body: #"{"id":"att9","issueCommentId":"m9","contentType":"image/jpeg","contentPath":"/x"}"#))
        let model = chat()
        model.draft = "Look"
        model.pending = [ChatUpload(data: Data("jpeg".utf8), filename: "photo.jpg", contentType: "image/jpeg")]

        await model.send()
        let failed = try #require(model.messages.first)
        guard case let .failed(reason) = failed.status else { Issue.record("Expected a failure"); return }
        #expect(reason.contains("photo.jpg did not upload"))

        await model.retry(failed)

        #expect(model.messages.first?.status == .sent)
        #expect(model.messages.first?.files.map(\.id) == ["att9"])
        #expect(transport.sent.filter { $0.url?.path().hasSuffix("/comments") == true }.count == 1)
    }

    @Test func attachmentsJoinTheirMessagesByKind() async {
        transport.on("GET /api/issues/chat1/comments", json: """
        [{"id":"m2","issueId":"chat1","authorType":"user","authorAgentId":null,"authorUserId":"u1","body":"Here","createdAt":"2026-12-15T12:01:00.000Z"},
         {"id":"m1","issueId":"chat1","authorType":"agent","authorAgentId":"ag1","authorUserId":null,"body":"Morning.","createdAt":"2026-12-15T12:00:00.000Z"}]
        """)
        transport.on("GET /api/issues/chat1/attachments", json: """
        [{"id":"shot","issueCommentId":"m2","contentType":"image/png","byteSize":10,"originalFilename":"shot.png","contentPath":"/api/attachments/shot/content"},
         {"id":"doc","issueCommentId":"m2","contentType":"application/pdf","byteSize":10,"originalFilename":"brief.pdf","contentPath":"/api/attachments/doc/content"},
         {"id":"vn","issueCommentId":"m1","contentType":"audio/x-caf","byteSize":10,"originalFilename":"voice-note.caf","contentPath":"/api/attachments/vn/content"},
         {"id":"loose","issueCommentId":null,"contentType":"image/png","contentPath":"/z"}]
        """)
        transport.on("/read", json: "{}")
        let model = chat()

        await model.loadLatest()
        await model.loadLatest()

        #expect(model.messages.map(\.voiceNote?.id) == ["vn", nil])
        #expect(model.messages.map { $0.files.map(\.id) } == [[], ["shot", "doc"]])
        #expect(model.messages[1].files.map(\.isImage) == [true, false])
    }
}
