import SwiftUI

/// An open deal as the server's two watch lists name it: closing deals carry the
/// date and value, quiet ones the last contact. Shapes as `CompanyClosingDeal` and
/// `CompanyQuietClient` in packages/shared/src/types/search.ts.
struct WatchedDeal: Decodable, Equatable, Sendable {
    let caseId: String
    let title: String
    let stageName: String?
    let organisationName: String?
    let href: String
    var expectedCloseDate: String?
    var overdue: Bool?
    var value: Double?
    var currency: String?
    /// What the last contact was, "Call: Pricing"; nil when there never was one.
    var lastTouchLabel: String?
    var quietDays: Int?
}

struct ClosingDeals: Decodable, Equatable, Sendable {
    let deals: [WatchedDeal]
    let total: Int
    let overdueCount: Int
}

struct QuietDeals: Decodable, Equatable, Sendable {
    let clients: [WatchedDeal]
    let total: Int
}

extension GSAMClient {
    /// Open deals due to close within `days`, and those past their date, soonest first.
    func closingDeals(companyId: String, days: Int = DealWatch.days) async throws -> ClosingDeals {
        try await send("GET", "/api/companies/\(companyId)/search/closing-deals", query: ["days": "\(days)", "limit": "50"])
    }

    /// Open deals with no note, call, meeting or email for `days`, quietest first.
    func quietDeals(companyId: String, days: Int = DealWatch.days) async throws -> QuietDeals {
        try await send("GET", "/api/companies/\(companyId)/search/quiet-clients", query: ["days": "\(days)", "limit": "50"])
    }
}

/// The open deals that need somebody: past their closing date, due soon, or
/// with no contact for a month. Each deal is listed once.
struct DealWatch: Equatable {
    static let days = 30

    struct Row: Equatable, Identifiable {
        let company: Company
        let deal: WatchedDeal
        var id: String { deal.caseId }
    }

    struct Group: Equatable {
        var rows: [Row] = []
        /// How many there are, which can be more than the server lists.
        var total = 0
        var more: Int { max(0, total - rows.count) }
    }

    var late = Group(), soon = Group(), quiet = Group()

    init(_ answers: [(company: Company, closing: ClosingDeals, quiet: QuietDeals)]) {
        for (company, closing, silent) in answers {
            let quietDays = Dictionary(silent.clients.map { ($0.caseId, $0.quietDays) }) { first, _ in first }
            let dated = closing.deals.map { deal in
                var deal = deal
                deal.quietDays = quietDays[deal.caseId] ?? nil
                return Row(company: company, deal: deal)
            }
            let named = Set(closing.deals.map(\.caseId))
            late.rows += dated.filter { $0.deal.overdue == true }
            soon.rows += dated.filter { $0.deal.overdue != true }
            quiet.rows += silent.clients.filter { !named.contains($0.caseId) }.map { Row(company: company, deal: $0) }
            late.total += closing.overdueCount
            soon.total += closing.total - closing.overdueCount
            quiet.total += silent.total - silent.clients.count { named.contains($0.caseId) }
        }
        // Several companies: one list in one order.
        late.rows.sort { ($0.deal.expectedCloseDate ?? "") < ($1.deal.expectedCloseDate ?? "") }
        soon.rows.sort { ($0.deal.expectedCloseDate ?? "") < ($1.deal.expectedCloseDate ?? "") }
        quiet.rows.sort { ($0.deal.quietDays ?? 0) > ($1.deal.quietDays ?? 0) }
    }

    /// "2 past their date · 1 due soon · 3 gone quiet"; nil when there is nothing to do.
    var summary: String? {
        let parts = [late.total > 0 ? "\(late.total) past \(late.total == 1 ? "its" : "their") date" : nil,
                     soon.total > 0 ? "\(soon.total) due soon" : nil,
                     quiet.total > 0 ? "\(quiet.total) gone quiet" : nil].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " \u{00B7} ")
    }
}

