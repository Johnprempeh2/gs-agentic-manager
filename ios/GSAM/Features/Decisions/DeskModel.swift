import Foundation
import Observation

/// A project a Desk item belongs to.
typealias DeskProject = DecisionCard.Item.ProjectRef

/// The Desk's project filter: which project each item is in, the chips, and
/// what each chip keeps. Pure, so the tests read it directly.
enum DeskFilter {
    /// The "All" chip; also what an unknown saved choice falls back to.
    static let all = ""
    /// The "No project" chip ("Not in a project" on Deliverables).
    static let none = "none"

    struct Chip: Equatable, Identifiable, Sendable {
        let id: String
        let label: String
        /// Nil when not known yet (a project's deliverables not loaded).
        let count: Int?
        var color: String? = nil
        var pinned = false
    }

    /// A card's project: the one its attention rows name, else its task's
    /// project from the tasks already loaded. No request per card.
    static func project(for card: DecisionCard, taskProjects: [String: String], projects: [String: DeskProject]) -> DeskProject? {
        if let ref = card.items?.lazy.compactMap(\.project).first {
            // The projects list has the colour when an older row leaves it out.
            return ref.color == nil ? projects[ref.id] ?? ref : ref
        }
        guard let taskId = card.task?.id, let projectId = taskProjects[taskId] else { return nil }
        return projects[projectId]
    }

    /// All, then pinned projects (even with nothing in them), then the other
    /// projects that have items, busiest first, then No project.
    static func chips(_ items: [DeskProject?], starred: Set<String>, projects: [String: DeskProject]) -> [Chip] {
        var counts: [String: Int] = [:]
        var known = projects
        for case let project? in items {
            counts[project.id, default: 0] += 1
            if known[project.id] == nil { known[project.id] = project }
        }
        func chip(_ project: DeskProject, pinned: Bool) -> Chip {
            Chip(id: project.id, label: project.name, count: counts[project.id] ?? 0, color: project.color, pinned: pinned)
        }
        let byName = { (a: DeskProject, b: DeskProject) in a.name.localizedCaseInsensitiveCompare(b.name) == .orderedAscending }
        let pinned = known.values.filter { starred.contains($0.id) }.sorted(by: byName).map { chip($0, pinned: true) }
        let others = counts.keys.filter { !starred.contains($0) }.compactMap { known[$0] }
            .sorted { counts[$0.id]! != counts[$1.id]! ? counts[$0.id]! > counts[$1.id]! : byName($0, $1) }
            .map { chip($0, pinned: false) }
        let loose = items.filter { $0 == nil }.count
        return [Chip(id: all, label: "All", count: items.count)] + pinned + others
            + (loose > 0 ? [Chip(id: none, label: "No project", count: loose)] : [])
    }

    /// Deliverables' chips: All, then every project the server says has a
    /// deliverable (its facets, not just the loaded page), pinned first, then
    /// by name, then Not in a project when some are unlinked. A count shows
    /// once that chip's total is known.
    static func deliverableChips(facets: [DeskProject], starred: Set<String>, projects: [String: DeskProject],
                                 totals: [String: Int], unlinked: Int) -> [Chip] {
        let byName = facets.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        func chip(_ facet: DeskProject) -> Chip {
            let known = projects[facet.id]
            return Chip(id: facet.id, label: known?.name ?? facet.name, count: totals[facet.id], color: known?.color, pinned: starred.contains(facet.id))
        }
        let ordered = byName.filter { starred.contains($0.id) } + byName.filter { !starred.contains($0.id) }
        return [Chip(id: all, label: "All", count: totals[all])] + ordered.map(chip)
            + (unlinked > 0 ? [Chip(id: none, label: "Not in a project", count: unlinked)] : [])
    }

    /// Deliverables' chips help with two projects, or with any to link.
    static func showsDeliverableChips(facets: [DeskProject], unlinked: Int) -> Bool {
        facets.count >= 2 || (unlinked > 0 && !facets.isEmpty)
    }

    /// Chips only help with two or more projects that have something in them.
    static func showsChips(_ items: [DeskProject?]) -> Bool {
        Set(items.compactMap { $0?.id }).count >= 2
    }

    /// The saved choice, if the chips still offer it; else All.
    static func effective(_ selection: String, chips: [Chip]) -> String {
        chips.contains { $0.id == selection } ? selection : all
    }

    static func keeps(_ project: DeskProject?, selection: String) -> Bool {
        switch selection {
        case all: true
        case none: project == nil
        default: project?.id == selection
        }
    }

