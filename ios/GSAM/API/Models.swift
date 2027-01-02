import Foundation

// The few fields the app reads from GSAM responses. Shapes follow
// packages/shared/src/types (attention.ts, blocked-work.ts), the
// cli-auth routes in server/src/routes/access.ts and the issue create route
// in server/src/routes/issues.ts. Unknown fields are ignored.

struct CLIAuthChallenge: Decodable, Equatable, Sendable {
    let id: String
    let token: String
    let boardApiToken: String
    let approvalPath: String
    let approvalUrl: String?
    let expiresAt: Date
    let suggestedPollIntervalMs: Int?
}

struct CLIAuthChallengeStatus: Decodable, Equatable, Sendable {
    enum Status: String, Decodable, Sendable {
        case pending, approved, cancelled, expired
    }

    let status: Status
}

struct Account: Codable, Equatable, Sendable {
    struct User: Codable, Equatable, Sendable {
        let id: String
        let name: String?
        let email: String?
    }

    let user: User?
    let userId: String
    let companyIds: [String]
}

struct Company: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let name: String
    let issuePrefix: String?
    /// The agent new chats, Ask, the widget and Siri go to; nil means the
    /// team's lead. Older servers leave it out.
    var defaultChatAgentId: String? = nil
    /// Where its own logo is, once somebody added one.
    var logoUrl: String? = nil
}

/// A short reference to a task, an approval or another thing in GSAM.
struct Subject: Decodable, Equatable, Sendable {
    let kind: String
    let id: String
    let title: String?
    let identifier: String?
    let status: String?
    let href: String?
}

struct AttentionItem: Decodable, Equatable, Identifiable, Sendable {
    enum Severity: String, Decodable, Sendable {
        case critical, high, medium, low
    }

    let id: String
    let companyId: String
    let sourceKind: String
    let subject: Subject
    let whyNow: String
    let severity: Severity
    let activityAt: Date
}

struct AttentionFeed: Decodable, Equatable, Sendable {
    let totalCount: Int
    let items: [AttentionItem]
}

/// A task in the blocked-work overview (`BlockedWorkIssueRef`).
struct IssueRef: Decodable, Equatable, Sendable {
    let id: String
    let identifier: String?
    let title: String
    let status: String
    var listTitle: String { title.withoutReference(like: identifier) }
}

struct BlockedWorkOwner: Decodable, Equatable, Sendable {
    enum Kind: String, Decodable, Sendable {
        case agent, user, board, nobody
    }

    let type: Kind
    let agentId: String?
    let userId: String?
}

struct BlockedWorkItem: Decodable, Equatable, Identifiable, Sendable {
    let issue: IssueRef
    let waitingSince: Date?
    let owner: BlockedWorkOwner
    /// `waiting_on_finished_work` or `waiting_on_cancelled_work`: nothing open holds it any more.
    var tidyReason: String? = nil

    var id: String { issue.id }
}

/// Open work that other blocked tasks wait for (`BlockedWorkRootCause`).
struct BlockedWorkRootCause: Decodable, Equatable, Identifiable, Sendable {
    let issue: IssueRef
    let owner: BlockedWorkOwner
    /// The next step for its owner, in plain words.
    let action: String?
    let heldIssueIds: [String]
    let oldestWaitingSince: Date?

    var id: String { issue.id }
}

struct BlockedWorkOverview: Decodable, Equatable, Sendable {
    let totalBlocked: Int
    let oldestWaitingSince: Date?
    let items: [BlockedWorkItem]
    let truncated: Bool
    var rootCauses: [BlockedWorkRootCause]? = nil
}

/// The answer to `POST /api/companies/:id/issues`.
struct CreatedIssue: Decodable, Equatable, Sendable {
    let id: String
    let identifier: String?
    let title: String
    let deduplicated: Bool?
}

// MARK: Messages
// Shapes follow packages/shared/src/team-chat.ts (AgentChatSummary,
// TeamChatSummary), types/agent.ts and IssueComment in types/issue.ts.

struct Agent: Decodable, Equatable, Identifiable, Sendable, OrgMember {
    let id: String
    let name: String
    let title: String?
    let role: String?
    let status: String?
    let reportsTo: String?
    /// The agent's gem, a PNG on the server (`/api/agent-avatars/...`).
    var avatarUrl: String? = nil
    var budgetMonthlyCents: Int? = nil
    var spentMonthlyCents: Int? = nil
    var pauseReason: String? = nil
    var lastHeartbeatAt: Date? = nil

    /// The agent as it is now: a paused one's gem sleeps, and one that hit a problem looks worried.
    /// The plain smile concentrates while it works; a face someone chose stays, as on the website.
    var avatarPath: String? { picture(status) }

    /// Its picture in any state, its own or a run's: done is a grin, failed a worry.
    func picture(_ state: String?) -> String? {
        let moods: [String: GemLook.Face] = ["paused": .sleepy, "error": .worried, "failed": .worried, "timed_out": .worried,
                                             "running": .focused, "succeeded": .grin]
        guard let mood = moods[state ?? ""], var look = avatarUrl.flatMap(GemLook.init(path:)), case let .face(face) = look.front,
              face == .smile || mood != .focused && mood != .grin else { return awakePath }
        look.front = .face(mood)
        return look.path
    }

