import Foundation
import Testing
@testable import GSAM

/// "Ask an agent": the question goes into the chat, Siri waits for the
/// agent's reply and reads it, or says the agent is on it.
@Suite struct SiriAskTests {
    let transport = FakeTransport()
    let clock = TestClock()

    var commands: SiriCommands {
        let clock = clock
        return SiriCommands(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            now: { clock.now },
            sleep: { clock.advance($0) }
        )
    }

    func ask(_ question: String, agent: AgentEntity? = nil) async throws -> SiriCommands.Answer {
        var intent = AskAgentIntent()
        intent.question = question
        intent.agent = agent
        return try await intent.answer(using: commands)
    }

    /// c1 has a CEO (Atlas) but picked Everest as its chat lead.
    func serveTeam() {
        transport.on("GET /api/companies/c1/agents", json: """
        [{"id":"ag0","name":"Atlas","title":"CEO","role":"ceo","status":"idle","reportsTo":null},
         {"id":"ag1","name":"Everest","title":"Chief of Staff","role":"general","status":"idle","reportsTo":"ag0"}]
        """)
        transport.on("GET /api/companies/c2/agents", json: "[]")
        transport.on("POST /api/companies/c1/chats/", json: #"{"id":"chat1"}"#)
        transport.on("POST /api/issues/chat1/comments", json: Self.comment(id: "q1", author: "user", body: "Is the deck ready?", at: "2026-11-06T10:00:00Z"), status: 201)
    }

    func serveCompanies() {
        transport.on("GET /api/companies", json: """
        [{"id":"c1","name":"Greatstone International","issuePrefix":"GRE","defaultChatAgentId":"ag1"},{"id":"c2","name":"Second Co","issuePrefix":"SEC"}]
        """)
    }

    @Test func asksTheLeadAndReadsTheReplyThatCameAfterTheQuestion() async throws {
        serveTeam()
        let long = String(repeating: "The deck has twelve slides and the numbers are checked. ", count: 15)
        transport.on(
            "GET /api/issues/chat1/comments",
            FakeTransport.Reply(body: "[]"),
            FakeTransport.Reply(body: "[" + [
                Self.comment(id: "old", author: "agent", body: "Morning.", at: "2026-11-06T09:00:00Z"),
                Self.comment(id: "q1", author: "user", body: "Is the deck ready?", at: "2026-11-06T10:00:00Z"),
                Self.comment(id: "r1", author: "agent", body: "GRE-12: **Yes**, [the deck](https://x.test/d) is ready. " + long, at: "2026-11-06T10:00:03Z"),
            ].joined(separator: ",") + "]")
        )
        serveCompanies()

        let answer = try await ask("  Is the deck ready? ")

        #expect(answer.agent.name == "Everest")
        let reply = try #require(answer.reply)
        #expect(reply.hasPrefix("Yes, the deck is ready. The deck has twelve"))
        #expect(reply.hasSuffix(". I put the rest in your chat."))
        #expect(reply.count <= SiriCommands.replyLimit + " I put the rest in your chat.".count + 1)
        #expect(!reply.contains("**") && !reply.contains("https") && !reply.contains("GRE-12"))
        #expect(answer.spoken == reply)

        let posted = try #require(transport.sent.first { $0.httpMethod == "POST" && $0.url?.path() == "/api/issues/chat1/comments" })
        let body = try JSONDecoder().decode([String: String].self, from: try #require(posted.httpBody))
        #expect(body["body"] == "Is the deck ready?")
        let polls = transport.sent.filter { $0.httpMethod == "GET" && $0.url?.path() == "/api/issues/chat1/comments" }
        #expect(polls.count == 2)
        #expect(polls.allSatisfy { $0.url?.query()?.contains("after=q1") == true })
        #expect(clock.slept == [.seconds(2), .seconds(2)])
    }

    @Test func aShortReplyIsReadWhole() {
        #expect(SiriCommands.spokenReply("## Done\n- Sent the deck to Ben") == "Done - Sent the deck to Ben.")
    }

    @Test func theLeadIsTheAgentTheCompanyPicked() async throws {
        serveTeam()
        transport.on("GET /api/issues/chat1/comments", json: "[" + Self.comment(id: "r1", author: "agent", body: "On it.", at: "2026-11-06T10:00:01Z") + "]")
        serveCompanies()

        let answer = try await ask("Status?")

        #expect(answer.agent.id == "ag1")
        #expect(answer.spoken == "On it.")
        #expect(transport.sent.contains { $0.httpMethod == "POST" && $0.url?.path() == "/api/companies/c1/chats/ag1" })
    }

    @Test func noReplyInTimeSaysTheAgentIsOnIt() async throws {
        serveTeam()
        transport.on("GET /api/issues/chat1/comments", json: "[]")
        serveCompanies()

        let answer = try await ask("Is the deck ready?")

        #expect(answer.reply == nil)
        #expect(answer.spoken == "Everest is working on it. I'll let you know when they reply.")
        let polls = transport.sent.filter { $0.httpMethod == "GET" && $0.url?.path() == "/api/issues/chat1/comments" }
        #expect(polls.count == 13) // every 2 s for 25 s
        #expect(clock.elapsed <= 26)
    }

    @Test func anEndedSignInSaysSo() async throws {
        transport.on("GET /api/companies", json: #"{"error":"Unauthorized"}"#, status: 401)

        await #expect(throws: SiriError(message: "Your GSAM sign-in has ended. Open GSAM and sign in again.")) {
            try await ask("Is the deck ready?")
        }
    }

    @Test func noSavedSignInAsksJohnToSignIn() throws {
        let defaults = try #require(UserDefaults(suiteName: "gsam.tests.\(UUID().uuidString)"))
        #expect(throws: SiriError.notSignedIn) {
            try SiriCommands.live(tokenStore: InMemoryTokenStore(), defaults: defaults, transport: transport)
        }
    }

    @Test func noNetworkSaysSo() async throws {
        transport.on("GET /api/companies", FakeTransport.Reply(error: URLError(.notConnectedToInternet)))

        await #expect(throws: SiriError(message: GSAMError.cannotReach.localizedDescription)) {
            try await ask("Is the deck ready?")
        }
    }

