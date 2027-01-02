import Foundation
import Testing
@testable import GSAM

@Suite struct SiriBriefTests {
    static let feed = """
    {"count":1,"assignableAgents":[],"cards":[
     {"id":"task:i9","kind":"approval","task":null,"title":"Release v2 to live","decision":"Approve it.","why":{"text":"x","waitingSince":null},
      "recommendation":{"by":{"id":"ag1","name":"Everest"},"text":"Approve. All checks passed","actionId":"approve"},
      "questions":[],"reason":"r","waiting":null,"nextStep":"n","severity":"medium","activityAt":"2026-12-15T10:00:00.000Z","atDesk":null,
      "actions":[{"id":"approve","label":"Approve","description":"d","recommended":true,"disabledReason":null,"type":"request",
        "requests":[{"method":"POST","path":"/approvals/ap9/approve","body":{},"clientRequestId":true}],"href":null,"input":null}]}]}
    """

    func commands(others: String = "") -> (SiriCommands, FakeTransport) {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/decisions-feed", json: Self.feed)
        transport.on("GET /api/companies/c1/agents", json: #"[{"id":"ag1","name":"Everest","title":null,"role":null,"status":"running","reportsTo":null}\#(others)]"#)
        transport.on("GET /api/companies/c1/blocked-work", json: #"{"totalBlocked":2,"oldestWaitingSince":null,"items":[],"truncated":false}"#)
        transport.on("POST /api/approvals/ap9/approve", json: "{}")
        transport.on("POST /api/companies/c1/chats/ag1", json: #"{"id":"chat1"}"#)
        transport.on("POST /api/issues/chat1/comments", json: #"{"id":"m1","issueId":"chat1","authorType":"user","body":"Ship it","createdAt":"2026-12-16T09:00:00.000Z","authorUserId":"u1","authorAgentId":null,"deletedAt":null}"#)
        // Last: it matches every company path.
        transport.on("GET /api/companies", json: #"[{"id":"c1","name":"Greatstone International","issuePrefix":"GRE"}]"#)
        return (SiriCommands(client: GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: transport)), transport)
    }

    @Test func briefSaysTheDayAndTheFirstDecision() async throws {
        let answer = try await commands().0.brief()
        #expect(answer == "1 decision waits on you, 1 agent is working and 2 tasks are blocked. First up: Release v2 to live. Approve it. Everest says: Approve. All checks passed.")
    }

    @Test func briefSaysWhoStoppedOnAProblem() async throws {
        let answer = try await commands(others: #",{"id":"ag3","name":"Ridge","title":null,"role":null,"status":"error","reportsTo":"ag1"}"#).0.brief()
        #expect(answer.contains("2 tasks are blocked. Ridge stopped on a problem and needs your help. First up: Release v2 to live."))
    }

    @Test func approvesTheTopOneTapDecision() async throws {
        let (commands, transport) = commands()
        let top = try #require(try await commands.topApprovable())
        #expect(try await commands.approve(top) == "Done. Approve: Release v2 to live.")
        let post = try #require(transport.sent.first { $0.httpMethod == "POST" })
        #expect(post.url?.path() == "/api/approvals/ap9/approve")
        #expect(String(decoding: post.httpBody ?? Data(), as: UTF8.self).contains("clientRequestId"))
    }

    @Test func tellsTheLeadAgentWhenNoneIsNamed() async throws {
        let (commands, transport) = commands()
        #expect(try await commands.tell(agentId: nil, message: " Ship it ") == "Sent to Everest.")
        let post = try #require(transport.sent.first { $0.url?.path() == "/api/issues/chat1/comments" })
        #expect(String(decoding: post.httpBody ?? Data(), as: UTF8.self).contains("Ship it"))
    }
}
