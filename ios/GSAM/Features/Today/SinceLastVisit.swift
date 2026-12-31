import SwiftUI

/// What the agents did since the person was last here, as the server counts it
/// (`AgentWorkDigest` in packages/shared/src/types/agent-work-digest.ts).
struct WorkDigest: Decodable, Equatable, Sendable {
    struct Item: Decodable, Equatable, Sendable {
        let kind: String
        /// "Finished GRE-12: Faster board".
        let label: String
        let at: Date
        let issueId: String?
        let issueIdentifier: String?
    }

    struct AgentWork: Decodable, Equatable, Identifiable, Sendable {
        let agentId: String
        let agentName: String
        let items: [Item]
        var id: String { agentId }
    }

    let since: Date
    /// `last_visit`, `query` (this phone's own date), or `default_window` (24 hours) for somebody who never looked.
    let sinceSource: String
    let agents: [AgentWork]
}

extension GSAMClient {
    func workDigest(companyId: String) async throws -> WorkDigest {
        let read = UserDefaults.standard.object(forKey: Self.digestReadKey(companyId)) as? Date
        return try await send("GET", "/api/companies/\(companyId)/agent-work-digest", query: read.map { ["since": $0.ISO8601Format()] } ?? [:])
    }

    /// The person has read it: the next digest starts from now, on the website too.
    /// The server takes no writes from a read-only member; for them this phone remembers it.
    func recordDigestVisit(companyId: String) async throws {
        do {
            try await change("POST", "/api/companies/\(companyId)/agent-work-digest/visit")
            UserDefaults.standard.removeObject(forKey: Self.digestReadKey(companyId))
        } catch let error as GSAMError where error.isFeatureOff {
            UserDefaults.standard.set(now(), forKey: Self.digestReadKey(companyId))
        }
    }

    private static func digestReadKey(_ companyId: String) -> String { "gsam.digestRead.\(companyId)" }
}

extension [WorkDigest.AgentWork.Line] {
    /// "5 tasks finished · 1 question for you · 2 started": only what happened, counted as listed.
    var summary: String {
        func count(_ kind: String) -> Int { filter { $0.kind == kind }.count }
        let finished = count("task_finished"), asked = count("decision_raised"), started = count("task_started"), failed = count("run_failed")
        return [finished > 0 ? "\(finished) \(finished == 1 ? "task" : "tasks") finished" : nil,
                asked > 0 ? "\(asked) \(asked == 1 ? "question" : "questions") for you" : nil,
                started > 0 ? "\(started) started" : nil,
                failed > 0 ? "\(failed) \(failed == 1 ? "error" : "errors")" : nil].compactMap { $0 }.joined(separator: " \u{00B7} ")
    }
}

extension WorkDigest.AgentWork {
    /// One thing the agent did, said once: a task both started and finished
    /// is finished, and an error met five times is one line. What waits on the
    /// person comes first, then errors, then the finished and the started.
    struct Line: Equatable, Identifiable {
        let id: String
        let kind: String
        let title: String
        let what: String
        let at: Date
        let taskId: String?
    }

    private static let openings = [
        ("Finished ", "Finished"), ("Started ", "Started"), ("Asked you to decide: ", "Asked for a decision"),
        ("Asked for approval: ", "Asked for approval"), ("Asked you a question on ", "Asked a question"),
        ("Run failed on ", "Stopped with an error"), ("Run timed out on ", "Ran out of time"),
    ]

    private static let order = ["decision_raised", "run_failed", "task_finished", "task_started"]

    var lines: [Line] {
        let finished = Set(items.filter { $0.kind == "task_finished" }.compactMap(\.issueId))
        var lines: [Line] = [], times: [String: Int] = [:]
        for item in items where item.kind != "task_started" || !finished.contains(item.issueId ?? "") {
            let id = "\(item.kind) \(item.label)"
            times[id, default: 0] += 1
            guard times[id] == 1 else { continue }
            let opening = Self.openings.first { item.label.hasPrefix($0.0) }
            var title = opening.map { String(item.label.dropFirst($0.0.count)) } ?? item.label
            if let name = item.issueIdentifier, title.hasPrefix("\(name): ") { title = String(title.dropFirst(name.count + 2)) }
            lines.append(Line(id: id, kind: item.kind, title: title, what: opening?.1 ?? "", at: item.at, taskId: item.issueIdentifier ?? item.issueId))
        }
        func rank(_ line: Line) -> Int { Self.order.firstIndex(of: line.kind) ?? Self.order.count }
        return lines.sorted { (rank($0), $1.at) < (rank($1), $0.at) }.map { line in
            guard let count = times[line.id], count > 1 else { return line }
            return Line(id: line.id, kind: line.kind, title: line.title, what: [line.what, "\(count) times"].filter { !$0.isEmpty }.joined(separator: ", "), at: line.at, taskId: line.taskId)
        }
    }
}

