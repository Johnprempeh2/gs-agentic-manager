import SwiftUI

/// How a KPI reads against its plan, as `KpiStatus` in packages/shared/src/goal-kpi-status.ts.
struct WSKpiStatus: Decodable, Equatable, Sendable {
    /// green, amber or red; nil when there is nothing to judge.
    let status: String?
    var reason: String?
    var gapPercent: Double?
    /// The day of the last number, "YYYY-MM-DD".
    var latestDate: String?
}

/// The goals that need somebody: past their date, behind plan, due soon, or
/// left alone for a month. Each goal is listed once.
struct GoalWatch: Equatable {
    static let soonDays = 14, quietDays = 30
    /// What a company stands for does not change by the month: these are never "quiet".
    private static let standing: Set = ["vision", "value", "csf", "pillar"]

    enum Kind { case late, behind, soon, quiet }

    struct Row: Equatable, Identifiable {
        let company: Company
        let goal: WSGoal
        let kind: Kind
        let reason: String
        var id: String { goal.id }
    }

    var rows: [Row] = []
    /// Nobody could say: no login here may see goals.
    let isOff: Bool

    init(_ answers: [(company: Company, goals: [WSGoal])], now: Date = .now, calendar: Calendar = .current) {
        isOff = answers.isEmpty
        var found: [(row: Row, order: Double)] = []
        for (company, goals) in answers {
            for goal in goals where goal.status == "active" || goal.status == "planned" {
                guard let (kind, reason, order) = Self.why(goal, now: now, calendar: calendar) else { continue }
                found.append((Row(company: company, goal: goal, kind: kind, reason: reason), order))
            }
        }
        rows = found.sorted { $0.order < $1.order }.map(\.row)
    }

    /// Why it is on the list and its place within its group; nil when it is doing fine.
    private static func why(_ goal: WSGoal, now: Date, calendar: Calendar) -> (Kind, String, Double)? {
        let due = goal.targetDate.flatMap { text in WSDay.days(to: text, from: now, calendar: calendar).map { (text: text, days: $0) } }
        if let due, due.days < 0 {
            let there = goal.fraction == 1 ? (goal.target == nil ? ". Its tasks are all done" : ". It reached its number") : ""
            return (.late, WSDay.due(due.text, late: true, now: now, calendar: calendar) + there, Double(due.days))
        }
        let kpi = goal.kpiStatus
        if let kpi, kpi.reason != "no_current_reading", let word = ["red": "Off track", "amber": "At risk"][kpi.status ?? ""] {
            let gap = kpi.gapPercent.flatMap { $0 > 0 ? ", \($0.formatted(.number.precision(.fractionLength(0))))% behind plan" : nil } ?? ""
            return (.behind, word + gap, (kpi.status == "red" ? 0 : 1000) - (kpi.gapPercent ?? 0))
        }
        if let due, due.days <= soonDays {
            return (.soon, WSDay.due(due.text, late: false, now: now, calendar: calendar), Double(due.days))
        }
        guard goal.status == "active", !standing.contains(goal.kind ?? "") else { return nil }
        if kpi?.reason == "no_current_reading", let day = kpi?.latestDate, let label = WSDay.label(day), let days = WSDay.days(to: day, from: now, calendar: calendar) {
            return (.quiet, "No new number since \(label)", Double(days))
        }
        // A new number or an edit counts too: only a goal nobody touched has gone quiet.
        guard let last = [goal.latestCheckIn?.createdAt, goal.latestReading?.createdAt, goal.updatedAt, goal.createdAt].compactMap({ $0 }).max() else { return nil }
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: last), to: calendar.startOfDay(for: now)).day ?? 0
        return days < quietDays ? nil : (.quiet, "Not updated for \(days) days", -Double(days))
    }

    func of(_ kind: Kind) -> [Row] { rows.filter { $0.kind == kind } }

    /// "1 past its date · 2 behind plan · 1 due soon". Today leaves the quiet ones to the Goals page:
    /// a company that never updates its goals would read the same line every day.
    func summary(quiet: Bool = false) -> String? {
        let late = of(.late).count, behind = of(.behind).count, soon = of(.soon).count, silent = quiet ? of(.quiet).count : 0
        let parts = [late > 0 ? "\(late) past \(late == 1 ? "its" : "their") date" : nil,
                     behind > 0 ? "\(behind) behind plan" : nil,
                     soon > 0 ? "\(soon) due soon" : nil,
                     silent > 0 ? "\(silent) not updated" : nil].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " \u{00B7} ")
    }
}

