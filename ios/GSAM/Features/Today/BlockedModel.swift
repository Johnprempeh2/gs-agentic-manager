import SwiftUI
import Foundation
import Observation

/// How many tasks are blocked across companies, for Today's pulse.
@MainActor
@Observable
final class BlockedModel: FreshLoading {
    /// When the last load landed, so a screen coming back skips a fresh one.
    @ObservationIgnored var freshness = Freshness()
    var opensFromSaved: Bool { true }
    private(set) var total = 0
    private(set) var oldest: Date?
    /// Every blocked task, longest wait first.
    private(set) var items: [(company: Company, item: BlockedWorkItem)] = []
    /// The work that others wait for, most held up first.
    private(set) var roots: [(company: Company, cause: BlockedWorkRootCause)] = []
    /// A company has more blocked tasks than the server lists.
    private(set) var truncated = false
    private(set) var loaded = false
    /// The last load did not get an answer: "nothing is blocked" would be a guess.
    private(set) var failed = false
    /// Nil when it is not known. A failed refresh keeps the last number.
    var knownTotal: Int? { loaded && !(failed && total == 0) ? total : nil }

    @ObservationIgnored let session: Session
    @ObservationIgnored let onSessionEnded: @MainActor () -> Void

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        freshness = Freshness(now: session.client.now)
    }

    func load() async {
        let client = session.client
        do {
            let pairs = try await withThrowingTaskGroup(of: (Company, BlockedWorkOverview).self) { group in
                for company in session.companies {
                    group.addTask { (company, try await client.blockedWork(companyId: company.id)) }
                }
                var all: [(Company, BlockedWorkOverview)] = []
                for try await pair in group { all.append(pair) }
                return all
            }
            total = pairs.reduce(0) { $0 + $1.1.totalBlocked }
            oldest = pairs.compactMap(\.1.oldestWaitingSince).min()
            items = pairs.flatMap { company, overview in overview.items.map { (company, $0) } }
                .sorted { ($0.item.waitingSince ?? .distantFuture) < ($1.item.waitingSince ?? .distantFuture) }
            roots = pairs.flatMap { company, overview in (overview.rootCauses ?? []).map { (company, $0) } }
                .sorted { $0.cause.heldIssueIds.count > $1.cause.heldIssueIds.count }
            truncated = pairs.contains { $0.1.truncated }
            loaded = true
            failed = false
            freshness.mark()
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch is CancellationError {
            return
        } catch {
            // Today still shows the rest; the Blocked page says so.
            freshness.forget()
            loaded = true
            failed = true
        }
    }

    /// The tasks no card above lists: not a root, and not waiting for one.
    func groups(me: String?) -> [(group: BlockedGroup, items: [(company: Company, item: BlockedWorkItem)])] {
        let shown = Set(roots.flatMap { [$0.cause.id] + $0.cause.heldIssueIds })
        let rest = Dictionary(grouping: items.filter { !shown.contains($0.item.id) }) { BlockedGroup.of($0.item, me: me) }
        return BlockedGroup.allCases.compactMap { group in rest[group].map { (group, $0) } }
    }
}

/// Who can move a blocked task, in the order that you can do something about it.
enum BlockedGroup: CaseIterable {
    case you, ready, nobody, people, agents

    static func of(_ item: BlockedWorkItem, me: String?) -> BlockedGroup {
        item.tidyReason == nil ? of(item.owner, me: me) : .ready
    }

    static func of(_ owner: BlockedWorkOwner, me: String?) -> BlockedGroup {
        switch owner.type {
        case .board: .you
        case .user: owner.userId == me ? .you : .people
        case .agent: .agents
        case .nobody: .nobody
        }
    }

    var title: String {
        switch self {
        case .you: "Waiting for you"
        case .ready: "Can move again"
        case .nobody: "Nobody is named to act"
        case .people: "Waiting for a person"
        case .agents: "Waiting for an agent"
        }
    }

    var symbol: String {
        switch self {
        case .you: "person.crop.circle"
        case .ready: "arrow.forward.circle"
        case .nobody: "questionmark.circle"
        case .people: "person"
        case .agents: "cpu"
        }
    }
}