    /// The look it was given, for a picture that is kept or shared. The gem at
    /// a phone-friendly size; the API's URL asks for 512px.
    var awakePath: String? {
        guard let avatarUrl, var parts = URLComponents(string: avatarUrl) else { return nil }
        parts.queryItems = [URLQueryItem(name: "size", value: "96"), URLQueryItem(name: "scale", value: "2")]
        return parts.string
    }

    var isWorking: Bool { status == "running" }
}

struct AgentChatSummary: Decodable, Equatable, Sendable {
    let agentId: String
    let issueId: String
    let lastMessageAt: Date?
    let lastMessagePreview: String?
    let lastMessageFromMe: Bool
    let unreadCount: Int
}

struct TeamChatMember: Decodable, Equatable, Sendable {
    let type: String
    let id: String
    let name: String
    /// Agents in a group: joins in without being named.
    var listening: Bool? = nil
}

struct TeamChatSummary: Decodable, Equatable, Sendable {
    let id: String
    let kind: String
    let title: String
    let members: [TeamChatMember]
    let lastMessageAt: Date?
    let lastMessagePreview: String?
    let lastMessageFromMe: Bool?
    let unreadCount: Int
    let muted: Bool
}

/// The task behind a chat (`POST /companies/:id/chats/:agent`).
struct ChatIssue: Decodable, Equatable, Sendable {
    let id: String
}

struct ChatComment: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let issueId: String
    let authorType: String
    let authorAgentId: String?
    let authorUserId: String?
    let body: String
    let createdAt: Date
    let deletedAt: Date?
}

// MARK: Decisions
// Shapes follow packages/shared/src/types/decisions-feed.ts.

struct DecisionCardRequest: Decodable, Equatable, Sendable {
    let method: String
    let path: String
    let body: [String: JSONValue]
    let clientRequestId: Bool?
}

struct DecisionCardInput: Decodable, Equatable, Sendable {
    struct Option: Decodable, Equatable, Sendable {
        let value: String
        let label: String
    }

    /// `agent`: pick from the feed's agents. `text`: free text. `choice`: pick from `options`.
    let field: String
    let type: String
    let label: String
    let required: Bool
    let options: [Option]?
}

struct DecisionCardAction: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let label: String
    let description: String
    let recommended: Bool?
    let disabledReason: String?
    /// `request`: run `requests` in order. `link`: open `href`.
    let type: String
    let requests: [DecisionCardRequest]
    let href: String?
    let input: DecisionCardInput?
}

struct DecisionAgentRef: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let name: String
}

struct DecisionCard: Decodable, Equatable, Identifiable, Sendable {
    struct Why: Decodable, Equatable, Sendable {
        struct HeldTask: Decodable, Equatable, Sendable {
            let identifier: String?
            let title: String
        }

        var text: String
        /// The tasks `text` names.
        var holdsUp: [HeldTask]? = nil
        let waitingSince: Date?
    }

    struct Recommendation: Decodable, Equatable, Sendable {
        let by: DecisionAgentRef?
        var text: String
        let actionId: String?
    }

    struct Question: Decodable, Equatable, Sendable {
        struct Option: Decodable, Equatable, Sendable {
            let id: String
            let label: String
            let description: String?
            let recommended: Bool
        }

        let prompt: String
        let options: [Option]
    }

    struct AtDesk: Decodable, Equatable, Sendable {
        let command: String?
    }

    let id: String
    let kind: String
    let task: Subject?
    var title: String
    var decision: String
    var why: Why
    var recommendation: Recommendation?
    let questions: [Question]
    let reason: String
    let waiting: DecisionAgentRef?
    let nextStep: String
    let severity: AttentionItem.Severity
    let activityAt: Date
    let actions: [DecisionCardAction]
    let atDesk: AtDesk?
    /// The attention rows behind the card; a question card carries the agent's
    /// open question here (`issue_thread_interaction`, metadata kind `ask_user_questions`).
    var items: [Item]? = nil