extension GoalWatch.Row {
    /// The lead's chat with the question written out. Nothing is sent.
    var question: AskAbout.Item {
        let job = switch kind {
        case .late: "is past its date and still open. Tell me what is holding it up, and whether to give it a new date, make it smaller or close it."
        case .behind: "is behind plan. Tell me why, and the two or three things that would bring it back."
        case .soon: "is due soon. Tell me what is left to do and what could stop it."
        case .quiet: "has not been updated for a while. Tell me how it is going and whether it still matters."
        }
        return AskAbout.Item(companyId: company.id, draft: "The goal \"\(goal.title)\" \(job)")
    }
}

@MainActor @Observable
final class GoalWatchModel: FreshLoading {
    @ObservationIgnored var freshness: Freshness
    private(set) var state: LoadState<GoalWatch> = .loading
    var opensFromSaved: Bool { true }
    @ObservationIgnored let session: Session
    @ObservationIgnored let onSessionEnded: @MainActor () -> Void

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        freshness = Freshness(now: session.client.now)
    }

    /// The line for Today; nil until there is something to say.
    var summary: String? {
        switch state {
        case .loading: nil
        case let .loaded(watch): watch.summary()
        case .failed: "Could not check your goals"
        }
    }

    func load() async {
        if case .failed = state { state = .loading }
        do {
            let answers = try await session.eachCompany { client, company in try await client.wsGoals(companyId: company.id) }
            state = .loaded(GoalWatch(answers.map { ($0.company, $0.answer) }, now: session.client.now()))
            freshness.mark()
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            state = .failed(message: error.localizedDescription)
        }
    }
}