struct AwaySection: Equatable, Identifiable {
    let company: Company
    let digest: WorkDigest
    var id: String { company.id }
    var lines: [WorkDigest.AgentWork.Line] { digest.agents.flatMap(\.lines) }
    /// Those with a question for the person first, then the busiest, as the server sends them.
    var agents: [WorkDigest.AgentWork] {
        let asking = digest.agents.filter { $0.lines.first?.kind == "decision_raised" }
        return asking + digest.agents.filter { !asking.contains($0) }
    }

    /// "Since yesterday at 18:20", or "In the last 24 hours" for a first look.
    func since(now: Date = Date()) -> String {
        guard digest.sinceSource != "default_window" else { return "In the last 24 hours" }
        let format = DateFormatter()
        format.dateStyle = .medium
        format.timeStyle = .short
        format.doesRelativeDateFormatting = true
        let text = format.string(from: digest.since)
        return "Since " + text.prefix(1).lowercased() + text.dropFirst()
    }

    /// Ready to paste into a message to somebody else: who did what, no task numbers, no "for you".
    var update: String {
        let work = agents.map { agent in
            "\(agent.agentName)\n" + agent.lines.map { "- \([$0.what, $0.title].filter { !$0.isEmpty }.joined(separator: ": "))" }.joined(separator: "\n")
        }
        return (["\(company.name). \(since()): \(lines.summary.replacing(" for you", with: ""))."] + work).joined(separator: "\n\n")
    }
}

@MainActor @Observable
final class AwayModel: FreshLoading {
    @ObservationIgnored var freshness: Freshness
    private(set) var state: LoadState<[AwaySection]> = .loading
    @ObservationIgnored let session: Session
    @ObservationIgnored let onSessionEnded: @MainActor () -> Void

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        freshness = Freshness(now: session.client.now)
    }

    /// Today's row: nil while the person has only just looked. Work being started
    /// is no news by itself; the page lists it.
    var summary: String? {
        guard case let .loaded(sections) = state else { return nil }
        let now = session.client.now()
        let news = sections.filter { now.timeIntervalSince($0.digest.since) >= 3_600 }.flatMap(\.lines).filter { $0.kind != "task_started" }
        return news.isEmpty ? nil : news.summary
    }

    func load() async {
        if case .failed = state { state = .loading }
        let client = session.client
        do {
            let found = try await withThrowingTaskGroup(of: (Int, WorkDigest)?.self) { group in
                for (index, company) in session.companies.enumerated() {
                    group.addTask {
                        do { return (index, try await client.workDigest(companyId: company.id)) } catch let error as GSAMError where error.isFeatureOff { return nil }
                    }
                }
                var all: [(Int, WorkDigest)] = []
                for try await one in group { if let one { all.append(one) } }
                return all.sorted { $0.0 < $1.0 }
            }
            state = .loaded(found.map { AwaySection(company: session.companies[$0.0], digest: $0.1) })
            freshness.mark()
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            state = .failed(message: error.localizedDescription)
        }
    }

    /// Marks it read. When that fails the row stays on Today, which is the truth: the server still counts it as unread.
    func read(_ sections: [AwaySection]) async {
        for section in sections { try? await session.client.recordDigestVisit(companyId: section.company.id) }
        await load()
    }
}

