import Foundation

// The Workspace screens' shapes: clients (CRM organisations), pipelines and
// their deals (cases), projects, goals and deliverables. Only `id` and a
// title are required; everything else is optional so a server that adds,
// drops or nulls a field never breaks the list. Dates that may be plain days
// (target dates) stay strings.

// MARK: Clients

struct WSContact: Decodable, Equatable, Hashable, Identifiable, Sendable {
    let id: String
    let name: String
    let role: String?
    let email: String?
    let phone: String?
    var archivedAt: Date? = nil
}

/// A client's deal, as its history lists it.
struct WSClientDeal: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let title: String
    let pipelineId: String
    let pipelineName: String?
    let stageName: String?
    let terminalKind: String?
    var projects: [WSLinkedWork.Project]?
    var tasks: [WSLinkedWork.Task]?
}

/// One pipeline an organisation has a deal in, and where that deal stands.
struct WSOrgPipeline: Decodable, Equatable, Hashable, Sendable {
    let caseId: String?
    let pipelineId: String?
    let pipelineName: String?
    let stageId: String?
    let stageName: String?
    let stageKind: String?
    let terminalKind: String?
}

struct WSOrganisation: Decodable, Equatable, Hashable, Identifiable, Sendable {
    let id: String
    let name: String
    let status: String?
    let website: String?
    let industry: String?
    let country: String?
    let domain: String?
    let phone: String?
    let email: String?
    let tags: [String]?
    let updatedAt: Date?
    let keyContacts: [WSContact]?
    let contactCount: Int?
    let pipelines: [WSOrgPipeline]?

    var archivedAt: Date? = nil
    var notes: String? = nil
    /// What an import from another CRM brought that has no place of its own, in that CRM's words and order.
    var crmFields: [WSCRMField]? = nil

    func hash(into hasher: inout Hasher) { hasher.combine(id) }
}

struct WSCRMField: Decodable, Equatable, Sendable {
    let key: String
    let label: String
    let value: JSONValue
}

/// The organisation detail: the organisation and all its contacts. Reads
/// either `{organisation, contacts}` or the organisation's own fields with
/// `contacts` beside them.
struct WSOrganisationDetail: Decodable, Equatable, Sendable {
    let organisation: WSOrganisation
    let contacts: [WSContact]

    private enum Keys: String, CodingKey { case organisation, contacts }

    init(organisation: WSOrganisation, contacts: [WSContact]) {
        self.organisation = organisation
        self.contacts = contacts
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: Keys.self)
        organisation = try container.decodeIfPresent(WSOrganisation.self, forKey: .organisation)
            ?? WSOrganisation(from: decoder)
        // The server sends the archived ones too.
        contacts = (try container.decodeIfPresent([WSContact].self, forKey: .contacts) ?? []).filter { $0.archivedAt == nil }
    }
}

// MARK: Pipelines

struct WSStage: Decodable, Equatable, Hashable, Identifiable, Sendable {
    let id: String
    let key: String
    let name: String
    let kind: String?
    let position: Int?
    let openCaseCount: Int?
}

struct WSPipeline: Decodable, Equatable, Hashable, Identifiable, Sendable {
    let id: String
    let key: String?
    let name: String
    let description: String?
    let stageCount: Int?
    let openCaseCount: Int?
    let attentionCount: Int?
    let lastActivityAt: Date?
    let archivedAt: Date?
    let stages: [WSStage]?
    /// The fields its owner set up; only in the pipeline's own answer.
    var fieldDefinitions: [WSPipelineField]?

    /// What a deal's form asks for: its owner's fields, and a closing date when they set none up.
    var dealFields: [WSPipelineField] {
        let own = fieldDefinitions ?? []
        return own.contains { $0.key == WSPipelineField.closingDate.key } ? own : own + [.closingDate]
    }

    func hash(into hasher: inout Hasher) { hasher.combine(id) }
}

/// One of a pipeline's own fields. `type` is the server's: text, long_text, number, boolean, date, select, multi_select, email, phone or url.
struct WSPipelineField: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let key: String
    let label: String
    let type: String
    var required: Bool?
    var options: [String]?

    /// Where every deal keeps the day it should close: the server's lists of late and closing deals read this name.
    static let closingDate = WSPipelineField(id: "expectedCloseDate", key: "expectedCloseDate", label: "Closing date", type: "date")
}

