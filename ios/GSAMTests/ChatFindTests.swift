import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct ChatFindTests {
    let transport = FakeTransport()

    var session: Session {
        let decoder = GSAMClient.decoder
        return Session(
            client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport),
            account: try! decoder.decode(Account.self, from: Data(Fixtures.account.utf8)),
            companies: [try! decoder.decode([Company].self, from: Data(Fixtures.companies.utf8))[0]]
        )
    }

    var everest: Conversation {
        Conversation(
            id: "agent:ag1", kind: .agent, company: session.companies[0], name: "Everest", agentId: "ag1", issueId: "chat1",
            lastMessageAt: nil, lastMessagePreview: nil, lastMessageFromMe: false, unreadCount: 0, muted: false, names: ["ag1": "Everest"]
        )
    }

    func message(_ id: String, _ body: String, files: [String] = []) -> ChatModel.Message {
        ChatModel.Message(
            id: id, body: body, createdAt: Date(), fromMe: false, author: "Everest",
            files: files.map { ChatAttachment(id: "a-\($0)", issueCommentId: id, contentType: "application/pdf", byteSize: 1, originalFilename: $0, contentPath: "/x") }
        )
    }

    /// Comments newest first, as the server sends them, ids c<from>…c<to>.
    static func comments(_ range: ClosedRange<Int>, body: (Int) -> String = { "Message \($0)" }) -> String {
        let rows = range.reversed().map { n in
            #"{"id":"c\#(n)","issueId":"chat1","authorType":"agent","authorAgentId":"ag1","authorUserId":null,"createdAt":"2026-12-\#(String(format: "%02d", 1 + n / 100))T10:\#(String(format: "%02d", (n / 10) % 60)):\#(String(format: "%02d", n % 10))Z","body":"\#(body(n))"}"#
        }
        return "[\(rows.joined(separator: ","))]"
    }

    func commentRequests() -> [URLComponents] {
        transport.sent.filter { $0.url?.path() == "/api/issues/chat1/comments" }.compactMap { URLComponents(url: $0.url!, resolvingAgainstBaseURL: false) }
    }

    // MARK: Matcher

    @Test func matchesIgnoreCaseAndAccents() {
        let note = message("m1", "Le CAFÉ ouvre à 9h")
        #expect(ChatFind.matches("cafe", in: note, server: nil, prefixes: []))
        #expect(ChatFind.matches("Café Ouvre", in: note, server: nil, prefixes: []))
        #expect(!ChatFind.matches("tea", in: note, server: nil, prefixes: []))
        #expect(!ChatFind.matches("   ", in: note, server: nil, prefixes: []))
    }

    @Test func matchesTheRenderedMarkdownAsRead() {
        let reply = message("m1", "The **pricing** slide is in [the new deck](https://example.com/x).")
        // Across the bold marks and the link's words, as the bubble shows them.
        #expect(ChatFind.matches("pricing slide", in: reply, server: nil, prefixes: []))
        #expect(ChatFind.matches("the new deck.", in: reply, server: nil, prefixes: []))
        #expect(ChatFind.rendered("## Plan\n\n- one *two*") == "Plan\none two")
    }

    @Test func matchesFileNamesAndLinkCardTitles() {
        let files = message("m1", "Here you go", files: ["Q4-Report.pdf"])
        #expect(ChatFind.matches("q4-report", in: files, server: nil, prefixes: []))
        // Only the card under it says "decide it here".
        let card = message("m2", "Please look: /GRE/approvals/ap1")
        #expect(ChatFind.matches("decide it here", in: card, server: Fixtures.baseURL, prefixes: ["GRE"]))
    }

    @Test func highlightsEveryMatchAndTheCurrentOneSolid() {
        let text = AttributedString("Deck one, déck two")
        let washed = ChatFind.highlighted(text, .init(term: "deck", current: false, onLime: false))
        #expect(washed.runs.filter { $0.backgroundColor == GS.findWash }.count == 2)
        let current = ChatFind.highlighted(text, .init(term: "deck", current: true, onLime: false))
        #expect(current.runs.filter { $0.backgroundColor == GS.findCurrent }.count == 2)
        #expect(ChatFind.highlighted(text, nil) == text)
    }

    // MARK: Order and stepping

    func loadedChat(_ bodies: [String], then newer: String = "[]") async -> ChatModel {
        let json = "[" + bodies.enumerated().reversed().map { index, body in
            #"{"id":"m\#(index + 1)","issueId":"chat1","authorType":"agent","authorAgentId":"ag1","authorUserId":null,"createdAt":"2026-12-10T10:00:0\#(index)Z","body":"\#(body)"}"#
        }.joined(separator: ",") + "]"
        transport.on("GET /api/issues/chat1/comments", .init(body: json), .init(body: newer))
        transport.on("/attachments", json: "[]")
        transport.on("/read", json: "{}")
        let chat = ChatModel(conversation: everest, session: session, outbox: .fresh)
        await chat.loadLatest()
        return chat
    }

    @Test func stepsNewestFirstAndWrapsBothWays() async {
        let chat = await loadedChat(["the deck", "no", "deck again", "deck three"])
        let find = ChatFindModel(chat: chat, debounce: .zero)
        find.search("DECK")
        #expect(find.matches == ["m4", "m3", "m1"])
        #expect(find.counter == "1 of 3")
        find.next()
        #expect(find.currentId == "m3")
        find.next(); find.next()
        #expect(find.currentId == "m4") // wrapped past the oldest
        find.previous()
        #expect(find.currentId == "m1") // and back past the newest
        #expect(find.counter == "3 of 3")
        find.search("zebra")
        #expect(find.counter == "No matches")
        find.next()
        #expect(find.currentId == nil)
    }

    @Test func aNewMessageKeepsTheCurrentMatch() async {
        let chat = await loadedChat(["deck one", "deck two"], then: #"[{"id":"m9","issueId":"chat1","authorType":"agent","authorAgentId":"ag1","authorUserId":null,"createdAt":"2026-12-10T11:00:00Z","body":"deck nine"}]"#)
        let find = ChatFindModel(chat: chat, debounce: .zero)
        find.search("deck")
        find.next()
        #expect(find.currentId == "m1")
        await chat.loadNewer()
        find.refresh()
        #expect(find.matches == ["m9", "m2", "m1"])
        #expect(find.currentId == "m1")
    }

    @Test func typingIsDebounced() async throws {
        let chat = await loadedChat(["deck", "dog"])
        // A 1 s debounce leaves wide margins around the deliberate pauses below on a slow runner.
        let find = ChatFindModel(chat: chat, debounce: .seconds(1))
        find.type("d")
        find.type("de")
        find.type("dec")
        #expect(find.text == "dec")
        try await Task.sleep(for: .milliseconds(500)) // deliberate: half the debounce
        #expect(find.term.isEmpty)
        find.type("deck")
        try await Task.sleep(for: .milliseconds(600)) // deliberate: 1.1 s since "dec", 0.6 s since "deck"
        #expect(find.term.isEmpty) // the last key restarted the wait
        await eventually { !find.term.isEmpty }
        #expect(find.term == "deck")
        #expect(find.matches == ["m1"])
    }

    // MARK: Folded replies

    @Test func theCurrentMatchUnfoldsItsReply() async {
        let chat = await loadedChat(["deck in a long reply", "short", "deck again"])
        let find = ChatFindModel(chat: chat, debounce: .zero)
        find.search("deck")
        #expect(find.unfolded == ["m3"])
        find.next()
        #expect(find.currentId == "m1")
        #expect(find.unfolded.contains("m1"))
        #expect(!find.unfolded.contains("m2"))
    }

    // MARK: Older messages

    @Test func nothingLoadsUntilSearchOlderIsTapped() async throws {
        transport.on("GET /api/issues/chat1/comments", json: Self.comments(11 ... 60))
        transport.on("/attachments", json: "[]")
        transport.on("/read", json: "{}")
        let chat = ChatModel(conversation: everest, session: session, outbox: .fresh)
        await chat.loadLatest()
        let before = transport.sent.count
        let find = ChatFindModel(chat: chat, debounce: .milliseconds(10))
        find.type("Message 3")
        await eventually { find.term == "Message 3" }
        find.next(); find.previous()
        #expect(chat.mayHaveOlder)
        #expect(find.canSearchOlder)
        #expect(transport.sent.count == before)
    }

    @Test func searchOlderLoadsPagesUpToTheCap() async {
        // A 900-message chat: the first page, then pages of 100 until 500.
        let pages = [851 ... 900, 751 ... 850, 651 ... 750, 551 ... 650, 451 ... 550, 401 ... 450].map { FakeTransport.Reply(body: Self.comments($0)) }
        transport.on("GET /api/issues/chat1/comments", pages[0], pages[1], pages[2], pages[3], pages[4], pages[5])
        transport.on("/attachments", json: "[]")
        transport.on("/read", json: "{}")
        let chat = ChatModel(conversation: everest, session: session, outbox: .fresh)
        await chat.loadLatest()
        let find = ChatFindModel(chat: chat, debounce: .zero)
        find.search("Message 420")
        #expect(find.matches.isEmpty)

        await find.searchOlder()

        #expect(chat.messages.count == ChatFindModel.cap)
        #expect(chat.messages.first?.id == "c401")
        #expect(chat.messages.last?.id == "c900")
        #expect(find.older == .done)
        #expect(find.matches == ["c420"])
        #expect(!find.canSearchOlder)
        let cursors = commentRequests().dropFirst().map { query in
            Dictionary(uniqueKeysWithValues: (query.queryItems ?? []).map { ($0.name, $0.value ?? "") })
        }
        #expect(cursors.map { $0["after"] } == ["c851", "c751", "c651", "c551", "c451"])
        #expect(cursors.allSatisfy { $0["order"] == "desc" })
        #expect(cursors.map { $0["limit"] } == ["100", "100", "100", "100", "50"])
    }

    @Test func searchOlderStopsAtTheFirstMessage() async {
        transport.on("GET /api/issues/chat1/comments", .init(body: Self.comments(31 ... 80)), .init(body: Self.comments(1 ... 30)))
        transport.on("/attachments", json: "[]")
        transport.on("/read", json: "{}")
        let chat = ChatModel(conversation: everest, session: session, outbox: .fresh)
        await chat.loadLatest()
        let find = ChatFindModel(chat: chat, debounce: .zero)
        find.search("Message 7")
        #expect(find.matches == ["c79", "c78", "c77", "c76", "c75", "c74", "c73", "c72", "c71", "c70"])

        await find.searchOlder()

        #expect(chat.messages.count == 80)
        #expect(!chat.mayHaveOlder)
        #expect(find.matches.last == "c7")
        #expect(commentRequests().count == 2)
    }

    @Test func aFailedOlderPageCanBeTriedAgain() async {
        transport.on("GET /api/issues/chat1/comments", .init(body: Self.comments(51 ... 100)), .init(status: 500), .init(body: Self.comments(1 ... 50)))
        transport.on("/attachments", json: "[]")
        transport.on("/read", json: "{}")
        let chat = ChatModel(conversation: everest, session: session, outbox: .fresh)
        await chat.loadLatest()
        let find = ChatFindModel(chat: chat, debounce: .zero)
        await find.searchOlder()
        guard case .failed = find.older else { Issue.record("Expected failed, got \(find.older)"); return }
        await find.searchOlder()
        #expect(find.older == .done)
        #expect(chat.messages.count == 100)
    }
}