    @Test func theAppRegistersTheAskPhrases() throws {
        let metadata = Bundle.main.bundleURL.appending(path: "Metadata.appintents/extract.actionsdata")
        let text = try String(contentsOf: metadata, encoding: .utf8)
        for phrase in ["Ask ${applicationName} a question", "Ask my lead in ${applicationName}", "Ask an agent in ${applicationName}"] {
            #expect(text.contains(phrase), "Missing phrase \(phrase)")
        }
    }

    static func comment(id: String, author: String, body: String, at: String) -> String {
        let agent = author == "agent" ? #""ag1""# : "null"
        let body = String(data: try! JSONEncoder().encode(body), encoding: .utf8)!
        return #"{"id":"\#(id)","issueId":"chat1","authorType":"\#(author)","authorAgentId":\#(agent),"authorUserId":null,"body":\#(body),"createdAt":"\#(at)"}"#
    }
}

/// A clock that moves only when the code under test sleeps.
final class TestClock: @unchecked Sendable {
    private let lock = NSLock()
    private var time = ISO8601.parse("2026-11-06T10:00:00Z")!
    private var sleeps: [Duration] = []

    var now: Date { lock.withLock { time } }
    var slept: [Duration] { lock.withLock { sleeps } }
    var elapsed: TimeInterval { now.timeIntervalSince(ISO8601.parse("2026-11-06T10:00:00Z")!) }

    func advance(_ duration: Duration) {
        lock.withLock {
            sleeps.append(duration)
            time += Double(duration.components.seconds) + Double(duration.components.attoseconds) / 1e18
        }
    }
}
