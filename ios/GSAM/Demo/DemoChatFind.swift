#if DEBUG
import Foundation

/// `-GSAMDemo chatfind`: Everest's chat, 60 messages long, with Find open on
/// "deck" and its current match inside a long reply that would fold.
/// `chatfindolder`: Find on "Northwind", only in messages older than the
/// first page, so it shows "No matches" and "Search older messages".
enum DemoChatFind {
    static func covers(_ screen: DemoMode.Screen) -> Bool { screen == .chatfind || screen == .chatfindolder }

    static func term(_ screen: DemoMode.Screen) -> String? {
        switch screen {
        case .chatfind: "deck"
        case .chatfindolder: "Northwind"
        default: nil
        }
    }

    /// How many times the demo presses the up arrow after searching.
    static func steps(_ screen: DemoMode.Screen?) -> Int { screen == .chatfind ? 2 : 0 }

    static let total = 60

    /// The demo server's answers for these demos; nil means "not mine".
    static func response(screen: DemoMode.Screen, path: String, query: String, method: String) -> Data? {
        guard covers(screen), method == "GET", path == "/api/issues/chat1/comments" else { return nil }
        let all = (1 ... total).reversed().map(comment) // newest first
        let page: [String]
        if query.contains("order=asc") {
            page = []
        } else if let cursor = URLComponents(string: "?\(query)")?.queryItems?.first(where: { $0.name == "after" })?.value,
                  let n = Int(cursor.dropFirst()) {
            page = Array(all.drop { !$0.contains(#""id":"f\#(n - 1)""#) }.prefix(100))
        } else {
            page = Array(all.prefix(ChatModel.pageSize))
        }
        return Data("[\(page.joined(separator: ","))]".utf8)
    }

    private static func comment(_ n: Int) -> String {
        let fromJohn = n % 3 == 0
        let body = text(n, fromJohn: fromJohn)
        let escaped = body.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"").replacingOccurrences(of: "\n", with: "\\n")
        let author = fromJohn ? #""authorType":"user","authorAgentId":null,"authorUserId":"u1""# : #""authorType":"agent","authorAgentId":"ag1","authorUserId":null"#
        return #"{"id":"f\#(n)","issueId":"chat1",\#(author),"createdAt":"\#(DemoExtra.ago(Double(total - n) * 5_400 + 300))","body":"\#(escaped)"}"#
    }

    private static func text(_ n: Int, fromJohn: Bool) -> String {
        if n == 52 { return longReply }
        if n <= 10 {
            return fromJohn ? "Did Northwind sign the scope yet?" : "Northwind asked for the signed scope by Friday. I sent the reminder."
        }
        let mine = [
            "Can you check the numbers again?", "What is left for today?", "Send me the Innovation Day deck when it is ready.",
            "Thanks, that works.", "Can you move the call to Thursday?", "Make the deck shorter. Ten slides at most.",
        ]
        let theirs = [
            "Three tasks finished overnight. Nothing is blocked.", "The backups ran clean.",
            "I checked the invoices against the November report.", "The deck is ready. I put the **pricing** slide second.",
            "Mica is on the new logo files.", "Kestrel shipped the website fix to staging.",
            "The release passed its checks.", "I added the timeline to the [project page](/GRE/projects/innovation-day).",
        ]
        return fromJohn ? mine[(n / 3) % mine.count] : theirs[n % theirs.count]
    }

    /// Long enough to fold, with "deck" past the fold.
    private static let longReply = """
    ## Innovation Day plan

    Here is where everything stands for Thursday.

    - Venue: the main hall is booked from 9 to 5.
    - Catering: lunch for 40, with vegetarian options.
    - Speakers: four confirmed, one waiting on travel.
    - Agenda: the welcome at 9:30, demos until lunch, workshops after.
    - Badges: printed on Wednesday afternoon.
    - Wi-Fi: the venue's guest network, with a backup router.
    - Recording: the two keynotes only.
    - Follow-ups: a survey goes out on Friday morning.

    The risks are the travel for the fifth speaker and the projector in room B.
    I asked the venue to test it on Wednesday.

    Last, the slides: the final deck is in the shared folder, ten slides with pricing second.
    Shall I book a train for the fifth speaker today, or wait until they call back?
    """
}
#endif
