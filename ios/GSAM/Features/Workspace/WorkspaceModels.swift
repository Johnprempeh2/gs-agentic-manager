import Foundation
import Observation

/// A Workspace item and the company it belongs to, for pushing a detail.
struct WSLink<Item: Equatable & Identifiable & Sendable>: Hashable, Identifiable, Sendable where Item.ID == String {
    let company: Company
    let item: Item

    var id: String { item.id }

    static func == (lhs: WSLink, rhs: WSLink) -> Bool { lhs.item == rhs.item && lhs.company == rhs.company }
    func hash(into hasher: inout Hasher) { hasher.combine(item.id) }
}

/// Loads one Workspace list for every company John can see, keeping only
/// companies with rows. When the feature is switched off (403/404) in every
/// company, `isOff` is set instead of an error, so the screen can say so.
@MainActor
@Observable
final class WorkspaceListModel<Item: Equatable & Identifiable & Sendable> where Item.ID == String {
    /// `filter` is the screen's server-side filter (a deliverable kind).
    typealias Fetch = @Sendable (GSAMClient, Company, String?) async throws -> [Item]

    private(set) var state: LoadState<[CompanySection<Item>]> = .loading
    private(set) var isOff = false
    var filter: String?

    @ObservationIgnored let session: Session
    @ObservationIgnored private let fetch: Fetch
    @ObservationIgnored private let offWhenMissing: Bool
    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void

    init(session: Session, offWhenMissing: Bool = false, onSessionEnded: @escaping @MainActor () -> Void = {}, fetch: @escaping Fetch) {
        self.session = session
        self.offWhenMissing = offWhenMissing
        self.onSessionEnded = onSessionEnded
        self.fetch = fetch
    }

    var sections: [CompanySection<Item>] {
        guard case let .loaded(sections) = state else { return [] }
        return sections
    }

    var all: [WSLink<Item>] {
        sections.flatMap { section in section.items.map { WSLink(company: section.company, item: $0) } }
    }

    func load() async {
        if case .failed = state { state = .loading }
        await SavedAnswers.first(if: state == .loading) { await load() }
        let client = session.client
        let fetch = fetch
        let filter = filter
        let offWhenMissing = offWhenMissing
        do {
            let results = try await withThrowingTaskGroup(of: (Int, Company, [Item]?).self) { group in
                for (index, company) in session.companies.enumerated() {
                    group.addTask {
                        do {
                            return (index, company, try await fetch(client, company, filter))
                        } catch let error as GSAMError where offWhenMissing && error.isFeatureOff {
                            return (index, company, nil)
                        }
                    }
                }
                var results: [(Int, Company, [Item]?)] = []
                for try await result in group { results.append(result) }
                return results.sorted { $0.0 < $1.0 }
            }
            isOff = !results.isEmpty && results.allSatisfy { $0.2 == nil }
            state = .loaded(results.compactMap { _, company, items in
                guard let items, !items.isEmpty else { return nil }
                return CompanySection(company: company, items: items)
            })
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            state = .failed(message: error.localizedDescription)
        }
    }
}

extension Session {
    /// One question to every company at the same time; the answers in the companies' order.
    /// A company with the feature off is left out. Any other failure is thrown.
    func eachCompany<Answer: Sendable>(_ ask: @escaping @Sendable (GSAMClient, Company) async throws -> Answer) async throws -> [(company: Company, answer: Answer)] {
        let client = client, companies = companies
        return try await withThrowingTaskGroup(of: (Int, Answer)?.self) { group in
            for (index, company) in companies.enumerated() {
                group.addTask {
                    do { return (index, try await ask(client, company)) } catch let error as GSAMError where error.isFeatureOff { return nil }
                }
            }
            var all: [(Int, Answer)] = []
            for try await one in group { if let one { all.append(one) } }
            return all.sorted { $0.0 < $1.0 }.map { (companies[$0.0], $0.1) }
        }
    }
}

extension GSAMError {
    /// The server has this feature switched off for the company.
    var isFeatureOff: Bool {
        switch self {
        case .forbidden: true
        case let .server(status, _): status == 404
        default: false
        }
    }
}

extension WorkspaceListModel where Item == WSPipeline {
    static func pipelines(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}) -> WorkspaceListModel {
        WorkspaceListModel(session: session, offWhenMissing: true, onSessionEnded: onSessionEnded) { client, company, _ in
            try await client.wsPipelines(companyId: company.id).filter { $0.archivedAt == nil }
        }
    }
}

extension WorkspaceListModel where Item == WSProject {
    /// Live projects, in progress first, then planned, backlog, done.
    static func projects(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}) -> WorkspaceListModel {
        WorkspaceListModel(session: session, onSessionEnded: onSessionEnded) { client, company, _ in
            let order = ["in_progress", "planned", "backlog", "completed", "cancelled"]
            func rank(_ project: WSProject) -> Int { order.firstIndex(of: project.status ?? "") ?? 2 }
            return try await client.wsProjects(companyId: company.id)
                .filter { $0.archivedAt == nil }
                .sorted { rank($0) != rank($1) ? rank($0) < rank($1) : $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        }
    }
}