extension DealWatch.Row {
    /// "Brook & Co · Meeting · £12,000".
    var facts: String {
        [deal.organisationName, deal.stageName, deal.value.map { WSCaseRow.money($0, deal.currency) }]
            .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " \u{00B7} ")
    }

    /// Why it is on the list: "Was due 18 Dec, 12 days ago", "Due 8 Jan, in 9 days", "No contact for 45 days".
    func reason(now: Date = Date(), calendar: Calendar = .current) -> String {
        guard let text = deal.expectedCloseDate, let day = WSDay.date(text) else { return silence ?? "" }
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: day)).day ?? 0
        let away = RelativeDateTimeFormatter()
        away.dateTimeStyle = .named
        let due = "\(deal.overdue == true ? "Was due" : "Due") \(WSDay.label(text) ?? text), \(away.localizedString(from: DateComponents(day: days)))"
        return [due, silence].compactMap { $0 }.joined(separator: ". ")
    }

    private var silence: String? { deal.quietDays.map { "No contact for \($0) \($0 == 1 ? "day" : "days")" } }

    /// The lead's chat with the job written out. Nothing is sent, and the words ask to see any message first.
    var followUp: AskAbout.Item {
        let who = deal.organisationName.map { " with \"\($0)\"" } ?? ""
        let job = if deal.expectedCloseDate == nil {
            "Draft a short follow-up for the deal \"\(deal.title)\"\(who). \(silence.map { "\($0)." } ?? "")\(deal.lastTouchLabel.map { " The last was \"\($0)\"." } ?? "")"
        } else if deal.overdue == true {
            "The deal \"\(deal.title)\"\(who) is past its closing date and still open. Tell me what is holding it up, suggest a new date, and draft a short message to them."
        } else {
            "The deal \"\(deal.title)\"\(who) is due to close soon. Tell me what is left to do to win it, and draft a short message to them if one would help."
        }
        return AskAbout.Item(companyId: company.id, draft: job + " Show me the message before anything is sent.")
    }
}

@MainActor @Observable
final class DealWatchModel: FreshLoading {
    @ObservationIgnored var freshness: Freshness
    private(set) var state: LoadState<DealWatch> = .loading
    var opensFromSaved: Bool { true }
    @ObservationIgnored let session: Session
    @ObservationIgnored let onSessionEnded: @MainActor () -> Void

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        freshness = Freshness(now: session.client.now)
    }

    /// The line for Today and Pipelines; nil until there is something to say.
    var summary: String? {
        switch state {
        case .loading: nil
        case let .loaded(watch): watch.summary
        case .failed: "Could not check your deals"
        }
    }

    func load() async {
        if case .failed = state { state = .loading }
        let client = session.client
        do {
            let answers = try await withThrowingTaskGroup(of: (Int, ClosingDeals, QuietDeals)?.self) { group in
                for (index, company) in session.companies.enumerated() {
                    group.addTask {
                        do {
                            async let closing = client.closingDeals(companyId: company.id)
                            async let quiet = client.quietDeals(companyId: company.id)
                            return try await (index, closing, quiet)
                        } catch let error as GSAMError where error.isFeatureOff {
                            return nil
                        }
                    }
                }
                var all: [(Int, ClosingDeals, QuietDeals)] = []
                for try await one in group { if let one { all.append(one) } }
                return all.sorted { $0.0 < $1.0 }
            }
            state = .loaded(DealWatch(answers.map { (session.companies[$0.0], $0.1, $0.2) }))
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

/// "Deals to look after": each with why it is here, its page a tap away, and the follow-up one more.
struct DealWatchView: View {
    static let title = "Deals to look after"
    let model: DealWatchModel
    @State private var openLink: AppLink?

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: GS.Space.l) {
                if case let .loaded(watch) = model.state {
                    group("Past their closing date", watch.late)
                    group("Closing in the next \(DealWatch.days) days", watch.soon)
                    group("No contact for \(DealWatch.days) days", watch.quiet)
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
                GSEmptyState(title: "Could not load your deals", symbol: "exclamationmark.triangle", message: message) {
                    Button("Try again") { Task { await model.load() } }.buttonStyle(GSPrimaryButtonStyle())
                }
            case let .loaded(watch):
                if watch.summary == nil {
                    GSEmptyState(title: "Nothing to chase", symbol: "checkmark.circle",
                                 message: "No open deal is past its date, closing soon or without contact for \(DealWatch.days) days.") { EmptyView() }
                }
            }
        }
        .gsTopGlow(height: 420)
        .navigationTitle(Self.title)
        .navigationBarTitleDisplayMode(.large)
        .appLink($openLink, session: model.session, onSessionEnded: model.onSessionEnded, push: true)
        .task { await model.loadIfStale() }
        // Back from a deal: a call written down or a new date takes it off the list.
        .onChange(of: openLink == nil) { _, closed in if closed { Task { await model.load() } } }
    }

    @ViewBuilder
    private func group(_ title: String, _ group: DealWatch.Group) -> some View {
        if !group.rows.isEmpty {
            WSCard(title: "\(title) (\(group.total))") {
                ForEach(group.rows) { row in
                    if row.id != group.rows.first?.id { Divider().overlay(GS.border) }
                    DealWatchRow(row: row, showsCompany: model.session.companies.count > 1) { openLink = AppLink(href: row.deal.href) }
                }
                if group.more > 0 {
                    Text("And \(group.more) more, on your pipelines\u{2019} boards.")
                        .font(GS.font(.footnote))
                        .foregroundStyle(GS.mutedForeground)
                }
            }
        }
    }
}