/// The blocked tasks Today counts: what to move first, then the rest by who can move them.
struct BlockedListView: View {
    let model: BlockedModel
    let session: Session
    @State private var link: AppLink?
    @State private var agents: [String: Agent] = [:]
    @State private var open: Set<String> = []
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var me: String { session.account.userId }
    private var isEmpty: Bool { model.items.isEmpty && model.roots.isEmpty }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: GS.Space.s) {
                if !model.roots.isEmpty {
                    GSSectionHeader("Move these first", symbol: "flag")
                    ForEach(model.roots, id: \.cause.id) { root($0.company, $0.cause).padding(.bottom, GS.Space.s) }
                }
                ForEach(model.groups(me: me), id: \.group) { group, items in
                    GSSectionHeader(group.title, count: items.count, symbol: group.symbol)
                    GSGroupedCard {
                        ForEach(items, id: \.item.id) { row($0.company, $0.item.issue, words: words($0.company, $0.item)) }
                    }
                    .padding(.bottom, GS.Space.s)
                }
                if model.truncated {
                    Text("There are more than this page lists.").font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                }
            }
            .padding(.horizontal, GS.Space.margin)
            .padding(.vertical, GS.Space.s)
            .gsReadableWidth()
        }
        .gsTopGlow(height: 420)
        .navigationTitle("Blocked")
        .navigationBarTitleDisplayMode(.large)
        .refreshable { await model.load() }
        .overlay {
            if !model.loaded {
                ProgressView()
            } else if isEmpty, model.failed {
                GSEmptyState(title: "Could not load", symbol: "wifi.exclamationmark", message: "Your blocked tasks did not arrive.") {
                    Button("Try again") { Task { await model.load() } }.buttonStyle(GSPrimaryButtonStyle())
                }
            } else if isEmpty {
                GSEmptyState(title: "Nothing is blocked", symbol: "checkmark.circle", message: "Every task can move. Nice.")
            }
        }
        .task {
            for company in session.companies {
                for agent in (try? await session.client.agents(companyId: company.id)) ?? [] { agents[agent.id] = agent }
            }
        }
        // Pushed: Today's stack already opens tasks and chats.
        .appLink($link, session: session, onSessionEnded: model.onSessionEnded, push: true)
    }

    /// One task that others wait for: it, its next step, and the others folded under it.
    private func root(_ company: Company, _ cause: BlockedWorkRootCause) -> some View {
        let held = model.items.filter { cause.heldIssueIds.contains($0.item.id) }
        let count = cause.heldIssueIds.count
        let isOpen = open.contains(cause.id)
        return GSGroupedCard {
            row(company, cause.issue, words: who(cause.owner), step: cause.action)
            Button {
                withAnimation(reduceMotion ? nil : .snappy) { if isOpen { open.remove(cause.id) } else { open.insert(cause.id) } }
            } label: {
                HStack {
                    Text("Holds up \(count) \(count == 1 ? "task" : "tasks")").font(GS.font(.subheadline, .semibold))
                    Spacer(minLength: 0)
                    Image(systemName: "chevron.down").font(.footnote.weight(.semibold)).rotationEffect(.degrees(isOpen ? 180 : 0)).accessibilityHidden(true)
                }
                .foregroundStyle(GS.primary)
                .frame(minHeight: GS.Size.control)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(isOpen ? "Open" : "Closed")
            if isOpen { ForEach(held, id: \.item.id) { row($0.company, $0.item.issue, words: since($0.item.waitingSince)) } }
        }
    }

    private func row(_ company: Company, _ issue: IssueRef, words: String, step: String? = nil) -> some View {
        Button {
            link = .task(prefix: company.issuePrefix, id: issue.id)
        } label: {
            SettingsChevron {
                VStack(alignment: .leading, spacing: GS.Space.xs) {
                    Text(issue.title).font(GS.font(.body, .semibold)).foregroundStyle(GS.foreground)
                    if let step { Text(step).font(GS.font(.subheadline)).foregroundStyle(GS.foreground) }
                    Text([issue.identifier, session.companies.count > 1 ? company.name : nil, words.isEmpty ? nil : words].compactMap(\.self).joined(separator: " · "))
                        .font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.vertical, GS.Space.xs)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
    }

    private func words(_ company: Company, _ item: BlockedWorkItem) -> String {
        switch item.tidyReason {
        case "waiting_on_finished_work": "What it waited for is done"
        case "waiting_on_cancelled_work": "What it waited for was cancelled"
        default: [item.owner.agentId.flatMap { agents[$0]?.name }, since(item.waitingSince)].compactMap(\.self).joined(separator: " · ")
        }
    }

    private func since(_ date: Date?) -> String {
        date.map { "blocked \($0.formatted(.relative(presentation: .named)))" } ?? ""
    }

    /// "Waiting for you", or the agent by name.
    private func who(_ owner: BlockedWorkOwner) -> String {
        if let name = owner.agentId.flatMap({ agents[$0]?.name }) { return "Waiting for \(name)" }
        return BlockedGroup.of(owner, me: me).title
    }
}
