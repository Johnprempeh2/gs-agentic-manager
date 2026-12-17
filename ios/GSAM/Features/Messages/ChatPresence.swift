import Foundation

/// Who is typing in a chat and how far others have read (server PR 1522).
/// Agents "type" while they have a running run on the chat; the server never
/// lists the caller.
struct ChatTyping: Decodable, Equatable, Sendable {
    struct Entry: Decodable, Equatable, Sendable {
        let actorType: String
        let name: String
    }

    let typing: [Entry]
}

struct ChatReadReceipts: Decodable, Equatable, Sendable {
    struct Receipt: Decodable, Equatable, Sendable {
        let actorType: String
        let name: String
        let lastReadAt: Date
        /// The newest message at or before `lastReadAt`.
        let lastReadCommentId: String?
    }

    let receipts: [Receipt]
}

extension GSAMClient {
    func typing(issueId: String) async throws -> ChatTyping {
        try await send("GET", "/api/issues/\(issueId)/typing")
    }

    func readReceipts(issueId: String) async throws -> ChatReadReceipts {
        try await send("GET", "/api/issues/\(issueId)/read-receipts")
    }

    /// Tells the chat John is (or stopped) typing; the server forgets after 6 s.
    func setTyping(issueId: String, _ typing: Bool) async throws {
        let _: Ignored = try await send("POST", "/api/issues/\(issueId)/typing", rawBody: Data(#"{"typing":\#(typing)}"#.utf8))
    }
}

enum ChatPresence {
    /// The website's rule: "Seen" under my message only when it is the last
    /// one in the chat and someone has read up to it. One reader shows the
    /// time ("Seen 10:42"); several show who ("Seen by Ben, Everest").
    static func seenLabel(
        messages: [ChatModel.Message],
        receipts: [ChatReadReceipts.Receipt],
        timeZone: TimeZone = .current
    ) -> String? {
        guard let last = messages.last, last.fromMe, last.status == .sent else { return nil }
        let position = Dictionary(messages.enumerated().map { ($1.id, $0) }, uniquingKeysWith: { first, _ in first })
        let seenBy = receipts.filter { receipt in
            receipt.lastReadCommentId.flatMap { position[$0] }.map { $0 >= messages.count - 1 } ?? false
        }
        guard let first = seenBy.first else { return nil }
        if receipts.count == 1 { return "Seen \(ChatTime.clock(first.lastReadAt, timeZone: timeZone))" }
        return "Seen by \(seenBy.map(\.name).joined(separator: ", "))"
    }
}
