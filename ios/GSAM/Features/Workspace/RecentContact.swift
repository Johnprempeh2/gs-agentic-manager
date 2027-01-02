import SwiftUI

/// The calls, meetings, emails and notes with every client, newest first.
/// Shapes as `CompanyRecentClientActivityResponse` in packages/shared/src/types/search.ts.
struct RecentContact: Decodable, Equatable, Sendable {
    struct Entry: Decodable, Equatable, Identifiable, Sendable {
        let id: String
        /// "Call", "Meeting", "Note", "Email".
        let kindLabel: String
        let title: String
        /// The deal or the client it belongs to; nil once that is archived.
        var clientName: String?
        var ownerName: String?
        let occurredAt: Date
        let href: String

        /// "Call · Lumen Events · Ben".
        var facts: String {
            [title == kindLabel ? nil : kindLabel, clientName, ownerName].compactMap { $0.flatMap(CreateCheck.optional) }.joined(separator: " \u{00B7} ")
        }
    }

    let days: Int
    let activity: [Entry]
    /// How many there are, which can be more than the server lists.
    let total: Int
    /// Deals and clients: one client with two deals counts as two.
    let clientCount: Int

    static func spread(_ clients: Int) -> String {
        switch clients {
        case 0: "calls, meetings, emails and notes"
        case 1: "all about one client or deal"
        default: "across \(clients) clients and deals"
        }
    }

    static func request(days: Int) -> String {
        "Look through our calls, meetings, emails and notes with clients from the last \(days) days. Tell me who is waiting for something from us, what the next step is, and draft the follow-ups. Show me each message before anything is sent."
    }
}

extension GSAMClient {
    func recentContact(companyId: String, days: Int) async throws -> RecentContact {
        try await send("GET", "/api/companies/\(companyId)/search/recent-client-activity", query: ["days": "\(days)", "limit": "50"])
    }
}

@MainActor @Observable
final class RecentContactModel: FreshLoading {
    struct Row: Equatable, Identifiable {
        let company: Company
        let entry: RecentContact.Entry
        var id: String { entry.id }
    }

    struct Answer: Equatable {
        var rows: [Row] = []
        var total = 0
        var clients = 0
        var days = 7

        /// "Call", "Email", …: the most frequent first.
        var kinds: [String] {
            Dictionary(grouping: rows, by: \.entry.kindLabel).sorted { ($1.value.count, $0.key) < ($0.value.count, $1.key) }.map(\.key)
        }

        /// Newest day first, each with its own newest first; "" is every kind.
        func byDay(kind: String = "", calendar: Calendar = .current) -> [(day: Date, rows: [Row])] {
            Dictionary(grouping: rows.filter { kind.isEmpty || $0.entry.kindLabel == kind }) { calendar.startOfDay(for: $0.entry.occurredAt) }
                .sorted { $0.key > $1.key }.map { (day: $0.key, rows: $0.value) }
        }
    }

    static let periods = [7, 30, 90]
    @ObservationIgnored var freshness: Freshness
    private(set) var state: LoadState<Answer?> = .loading
    private(set) var days = 7
    var freshnessKey: String { "\(days)" }
    var opensFromSaved: Bool { true }
    @ObservationIgnored let session: Session
    @ObservationIgnored let onSessionEnded: @MainActor () -> Void

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        freshness = Freshness(now: session.client.now)
    }

    /// The line on the Clients page; nil until there is something to say, and where no company has it.
    var summary: String? {
        switch state {
        case .loading, .loaded(nil): nil
        case let .loaded(answer?): "\(answer.total == 0 ? "Nothing" : "\(answer.total)") in the last \(answer.days) days"
        case .failed: "Could not load your recent contact"
        }
    }

    func show(_ days: Int) async {
        self.days = days
        await load()
    }

    func load() async {
        if case .failed = state { state = .loading }
        let days = days
        do {
            let answers = try await session.eachCompany { try await $0.recentContact(companyId: $1.id, days: days) }
            // Another period was picked meanwhile: its own answer is on the way.
            guard days == self.days else { return }
            state = .loaded(answers.isEmpty ? nil : Answer(
                rows: answers.flatMap { company, found in found.activity.map { Row(company: company, entry: $0) } }.sorted { $0.entry.occurredAt > $1.entry.occurredAt },
                total: answers.reduce(0) { $0 + $1.answer.total }, clients: answers.reduce(0) { $0 + $1.answer.clientCount }, days: days))
            freshness.mark(freshnessKey)
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            guard days == self.days else { return }
            state = .failed(message: error.localizedDescription)
        }
    }
}

struct ContactRoute: Hashable {}

