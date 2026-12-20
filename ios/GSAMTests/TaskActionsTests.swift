import Foundation
import Testing
@testable import GSAM

@Suite struct LinkifyTests {
    let prefixes: Set<String> = ["GRE"]

    @Test func bareTaskIdsBecomeTaskLinks() {
        #expect(AppLink.linkifyTaskIds("See GRE-1234, then GRE-7.", prefixes: prefixes)
            == "See [GRE-1234](/GRE/issues/GRE-1234), then [GRE-7](/GRE/issues/GRE-7).")
    }

    @Test func leavesOtherPrefixesLinksUrlsAndCodeAlone() {
        let text = "ABC-12 [GRE-1](/GRE/issues/GRE-1) https://x.test/GRE/issues/GRE-2 `GRE-3` /GRE/issues/GRE-4 XGRE-5 GRE-6x gre-7"
        #expect(AppLink.linkifyTaskIds(text, prefixes: prefixes) == text)
        #expect(AppLink.linkifyTaskIds("GRE-1", prefixes: []) == "GRE-1")
    }

    @Test func renderKeepsBulletsAndHeadingsAndLinksTheId() {
        let rendered = MessageBubble.render("## Done\n- shipped GRE-12", issuePrefixes: prefixes)
        #expect(String(rendered.characters) == "Done\n• shipped GRE-12")
        let link = rendered.runs.first { $0.link != nil }?.link
        #expect(link?.absoluteString == "/GRE/issues/GRE-12")
    }

    @Test func tappedLinksOpenInTheAppOnlyForGSAM() {
        let server = URL(string: "https://gsam.example.ts.net:3100")
        #expect(AppLink(opening: URL(string: "/GRE/issues/GRE-12")!, server: server) == .task(prefix: "GRE", id: "GRE-12"))
        #expect(AppLink(opening: URL(string: "https://gsam.example.ts.net:3100/GRE/issues/GRE-1")!, server: server) == .task(prefix: "GRE", id: "GRE-1"))
        #expect(AppLink(opening: URL(string: "agent://ag1")!, server: server) == .agent(prefix: nil, id: "ag1"))
        #expect(AppLink(opening: URL(string: "https://apple.com/GRE/issues/GRE-1")!, server: server) == nil)
        #expect(AppLink(opening: URL(string: "mailto:john@example.com")!, server: server) == nil)
    }
}

@MainActor
@Suite struct TaskActionsTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    func loaded() async throws -> (TasksModel, TaskRow) {
        transport.on("GET /api/companies/c1/agents", json: TasksTests.agents)
        transport.on("GET /api/companies/c1/issues", json: "[" + TasksTests.task("1", "A", at: "2026-12-15T10:00:00.000Z") + "]")
        let model = TasksModel(session: session, defaults: .fresh)
        await model.load()
        return (model, try #require(model.visible.first))
    }

    func patchBody() throws -> [String: Any] {
        let patch = try #require(transport.sent.last { $0.httpMethod == "PATCH" })
        #expect(patch.url?.path() == "/api/issues/1")
        return try #require(try JSONSerialization.jsonObject(with: patch.httpBody ?? Data()) as? [String: Any])
    }

    @Test func assigningAnAgentClearsTheUser() async throws {
        transport.on("PATCH /api/issues/1", json: "{}")
        let (model, row) = try await loaded()
        let everest = try #require(model.agents(for: row.company).first { $0.id == "ag1" })

        #expect(await model.assign(row, agent: everest, userId: nil))

        let body = try patchBody()
        #expect(body["assigneeAgentId"] as? String == "ag1")
        #expect(body["assigneeUserId"] is NSNull)
        #expect(model.visible.first?.assigneeName == "Everest")
    }

    @Test func assigningMeClearsTheAgent() async throws {
        transport.on("PATCH /api/issues/1", json: "{}")
        let (model, row) = try await loaded()

        #expect(await model.assign(row, agent: nil, userId: "u1"))

        let body = try patchBody()
        #expect(body["assigneeAgentId"] is NSNull)
        #expect(body["assigneeUserId"] as? String == "u1")
        #expect(model.visible.first?.agent == nil)
        #expect(model.visible.first?.task.assigneeUserId == "u1")
    }

    @Test func aFailedPriorityChangePutsItBack() async throws {
        transport.on("PATCH /api/issues/1", json: #"{"error":"Not allowed"}"#, status: 403)
        let (model, row) = try await loaded()

        #expect(await !model.setPriority("critical", for: row))

        #expect(try patchBody() as NSDictionary == ["priority": "critical"] as NSDictionary)
        #expect(model.visible.first?.task.priority == "medium")
        #expect(model.actionError?.hasPrefix("Could not change the priority.") == true)
    }

    @Test func signedOutEndsTheSession() async throws {
        transport.on("PATCH /api/issues/1", json: "{}", status: 401)
        var ended = false
        transport.on("GET /api/companies/c1/agents", json: TasksTests.agents)
        transport.on("GET /api/companies/c1/issues", json: "[" + TasksTests.task("1", "A", at: "2026-12-15T10:00:00.000Z") + "]")
        let model = TasksModel(session: session, onSessionEnded: { ended = true }, defaults: .fresh)
        await model.load()
        let row = try #require(model.visible.first)

        #expect(await !model.setPriority("low", for: row))
        #expect(ended)
    }

    @Test func nudgeMentionsTheIdleAgentAndPostsAComment() async throws {
        let (_, row) = try await loaded()
        #expect(row.canNudge)
        #expect(row.nudgeText == "[@Mica](agent://ag2) any update on this?")
        var working = row
        working.task = TaskItem(
            id: "1", companyId: "c1", identifier: nil, title: "A", description: nil, status: "in_progress", priority: nil,
            assigneeAgentId: "ag2", assigneeUserId: nil, executionRunId: "r1", updatedAt: Date(), lastActivityAt: nil, isUnreadForMe: nil
        )
        #expect(!working.canNudge)

        transport.on("POST /api/issues/1/comments", json: #"{"id":"c9","issueId":"1","authorType":"user","authorAgentId":null,"authorUserId":"u1","body":"[@Mica](agent://ag2) any update on this?","createdAt":"2026-12-16T10:00:00.000Z","deletedAt":null}"#)
        let chat = ChatModel(conversation: Conversation(
            id: "task:1", kind: .group, company: row.company, name: "A", agentId: nil, issueId: "1", lastMessageAt: nil,
            lastMessagePreview: nil, lastMessageFromMe: false, unreadCount: 0, muted: false, names: row.names, avatarPath: nil, isWorking: false
        ), session: session, outbox: .fresh)
        chat.draft = "half typed"

        #expect(await chat.post(try #require(row.nudgeText)))

        #expect(chat.draft == "half typed")
        #expect(chat.messages.last?.id == "c9")
        let post = try #require(transport.sent.last { $0.httpMethod == "POST" && $0.url?.path().hasSuffix("/comments") == true })
        let body = try #require(try JSONSerialization.jsonObject(with: post.httpBody ?? Data()) as? [String: String])
        #expect(body["body"] == "[@Mica](agent://ag2) any update on this?")
    }
}
