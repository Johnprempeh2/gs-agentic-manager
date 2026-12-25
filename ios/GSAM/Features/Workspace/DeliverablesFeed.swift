import Foundation
import Observation

/// The server's deliverables list, a page at a time, newest first, for each
/// company given: all of them (Desk) or one project's (a project page).
/// Finished work counts too: the server lists every deliverable, not only
/// those of open tasks.
@MainActor
@Observable
final class DeliverablesFeed {
    struct Page: Equatable, Sendable {
        let company: Company
        var items: [WSDeliverable]
        var total: Int
        var nextOffset: Int?
    }

    private(set) var state: LoadState<[Page]> = .loading
    /// Deliverables are switched off in every company.
    private(set) var isOff = false
    /// Every project with a deliverable, from the server's facets, by name.
    private(set) var facetProjects: [DeskProject] = []
    /// Each project's deliverable count and the number in no project, from
    /// the facets; nil when a server leaves them out (before `projectId=none`).
    private(set) var facetCounts: [String: Int]?
    private(set) var unfiledCount: Int?
    private(set) var loadingMore = false
    /// Why the last Load more failed; the loaded rows stay.
    var moreProblem: String?
    /// One project's deliverables; nil for all. Set before `load()`.
    var projectId: String?
    /// The server's search (`q`). Set before `load()`.
    var search = ""

    @ObservationIgnored let session: Session
    @ObservationIgnored let companies: [Company]
    @ObservationIgnored let pageSize: Int
    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void
    /// What the loaded rows were asked for, so a stale answer is dropped.
    @ObservationIgnored private var generation = 0

    /// Builds nothing and calls no one: SwiftUI calls this on every redraw.
    init(session: Session, companies: [Company]? = nil, projectId: String? = nil, pageSize: Int = 50,
         onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.session = session
        self.companies = companies ?? session.companies
        self.projectId = projectId
        self.pageSize = pageSize
        self.onSessionEnded = onSessionEnded
    }

    var pages: [Page] {
        guard case let .loaded(pages) = state else { return [] }
        return pages
    }

    /// Every loaded deliverable, newest first.
    var all: [WSLink<WSDeliverable>] {
        DeskFilter.newestFirst(pages.flatMap { page in page.items.map { WSLink(company: page.company, item: $0) } })
    }

    /// How many the server has for this filter, loaded or not.
    var total: Int { pages.reduce(0) { $0 + $1.total } }
    var hasMore: Bool { pages.contains { $0.nextOffset != nil } }
    var remaining: Int { max(0, total - pages.reduce(0) { $0 + $1.items.count }) }

    /// The first page for each company, replacing what was loaded.
    func load() async {
        await SavedAnswers.first(if: state == .loading) { await load() }
        generation += 1
        let mine = generation
        if case .failed = state { state = .loading }
        moreProblem = nil
        let client = session.client
        let (projectId, search, limit) = (projectId, search, pageSize)
        do {
            let results = try await withThrowingTaskGroup(of: (Int, Company, WSDeliverablePage?).self) { group in
                for (index, company) in companies.enumerated() {
                    group.addTask {
                        do {
                            return (index, company, try await client.wsDeliverables(companyId: company.id, projectId: projectId, search: search, limit: limit))
                        } catch let error as GSAMError where error.isFeatureOff {
                            return (index, company, nil)
                        }
                    }
                }
                var results: [(Int, Company, WSDeliverablePage?)] = []
                for try await result in group { results.append(result) }
                return results.sorted { $0.0 < $1.0 }
            }
            guard mine == generation else { return }
            isOff = !results.isEmpty && results.allSatisfy { $0.2 == nil }
            var seen = Set<String>()
            facetProjects = results.flatMap { $0.2?.facets?.projects ?? [] }
                .filter { seen.insert($0.id).inserted }
                .map { DeskProject(id: $0.id, name: $0.name ?? "Project") }
                .sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
            let facets = results.compactMap { $0.2 }.map(\.facets)
            if !facets.isEmpty, facets.allSatisfy({ $0?.unfiledCount != nil }) {
                unfiledCount = facets.reduce(0) { $0 + ($1?.unfiledCount ?? 0) }
                facetCounts = Dictionary(facets.flatMap { $0?.projects ?? [] }.map { ($0.id, $0.count ?? 0) }, uniquingKeysWith: +)
            } else {
                (unfiledCount, facetCounts) = (nil, nil)
            }
            state = .loaded(results.compactMap { _, company, page in
                page.map { Page(company: company, items: $0.deliverables, total: $0.total ?? $0.deliverables.count, nextOffset: $0.nextOffset) }
            })
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            guard mine == generation else { return }
            state = .failed(message: error.localizedDescription)
        }
    }

    /// The next page for each company that has one. A failure keeps the rows
    /// and says so in `moreProblem`.
    func loadMore() async {
        guard !loadingMore, hasMore else { return }
        loadingMore = true
        defer { loadingMore = false }
        moreProblem = nil
        let mine = generation
        let client = session.client
        let (projectId, search, limit) = (projectId, search, pageSize)
        let wanted = pages.compactMap { page in page.nextOffset.map { (page.company, $0) } }
        do {
            let found = try await withThrowingTaskGroup(of: (String, WSDeliverablePage).self) { group in
                for (company, offset) in wanted {
                    group.addTask {
                        (company.id, try await client.wsDeliverables(companyId: company.id, projectId: projectId, search: search, limit: limit, offset: offset))
                    }
                }
                var found: [String: WSDeliverablePage] = [:]
                for try await (id, page) in group { found[id] = page }
                return found
            }
            guard mine == generation else { return }
            state = .loaded(pages.map { page in
                guard let next = found[page.company.id] else { return page }
                var page = page
                let known = Set(page.items.map(\.id))
                page.items += next.deliverables.filter { !known.contains($0.id) }
                page.total = next.total ?? page.total
                page.nextOffset = next.nextOffset
                return page
            })
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            moreProblem = "Could not load more. \(error.localizedDescription)"
        }
    }

    /// A task moved to `project`: its deliverables say so at once.
    func setProject(_ project: DeskProject, forTask issueId: String) {
        state = .loaded(pages.map { page in
            var page = page
            page.items = page.items.map { item in
                guard item.issue?.id == issueId else { return item }
                var item = item
                item.project = WSDeliverable.NamedRef(id: project.id, name: project.name)
                return item
            }
            return page
        })
    }
}
