#if DEBUG
import Foundation

/// `-GSAMDemo catchup`: Everest's chat with 18 unread messages, so it opens
/// with its catch-up (from the fake summariser). Nil means "not mine".
enum DemoCatchUp {
    static func response(path: String, query: String, method: String) -> Data? {
        switch (method, path) {
        case ("GET", _) where path.hasSuffix("/chats"):
            Data(#"[{"agentId":"ag1","issueId":"chat1","lastMessageAt":"\#(DemoExtra.ago(300))","lastMessagePreview":"Speaker notes next.","lastMessageFromMe":false,"unreadCount":18}]"#.utf8)
        case ("GET", "/api/issues/chat1/comments"):
            Data((query.contains("after=") ? "[]" : comments).utf8)
        default: nil
        }
    }

    private static let bodies = [
        "Morning John. Picking up the Innovation Day deck.",
        "I read your note: ten slides at most.",
        "Cutting the agenda slides from four to two.",
        "Moved **pricing** to slide two, as you asked last week.",
        "Checked the numbers against the November report.",
        "Two figures were out of date. Fixed both.",
        "Mica sent the run of show. The client panel is before lunch now.",
        "I matched the deck's agenda to it.",
        "The deck is at 10 slides.",
        "Started the speaker notes.",
        "Notes done for slides 1 to 4.",
        "Notes done for slides 5 to 8.",
        "Ben asked for the logo files. I sent them.",
        "Slide 9 needs the case study quote. Using the Northwind one.",
        "Notes done for slides 9 and 10.",
        "Exported a PDF for review.",
        "The deck is ready. Can you approve it before Friday's send?",
        "Speaker notes next.",
    ]

    private static var comments: String {
        // Newest first, as GSAM answers.
        let rows = bodies.enumerated().reversed().map { index, body in
            #"{"id":"cu\#(index)","issueId":"chat1","authorType":"agent","authorAgentId":"ag1","authorUserId":null,"createdAt":"\#(DemoExtra.ago(Double(bodies.count - index) * 300))","body":"\#(body)"}"#
        }
        return "[" + rows.joined(separator: ",") + "]"
    }
}
#endif