/// A deal.
struct WSCase: Decodable, Equatable, Hashable, Identifiable, Sendable {
    let id: String
    let title: String
    let summary: String?
    var stageId: String
    let caseKey: String?
    let organisationId: String?
    var version: Int
    let updatedAt: Date?
    /// A change an agent suggested that waits on a person.
    var pendingSuggestion: JSONValue?
    /// The pipeline's own fields (intake form answers).
    var fields: [String: JSONValue]?
    /// `done` or `cancelled` once it is finished.
    var terminalKind: String?

    /// Where a deal keeps its value and currency, in the order the server's totals look.
    static let valueKeys = ["dealValue", "leadValue", "value", "amount", "deal_value"]
    static let currencyKeys = ["dealCurrency", "leadCurrency", "currency"]

    /// The key its value is under, when it has one.
    var valueKey: String? { Self.valueKeys.first { fields?[$0]?.wsNumber != nil } }

    var currency: String? {
        Self.currencyKeys.lazy.compactMap { key -> String? in
            guard case let .string(code) = fields?[key], code.count == 3 else { return nil }
            return code.uppercased()
        }.first
    }

    func hash(into hasher: inout Hasher) {
        hasher.combine(id)
        hasher.combine(stageId)
        hasher.combine(version)
    }
}

struct WSStageRef: Decodable, Equatable, Hashable, Sendable {
    let id: String
    let key: String?
    let name: String?
    var kind: String?
}

/// A deal on the board, with when it reached its stage.
struct WSCaseRow: Decodable, Equatable, Hashable, Identifiable, Sendable {
    var `case`: WSCase
    var stage: WSStageRef?
    var stageEnteredAt: Date?

    var id: String { `case`.id }

    /// Waits on a person: a pending suggestion or a review stage (the
    /// server's own `attentionCount` rule).
    var needsYou: Bool { `case`.pendingSuggestion != nil || stage?.kind == "review" }

    /// In its stage for more than two weeks, and not finished.
    func isStale(now: Date = Date()) -> Bool {
        guard `case`.terminalKind == nil, let entered = stageEnteredAt else { return false }
        return now.timeIntervalSince(entered) > 14 * 86_400
    }

    /// The deal's value, when its fields carry one, with its currency code.
    var amount: (value: Double, currency: String?)? {
        `case`.valueKey.flatMap { `case`.fields?[$0]?.wsNumber }.map { ($0, `case`.currency) }
    }

    /// "£8,400", or the bare number when the deal names no currency.
    var amountText: String? { amount.map { Self.money($0.value, $0.currency) } }

    static func money(_ value: Double, _ currency: String?) -> String { SalesMoney.text(value, currency) }
}

private struct WSTransitionResult: Decodable {
    let `case`: WSCase?
}

// MARK: Projects

struct WSProject: Decodable, Equatable, Hashable, Identifiable, Sendable {
    let id: String
    let urlKey: String?
    let name: String
    let description: String?
    let status: String?
    let leadAgentId: String?
    let targetDate: String?
    let color: String?
    let taskCount: Int?
    let doneTaskCount: Int?
    let archivedAt: Date?
    let updatedAt: Date?
    /// Projects have no start date on the server; the timeline starts here.
    var createdAt: Date? = nil

    func hash(into hasher: inout Hasher) { hasher.combine(id) }

    /// Done share of its tasks, 0...1; nil when it has none.
    var progress: Double? {
        guard let total = taskCount, total > 0 else { return nil }
        return min(1, Double(doneTaskCount ?? 0) / Double(total))
    }
}

// MARK: Goals

struct WSGoalProgress: Decodable, Equatable, Sendable {
    let percent: Double?
    let done: Int?
    let open: Int?
    let blocked: Int?
    let total: Int?
}

/// The worst KPI status in a goal's branch (green, amber or red).
struct WSRagRollup: Decodable, Equatable, Sendable {
    let status: String?
}

struct WSMilestone: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let identifier: String?
    let title: String
    let status: String?
}

/// How a goal is going, as a person or an agent wrote it.
struct WSCheckIn: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let authorAgentId: String?
    let authorUserId: String?
    let body: String
    let progressPercent: Double?
    let blockers: [String]?
    let createdAt: Date?
}

/// A number recorded on a KPI goal.
struct WSReading: Decodable, Equatable, Sendable {
    let createdAt: Date?
}