/// "Goals to look after": each with why it is here, its page a tap away, and a check-in or a question one more.
struct GoalWatchView: View {
    static let title = "Goals to look after"
    let model: GoalWatchModel
    @State private var openLink: AppLink?
    @State private var checkingIn: WSGoal?
    @Environment(AskAboutPresenter.self) private var askAbout: AskAboutPresenter?

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: GS.Space.l) {
                if case let .loaded(watch) = model.state {
                    group("Past their date", watch.of(.late))
                    group("Behind plan", watch.of(.behind))
                    group("Due in the next \(GoalWatch.soonDays) days", watch.of(.soon))
                    group("Not updated for \(GoalWatch.quietDays) days", watch.of(.quiet))
                }
            }
            .padding(.horizontal, GS.Space.margin)
            .padding(.top, GS.Space.s)
            .padding(.bottom, GS.Space.xl)
        }
        .gsReadableWidth()
        .gsScrollEdgeFade()
        .refreshable { await model.load() }
        .overlay {
            switch model.state {
            case .loading: ProgressView()
            case let .failed(message):
                GSEmptyState(title: "Could not load your goals", symbol: "exclamationmark.triangle", message: message) {
                    Button("Try again") { Task { await model.load() } }.buttonStyle(GSPrimaryButtonStyle())
                }
            case let .loaded(watch):
                if watch.isOff {
                    NotOfferedHere()
                } else if watch.rows.isEmpty {
                    GSEmptyState(title: "Your goals are on track", symbol: "checkmark.circle",
                                 message: "No open goal is past its date, behind plan, due soon or left alone for \(GoalWatch.quietDays) days.") { EmptyView() }
                }
            }
        }
        .gsTopGlow(height: 420)
        .navigationTitle(Self.title)
        .gsColumnTitle()
        .appLink($openLink, session: model.session, onSessionEnded: model.onSessionEnded, push: true)
        // However it closes: the number may be in even when the note was not sent.
        .sheet(item: $checkingIn, onDismiss: { Task { await model.load() } }) { goal in
            CheckInSheet(goal: goal, session: model.session) { checkingIn = nil }
        }
        .task { await model.loadIfStale() }
        // Back from a goal: a new date or a check-in takes it off the list.
        .onChange(of: openLink) { _, link in if link != nil { model.expire() } }
    }

    @ViewBuilder
    private func group(_ title: String, _ rows: [GoalWatch.Row]) -> some View {
        if !rows.isEmpty {
            WSCard(title: "\(title) (\(rows.count))") {
                ForEach(rows) { row in
                    if row.id != rows.first?.id { Divider().overlay(GS.border) }
                    WatchRow(title: row.goal.title,
                             facts: [model.session.companies.count > 1 ? row.company.name : nil, row.goal.kpiLine ?? row.goal.taskLine].compactMap { $0 }.joined(separator: " \u{00B7} "),
                             reason: row.reason, isLate: row.kind == .late || row.goal.kpiStatus?.status == "red", hint: "Opens the goal") {
                        openLink = .goal(prefix: row.company.issuePrefix, id: row.goal.id)
                    } action: {
                        action(row)
                    }
                }
            }
        }
    }

    /// What helps most: a word on a quiet goal, the lead's view on one that is in trouble.
    @ViewBuilder
    private func action(_ row: GoalWatch.Row) -> some View {
        if row.kind == .quiet {
            WatchAction(label: "Check in", symbol: "text.bubble", spoken: "Check in on \(row.goal.title)") { checkingIn = row.goal }
        } else if let askAbout, let (lead, company) = askAbout.lead(companyId: row.company.id), company.id == row.company.id {
            WatchAction(label: "Ask \(lead.name) what to do", symbol: "sparkles", spoken: "Ask \(lead.name) what to do about \(row.goal.title)") { askAbout.ask(row.question) }
                .accessibilityHint("Opens the chat with the words written. Nothing is sent.")
        }
    }
}

// MARK: Shared with "Deals to look after"

/// One thing to look after: what it is, why it is here, and one action under it.
struct WatchRow<Action: View>: View {
    let title: String
    let facts: String
    let reason: String
    let isLate: Bool
    var note: String?
    let hint: String
    let open: () -> Void
    @ViewBuilder let action: () -> Action

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button(action: open) {
                SettingsChevron {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(title).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                        if !facts.isEmpty { Text(facts).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground) }
                        Text(reason).font(GS.font(.footnote, .semibold)).foregroundStyle(isLate ? GS.status("blocked") : GS.foreground)
                        if let note { Text(note).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground).gsLineLimit(2) }
                    }
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                }
                .frame(minHeight: GS.Size.control)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityHint(hint)
            action()
        }
    }
}

struct WatchAction: View {
    let label: String
    let symbol: String
    /// Says what it is about, for VoiceOver.
    let spoken: String
    let act: () -> Void

    var body: some View {
        Button(action: act) {
            Label(label, systemImage: symbol)
                .labelStyle(CompactLabelStyle())
                .font(GS.font(.footnote, .semibold))
                .foregroundStyle(GS.primary)
                .frame(minHeight: GS.Size.control)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(spoken)
    }
}

/// The way in, on Today's card and above a list; there only when there is something to say.
struct WatchEntry<Route: Hashable>: View {
    let symbol: String
    let title: String
    let summary: String?
    let route: Route

    var body: some View {
        if let summary {
            NavigationLink(value: route) {
                TodayRow(symbol: symbol, title: title, detail: summary) {
                    Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(GS.mutedForeground).accessibilityHidden(true)
                }
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
        }
    }
}