/// "Recent contact": who spoke to whom, day by day, with each client's or deal's page a tap away.
struct RecentContactView: View {
    static let title = "Recent contact"
    let model: RecentContactModel
    @State private var openLink: AppLink?
    /// The one kind shown; "" for all.
    @State private var kind = ""
    /// Writing one down: whose client, then which. The form opens once the list of clients has closed.
    @State private var choosing: Company?
    @State private var chosen: WSLink<WSOrganisation>?
    /// Who it is about, kept for the task that may come of it.
    @State private var client: WSLink<WSOrganisation>?
    @State private var people: [WSContact] = []
    @State private var log: ContactLog?
    @State private var taskFrom: WSContactEntry?

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: GS.Space.l) {
                if case let .loaded(answer?) = model.state {
                    Picker("In the last", selection: Binding { model.days } set: { days in Task { await model.show(days) } }) {
                        ForEach(RecentContactModel.periods, id: \.self) { Text("\($0) days").tag($0) }
                    }
                    .pickerStyle(.segmented)
                    if answer.rows.isEmpty {
                        GSEmptyState(title: "Nothing in the last \(answer.days) days", symbol: "bubble.left.and.bubble.right",
                                     message: "Calls, meetings, emails and notes show here as soon as somebody writes one down on a client\u{2019}s page, or your CRM brings it in.") { writeButton { Text(Self.write) }.buttonStyle(GSPrimaryButtonStyle()) }
                    } else {
                        summary(answer)
                        let kinds = answer.kinds
                        if kinds.count > 1 {
                            WSChips(chips: [.init(id: "", label: "All")] + kinds.map { .init(id: $0, label: $0) }, selection: $kind)
                                .padding(.horizontal, -GS.Space.margin)
                        }
                        // A kind that the new period has none of shows everything.
                        ForEach(answer.byDay(kind: kinds.contains(kind) ? kind : ""), id: \.day) { day, rows in
                            WSCard(title: ChatTime.dayLabel(for: day, now: model.session.client.now())) {
                                ForEach(rows) { row in
                                    if row.id != rows.first?.id { Divider().overlay(GS.border) }
                                    contact(row)
                                }
                            }
                        }
                        if answer.total > answer.rows.count {
                            Text("The newest \(answer.rows.count) of \(answer.total). A client\u{2019}s own page has all of theirs.")
                                .font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                        }
                    }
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
                GSEmptyState(title: "Could not load your recent contact", symbol: "exclamationmark.triangle", message: message) {
                    Button("Try again") { Task { await model.load() } }.buttonStyle(GSPrimaryButtonStyle())
                }
            case .loaded(nil): NotOfferedHere()
            case .loaded: EmptyView()
            }
        }
        .gsTopGlow(height: 420)
        .navigationTitle(Self.title)
        .gsColumnTitle()
        .toolbar {
            if case .loaded(_?) = model.state {
                ToolbarItem(placement: .topBarTrailing) {
                    writeButton { Image(systemName: "plus") }.accessibilityLabel(Self.write)
                }
            }
        }
        .sheet(item: $choosing, onDismiss: write) { company in
            ClientPickerSheet(session: model.session, company: company) { chosen = WSLink(company: company, item: $0) }
        }
        .logsContact($log, place: place, people: people, taskFrom: $taskFrom)
        .makesTask(from: $taskFrom, place: place, openLink: $openLink)
        .appLink($openLink, session: model.session, onSessionEnded: model.onSessionEnded, push: true)
        .task { await model.loadIfStale() }
        // Back from a client: a call written down there belongs on this list.
        .onChange(of: openLink) { _, link in if link != nil { model.expire() } }
    }

    private static let write = "Write down a call or note"

    private var place: WSContactPlace? {
        client.map { client in
            .init(client: client, session: model.session, onSessionEnded: model.onSessionEnded) {
                // Or a filter for emails would hide the call just written down.
                kind = ""
                await model.load()
            }
        }
    }

    /// The form for the client just chosen. The list names their main contacts; the rest follow.
    private func write() {
        guard let picked = chosen else { return }
        (client, chosen, people, log) = (picked, nil, picked.item.keyContacts ?? [], ContactLog())
        Task {
            guard let all = try? await model.session.client.wsOrganisation(companyId: picked.company.id, id: picked.item.id).contacts,
                  client?.item.id == picked.item.id else { return }
            people = all
        }
    }

    @ViewBuilder
    private func writeButton(@ViewBuilder label: () -> some View) -> some View {
        let companies = model.session.companies
        if companies.count == 1 {
            Button { choosing = companies[0] } label: { label() }
        } else {
            Menu { ForEach(companies) { company in Button(company.name) { choosing = company } } } label: { label() }
        }
    }

    private func summary(_ answer: RecentContactModel.Answer) -> some View {
        WSCard(title: "Contact in the last \(answer.days) days") {
            VStack(alignment: .leading, spacing: 2) {
                Text("\(answer.total)").font(GS.font(.title, .bold)).foregroundStyle(GS.foreground)
                Text(RecentContact.spread(answer.clients)).font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
            }
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityElement(children: .combine)
            // An agent knows its own company only: with several there is no one chat to ask.
            if let company = answer.rows.first?.company, answer.rows.allSatisfy({ $0.company == company }) {
                AskAboutButton(.init(companyId: company.id, draft: RecentContact.request(days: answer.days)), title: { "Ask \($0) who to follow up with" })
                    .font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.primary).buttonStyle(.gsTap)
            }
        }
    }

    private func contact(_ row: RecentContactModel.Row) -> some View {
        Button { openLink = AppLink(href: row.entry.href) } label: {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Image(systemName: WSContactEntry.symbol(row.entry.kindLabel.lowercased())).font(.subheadline).foregroundStyle(GS.mutedForeground)
                    .frame(minWidth: 24).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    Text(row.entry.title).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                    let facts = [model.session.companies.count > 1 ? row.company.name : "", row.entry.facts].filter { !$0.isEmpty }.joined(separator: " \u{00B7} ")
                    if !facts.isEmpty { Text(facts).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground) }
                }
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                if row.entry.clientName != nil {
                    Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(GS.mutedForeground).accessibilityHidden(true)
                }
            }
            .frame(minHeight: GS.Size.control)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        // Its client was archived: there is no page to open.
        .disabled(row.entry.clientName == nil)
        .accessibilityElement(children: .combine)
    }
}