struct WSGoal: Decodable, Equatable, Hashable, Identifiable, Sendable {
    let id: String
    let title: String
    let description: String?
    let level: String?
    let status: String?
    let parentId: String?
    let targetDate: String?
    /// Numbers may arrive as strings (Postgres numerics).
    let targetValue: JSONValue?
    let currentValue: JSONValue?
    let unit: String?
    let progress: WSGoalProgress?
    let ragRollup: WSRagRollup?
    /// Detail only.
    let subGoals: [WSGoal]?
    let milestones: [WSMilestone]?
    /// For the timeline: the agent who owns it, and where its bar starts
    /// (the KPI baseline date when it has one, else when it was made).
    var ownerAgentId: String? = nil
    var baselineDate: String? = nil
    var createdAt: Date? = nil
    /// "kpi" when the goal is measured by dated readings.
    var kind: String? = nil
    /// "down" when lower is better; anything else means up.
    var kpiDirection: String? = nil
    var baselineValue: JSONValue? = nil
    /// The newest word on it, and the newest number; lists carry both.
    var latestCheckIn: WSCheckIn? = nil
    var latestReading: WSReading? = nil
    var kpiStatus: WSKpiStatus? = nil
    var updatedAt: Date? = nil

    func hash(into hasher: inout Hasher) { hasher.combine(id) }

    var aimsLower: Bool { kpiDirection == "down" }
    var isOver: Bool { status == "achieved" || status == "cancelled" }
    /// Whether a check-in can give the goal a new number.
    var takesNumber: Bool { target != nil || kind == "kpi" }

    var target: Double? { targetValue?.wsNumber }
    var current: Double? { currentValue?.wsNumber }

    /// Progress 0...1: the KPI's reading against its target when it is a KPI,
    /// else the server's task-based percent.
    var fraction: Double? {
        if aimsLower, let target, let current {
            // Lower is better: how much of the way down from where it started. Current over target would call a bad number done.
            if current <= target { return 1 }
            guard let start = baselineValue?.wsNumber, start > target else { return nil }
            return max(0, min(1, (start - current) / (start - target)))
        }
        if let target, target != 0, let current { return max(0, min(1, current / target)) }
        guard let percent = progress?.percent else { return nil }
        return max(0, min(1, percent / 100))
    }
}

extension JSONValue {
    var wsNumber: Double? {
        switch self {
        case let .number(value): value
        case let .string(text): Double(text.replacing(/[£$€,\s]/, with: "")) // "£1,200", as the server reads it
        default: nil
        }
    }
}

// MARK: Deliverables

struct WSDeliverable: Decodable, Equatable, Hashable, Identifiable, Sendable {
    struct IssueRef: Decodable, Equatable, Sendable {
        let id: String
        let identifier: String?
        let title: String?
    }

    struct NamedRef: Decodable, Equatable, Sendable {
        let id: String
        let name: String?
    }

    let id: String
    let title: String
    let summary: String?
    let kind: String?
    let status: String?
    let stage: String?
    /// A live site, for link deliverables.
    let url: String?
    /// The file, on the GSAM API.
    let openPath: String?
    let contentType: String?
    let originalFilename: String?
    let screenshotPath: String?
    let issue: IssueRef?
    /// Its task's project; nil when the task is in none. Set here after Add to project.
    var project: NamedRef?
    let createdByAgent: NamedRef?
    let updatedAt: Date?
    /// Which version this is, of `versionCount`.
    var version: Int? = nil
    var versionCount: Int? = nil

    func hash(into hasher: inout Hasher) { hasher.combine(id) }

    /// Where it opens: the live site, else the file. Never the GSAM website.
    var href: String? { url ?? openPath }
    var canOpen: Bool { href != nil || issue != nil }
}

struct WSDeliverablePage: Decodable, Equatable, Sendable {
    struct Facets: Decodable, Equatable, Sendable {
        struct Project: Decodable, Equatable, Sendable {
            let id: String
            let name: String?
            /// Its deliverables under the other filters; nil from a server before counts.
            var count: Int? = nil
        }
        /// Every project with a deliverable in the company, whatever the filter.
        var projects: [Project]?
        /// Deliverables in no project; nil from a server without `projectId=none`.
        var unfiledCount: Int? = nil
    }

    let deliverables: [WSDeliverable]
    let total: Int?
    /// Where the next page starts; nil on the last.
    var nextOffset: Int? = nil
    var facets: Facets? = nil
}

// MARK: Requests

