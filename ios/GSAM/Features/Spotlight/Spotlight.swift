import CoreSpotlight
import Foundation
import UIKit

/// GSAM in iPhone search: agents, open tasks, projects, chats, clients and the app's own pages. Each item's
/// id is the `gsam://` link that opens it, so a tap routes like a widget's link.
@MainActor
enum Spotlight {
    struct Entry: Equatable, Sendable {
        let link: DeepLink
        let title: String
        let detail: String?
        let keywords: [String]
        /// A person at a client opens the client's page: this keeps the two apart. The link ignores it.
        var person: String? = nil
        /// The gem or photo beside it.
        var picture: String? = nil

        var id: String { link.url.absoluteString + (person.map { "&person=\($0)" } ?? "") }
    }

    enum Domain: String, CaseIterable { case agents, tasks, projects, chats, clients, pages }

    // MARK: Building

    static func agents(_ rows: [AgentRow]) -> [Entry] {
        rows.map { row in
            let now = row.current.map { "Working on \($0.task.title)" } ?? (row.isPaused ? "Paused" : nil)
            return Entry(
                link: .open(href(row.company, "agents", row.agent.id)),
                title: row.agent.name,
                detail: [row.isLead ? "Lead agent" : row.agent.title, now].compactMap { $0 }.joined(separator: " · "),
                keywords: [row.agent.name, row.agent.title, row.company.name].compactMap { $0 },
                picture: row.agent.avatarPath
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
                detail: project.description.map { String(CatchUp.plainText($0).prefix(140)) } ?? "Project in \(company.name)",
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
                detail: row.lastMessagePreview.map { String(CatchUp.plainText($0).prefix(140)) },
                keywords: [row.name] + (row.kind == .agent ? ["chat", "message"] : []),
                picture: row.avatarPath ?? Faces.shared.path(row.personId)
            )
        }
    }

    /// A client, and each key contact there with their own name on top: the
    /// iPhone finds an item by its title, hardly ever by its other words.
    static func clients(_ clients: [(company: Company, client: WSOrganisation)]) -> [Entry] {
        clients.flatMap { company, client in
            let people = client.keyContacts ?? []
            // Outside the app "Target" alone says nothing.
            let kind = switch client.status {
            case "prospect": "Prospect"
            case "target": "Target client"
            case "former": "Former client"
            default: "Client"
            }
            let link = DeepLink.open(href(company, "clients", client.id))
            return [Entry(
                link: link, title: client.name, detail: [kind, people.first?.name].compactMap { $0 }.joined(separator: " · "),
                keywords: people.map(\.name) + [company.name]
            )] + people.map { person in
                Entry(
                    link: link, title: person.name, detail: [person.role, client.name].compactMap { $0 }.joined(separator: " · "),
                    keywords: [client.name, company.name], person: person.id
                )
            }
        }
    }

    static let pages = AppPage.allCases.map { page in
        Entry(link: .open("gsam://page/\(page.rawValue)"), title: page.title, detail: page.detail, keywords: page.keywords + ["GSAM"])
    }

    private static func href(_ company: Company, _ section: String, _ id: String) -> String {
        company.issuePrefix.map { "/\($0)/\(section)/\(id)" } ?? "/\(section)/\(id)"
    }

    nonisolated static func item(_ entry: Entry, domain: Domain, thumbnail: Data? = nil) -> CSSearchableItem {
        let attributes = CSSearchableItemAttributeSet(contentType: .content)
        attributes.title = entry.title
        attributes.contentDescription = entry.detail
        attributes.keywords = entry.keywords
        attributes.thumbnailData = thumbnail
        return CSSearchableItem(uniqueIdentifier: entry.id, domainIdentifier: domain.rawValue, attributeSet: attributes)
    }

    // MARK: Indexing

    /// What each domain holds now, so a refresh that changed nothing sends nothing.
    private static var indexed: [Domain: [Entry]] = [:]
    /// The last change on its way: they go one after the other, so an older one never lands on a newer one.
    private static var sending: Task<Void, Never>?

    /// The ids in search now, kept between launches to know what to take out.
    private nonisolated static func key(_ domain: Domain) -> String { "gsam.spotlight.\(domain.rawValue)" }

    nonisolated static func gone(was: [String]?, now: [String]) -> [String] {
        let now = Set(now)
        return (was ?? []).filter { !now.contains($0) }
    }

    /// Replaces one domain's items, off the main thread. The new ones go in before
    /// the old ones come out: leaving the app half-way must not empty the search.
    /// `client` loads the photos; a gem is drawn here.
    static func replace(_ domain: Domain, with entries: [Entry], client: GSAMClient? = nil) {
        guard !SampleCompany.isOpen, CSSearchableIndex.isIndexingAvailable(), indexed[domain] != entries else { return }
        indexed[domain] = entries
        let before = sending
        sending = Task.detached(priority: .utility) {
            await before?.value
            // Signed out since, or newer ones wait their turn.
            guard await indexed[domain] == entries else { return }
            let index = CSSearchableIndex.default(), defaults = UserDefaults.standard
            let was = defaults.stringArray(forKey: key(domain)), now = entries.map(\.id), gone = gone(was: was, now: now)
            // An app from before the ids were kept: once, everything.
            if was == nil { try? await index.deleteSearchableItems(withDomainIdentifiers: [domain.rawValue]) }
            defaults.set(gone + now, forKey: key(domain))
            do {
                var items: [CSSearchableItem] = []
                for entry in entries { items.append(item(entry, domain: domain, thumbnail: await thumbnail(entry.picture, client: client))) }
                try await index.indexSearchableItems(items)
                if !gone.isEmpty { try await index.deleteSearchableItems(withIdentifiers: gone) }
                defaults.set(now, forKey: key(domain))
            } catch {
                // Search is an extra: the next launch tries again, with the ids still kept.
            }
        }
    }

    nonisolated static func thumbnail(_ path: String?, client: GSAMClient?) async -> Data? {
        guard let path else { return nil }
        let gem = GemLook(path: path)
        let picture: UIImage? = if let gem { await AvatarCache.shared.draw(gem, pixels: 192) }
            else if let client { await AvatarCache.shared.image(path: path, client: client) }
            else { nil }
        return picture.map { AgentMessageSender.disc($0, photo: AgentMessageSender.isPhoto(path), size: 64) }?.pngData()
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

    /// Every company's clients. One that cannot answer leaves what is there.
    static func indexClients(_ session: Session) async {
        guard let answers = try? await session.eachCompany({ client, company in
            // ponytail: the first 200 by name; go on through `nextCursor` if a company has more.
            try await client.wsOrganisationPage(companyId: company.id, status: "", search: "", limit: 200).items
        }) else { return }
        replace(.clients, with: clients(answers.flatMap { company, clients in clients.map { (company: company, client: $0) } }))
    }

    /// Sign-out: nothing of the account stays in search.
    static func clear() {
        indexed = [:]
        let before = sending
        sending = Task.detached(priority: .utility) {
            await before?.value
            try? await CSSearchableIndex.default().deleteAllSearchableItems()
            for domain in Domain.allCases { UserDefaults.standard.removeObject(forKey: key(domain)) }
        }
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