/// "Since you were last here": the agents' work, one card each. Opening it marks it read;
/// what it shows stays put until the page is left.
struct SinceLastVisitView: View {
    static let title = "Since you were last here"
    let model: AwayModel
    /// Fixed for this visit: once it is marked read the server's answer starts from now.
    @State private var shown: [AwaySection]?
    @State private var openLink: AppLink?
    @State private var opened: Set<String> = []
    @State private var shares = false
    /// Agents' pictures by id; initials until they are here.
    @State private var pictures: [String: String] = [:]
    private static let first = 5

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: GS.Space.l) {
                ForEach(sections) { section in
                    VStack(alignment: .leading, spacing: GS.Space.xs) {
                        if model.session.companies.count > 1 {
                            Text(section.company.name).font(GS.font(.headline, .bold)).foregroundStyle(GS.foreground).accessibilityAddTraits(.isHeader)
                        }
                        Group {
                            Text(section.since())
                            Text(section.lines.summary)
                        }
                        .font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
                        .fixedSize(horizontal: false, vertical: true)
                    }
                    ForEach(section.agents) { card($0, in: section) }
                }
            }
            .padding(.horizontal, GS.Space.margin)
            .padding(.top, GS.Space.s)
            .padding(.bottom, GS.Space.xl)
        }
        .gsReadableWidth()
        .gsScrollEdgeFade()
        .overlay {
            if shown == nil {
                if case let .failed(message) = model.state {
                    GSEmptyState(title: "Could not load your agents\u{2019} work", symbol: "exclamationmark.triangle", message: message) {
                        Button("Try again") { Task { await look() } }.buttonStyle(GSPrimaryButtonStyle())
                    }
                } else {
                    ProgressView()
                }
            } else if sections.isEmpty {
                GSEmptyState(title: "Nothing new", symbol: "checkmark.circle", message: "When your agents finish work or have a question, it shows here.") { EmptyView() }
            }
        }
        .gsTopGlow(height: 420)
        .navigationTitle(Self.title)
        .navigationBarTitleDisplayMode(.large)
        .toolbar {
            if !sections.isEmpty {
                Button("Share as an update", systemImage: "square.and.arrow.up") { shares = true }
            }
        }
        .sheet(isPresented: $shares) {
            ShareSheet(items: [sections.map(\.update).joined(separator: "\n\n")]) { _ in shares = false }
                .presentationDetents([.medium, .large])
        }
        .appLink($openLink, session: model.session, onSessionEnded: model.onSessionEnded, push: true)
        .task { await look() }
    }

    /// Asks afresh, so only what is on the screen gets marked read.
    private func look() async {
        guard shown == nil else { return }
        await model.load()
        guard case let .loaded(sections) = model.state else { return }
        shown = sections
        for section in sections {
            for agent in (try? await model.session.client.agents(companyId: section.company.id)) ?? [] { pictures[agent.id] = agent.avatarPath }
        }
        await model.read(sections)
    }

    private var sections: [AwaySection] { (shown ?? []).filter { !$0.digest.agents.isEmpty } }

    private func card(_ agent: WorkDigest.AgentWork, in section: AwaySection) -> some View {
        let lines = agent.lines, key = "\(section.id) \(agent.id)"
        let isOpen = opened.contains(key) || lines.count <= Self.first + 1
        return WSCard {
            HStack(spacing: GS.Space.m) {
                Avatar(name: agent.agentName, imagePath: pictures[agent.agentId], size: 40)
                VStack(alignment: .leading, spacing: 2) {
                    Text(agent.agentName).font(GS.font(.headline, .bold)).foregroundStyle(GS.foreground)
                    Text(lines.summary).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                }
                .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
            ForEach(isOpen ? lines : Array(lines.prefix(Self.first))) { line in
                Divider().overlay(GS.border)
                Button { openLink = link(line, agent, section.company) } label: { AwayLine(line: line) }.buttonStyle(.plain)
            }
            if !isOpen {
                Divider().overlay(GS.border)
                Button("Show all \(lines.count)") { opened.insert(key) }
                    .font(GS.font(.footnote, .semibold)).foregroundStyle(GS.primary)
                    .buttonStyle(.gsTap)
                    .accessibilityLabel("Show all \(lines.count) from \(agent.agentName)")
            }
        }
    }

    /// Its task; an approval has none, so the Desk; an error outside a task, the agent.
    private func link(_ line: WorkDigest.AgentWork.Line, _ agent: WorkDigest.AgentWork, _ company: Company) -> AppLink {
        if let task = line.taskId { return .task(prefix: company.issuePrefix, id: task) }
        return line.kind == "decision_raised" ? .tab("decisions") : .agent(prefix: company.issuePrefix, id: agent.agentId)
    }
}

private struct AwayLine: View {
    let line: WorkDigest.AgentWork.Line

    private var look: (symbol: String, colour: Color) {
        switch line.kind {
        case "task_finished": ("checkmark.circle.fill", GS.status("done"))
        case "decision_raised": ("questionmark.bubble.fill", GS.primary)
        case "run_failed": ("exclamationmark.triangle.fill", GS.status("blocked"))
        default: ("play.circle", GS.mutedForeground)
        }
    }

    var body: some View {
        SettingsChevron {
            HStack(alignment: .firstTextBaseline, spacing: GS.Space.m) {
                Image(systemName: look.symbol).font(.subheadline).foregroundStyle(look.colour).frame(minWidth: 20).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(line.title).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground).gsLineLimit(3)
                    Text("\(line.what)\(line.what.isEmpty ? "" : ", ")\(line.at, format: .relative(presentation: .named))")
                        .font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(minHeight: GS.Size.control)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
