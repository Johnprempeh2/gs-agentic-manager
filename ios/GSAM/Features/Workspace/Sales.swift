import SwiftUI

/// The company's deals as the server adds them up. Shapes as `CompanyPipelineSummaryResponse`
/// and `CompanyWonLostResponse` in packages/shared/src/types/search.ts.
struct SalesMoney: Decodable, Equatable, Sendable {
    let currency: String?
    let value: Double
}

struct OpenSales: Decodable, Equatable, Sendable {
    struct Stage: Decodable, Equatable, Sendable {
        let pipelineName: String
        let stageName: String
        let count: Int
        let valueByCurrency: [SalesMoney]
    }

    struct Missing: Decodable, Equatable, Sendable {
        struct Deal: Decodable, Equatable, Sendable {
            let caseId: String
            let title: String
            let missing: [String]
            let href: String
        }

        let closeDate: Int
        let value: Int
        let organisation: Int
        let deals: [Deal]
    }

    let total: Int
    let valueByCurrency: [SalesMoney]
    let stages: [Stage]
    let missing: Missing
}

struct ClosedSales: Decodable, Equatable, Sendable {
    struct Deal: Decodable, Equatable, Sendable {
        let caseId: String
        let title: String
        let organisationName: String?
        let closedOn: String
        let value: Double?
        let currency: String?
        let lostReason: String?
        let href: String
    }

    struct Reason: Decodable, Equatable, Sendable {
        let reason: String
        let count: Int
    }

    struct Group: Decodable, Equatable, Sendable {
        let count: Int
        let valueByCurrency: [SalesMoney]
        let deals: [Deal]
        /// Only on the lost ones.
        let reasons: [Reason]?
    }

    let days: Int
    let won: Group
    let lost: Group
}

extension GSAMClient {
    func openSales(companyId: String) async throws -> OpenSales {
        try await send("GET", "/api/companies/\(companyId)/search/pipeline-summary", query: ["limit": "50"])
    }

    func closedSales(companyId: String, days: Int) async throws -> ClosedSales {
        try await send("GET", "/api/companies/\(companyId)/search/won-lost", query: ["days": "\(days)", "limit": "50"])
    }
}

extension [SalesMoney] {
    /// "£63,700", "£63,700 + €2,000": never added across currencies. Nil when no deal has a value.
    var text: String? {
        let sums = filter { $0.value > 0 }.map { WSCaseRow.money($0.value, $0.currency) }
        return sums.isEmpty ? nil : sums.joined(separator: " + ")
    }
}

struct SalesSection: Equatable, Identifiable {
    let company: Company
    let open: OpenSales
    let closed: ClosedSales
    var id: String { company.id }
    var isEmpty: Bool { open.total + closed.won.count + closed.lost.count == 0 }

    /// Open deals with something missing that the numbers need; the owner is not one of them.
    var gaps: [(deal: OpenSales.Missing.Deal, text: String)] {
        let words = [("value", "value"), ("closeDate", "closing date"), ("organisation", "client")]
        return open.missing.deals.compactMap { deal in
            let missing = words.filter { deal.missing.contains($0.0) }.map(\.1)
            return missing.isEmpty ? nil : (deal, "No " + missing.formatted(.list(type: .or)))
        }
    }
}

