import CoreSpotlight
import Foundation

/// GSAM in iPhone search: agents, open tasks, projects and chats. Each item's
/// id is the `gsam://` link that opens it, so a tap routes like a widget's link.
@MainActor
enum Spotlight {
    struct Entry: Equatable, Sendable {
        let link: DeepLink
        let title: String
        let detail: String?
        let keywords: [String]

        var id: String { link.url.absoluteString }
    }

    enum Domain: String { case agents, tasks, projects, chats }

    // MARK: Building

    static func agents(_ rows: [AgentRow]) -> [Entry] {
        rows.map { row in
            let now = row.current.map { "Working on \($0.task.title)" } ?? (row.isPaused ? "Paused" : nil)
            return Entry(
                link: .open(href(row.company, "agents", row.agent.id)),
                title: row.agent.name,
                detail: [row.isLead ? "Lead agent" : row.agent.title, now].compactMap { $0 }.joined(separator: " · "),
                keywords: [row.agent.name, row.agent.title, row.company.name].compactMap { $0 }
            )
        }
    }

    static func tasks(_ rows: [TaskRow]) -> [Entry] {
        rows.map { row in
            Entry(
                link: .open(href(row.company, "issues", row.task.identifier ?? row.task.id)),
                title: row.task.title,
                detail: [row.task.identifier, row.assigneeName, TaskItem.statusLabel(row.task.status)].compactMap { $0 }.joined(separator: " · "),
                keywords: [row.task.identifier, row.agent?.name].compactMap { $0 }
            )
        }
    }

    static func projects(_ projects: [(company: Company, project: WSProject)]) -> [Entry] {
        projects.map { company, project in
            Entry(
                link: .open(href(company, "projects", project.urlKey ?? project.id)),
                title: project.name,
                detail: project.description.map { String($0.prefix(140)) } ?? "Project in \(company.name)",
                keywords: [company.name]
            )
        }
    }

    /// Agent chats open the chat; group and direct chats once they have a task.
    static func chats(_ rows: [Conversation]) -> [Entry] {
        rows.compactMap { row in
            let link: DeepLink? = switch row.kind {
            case .agent: row.agentId.map { .agent($0) }
            case .direct, .group: row.issueId.map { .chat($0) }
            }
            guard let link else { return nil }
            return Entry(
                link: link,
                title: row.kind == .agent ? "Chat with \(row.name)" : row.name,
                detail: row.lastMessagePreview.map { String($0.prefix(140)) },
                keywords: [row.name] + (row.kind == .agent ? ["chat", "message"] : [])
            )
        }
    }

    private static func href(_ company: Company, _ section: String, _ id: String) -> String {
        company.issuePrefix.map { "/\($0)/\(section)/\(id)" } ?? "/\(section)/\(id)"
    }

    nonisolated static func item(_ entry: Entry, domain: Domain) -> CSSearchableItem {
        let attributes = CSSearchableItemAttributeSet(contentType: .content)
        attributes.title = entry.title
        attributes.contentDescription = entry.detail
        attributes.keywords = entry.keywords
        return CSSearchableItem(uniqueIdentifier: entry.id, domainIdentifier: domain.rawValue, attributeSet: attributes)
    }

    // MARK: Indexing

    /// What each domain holds now, so a refresh that changed nothing sends nothing.
    private static var indexed: [Domain: [Entry]] = [:]

    /// Replaces one domain's items, off the main thread.
    static func replace(_ domain: Domain, with entries: [Entry]) {
        guard !SampleCompany.isOpen, CSSearchableIndex.isIndexingAvailable(), indexed[domain] != entries else { return }
        indexed[domain] = entries
        // ponytail: a send still in flight at sign-out can land after clear(); the next sign-out clears it.
        Task.detached(priority: .utility) {
            let index = CSSearchableIndex.default()
            try? await index.deleteSearchableItems(withDomainIdentifiers: [domain.rawValue])
            try? await index.indexSearchableItems(entries.map { item($0, domain: domain) })
        }
    }

    /// Live projects across companies; the other domains index as their screens load.
    static func indexProjects(_ session: Session) async {
        let client = session.client
        // Every company at once, then in the session's order.
        let perCompany = await withTaskGroup(of: (Int, [WSProject]).self) { group in
            for (index, company) in session.companies.enumerated() {
                group.addTask { (index, (try? await client.wsProjects(companyId: company.id)) ?? []) }
            }
            var results: [(Int, [WSProject])] = []
            for await result in group { results.append(result) }
            return results.sorted { $0.0 < $1.0 }
        }
        let all = perCompany.flatMap { index, projects in
            projects.filter { $0.archivedAt == nil }.map { (company: session.companies[index], project: $0) }
        }
        replace(.projects, with: projects(all))
    }

    /// Sign-out: nothing of the account stays in search.
    static func clear() {
        indexed = [:]
        Task.detached(priority: .utility) { try? await CSSearchableIndex.default().deleteAllSearchableItems() }
    }

    // MARK: Opening

    /// The link a tapped search result names, routed like any `gsam://` link.
    nonisolated static func link(from activity: NSUserActivity) -> DeepLink? {
        guard activity.activityType == CSSearchableItemActionType,
              let id = activity.userInfo?[CSSearchableItemActivityIdentifier] as? String,
              let url = URL(string: id), url.scheme == "gsam"
        else { return nil }
        return DeepLink(url: url)
    }
}
