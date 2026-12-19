import Foundation
import Observation

/// A project a Desk item belongs to.
typealias DeskProject = DecisionCard.Item.ProjectRef

/// The Desk's project filter: which project each item is in, the chips, and
/// what each chip keeps. Pure, so the tests read it directly.
enum DeskFilter {
    /// The "All" chip; also what an unknown saved choice falls back to.
    static let all = ""
    /// The "No project" chip.
    static let none = "none"

    struct Chip: Equatable, Identifiable, Sendable {
        let id: String
        let label: String
        let count: Int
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
/// the chosen project chip, and the recent deliverables.
@MainActor
@Observable
final class DeskModel {
    private(set) var projects: [String: DeskProject] = [:]
    private(set) var starred: Set<String> = []
    /// The chip the reader picked; read from settings on first load.
    private(set) var selection = DeskFilter.all
    let deliverables: WorkspaceListModel<WSDeliverable>

    @ObservationIgnored let session: Session
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private var restored = false
    @ObservationIgnored private var loadedProjects = false

    /// Builds nothing and reads nothing: SwiftUI calls this on every redraw.
    init(session: Session, defaults: UserDefaults = .standard, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.session = session
        self.defaults = defaults
        deliverables = .deliverables(session: session, onSessionEnded: onSessionEnded)
    }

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
        let found = await withTaskGroup(of: ([WSProject], [String]).self) { group in
            for company in session.companies {
                group.addTask {
                    async let list = try? client.wsProjects(companyId: company.id)
                    async let marks = try? client.projectMemberships(companyId: company.id)
                    return (await list ?? [], await marks?.starredProjectIds ?? [])
                }
            }
            return await group.reduce(into: [(WSProject, Bool)]()) { result, pair in
                let stars = Set(pair.1)
                // An archived project keeps its name for old items but no pinned chip.
                result += pair.0.map { ($0, stars.contains($0.id) && $0.archivedAt == nil) }
            }
        }
        projects = Dictionary(found.map { ($0.0.id, DeskProject(id: $0.0.id, name: $0.0.name, color: $0.0.color)) }, uniquingKeysWith: { a, _ in a })
        starred = Set(found.filter(\.1).map(\.0.id))
    }
}
