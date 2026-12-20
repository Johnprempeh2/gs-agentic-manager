import Foundation

// Back-to-back messages steer the reply the agent is writing (build 85 report).
// The server's contract: a message sent while a run is live is posted as usual
// and waits in the task's queued-comment queue. `GET /api/issues/:id/queued-comments`
// says whether that run can take it now (`steeringDisposition: "available"`),
// and `POST /api/issues/:id/queued-comments/:commentId/steer` with
// `{queueId, revision, targetRunId}` hands it to the running turn. Anything
// else (unsupported runner, the run ended, a 409) leaves it queued: the
// message is already posted, so nothing is lost. Agent chats never steer (the
// server refuses conversations); their follow-ups wait as one batch that the
// next turn answers together (GRE-9244), so the app does not try.

/// What a message sent during a reply became.
enum ChatSteer {
    enum Note: Equatable, Sendable {
        /// Sent while the agent works: asking its running turn to take it.
        case sending
        /// The running turn took it.
        case added
        /// The run could not take it: it waits for the next reply.
        case queued
        /// An agent chat's follow-up: answered with the others in the next turn.
        case batched
    }

    /// Agent chats are conversations: the server answers their follow-ups
    /// together at the next turn and never steers them.
    static func batches(_ conversation: Conversation) -> Bool {
        conversation.kind == .agent && !conversation.isFocus && !conversation.id.hasPrefix("task:")
    }

    /// Above the composer while the agent replies.
    static func hint(batches: Bool, agent: String) -> String {
        batches ? "\(agent) will answer these together · hold Send for a new message"
            : "Joins \(agent)'s current reply · hold Send for a new message"
    }

    /// A new message steers while the agent is on a reply, unless John chose a new message.
    static func steers(_ status: ReplyStatus, asNewMessage: Bool) -> Bool {
        guard !asNewMessage else { return false }
        switch status {
        case .starting, .working: return true
        case .unknown, .queued: return false
        }
    }

    static func label(_ note: Note, agent: String) -> String {
        switch note {
        case .sending: "Sending to \(agent)…"
        case .added: "Added to the current reply"
        case .queued: "Queued for the next reply"
        case .batched: "\(agent) will answer this with the current reply"
        }
    }

    static func symbol(_ note: Note) -> String {
        switch note {
        case .sending: "ellipsis"
        case .added: "arrow.turn.down.right"
        case .queued: "clock"
        case .batched: "text.bubble"
        }
    }
}

/// The task's messages waiting for its live run (only what steering needs).
struct QueuedComments: Decodable, Sendable {
    struct Entry: Decodable, Sendable {
        struct Ref: Decodable, Sendable { let id: String }
        let comment: Ref
    }

    let queueId: String?
    let targetRunId: String?
    let revision: String
    let steeringDisposition: String?
    let entries: [Entry]

    /// The steer request for `commentId`, when the live run can take it now.
    func steerBody(for commentId: String) -> [String: String]? {
        guard steeringDisposition == "available", let queueId, let targetRunId,
              entries.contains(where: { $0.comment.id == commentId }) else { return nil }
        return ["queueId": queueId, "revision": revision, "targetRunId": targetRunId]
    }
}

extension GSAMClient {
    func queuedComments(issueId: String) async throws -> QueuedComments {
        try await send("GET", "/api/issues/\(issueId)/queued-comments")
    }

    func steerQueuedComment(issueId: String, commentId: String, body: [String: String]) async throws {
        let _: Ignored = try await send("POST", "/api/issues/\(issueId)/queued-comments/\(commentId)/steer", body: body)
    }
}