extension GSAMClient {
    func wsOrganisation(companyId: String, id: String) async throws -> WSOrganisationDetail {
        try await send("GET", "/api/companies/\(companyId)/organisations/\(id)")
    }

    /// One deal, on the board or finished.
    func wsDeal(id: String) async throws -> WSCaseRow { try await send("GET", "/api/cases/\(id)") }

    func wsPipelines(companyId: String) async throws -> [WSPipeline] {
        try await send("GET", "/api/companies/\(companyId)/pipelines")
    }

    func wsPipeline(id: String) async throws -> WSPipeline {
        try await send("GET", "/api/pipelines/\(id)")
    }

    /// Open deals only.
    func wsDeals(pipelineId: String) async throws -> [WSCaseRow] {
        try await send("GET", "/api/pipelines/\(pipelineId)/cases", query: ["terminal": "false"])
    }

    /// Moves a deal. A 409 means it changed since `expectedVersion` (or is
    /// blocked); answers with the moved deal when the server sends it.
    func wsMoveDeal(id: String, toStageKey: String, expectedVersion: Int) async throws -> WSCase? {
        let body: [String: JSONValue] = ["toStageKey": .string(toStageKey), "expectedVersion": .number(Double(expectedVersion))]
        let result: WSTransitionResult = try await send("POST", "/api/cases/\(id)/transition", rawBody: try JSONEncoder().encode(body))
        return result.case
    }

    /// Saves an edit. A 409 means it changed since `expectedVersion`, or an agent holds it.
    func updateDeal(_ id: String, _ changes: [String: JSONValue]) async throws -> WSCase {
        try await change("PATCH", "/api/cases/\(id)", changes)
    }

    /// The same over the version the person saw, with a refusal in words they can act on.
    func editDeal(_ deal: WSCase, _ changes: [String: JSONValue]) async throws -> WSCase {
        do {
            return try await updateDeal(deal.id, changes.merging(["expectedVersion": .number(Double(deal.version))]) { $1 })
        } catch let GSAMError.server(status, message) where status == 409 {
            let isHeld = message?.localizedCaseInsensitiveContains("lease") == true
            throw GSAMError.server(status: status, message: isHeld
                ? "An agent is working on this deal right now. Try again in a few minutes."
                : "Somebody else changed this deal just now. Save again to add your changes to theirs.")
        }
    }

    func wsProjects(companyId: String, archived: Bool = false) async throws -> [WSProject] {
        try await send("GET", "/api/companies/\(companyId)/projects", query: archived ? ["includeArchived": "true"] : [:])
    }

    func wsProjectTasks(companyId: String, projectId: String) async throws -> [TaskItem] {
        try await send("GET", "/api/companies/\(companyId)/issues", query: [
            // Without an order the server cuts off the lowest priorities, however new.
            // ponytail: one page; past 500 tasks the progress counts only these.
            "view": "compact", "projectId": projectId, "sortField": "updated", "sortDir": "desc", "limit": "500",
        ])
    }

    func wsGoals(companyId: String) async throws -> [WSGoal] {
        try await send("GET", "/api/companies/\(companyId)/goals")
    }

    func wsGoal(id: String) async throws -> WSGoal {
        try await send("GET", "/api/goals/\(id)")
    }

    /// Newest first.
    func goalCheckIns(_ id: String) async throws -> [WSCheckIn] {
        try await send("GET", "/api/goals/\(id)/check-ins")
    }

    /// Newest first. `limit` is at most 200 (DELIVERABLES_MAX_LIMIT on the server).
    func wsDeliverables(companyId: String, kind: String? = nil, projectId: String? = nil, search: String? = nil,
                        limit: Int = 50, offset: Int = 0) async throws -> WSDeliverablePage {
        var query = ["sort": "newest", "limit": "\(min(limit, 200))"]
        if let kind { query["kind"] = kind }
        if let projectId { query["projectId"] = projectId }
        if let search, !search.isEmpty { query["q"] = String(search.prefix(160)) }
        if offset > 0 { query["offset"] = "\(offset)" }
        return try await send("GET", "/api/companies/\(companyId)/deliverables", query: query)
    }

    func wsDeliverable(companyId: String, id: String) async throws -> WSDeliverable {
        try await send("GET", "/api/companies/\(companyId)/deliverables/\(id)")
    }

    func wsMarkDeliverableOpened(companyId: String, id: String) async throws {
        let _: Ignored = try await send("POST", "/api/companies/\(companyId)/deliverables/\(id)/opened")
    }
}