extension WorkspaceListModel where Item == WSGoal {
    /// Every goal: the list shows the top ones (sub-goals open from theirs), "Goals to look after" counts them all.
    static func goals(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}) -> WorkspaceListModel {
        WorkspaceListModel(session: session, onSessionEnded: onSessionEnded) { client, company, _ in
            try await client.wsGoals(companyId: company.id)
        }
    }
}

extension WorkspaceListModel where Item == WSDeliverable {
    static func deliverables(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}) -> WorkspaceListModel {
        WorkspaceListModel(session: session, onSessionEnded: onSessionEnded) { client, company, kind in
            try await client.wsDeliverables(companyId: company.id, kind: kind).deliverables
        }
    }
}

enum WSGoalTree {
    /// Goals with no parent in the list, live first, then achieved, then cancelled.
    static func roots(_ goals: [WSGoal]) -> [WSGoal] {
        let ids = Set(goals.map(\.id))
        let order = ["active", "planned", "draft", "achieved", "cancelled"]
        func rank(_ goal: WSGoal) -> Int { order.firstIndex(of: goal.status ?? "") ?? 1 }
        return goals
            .filter { $0.parentId.map { !ids.contains($0) } ?? true }
            .enumerated()
            .sorted { rank($0.element) != rank($1.element) ? rank($0.element) < rank($1.element) : $0.offset < $1.offset }
            .map(\.element)
    }

    /// How many goals sit directly under each goal.
    static func childCounts(_ goals: [WSGoal]) -> [String: Int] {
        Dictionary(goals.compactMap { $0.parentId.map { ($0, 1) } }, uniquingKeysWith: +)
    }
}

// MARK: Pipeline board

/// One stage of the board and its deals, longest in stage first.
struct WSColumn: Equatable, Identifiable, Sendable {
    let stage: WSStage
    var deals: [WSCaseRow]

    var id: String { stage.id }
}

/// A pipeline as a board of stage columns. Moving a deal shows at once and
/// is undone if the server says no; a 409 (someone else moved it) reloads.
@MainActor
@Observable
final class PipelineBoardModel {
    private(set) var state: LoadState<[WSColumn]> = .loading
    private(set) var pipeline: WSPipeline
    private(set) var moving: Set<String> = []
    /// The company's clients by id, for the deal cards; loaded again when a deal names one that is not here.
    private(set) var organisations: [String: WSOrganisation] = [:]
    /// A deal looked up by itself: the board has only open ones.
    private var found: WSCaseRow?
    /// Bumps on each successful move, for the haptic.
    private(set) var moves = 0
    var goodMoment: GoodMoment?
    /// A sentence for the person when a move did not land as asked.
    var notice: String?

    @ObservationIgnored let session: Session
    @ObservationIgnored let company: Company?
    @ObservationIgnored let onSessionEnded: @MainActor () -> Void

    init(pipeline: WSPipeline, session: Session, company: Company? = nil, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.pipeline = pipeline
        self.session = session
        self.company = company ?? session.companies.first
        self.onSessionEnded = onSessionEnded
    }

    /// The deal's client, when it has one the company knows.
    func client(for deal: WSCaseRow) -> WSLink<WSOrganisation>? {
        guard let company, let id = deal.case.organisationId, let org = organisations[id] else { return nil }
        return WSLink(company: company, item: org)
    }

    var columns: [WSColumn] {
        guard case let .loaded(columns) = state else { return [] }
        return columns
    }

    var stages: [WSStage] { columns.map(\.stage) }

    func load() async {
        if case .failed = state { state = .loading }
        await SavedAnswers.first(if: state == .loading) { await load() }
        let client = session.client
        let id = pipeline.id
        do {
            async let detail = client.wsPipeline(id: id)
            async let deals = client.wsDeals(pipelineId: id)
            let (loaded, rows) = try await (detail, deals)
            pipeline = loaded
            state = .loaded(Self.columns(stages: loaded.stages ?? pipeline.stages ?? [], deals: rows))
            if let found, !rows.contains(where: { $0.id == found.id }), let fresh = try? await client.wsDeal(id: found.id) { self.found = fresh }
            await loadClients(of: rows + [found].compactMap { $0 })
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            state = .failed(message: error.localizedDescription)
        }
    }

