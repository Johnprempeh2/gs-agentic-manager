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
    /// Nobody could say: no company has this.
    let isOff: Bool

    init(_ answers: [(company: Company, closing: ClosingDeals, quiet: QuietDeals)]) {
        isOff = answers.isEmpty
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
        guard let text = deal.expectedCloseDate, WSDay.date(text) != nil else { return silence ?? "" }
        return [WSDay.due(text, late: deal.overdue == true, now: now, calendar: calendar), silence].compactMap { $0 }.joined(separator: ". ")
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
    var lastChange: WatchChange?
    var actionError: String?
    @ObservationIgnored let session: Session
    @ObservationIgnored let onSessionEnded: @MainActor () -> Void

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        freshness = Freshness(now: session.client.now)
    }

    func move(_ deal: WatchedDeal, to day: String) async {
        guard let before = await setClosing(deal.caseId, day) else { return }
        lastChange = WatchChange(id: deal.caseId, said: "Now closing \(WSDay.label(day) ?? day): \(deal.title)", undo: ["day": .string(before)])
    }

    func undo() async {
        guard let change = lastChange, case let .string(day)? = change.undo["day"] else { return }
        lastChange = nil
        if await setClosing(change.id, day) == nil { lastChange = change }
    }

    /// Saves over the deal as it is now, so nobody else's change is lost, then reads the list again. Answers the day it had.
    private func setClosing(_ id: String, _ day: String) async -> String? {
        await act {
            let deal = try await session.client.wsDeal(id: id).case
            let old = DealDraft(deal, fields: DealGapDraft.fields)
            var draft = old
            draft.closingDay = day
            let changes = draft.changes(from: old, onto: deal, fields: DealGapDraft.fields, currency: nil)
            if !changes.isEmpty { _ = try await session.client.editDeal(deal, changes) }
            await load()
            return old.closingDay
        }
    }

    /// Whose page a call about this deal goes on, and who is there; the list itself names no ids.
    func client(of row: DealWatch.Row) async -> (client: WSLink<WSOrganisation>, people: [WSContact])? {
        await act {
            guard let id = try await session.client.wsDeal(id: row.id).case.organisationId else {
                actionError = "This deal has no client any more, so there is no page to write on."
                return nil
            }
            let found = try await session.client.wsOrganisation(companyId: row.company.id, id: id)
            return (WSLink(company: row.company, item: found.organisation), found.contacts)
        }
    }

    private func act<Value>(_ work: @MainActor () async throws -> Value?) async -> Value? {
        do {
            return try await work()
        } catch is CancellationError {
            return nil
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            actionError = error.localizedDescription
        }
        return nil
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
        do {
            let answers = try await session.eachCompany { client, company in
                async let closing = client.closingDeals(companyId: company.id)
                async let quiet = client.quietDeals(companyId: company.id)
                return try await (closing, quiet)
            }
            state = .loaded(DealWatch(answers.map { ($0.company, $0.answer.0, $0.answer.1) }))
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
    @Bindable var model: DealWatchModel
    @State private var openLink: AppLink?
    /// Writing down a call about a quiet deal, and the task that may come of it.
    @State private var place: WSContactPlace?
    @State private var people: [WSContact] = []
    @State private var log: ContactLog?
    @State private var taskFrom: WSContactEntry?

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
        .gsRefreshable { await model.load() }
        .overlay {
            switch model.state {
            case .loading: ProgressView()
            case let .failed(message):
                GSEmptyState(title: "Could not load your deals", symbol: "exclamationmark.triangle", message: message) {
                    Button("Try again") { Task { await model.load() } }.buttonStyle(GSPrimaryButtonStyle())
                }
            case let .loaded(watch):
                if watch.isOff {
                    NotOfferedHere()
                } else if watch.summary == nil {
                    GSEmptyState(title: "Nothing to chase", symbol: "checkmark.circle",
                                 message: "No open deal is past its date, closing soon or without contact for \(DealWatch.days) days.") { EmptyView() }
                }
            }
        }
        .gsTopGlow(height: 420)
        .navigationTitle(Self.title)
        .gsColumnTitle()
        .watchUndo($model.lastChange, failure: $model.actionError) { await model.undo() }
        .logsContact($log, place: place, people: people, taskFrom: $taskFrom)
        .makesTask(from: $taskFrom, place: place, openLink: $openLink)
        .appLink($openLink, session: model.session, onSessionEnded: model.onSessionEnded, push: true)
        .task { await model.loadIfStale() }
        // Back from a deal: a call written down or a new date takes it off the list.
        .onChange(of: openLink) { _, link in if link != nil { model.expire() } }
    }

    /// The form, on the page of the deal's client.
    private func write(_ row: DealWatch.Row) async {
        guard let (client, found) = await model.client(of: row) else { return }
        place = .init(client: client, dealId: row.id, session: model.session, onSessionEnded: model.onSessionEnded) { await model.load() }
        (people, log) = (found, ContactLog(kind: .call))
    }

    @ViewBuilder
    private func group(_ title: String, _ group: DealWatch.Group) -> some View {
        if !group.rows.isEmpty {
            WSCard(title: "\(title) (\(group.total))") {
                ForEach(group.rows) { row in
                    if row.id != group.rows.first?.id { Divider().overlay(GS.border) }
                    DealWatchRow(row: row, showsCompany: model.session.companies.count > 1, now: model.session.client.now(),
                                 move: { day in Task { await model.move(row.deal, to: day) } },
                                 write: { await write(row) }) { openLink = AppLink(href: row.deal.href) }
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
    let now: Date
    let move: (_ day: String) -> Void
    let write: () async -> Void
    let open: () -> Void
    @State private var opening = false
    @Environment(AskAboutPresenter.self) private var askAbout: AskAboutPresenter?

    var body: some View {
        WatchRow(title: row.deal.title,
                 facts: [showsCompany ? row.company.name : "", row.facts].filter { !$0.isEmpty }.joined(separator: " \u{00B7} "),
                 reason: row.reason(), isLate: row.deal.overdue == true, note: lastContact, hint: "Opens the deal", open: open) {
            GSAdaptiveStack(spacing: GS.Space.l) {
                if row.deal.expectedCloseDate != nil {
                    NewDateMenu(about: row.deal.title, now: now, due: row.deal.expectedCloseDate, move: move)
                } else if canWrite {
                    WatchAction(label: "Write it down", symbol: "square.and.pencil", spoken: "Write down a call or note about \(row.deal.title)") {
                        opening = true
                        Task { await write(); opening = false }
                    }
                    .disabled(opening)
                    .opacity(opening ? 0.5 : 1)
                }
                if let askAbout, let (lead, company) = askAbout.lead(companyId: row.company.id), company.id == row.company.id {
                    WatchAction(label: row.deal.expectedCloseDate != nil || canWrite ? "Ask \(lead.name)" : "Ask \(lead.name) for a follow-up", symbol: "sparkles",
                                spoken: "Ask \(lead.name) for a follow-up on \(row.deal.title)") { askAbout.ask(row.followUp) }
                        .accessibilityHint("Opens the chat with the words written. Nothing is sent.")
                }
            }
        }
    }

    /// Quiet, and with a client: a call has a page to go on.
    private var canWrite: Bool { row.deal.expectedCloseDate == nil && row.deal.organisationName != nil }

    private var lastContact: String? {
        guard row.deal.expectedCloseDate == nil else { return nil }
        return row.deal.lastTouchLabel.map { "Last contact: \($0.replacing(": ", with: ", ", maxReplacements: 1))" } ?? "Nobody has written down a call, meeting or note yet"
    }
}
