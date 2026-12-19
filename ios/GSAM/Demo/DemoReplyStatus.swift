#if DEBUG
import Foundation

/// `-GSAMDemo chatqueued` and `chatstarting`: Mica's chat with John's message
/// waiting for a reply. Queued: in line for 2 min, "Ask Everest instead"
/// showing. Starting: the run has begun, with no step yet.
enum DemoReplyStatus {
    static func covers(_ screen: DemoMode.Screen) -> Bool { screen == .chatqueued || screen == .chatstarting }

    /// The demo server's answers for these demos; nil means "not mine".
    static func response(screen: DemoMode.Screen, path: String, query: String, method: String) -> Data? {
        guard covers(screen), method == "GET" else { return nil }
        let queued = screen == .chatqueued
        switch path {
        case "/api/issues/chat2/comments":
            return Data((query.contains("after=") ? "[]" : comments(sentAgo: queued ? 130 : 20)).utf8)
        case "/api/issues/chat2/live-runs":
            let run = queued
                ? #"{"id":"run9","status":"queued","createdAt":"\#(DemoExtra.ago(125))","startedAt":null,"agentId":"ag2","currentStatusMessage":null,"currentToolName":null}"#
                : #"{"id":"run9","status":"running","createdAt":"\#(DemoExtra.ago(12))","startedAt":"\#(DemoExtra.ago(3))","agentId":"ag2","currentStatusMessage":null,"currentToolName":null}"#
            return Data("[\(run)]".utf8)
        default:
            return nil
        }
    }

    private static func comments(sentAgo: TimeInterval) -> String {
        """
        [{"id":"r3","issueId":"chat2","authorType":"user","authorAgentId":null,"authorUserId":"u1","createdAt":"\(DemoExtra.ago(sentAgo))",
          "body":"Can you make the header logo a bit smaller on mobile?"},
         {"id":"r2","issueId":"chat2","authorType":"agent","authorAgentId":"ag2","authorUserId":null,"createdAt":"\(DemoExtra.ago(10_800))",
          "body":"Done. The new logo files are in the brand folder."},
         {"id":"r1","issueId":"chat2","authorType":"user","authorAgentId":null,"authorUserId":"u1","createdAt":"\(DemoExtra.ago(11_000))",
          "body":"Can you send the new logo files?"}]
        """
    }
}
#endif