    struct Item: Decodable, Equatable, Sendable {
        struct ItemSubject: Decodable, Equatable, Sendable {
            struct Metadata: Decodable, Equatable, Sendable {
                let kind: String?
                let issueId: String?
            }
            let id: String
            let metadata: Metadata?
        }
        struct Related: Decodable, Equatable, Sendable { let id: String }
        /// What the row shows; a stalled review carries the agent's hand-off
        /// and the work product (`AttentionItemDetail`, kind `review`).
        struct Detail: Decodable, Equatable, Sendable {
            struct LastUpdate: Decodable, Equatable, Sendable {
                let excerpt: String
                let authorAgentId: String?
                /// `handoff` says what was done; `latest` is only the newest note.
                let kind: String?
            }
            struct WorkProduct: Decodable, Equatable, Sendable {
                let type: String
                let title: String
                let url: String
            }
            /// A picture the agent attached (`AttentionDetailImage`), at `/api/assets/<id>/content`.
            struct ImageRef: Decodable, Equatable, Sendable {
                let assetId: String
                let alt: String?
            }
            /// The newest version of a deliverable on the task (`AttentionDetailDeliverable`).
            struct DeliverableRef: Decodable, Equatable, Sendable {
                let id: String
                let title: String
                let contentType: String
                let contentPath: String
                let originalFilename: String?
            }
            let kind: String
            let lastUpdate: LastUpdate?
            let workProduct: WorkProduct?
            let summaryExcerpt: String?
            var images: [ImageRef]? = nil
            var deliverables: [DeliverableRef]? = nil
        }
        /// The task's project (`AttentionProjectRef`); older servers leave it out.
        struct ProjectRef: Decodable, Equatable, Hashable, Sendable {
            let id: String
            let name: String
            var color: String? = nil
        }
        let sourceKind: String
        let subject: ItemSubject
        let relatedIssue: Related?
        var detail: Detail? = nil
        var project: ProjectRef? = nil
    }
}

/// Just what an approval link needs from `GET /api/approvals/:id`.
struct ApprovalState: Decodable, Equatable, Sendable {
    struct LinkedTask: Decodable, Equatable, Sendable {
        let id: String
        let identifier: String?
        let title: String?
    }

    let id: String
    let status: String
}

struct DecisionsFeed: Decodable, Equatable, Sendable {
    let count: Int
    let assignableAgents: [DecisionAgentRef]
    let cards: [DecisionCard]
}

extension DecisionsFeed {
    private enum CodingKeys: String, CodingKey { case count, assignableAgents, cards }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        count = try values.decode(Int.self, forKey: .count)
        assignableAgents = try values.decode([DecisionAgentRef].self, forKey: .assignableAgents)
        cards = try values.decode([DecisionCard].self, forKey: .cards).map(\.withoutTaskNumbers)
    }
}

extension DecisionCard {
    /// What is asked, where the card's title does not say it already.
    var ask: String? { decision.isEmpty || decision == title ? nil : decision }

    /// The card with its tasks named by title alone (APP-71).
    var withoutTaskNumbers: DecisionCard {
        var card = self
        card.title = title.namingTask(number: task?.identifier, title: task?.title).withoutReference(like: task?.identifier)
        // Agents write Markdown; a card is a sentence or two.
        card.decision = CatchUp.plainText(decision.namingTask(number: task?.identifier, title: task?.title))
        card.why.text = CatchUp.plainText((why.holdsUp ?? []).reduce(why.text.namingTask(number: task?.identifier, title: task?.title)) {
            $0.namingTask(number: $1.identifier, title: $1.title)
        })
        card.recommendation?.text = CatchUp.plainText(recommendation?.text ?? "")
        return card
    }
}

// MARK: Tasks
// Shapes follow packages/shared/src/types/issue.ts (CompactIssue).

struct TaskItem: Decodable, Equatable, Hashable, Identifiable, Sendable {
    let id: String
    let companyId: String
    let identifier: String?
    let title: String
    let description: String?
    var status: String
    var priority: String?
    var assigneeAgentId: String?
    var assigneeUserId: String?
    /// Set while an agent is working on it right now.
    var executionRunId: String?
    let updatedAt: Date
    var lastActivityAt: Date?
    var isUnreadForMe: Bool?
    /// When it was marked done; nil on servers that leave it out.
    var completedAt: Date? = nil
    /// A plan action's deadline, "YYYY-MM-DD"; most tasks have none.
    var dueDate: String? = nil
    /// Its project and parent task; the compact list sends both.
    var projectId: String? = nil
    var parentId: String? = nil
    /// Who made it and how: a focus session is a top-level task John made himself.
    var createdByUserId: String? = nil
    var originKind: String? = nil
    /// Put off with Not now: when, and the day it comes back (nil: until a person
    /// brings it back). The compact list leaves both out; the task itself has them.
    var tabledAt: Date? = nil
    var tabledUntil: Date? = nil
    var tabledByUserId: String? = nil
    var isPaused: Bool { status == "backlog" && tabledAt != nil }
    /// The title for a row in a list; the task's own page shows all of it.
    var listTitle: String { title.withoutReference(like: identifier) }
    /// A list cuts a description at 1,200 characters without saying so
    /// (ISSUE_LIST_DESCRIPTION_MAX_CHARS); the task itself has all of it.
    var mayBeCut: Bool { (description?.utf16.count ?? 0) >= 1_200 }

    var activityAt: Date { lastActivityAt ?? updatedAt }
    var finishedAt: Date { completedAt ?? updatedAt }
}

extension [TaskItem] {
    func marked(unread: Set<String>) -> [TaskItem] {
        map { task in
            var task = task
            if unread.contains(task.id) { task.isUnreadForMe = true }
            return task
        }
    }
}
