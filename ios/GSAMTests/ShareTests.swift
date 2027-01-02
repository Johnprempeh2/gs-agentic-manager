import Foundation
import Testing
import UIKit
@testable import GSAM

/// "Send to GSAM": the message it writes, who it offers, and what it sends.
@Suite struct ShareTests {
    static let url = URL(string: "https://example.com/post?id=1")!

    func agent(_ id: String, _ name: String, role: String? = nil, status: String = "idle", reportsTo: String? = nil) -> WAgent {
        WAgent(id: id, name: name, title: nil, status: status, role: role, reportsTo: reportsTo, avatarUrl: nil)
    }

    @Test func messageIsTheNoteThenTheLinkAndText() {
        #expect(ShareMessage.body(note: "  Look at this  ", items: [.link(Self.url)]) == "Look at this\n\nhttps://example.com/post?id=1")
        #expect(ShareMessage.body(note: "", items: [.text(" Quote "), .link(Self.url)]) == "Quote\n\nhttps://example.com/post?id=1")
        // Safari shares the link as a URL and as text: it goes once.
        #expect(ShareMessage.body(note: "", items: [.link(Self.url), .text(Self.url.absoluteString)]) == Self.url.absoluteString)
        // Files alone: named, as the chat does.
        let photo = SharedFile(data: Data([1]), filename: "IMG_1.jpg", contentType: "image/jpeg")
        let pdf = SharedFile(data: Data([2]), filename: "deck.pdf", contentType: "application/pdf")
        #expect(ShareMessage.body(note: "", items: [.file(photo), .file(pdf)]) == "📎 IMG_1.jpg, deck.pdf")
        #expect(ShareMessage.body(note: "For the pitch", items: [.file(pdf)]) == "For the pitch")
    }

    @MainActor @Test func picturesShrinkToJpegAndOtherFilesStayAsTheyAre() throws {
        let png = ChatAttachmentTests.picture(width: 4000, height: 1000)
        let photo = SharedFile.make(data: png, filename: "Screenshot.png", contentType: "image/png")
        #expect(photo.contentType == "image/jpeg")
        #expect(photo.filename == "Screenshot.jpg")
        #expect(UIImage(data: photo.data)?.size == CGSize(width: 2048, height: 512))
        let pdf = SharedFile.make(data: Data("%PDF".utf8), filename: "deck.pdf", contentType: "application/pdf")
        #expect(pdf.data == Data("%PDF".utf8) && pdf.filename == "deck.pdf")
    }

    @Test func listsLiveAgentsWithTheLeadFirst() {
        let one = ShareCompany(id: "c1", name: "One", defaultChatAgentId: "ag3")
        let two = ShareCompany(id: "c2", name: "Two")
        let targets = ShareTarget.list([
            (one, [agent("ag1", "Everest", role: "ceo"), agent("ag2", "Gone", status: "terminated"), agent("ag3", "Atlas", reportsTo: "ag1")]),
            (two, [agent("bg1", "Juniper", reportsTo: "bg2"), agent("bg2", "Kestrel")]),
        ])
        // The company's chosen lead, then the other company's lead, then everyone else.
        #expect(targets.map(\.agent.name) == ["Atlas", "Kestrel", "Everest", "Juniper"])
        #expect(targets.map(\.isLead) == [true, true, false, false])
        #expect(targets.first?.id == "c1/ag3")
    }

    @Test func sendOpensTheChatPostsTheMessageThenUploadsOntoIt() async throws {
        let transport = FakeTransport()
        transport.on("POST /api/companies/c1/chats/ag1", json: #"{"id":"chat1"}"#)
        transport.on("POST /api/issues/chat1/comments", json: #"{"id":"m1"}"#)
        transport.on("POST /api/companies/c1/issues/chat1/attachments", json: #"{"id":"att1"}"#)
        let api = ShareAPI(server: Fixtures.baseURL, token: "tok") { try await transport.send($0) }
        let target = ShareTarget(company: ShareCompany(id: "c1", name: "One"), agent: agent("ag1", "Everest"), isLead: true)
        let file = SharedFile(data: Data("hello".utf8), filename: "notes.txt", contentType: "text/plain")

        try await api.deliver(note: "See this", items: [.link(Self.url), .file(file)], to: target)

        let sent = transport.sent
        #expect(sent.map { "\($0.httpMethod ?? "") \($0.url?.path() ?? "")" } == [
            "POST /api/companies/c1/chats/ag1",
            "POST /api/issues/chat1/comments",
            "POST /api/companies/c1/issues/chat1/attachments",
        ])
        #expect(sent.allSatisfy { $0.value(forHTTPHeaderField: "Authorization") == "Bearer tok" })
        let comment = try JSONDecoder().decode([String: String].self, from: try #require(sent[1].httpBody))
        #expect(comment["body"] == "See this\n\nhttps://example.com/post?id=1")
        #expect(comment["clientRequestId"]?.isEmpty == false)
        let upload = String(decoding: try #require(sent[2].httpBody), as: UTF8.self)
        #expect(sent[2].value(forHTTPHeaderField: "Content-Type")?.hasPrefix("multipart/form-data; boundary=") == true)
        #expect(upload.contains("name=\"issueCommentId\"\r\n\r\nm1\r\n"))
        #expect(upload.contains("name=\"file\"; filename=\"notes.txt\"\r\nContent-Type: text/plain\r\n\r\nhello\r\n"))
    }

    @Test func aFailureSaysWhyAndSendsNothingMore() async throws {
        let transport = FakeTransport()
        transport.on("POST /api/companies/c1/chats/ag1", json: #"{"id":"chat1"}"#)
        transport.on("POST /api/issues/chat1/comments", json: #"{"error":"Agent is paused","details":{"agentId":"ag1"}}"#, status: 409)
        let api = ShareAPI(server: Fixtures.baseURL, token: "tok") { try await transport.send($0) }
        let target = ShareTarget(company: ShareCompany(id: "c1", name: "One"), agent: agent("ag1", "Everest"), isLead: true)
        let file = SharedFile(data: Data([1]), filename: "a.bin", contentType: "application/octet-stream")

        await #expect(throws: ShareError("GSAM said: Agent is paused")) {
            try await api.deliver(note: "Hi", items: [.file(file)], to: target)
        }
        #expect(transport.sent.count == 2)
    }

    @Test func loadsEveryCompanysAgents() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/agents", json: #"[{"id":"ag1","name":"Everest","title":null,"status":"idle","role":"ceo","reportsTo":null,"avatarUrl":null}]"#)
        transport.on("GET /api/companies", json: #"[{"id":"c1","name":"One","defaultChatAgentId":null}]"#)
        let api = ShareAPI(server: Fixtures.baseURL, token: "tok") { try await transport.send($0) }
        let targets = try await api.targets()
        #expect(targets.map(\.id) == ["c1/ag1"])
        #expect(transport.sent.first?.url?.query() == "scope=accessible")
    }
}