    private func loadClients(of rows: [WSCaseRow]) async {
        guard let company, rows.contains(where: { $0.case.organisationId.map { organisations[$0] == nil } ?? false }),
              // Clients may be switched off; the cards just go without.
              let orgs = try? await session.client.wsOrganisations(companyId: company.id, pipelineId: pipeline.id) else { return }
        organisations = Dictionary(orgs.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    }

    /// The deal as the board has it now, or as `find` got it.
    func deal(_ id: String) -> WSCaseRow? {
        columns.lazy.flatMap(\.deals).first { $0.id == id } ?? found.flatMap { $0.id == id ? $0 : nil }
    }

    /// Gets one deal without the board: a finished one, or any before the board is here.
    func find(_ id: String) async throws {
        let deal = try await session.client.wsDeal(id: id)
        found = deal
        await loadClients(of: [deal])
    }

    /// Saves an edit. `changes` gets the newest deal, so saving again after somebody else's change keeps both.
    func edit(_ id: String, client: WSOrganisation?, _ changes: (WSCase) -> [String: JSONValue]) async throws -> WSCase {
        guard var deal = deal(id) else { throw GSAMError.server(status: 404, message: "This deal is no longer open on the board.") }
        let body = changes(deal.case)
        guard !body.isEmpty else { return deal.case }
        do {
            deal.case = try await session.client.editDeal(deal.case, body)
        } catch let error as GSAMError {
            if case .server(409, _) = error { await load() }
            throw error
        }
        if let client { organisations[client.id] = client }
        apply(deal)
        return deal.case
    }

    /// Moves a deal to another stage: on the board now, then on the server.
    func move(_ deal: WSCaseRow, to stage: WSStage) async {
        guard !moving.contains(deal.id), deal.case.stageId != stage.id else { return }
        let before = (state, found)
        moving.insert(deal.id)
        defer { moving.remove(deal.id) }
        var moved = deal
        moved.case.stageId = stage.id
        moved.stage = WSStageRef(id: stage.id, key: stage.key, name: stage.name, kind: stage.kind)
        moved.stageEnteredAt = Date()
        apply(moved)
        do {
            if let updated = try await session.client.wsMoveDeal(id: deal.id, toStageKey: stage.key, expectedVersion: deal.case.version) {
                moved.case = updated
            } else {
                moved.case.version += 1
            }
            apply(moved)
            moves += 1
            // The stage's own name, since not every board sells: "Won", "Published".
            if stage.kind == "done", let company {
                goodMoment = GoodMoment(title: stage.name, detail: [deal.case.title, deal.amountText].compactMap { $0 }.joined(separator: "\n"), companyId: company.id)
            }
        } catch GSAMError.signedOut {
            (state, found) = before
            onSessionEnded()
        } catch let GSAMError.server(status, message) where status == 409 {
            notice = "“\(deal.case.title)” changed while you were looking\(message.map { " (\($0))" } ?? ""). The board is up to date now."
            await load()
        } catch {
            (state, found) = before
            notice = "“\(deal.case.title)” was not moved. \(error.localizedDescription)"
        }
    }

    private func apply(_ deal: WSCaseRow) {
        if found?.id == deal.id { found = deal }
        guard case .loaded = state else { return }
        var rows = columns.flatMap(\.deals).filter { $0.id != deal.id }
        rows.append(deal)
        state = .loaded(Self.columns(stages: stages, deals: rows))
    }

    /// Stages in order, each with its deals, longest waiting first. Deals in
    /// a stage the board does not know are left out.
    nonisolated static func columns(stages: [WSStage], deals: [WSCaseRow]) -> [WSColumn] {
        let ordered = stages.enumerated()
            .sorted { ($0.element.position ?? $0.offset, $0.offset) < ($1.element.position ?? $1.offset, $1.offset) }
            .map(\.element)
        let byStage = Dictionary(grouping: deals, by: \.case.stageId)
        return ordered.map { stage in
            WSColumn(stage: stage, deals: (byStage[stage.id] ?? []).sorted {
                ($0.stageEnteredAt ?? .distantPast) < ($1.stageEnteredAt ?? .distantPast)
            })
        }
    }
}

// MARK: Needs you

/// A deal waiting on a person, and the pipeline it sits in.
struct WSNeedsYou: Hashable, Identifiable, Sendable {
    let pipeline: WSLink<WSPipeline>
    let deal: WSCaseRow

    var id: String { deal.id }

    var reason: String { deal.case.pendingSuggestion != nil ? "Suggestion to review" : "In review" }

    /// Up to `limit` deals that need someone, longest waiting first.
    static func pick(_ items: [WSNeedsYou], limit: Int = 3) -> [WSNeedsYou] {
        Array(items.filter(\.deal.needsYou)
            .sorted { ($0.deal.stageEnteredAt ?? .distantFuture) < ($1.deal.stageEnteredAt ?? .distantFuture) }
            .prefix(limit))
    }

    /// Reads the open deals of pipelines the server says need attention.
    /// A pipeline that fails to load is left out.
    static func load(_ pipelines: [WSLink<WSPipeline>], client: GSAMClient) async -> [WSNeedsYou] {
        let flagged = pipelines.filter { ($0.item.attentionCount ?? 0) > 0 }.prefix(5)
        let found = await withTaskGroup(of: [WSNeedsYou].self) { group in
            for link in flagged {
                group.addTask {
                    let rows = (try? await client.wsDeals(pipelineId: link.item.id)) ?? []
                    return rows.map { WSNeedsYou(pipeline: link, deal: $0) }
                }
            }
            return await group.reduce(into: []) { $0 += $1 }
        }
        return pick(found)
    }
}