    /// Items in starred projects first, each group in the order it came.
    static func pinnedFirst<T>(_ items: [T], starred: Set<String>, project: (T) -> String?) -> [T] {
        guard !starred.isEmpty else { return items }
        let marks = items.map { project($0).map(starred.contains) ?? false }
        return zip(items, marks).filter { $0.1 }.map(\.0) + zip(items, marks).filter { !$0.1 }.map(\.0)
    }

    /// Every company's deliverables in one list, newest first.
    static func newestFirst(_ links: [WSLink<WSDeliverable>]) -> [WSLink<WSDeliverable>] {
        links.sorted { ($0.item.updatedAt ?? .distantPast) > ($1.item.updatedAt ?? .distantPast) }
    }
}

extension WSDeliverable {
    /// The deliverable's project, in Desk's terms (the list has no colour).
    func deskProject(_ projects: [String: DeskProject]) -> DeskProject? {
        guard let ref = project else { return nil }
        return projects[ref.id] ?? DeskProject(id: ref.id, name: ref.name ?? "Project")
    }
}

/// What Desk adds around the decisions: the projects (names, colours, pins),
/// the chosen project chip, and every deliverable, a page at a time, with
/// the ones in no project and a way to add them to one.
@MainActor
@Observable
final class DeskModel {
    private(set) var projects: [String: DeskProject] = [:]
    /// Each company's live projects, pinned first then by name: Add to project's choices.
    private(set) var companyProjects: [String: [DeskProject]] = [:]
    private(set) var starred: Set<String> = []
    /// The chip the reader picked; read from settings on first load.
    private(set) var selection = DeskFilter.all
    let deliverables: DeliverablesFeed
    /// Deliverables whose task is in no project, newest first.
    private(set) var unlinked: [WSLink<WSDeliverable>] = []
    /// Each chip's deliverable count once loaded ("" is All).
    private(set) var totals: [String: Int] = [:]
    /// The server filters (`projectId=none`) and counts deliverables in no
    /// project. Nil until a load says; false on an older server, which keeps
    /// the paged scan in `loadUnlinked`.
    private(set) var serverCountsUnfiled: Bool?
    /// Deliverables being added to a project now.
    private(set) var linking: Set<String> = []
    /// Why the last Add to project failed.
    var linkError: String?

    @ObservationIgnored let session: Session
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private var restored = false
    @ObservationIgnored private var loadedProjects = false
    @ObservationIgnored private var loadedUnlinked = false

    /// Builds nothing and reads nothing: SwiftUI calls this on every redraw.
    init(session: Session, defaults: UserDefaults = .standard, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.session = session
        self.defaults = defaults
        deliverables = DeliverablesFeed(session: session, onSessionEnded: onSessionEnded)
        self.onSessionEnded = onSessionEnded
    }

    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void

    /// Kept per company (the first one on a multi-company account).
    static func selectionKey(_ companyId: String) -> String { "GSAM.desk.project.\(companyId)" }
    private var selectionKey: String { Self.selectionKey(session.companies.first?.id ?? "none") }

    /// Only a tap writes the choice, never a load or an init.
    func select(_ id: String) {
        guard id != selection else { return }
        selection = id
        defaults.set(id, forKey: selectionKey)
    }

    /// The saved chip, once.
    func restore() {
        guard !restored else { return }
        restored = true
        selection = defaults.string(forKey: selectionKey) ?? DeskFilter.all
    }

    /// Projects and pins for every company, once unless `force` (pull to
    /// refresh). They only label and order the chips, so a failure leaves
    /// them off rather than failing Desk.
    func loadProjects(force: Bool = false) async {
        restore()
        guard force || !loadedProjects else { return }
        loadedProjects = true
        let client = session.client
        let found = await withTaskGroup(of: (String, [WSProject], [String]).self) { group in
            for company in session.companies {
                group.addTask {
                    async let list = try? client.wsProjects(companyId: company.id)
                    async let marks = try? client.projectMemberships(companyId: company.id)
                    return (company.id, await list ?? [], await marks?.starredProjectIds ?? [])
                }
            }
            var result: [(company: String, project: WSProject, pinned: Bool)] = []
            for await (company, list, marks) in group {
                let stars = Set(marks)
                // An archived project keeps its name for old items but no pinned chip.
                result += list.map { (company, $0, stars.contains($0.id) && $0.archivedAt == nil) }
            }
            return result
        }
        func desk(_ project: WSProject) -> DeskProject { DeskProject(id: project.id, name: project.name, color: project.color) }
        projects = Dictionary(found.map { ($0.project.id, desk($0.project)) }, uniquingKeysWith: { a, _ in a })
        let pins = Set(found.filter(\.pinned).map(\.project.id))
        starred = pins
        companyProjects = Dictionary(grouping: found.filter { $0.project.archivedAt == nil }, by: \.company).mapValues { rows in
            rows.map { desk($0.project) }.sorted { a, b in
                let (pa, pb) = (pins.contains(a.id), pins.contains(b.id))
                return pa != pb ? pa : a.name.localizedCaseInsensitiveCompare(b.name) == .orderedAscending
            }
        }
    }