private struct DealWatchRow: View {
    let row: DealWatch.Row
    let showsCompany: Bool
    let open: () -> Void
    @Environment(AskAboutPresenter.self) private var askAbout: AskAboutPresenter?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button(action: open) {
                SettingsChevron {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(row.deal.title).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                        let facts = [showsCompany ? row.company.name : "", row.facts].filter { !$0.isEmpty }.joined(separator: " \u{00B7} ")
                        if !facts.isEmpty { Text(facts).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground) }
                        Text(row.reason())
                            .font(GS.font(.footnote, .semibold))
                            .foregroundStyle(row.deal.overdue == true ? GS.status("blocked") : GS.foreground)
                        if row.deal.expectedCloseDate == nil {
                            Text(row.deal.lastTouchLabel.map { "Last contact: \($0.replacing(": ", with: ", ", maxReplacements: 1))" } ?? "Nobody has written down a call, meeting or note yet")
                                .font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground).gsLineLimit(2)
                        }
                    }
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
                }
                .frame(minHeight: GS.Size.control)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityHint("Opens the deal")
            if let askAbout, let (lead, company) = askAbout.lead(companyId: row.company.id), company.id == row.company.id {
                Button { askAbout.ask(row.followUp) } label: {
                    Label("Ask \(lead.name) for a follow-up", systemImage: "sparkles")
                        .labelStyle(CompactLabelStyle())
                        .font(GS.font(.footnote, .semibold))
                        .foregroundStyle(GS.primary)
                        .frame(minHeight: GS.Size.control)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Ask \(lead.name) for a follow-up on \(row.deal.title)")
                .accessibilityHint("Opens the chat with the words written. Nothing is sent.")
            }
        }
    }
}

/// The way in, on Today's card and above the pipelines; there only when there is something to do.
struct DealWatchEntry<Route: Hashable>: View {
    let model: DealWatchModel
    let route: Route

    var body: some View {
        if let summary = model.summary {
            NavigationLink(value: route) {
                TodayRow(symbol: "briefcase", title: DealWatchView.title, detail: summary) {
                    Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(GS.mutedForeground).accessibilityHidden(true)
                }
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
        }
    }
}
