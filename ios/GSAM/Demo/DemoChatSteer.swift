#if DEBUG
import Foundation

/// `-GSAMDemo chatsteer`: Everest's chat while it drafts John's deck; John
/// sends a second message, which Everest answers with the current reply
/// (agent chats batch follow-ups, GRE-9244; build 85 report).
enum DemoChatSteer {
    static func covers(_ screen: DemoMode.Screen) -> Bool { screen == .chatsteer }

    /// What the demo sends once Everest is working.
    static let followUp = "Use the new emerald palette, and keep it to five slides."

    /// The demo server's answers for this demo; nil means "not mine".
    static func response(screen: DemoMode.Screen, path: String, query: String, method: String) -> Data? {
        guard covers(screen) else { return nil }
        switch (method, path) {
        case ("GET", "/api/issues/chat1/comments"):
            return Data((query.contains("after=") ? "[]" : comments).utf8)
        case ("GET", "/api/issues/chat1/live-runs"):
            return Data(#"[{"id":"run7","status":"running","createdAt":"\#(DemoExtra.ago(50))","startedAt":"\#(DemoExtra.ago(45))","agentId":"ag1","currentStatusMessage":"Drafting slide 3 of 6","currentToolName":null}]"#.utf8)
        default:
            return nil
        }
    }

    private static var comments: String {
        """
        [{"id":"s3","issueId":"chat1","authorType":"user","authorAgentId":null,"authorUserId":"u1","createdAt":"\(DemoExtra.ago(55))",
          "body":"Can you draft the opening deck for Innovation Day? Six slides, starting with the agenda."},
         {"id":"s2","issueId":"chat1","authorType":"agent","authorAgentId":"ag1","authorUserId":null,"createdAt":"\(DemoExtra.ago(3_600))",
          "body":"The venue is confirmed for the 14th. I've added it to the plan."},
         {"id":"s1","issueId":"chat1","authorType":"user","authorAgentId":null,"authorUserId":"u1","createdAt":"\(DemoExtra.ago(3_700))",
          "body":"Is the venue for Innovation Day confirmed?"}]
        """
    }
}
#endif