@MainActor @Observable
final class SalesModel: FreshLoading {
    static let periods = [30, 90, 365]
    @ObservationIgnored var freshness: Freshness
    private(set) var state: LoadState<[SalesSection]> = .loading
    /// How far back won and lost deals go.
    private(set) var days = 30
    @ObservationIgnored let session: Session
    @ObservationIgnored let onSessionEnded: @MainActor () -> Void

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        freshness = Freshness(now: session.client.now)
    }

    static func name(_ days: Int) -> String { days == 365 ? "year" : "\(days) days" }

    /// "7 open · 2 won in the last 30 days"; nil until there is something to say.
    var summary: String? {
        switch state {
        case .loading: return nil
        case .failed: return "Could not add up your deals"
        case let .loaded(sections):
            guard sections.contains(where: { !$0.isEmpty }) else { return nil }
            let open = sections.reduce(0) { $0 + $1.open.total }, won = sections.reduce(0) { $0 + $1.closed.won.count }
            return "\(open) open \u{00B7} \(won) won in the last \(Self.name(sections[0].closed.days))"
        }
    }

    func show(_ days: Int) async {
        self.days = days
        await load()
    }

    func load() async {
        if case .failed = state { state = .loading }
        let client = session.client, days = days
        do {
            let answers = try await withThrowingTaskGroup(of: (Int, OpenSales, ClosedSales)?.self) { group in
                for (index, company) in session.companies.enumerated() {
                    group.addTask {
                        do {
                            async let open = client.openSales(companyId: company.id)
                            async let closed = client.closedSales(companyId: company.id, days: days)
                            return try await (index, open, closed)
                        } catch let error as GSAMError where error.isFeatureOff {
                            return nil
                        }
                    }
                }
                var all: [(Int, OpenSales, ClosedSales)] = []
                for try await one in group { if let one { all.append(one) } }
                return all.sorted { $0.0 < $1.0 }
            }
            // Another period was picked meanwhile: its own answer is on the way.
            guard days == self.days else { return }
            state = .loaded(answers.map { SalesSection(company: session.companies[$0.0], open: $0.1, closed: $0.2) })
            freshness.mark()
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

/// "Your sales": what is open, what was won and lost and why, and which deals lack the details the numbers need.
struct SalesView: View {
    static let title = "Your sales"
    let model: SalesModel
    @State private var openLink: AppLink?
    @State private var filling: DealGaps?
    @State private var filledIn = 0
    @State private var toast: String?
    /// The lists shown in full; each opens with its first few.
    @State private var opened: Set<String> = []
    private static let first = 5

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: GS.Space.l) {
                if case let .loaded(sections) = model.state {
                    Picker("Won and lost in the last", selection: Binding { model.days } set: { days in Task { await model.show(days) } }) {
                        ForEach(SalesModel.periods, id: \.self) { Text($0 == 365 ? "Year" : SalesModel.name($0)).tag($0) }
                    }
                    .pickerStyle(.segmented)
                    ForEach(sections.filter { !$0.isEmpty }) { section in
                        if model.session.companies.count > 1 { WSSectionHeader(title: section.company.name) }
                        // The answer's own days: while another period loads, these are still the old one's.
                        let period = SalesModel.name(section.closed.days)
                        closed("Won in the last \(period)", section.closed.won, section.id)
                        if section.closed.lost.count > 0 { closed("Lost in the last \(period)", section.closed.lost, section.id) }
                        if section.open.total > 0 { open(section.open) }
                        gaps(section)
                    }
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
                GSEmptyState(title: "Could not add up your deals", symbol: "exclamationmark.triangle", message: message) {
                    Button("Try again") { Task { await model.load() } }.buttonStyle(GSPrimaryButtonStyle())
                }
            case .loaded: EmptyView()
            }
        }
        .gsTopGlow(height: 420)
        .navigationTitle(Self.title)
        .gsColumnTitle()
        .appLink($openLink, session: model.session, onSessionEnded: model.onSessionEnded, push: true)
        .task { await model.loadIfStale() }
        .sheet(item: $filling, onDismiss: filled) { gaps in
            DealGapsSheet(session: model.session, gaps: gaps) { filledIn += 1 }
        }
        .reviewToast($toast)
        // Back from a deal: a value filled in or a deal won changes the numbers.
        .onChange(of: openLink) { _, link in if link != nil { model.expire() } }
    }

    /// Says how many were changed, and adds the numbers up again.
    private func filled() {
        guard filledIn > 0 else { return }
        toast = filledIn == 1 ? "1 deal updated" : "\(filledIn) deals updated"
        filledIn = 0
        Task { await model.load() }
    }

    private func figure(_ money: String?, _ detail: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            if let money { Text(money).font(GS.font(.title, .bold)).foregroundStyle(GS.foreground).minimumScaleFactor(0.7) }
            Text(detail).font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
        }
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
    }

    private func closed(_ title: String, _ group: ClosedSales.Group, _ company: String) -> some View {
        WSCard(title: title) {
            figure(group.valueByCurrency.text, group.count == 0 ? "No deals yet" : "\(group.count) \(group.count == 1 ? "deal" : "deals")")
            if let reasons = group.reasons, !reasons.isEmpty {
                Text("Why: " + reasons.map { $0.count > 1 ? "\($0.reason) (\($0.count))" : $0.reason }.joined(separator: " \u{00B7} "))
                    .font(GS.font(.footnote, .semibold)).foregroundStyle(GS.foreground)
                    .fixedSize(horizontal: false, vertical: true)
            }
            list(group.deals, of: group.count, key: "\(company) \(title)") { deal in
                row(deal.title, [deal.organisationName, deal.value.map { WSCaseRow.money($0, deal.currency) }, WSDay.label(deal.closedOn)], deal.href)
            }
        }
    }

    private func open(_ open: OpenSales) -> some View {
        let most = open.stages.map(\.count).max() ?? 1, several = Set(open.stages.map(\.pipelineName)).count > 1
        return WSCard(title: "Open now") {
            figure(open.valueByCurrency.text, "\(open.total) \(open.total == 1 ? "deal" : "deals")")
            ForEach(Array(open.stages.enumerated()), id: \.offset) { _, stage in
                VStack(alignment: .leading, spacing: GS.Space.xs) {
                    GSAdaptiveStack {
                        Text(several ? "\(stage.pipelineName): \(stage.stageName)" : stage.stageName).foregroundStyle(GS.foreground)
                        Spacer()
                        Text([stage.valueByCurrency.text, "\(stage.count)"].compactMap { $0 }.joined(separator: " \u{00B7} ")).foregroundStyle(GS.mutedForeground).monospacedDigit()
                    }
                    .font(GS.font(.subheadline))
                    ProjectProgressBar(fraction: Double(stage.count) / Double(most))
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("\(stage.stageName), \(stage.count) \(stage.count == 1 ? "deal" : "deals")\(stage.valueByCurrency.text.map { ", \($0)" } ?? "")")
            }
        }
    }

    @ViewBuilder
    private func gaps(_ section: SalesSection) -> some View {
        let gaps = section.gaps
        if !gaps.isEmpty {
            WSCard(title: "Details to fill in") {
                Text("Without them the numbers above are too low, or a deal cannot warn you in time.")
                    .font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                    .fixedSize(horizontal: false, vertical: true)
                GSAdaptiveStack(spacing: GS.Space.m) {
                    Button("Fill \(gaps.count == 1 ? "it" : "them") in") {
                        filling = DealGaps(company: section.company, deals: gaps.map(\.deal), currency: section.open.valueByCurrency.max { $0.value < $1.value }?.currency)
                    }
                    .buttonStyle(GSPrimaryButtonStyle())
                    AskAboutButton(.init(companyId: section.company.id, draft: DealGaps.request(gaps)), title: { "Ask \($0)" })
                        .font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground).buttonStyle(.gsTap)
                }
                list(gaps, of: gaps.count, key: "\(section.id) gaps") { row($0.deal.title, [$0.text], $0.deal.href) }
            }
        }
    }

    private func row(_ title: String, _ facts: [String?], _ href: String) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Divider().overlay(GS.border)
            Button { openLink = AppLink(href: href) } label: {
                SettingsChevron {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(title).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                        Text(facts.compactMap { $0 }.joined(separator: " \u{00B7} ")).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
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
        }
    }

    /// The first few, then "Show all"; what the server itself left out is said in words.
    @ViewBuilder
    private func list<Item>(_ items: [Item], of total: Int, key: String, @ViewBuilder row: @escaping (Item) -> some View) -> some View {
        let isOpen = opened.contains(key) || items.count <= Self.first + 1, shown = isOpen ? items : Array(items.prefix(Self.first))
        ForEach(shown.indices, id: \.self) { row(shown[$0]) }
        if !isOpen {
            Divider().overlay(GS.border)
            Button("Show all \(items.count)") { opened.insert(key) }
                .font(GS.font(.footnote, .semibold)).foregroundStyle(GS.primary)
                .buttonStyle(.gsTap)
        } else if total > items.count {
            Text("And \(total - items.count) more.").font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
        }
    }
}