    // MARK: Deliverables

    /// Loads the chosen chip's deliverables from the server: All's, a
    /// project's, or Not in a project's (`projectId=none`). An older server
    /// has no such filter: there Not in a project lists `unlinked` instead.
    func showDeliverables(_ selection: String, force: Bool = false) async {
        if selection == DeskFilter.none, serverCountsUnfiled != true {
            // All's first page says whether the server can filter it.
            if serverCountsUnfiled == nil { await showDeliverables(DeskFilter.all, force: force) }
            guard serverCountsUnfiled == true else { return }
        }
        let projectId = selection == DeskFilter.all ? nil : selection
        let loaded: Bool = if case .loaded = deliverables.state { true } else { false }
        guard force || !loaded || deliverables.projectId != projectId else { return }
        deliverables.projectId = projectId
        await deliverables.load()
        if case .loaded = deliverables.state, deliverables.projectId == projectId {
            serverCountsUnfiled = deliverables.unfiledCount != nil
            totals[selection] = deliverables.total
        }
    }

    /// The chips' counts: from the server's facets when it sends them (every
    /// chip, opened or not), else each chip's total once loaded.
    var chipTotals: [String: Int] {
        guard serverCountsUnfiled == true, let counts = deliverables.facetCounts else { return totals }
        var result = counts
        result[DeskFilter.none] = unlinkedCount
        result[DeskFilter.all] = counts.values.reduce(unlinkedCount, +)
        return result
    }

    /// How many deliverables are in no project.
    var unlinkedCount: Int {
        serverCountsUnfiled == true ? deliverables.unfiledCount ?? 0 : unlinked.count
    }

    /// Every deliverable in no project, once unless `force`, for an older
    /// server without `projectId=none`: this pages through the whole list.
    /// Call it after `showDeliverables`, which finds out what the server can do.
    // ponytail: up to 5 pages of 200 per company (1,000); past that some unlinked ones go unseen. Only until every server has `projectId=none`.
    func loadUnlinked(force: Bool = false) async {
        guard serverCountsUnfiled != true else { return }
        guard force || !loadedUnlinked else { return }
        loadedUnlinked = true
        let client = session.client
        let found = await withTaskGroup(of: [WSLink<WSDeliverable>].self) { group in
            for company in session.companies {
                group.addTask {
                    var result: [WSLink<WSDeliverable>] = []
                    var offset: Int? = 0
                    var pages = 0
                    while let start = offset, pages < 5 {
                        guard let page = try? await client.wsDeliverables(companyId: company.id, limit: 200, offset: start) else { break }
                        result += page.deliverables.filter { $0.project == nil }.map { WSLink(company: company, item: $0) }
                        offset = page.nextOffset
                        pages += 1
                    }
                    return result
                }
            }
            var result: [WSLink<WSDeliverable>] = []
            for await found in group { result += found }
            return result
        }
        unlinked = DeskFilter.newestFirst(found)
        totals[DeskFilter.none] = unlinked.count
    }

    /// Puts the deliverable's task in `project` (the task edit's PATCH). The
    /// task's deliverables leave Not in a project and show the project.
    @discardableResult
    func addToProject(_ link: WSLink<WSDeliverable>, project: DeskProject) async -> Bool {
        guard let issueId = link.item.issue?.id else {
            linkError = "“\(link.item.title)” has no task to put in a project."
            return false
        }
        guard !linking.contains(link.id) else { return false }
        linking.insert(link.id)
        defer { linking.remove(link.id) }
        do {
            try await session.client.updateTask(id: issueId, fields: ["projectId": .string(project.id)])
            unlinked.removeAll { $0.item.issue?.id == issueId }
            totals[DeskFilter.none] = unlinked.count
            totals[project.id] = nil
            deliverables.setProject(project, forTask: issueId)
            // The server's counts and Not in a project's list move with it.
            if serverCountsUnfiled == true { await deliverables.load() }
            return true
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            linkError = "“\(link.item.title)” was not added to \(project.name). \(error.localizedDescription)"
        }
        return false
    }
}
