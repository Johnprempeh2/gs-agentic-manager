import Foundation
import Observation

/// Clients a page at a time. One company can have over 10,000 organisations
/// (33 MB in one answer), so the server filters, searches and counts, and the
/// screen opens on Clients, not on everything.
@MainActor
@Observable
final class ClientsModel {
    struct Section: Equatable, Identifiable, Sendable {
        let company: Company
        var items: [WSOrganisation]
        var nextCursor: String?
        var id: String { company.id }
    }

    private(set) var state: LoadState<[Section]> = .loading
    /// Clients are switched off in every company.
    private(set) var isOff = false
    /// Every status with its number, "" for all; nil from a server without counts.
    private(set) var counts: [String: Int]?
    private(set) var loadingMore = false
    /// Why the last page failed; the loaded rows stay.
    private(set) var moreProblem: String?
    /// "" for all. Set before `load()`.
    var status: String
    var search = ""

    @ObservationIgnored let session: Session
    @ObservationIgnored let companies: [Company]
    @ObservationIgnored let pageSize: Int
    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void
    /// What the rows were asked for, so a slower, older answer is dropped.
    @ObservationIgnored private var generation = 0
    /// The first load opens on Clients; with none, it shows everything instead.
    @ObservationIgnored private var opened = false

    init(session: Session, companies: [Company]? = nil, status: String = "client", pageSize: Int = 50, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.session = session
        self.companies = companies ?? session.companies
        self.status = status
        self.pageSize = pageSize
        self.onSessionEnded = onSessionEnded
    }

    var sections: [Section] {
        guard case let .loaded(sections) = state else { return [] }
        return sections
    }

    var hasMore: Bool { sections.contains { $0.nextCursor != nil } }

    /// The first page for the current status and search. The old rows stay
    /// on screen until the new ones land.
    func load() async {
        await SavedAnswers.first(if: state == .loading) { await load() }
        generation += 1
        let asked = generation
        if case .failed = state { state = .loading }
        let (client, status, query, size) = (session.client, status, search.trimmingCharacters(in: .whitespaces), pageSize)
        do {
            let results = try await withThrowingTaskGroup(of: (Int, Section?).self) { group in
                for (index, company) in companies.enumerated() {
                    group.addTask {
                        do {
                            let page = try await client.wsOrganisationPage(companyId: company.id, status: status, search: query, limit: size)
                            return (index, Section(company: company, items: page.items, nextCursor: page.nextCursor))
                        } catch let error as GSAMError where error.isFeatureOff {
                            return (index, nil)
                        }
                    }
                }
                var results: [(Int, Section?)] = []
                for try await result in group { results.append(result) }
                return results.sorted { $0.0 < $1.0 }.map(\.1)
            }
            guard asked == generation else { return }
            isOff = !results.isEmpty && results.allSatisfy { $0 == nil }
            let found = results.compactMap { $0 }.filter { !$0.items.isEmpty }
            if !opened, found.isEmpty, !isOff, status == "client", query.isEmpty {
                opened = true
                self.status = ""
                return await load()
            }
            opened = true
            moreProblem = nil
            state = .loaded(found)
            await loadCounts(search: query, asked: asked)
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            guard asked == generation else { return }
            state = .failed(message: error.localizedDescription)
        }
    }

    /// The next page of the first company that has one.
    func loadMore() async {
        guard !loadingMore, let index = sections.firstIndex(where: { $0.nextCursor != nil }) else { return }
        loadingMore = true
        defer { loadingMore = false }
        let (asked, section) = (generation, sections[index])
        do {
            let page = try await session.client.wsOrganisationPage(
                companyId: section.company.id, status: status, search: search.trimmingCharacters(in: .whitespaces), limit: pageSize, cursor: section.nextCursor
            )
            guard asked == generation, case var .loaded(all) = state else { return }
            let known = Set(all[index].items.map(\.id))
            all[index].items += page.items.filter { !known.contains($0.id) }
            all[index].nextCursor = page.nextCursor
            moreProblem = nil
            state = .loaded(all)
        } catch is CancellationError {
            return
        } catch {
            guard asked == generation else { return }
            moreProblem = error.localizedDescription
        }
    }

    /// After the rows, and never in their way: no counts just leaves the chips plain.
    private func loadCounts(search: String, asked: Int) async {
        var total: [String: Int] = [:]
        for company in companies {
            guard let counts = try? await session.client.wsOrganisationCounts(companyId: company.id, search: search) else {
                if asked == generation { counts = nil }
                return
            }
            for (key, value) in counts { total[key == "all" ? "" : key, default: 0] += value }
        }
        if asked == generation { counts = total }
    }
}

extension GSAMClient {
    struct OrganisationPage: Decodable, Sendable {
        let items: [WSOrganisation]
        var nextCursor: String? = nil
    }

    /// One page by name. A server from before paging refuses `limit` (400);
    /// it is asked again without, and its whole filtered answer is the page.
    func wsOrganisationPage(companyId: String, status: String, search: String, limit: Int, cursor: String? = nil) async throws -> OrganisationPage {
        let path = "/api/companies/\(companyId)/organisations"
        let filters = ["status": status, "q": search].filter { !$0.value.isEmpty }
        var paged = filters
        paged["limit"] = String(limit)
        paged["cursor"] = cursor
        do {
            return try await send("GET", path, query: paged)
        } catch let GSAMError.server(code, _) where code == 400 && cursor == nil {
            let all: [WSOrganisation] = try await send("GET", path, query: filters)
            return OrganisationPage(items: all.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending })
        }
    }

    func wsOrganisationCounts(companyId: String, search: String) async throws -> [String: Int] {
        try await send("GET", "/api/companies/\(companyId)/organisations/counts", query: search.isEmpty ? [:] : ["q": search])
    }

    /// Only the clients with a deal in this pipeline, for its cards.
    func wsOrganisations(companyId: String, pipelineId: String) async throws -> [WSOrganisation] {
        try await send("GET", "/api/companies/\(companyId)/organisations", query: ["pipelineId": pipelineId])
    }
}
