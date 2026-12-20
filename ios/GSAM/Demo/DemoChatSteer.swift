#if DEBUG
import Foundation

/// `-GSAMDemo chatsteer`: Everest's chat while it drafts John's deck; John
/// sends a second message and it joins the current reply (build 85 report).
enum DemoChatSteer {
    static func covers(_ screen: DemoMode.Screen) -> Bool { screen == .chatsteer }

    /// What the demo sends once Everest is working.
    static let followUp = "Use the new emerald palette, and keep it to five slides."

    /// The id the demo's follow-up was posted with, so the queue holds it.
    nonisolated(unsafe) private static var posted: String?

    /// The demo server's answers for this demo; nil means "not mine".
    static func response(screen: DemoMode.Screen, path: String, query: String, method: String, body: Data?) -> Data? {
        guard covers(screen) else { return nil }
        switch (method, path) {
        case ("GET", "/api/issues/chat1/comments"):
            return Data((query.contains("after=") ? "[]" : comments).utf8)
        case ("GET", "/api/issues/chat1/live-runs"):
            return Data(#"[{"id":"run7","status":"running","createdAt":"\#(DemoExtra.ago(50))","startedAt":"\#(DemoExtra.ago(45))","agentId":"ag1","currentStatusMessage":"Drafting slide 3 of 6","currentToolName":null}]"#.utf8)
        case ("POST", "/api/issues/chat1/comments"):
            let sent = (try? JSONSerialization.jsonObject(with: body ?? Data()) as? [String: String]) ?? [:]
            let id = sent["clientRequestId"] ?? "s4"
            posted = id
            let comment: [String: Any] = [
                "id": id, "issueId": "chat1", "authorType": "user", "authorAgentId": NSNull(), "authorUserId": "u1",
                "body": sent["body"] ?? "", "createdAt": Date().formatted(.iso8601),
            ]
            return try? JSONSerialization.data(withJSONObject: comment)
        case ("GET", "/api/issues/chat1/queued-comments"):
            let entries = posted.map { #"[{"comment":{"id":"\#($0)"},"position":0,"canEdit":true,"canDiscard":true}]"# } ?? "[]"
            return Data(#"{"issueId":"chat1","queueId":"wake7","state":"deferred","targetRunId":"run7","revision":"r1","protocol":"paperclip_runner_v1","steeringDisposition":"available","entries":\#(entries)}"#.utf8)
        case ("POST", _) where path.hasPrefix("/api/issues/chat1/queued-comments/") && path.hasSuffix("/steer"):
            return Data(#"{"issueId":"chat1","queueId":null,"state":null,"targetRunId":"run7","revision":"r2","protocol":"paperclip_runner_v1","steeringDisposition":"temporarily_unavailable","entries":[]}"#.utf8)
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
