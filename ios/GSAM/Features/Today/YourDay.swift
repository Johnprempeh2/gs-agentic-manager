import SwiftUI

/// The server's morning summary: what is due, what the agents finished,
/// deals, and where John left off. Shapes as `MorningSummary` in
/// packages/shared/src/types/notification-preferences.ts.
struct MorningSummary: Decodable, Equatable, Sendable {
    struct Item: Decodable, Equatable, Identifiable, Sendable {
        let id: String
        let identifier: String?
        let title: String
        let dueDate: String?
        let href: String?
    }
    struct Group: Decodable, Equatable, Sendable {
        let count: Int
        let items: [Item]
    }
    struct Deal: Decodable, Equatable, Identifiable, Sendable {
        let id: String
        let pipelineId: String
        let title: String
        let outcome: String
    }
    struct Deals: Decodable, Equatable, Sendable {
        let won: Int
        let lost: Int
        let items: [Deal]
    }
    struct Handoff: Decodable, Equatable, Sendable {
        struct Focus: Decodable, Equatable, Sendable { let text: String; let by: String }
        let focus: Focus?
        let waiting: String?
    }

    let dueToday: Group
    let finished: Group
    let stuck: Group
    let deals: Deals?
    let dealNextSteps: Group?
    let handoff: Handoff?
}

extension GSAMClient {
    func morningSummary(companyId: String) async throws -> MorningSummary {
        try await send("GET", "/api/companies/\(companyId)/morning-summary")
    }
}

/// One line of the day, with where it opens.
struct DayLine: Identifiable, Equatable {
    enum Kind: Equatable { case due, late, done, dealWon, dealLost, dealStep, focus }
    let id: String
    let kind: Kind
    let title: String
    let detail: String?
    let href: String?

    var symbol: String {
        switch self.kind {
        case .due: "calendar"
        case .late: "exclamationmark.circle.fill"
        case .done: "checkmark.seal.fill"
        case .dealWon: "trophy.fill"
        case .dealLost: "xmark.octagon"
        case .dealStep: "arrow.turn.down.right"
        case .focus: "scope"
        }
    }
}

@MainActor
@Observable
final class YourDayModel: FreshLoading {
    /// When the last load landed, so a screen coming back skips a fresh one.
    @ObservationIgnored var freshness = Freshness()
    private(set) var lines: [DayLine] = []
    private(set) var doneCount = 0
    /// What is due today or late and has no line of its own.
    private(set) var moreDue = 0
    private(set) var loaded = false
    @ObservationIgnored private let session: Session
    @ObservationIgnored private let onSessionEnded: @MainActor () -> Void

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        freshness = Freshness(now: session.client.now)
    }

    func load(today: String) async {
        let client = session.client
        var all: [(Company, MorningSummary)] = []
        do {
            try await withThrowingTaskGroup(of: (Company, MorningSummary?).self) { group in
                for company in session.companies {
                    group.addTask {
                        // A company that has it switched off answers 403/404: skip it.
                        do { return (company, try await client.morningSummary(companyId: company.id)) }
                        catch GSAMError.signedOut { throw GSAMError.signedOut }
                        catch { return (company, nil) }
                    }
                }
                for try await (company, summary) in group { if let summary { all.append((company, summary)) } }
            }
        } catch GSAMError.signedOut {
            onSessionEnded()
            return
        } catch {}
        let ordered = session.companies.compactMap { company in all.first { $0.0.id == company.id } }
        lines = ordered.flatMap { Self.lines(for: $0.1, company: $0.0, today: today) }
        doneCount = ordered.reduce(0) { $0 + $1.1.finished.count }
        moreDue = ordered.reduce(0) { $0 + $1.1.dueToday.count } - lines.count { [.due, .late].contains($0.kind) }
        loaded = true
        freshness.mark()
    }

    func load() async { await load(today: Self.isoDay(Date())) }

    /// The few lines worth a glance: focus first, then what is late or due,
    /// deal steps, wins and losses, and the newest finished work.
    nonisolated static func lines(for summary: MorningSummary, company: Company, today: String) -> [DayLine] {
        let prefix = company.issuePrefix.map { "/\($0)" } ?? ""
        func href(_ item: MorningSummary.Item) -> String? {
            item.href ?? "\(prefix)/issues/\(item.identifier ?? item.id)"
        }
        var lines: [DayLine] = []
        if let focus = summary.handoff?.focus {
            lines.append(DayLine(id: "focus-\(company.id)", kind: .focus, title: focus.text, detail: "Where you left off · \(focus.by)", href: nil))
        }
        for item in summary.dueToday.items.prefix(3) {
            let late = (item.dueDate ?? today) < today
            lines.append(DayLine(id: "due-\(item.id)", kind: late ? .late : .due, title: item.title.withoutReference(like: item.identifier),
                                 detail: late ? "Was due \(WSDay.label(item.dueDate) ?? "earlier")" : "Due today", href: href(item)))
        }
        for item in (summary.dealNextSteps?.items ?? []).prefix(2) {
            lines.append(DayLine(id: "step-\(item.id)", kind: .dealStep, title: item.title, detail: "Deal next step due", href: href(item)))
        }
        for deal in (summary.deals?.items ?? []).prefix(2) {
            lines.append(DayLine(id: "deal-\(deal.id)", kind: deal.outcome == "won" ? .dealWon : .dealLost, title: deal.title,
                                 detail: deal.outcome == "won" ? "Deal won" : "Deal lost",
                                 href: "\(prefix)/pipelines/\(deal.pipelineId)/cases/\(deal.id)"))
        }
        for item in summary.finished.items.prefix(3) {
            lines.append(DayLine(id: "done-\(item.id)", kind: .done, title: item.title.withoutReference(like: item.identifier), detail: "Done", href: href(item)))
        }
        return lines
    }

    nonisolated static func isoDay(_ date: Date) -> String {
        date.formatted(.iso8601.year().month().day())
    }
}

/// "Your day" on Today: a glanceable list, each line opening its screen.
struct YourDayCard: View {
    let model: YourDayModel
    let onOpen: (String) -> Void
    /// Opens the tasks that have a due date.
    let onDue: () -> Void
    @State private var expanded = false

    var body: some View {
        if model.loaded, !model.lines.isEmpty {
            let shown = expanded ? model.lines : Array(model.lines.prefix(4))
            VStack(spacing: 0) {
                ForEach(shown) { line in
                    if let href = line.href {
                        Button { onOpen(href) } label: { row(line) }
                            .buttonStyle(.plain)
                    } else {
                        row(line)
                    }
                    if line.id != shown.last?.id { Divider().overlay(GS.border).padding(.leading, 52) }
                }
                if model.lines.count > 4 {
                    Button(expanded ? "Show less" : "Show all \(model.lines.count)") {
                        withAnimation(.snappy) { expanded.toggle() }
                    }
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.primary)
                    .frame(maxWidth: .infinity, minHeight: 44)
                }
                if model.moreDue > 0 {
                    Divider().overlay(GS.border)
                    Button("\(model.moreDue) more \(model.moreDue == 1 ? "task is" : "tasks are") due", action: onDue)
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.primary)
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
            }
            .padding(.vertical, 4)
            .gsClearCard(cornerRadius: 20)
        }
    }

    private func row(_ line: DayLine) -> some View {
        HStack(spacing: 12) {
            Image(systemName: line.symbol)
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(tint(line.kind))
                .frame(width: 28, height: 28)
                .background(Circle().fill(tint(line.kind).opacity(0.14)))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 1) {
                Text(line.title)
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.foreground)
                    .lineLimit(2)
                if let detail = line.detail {
                    Text(detail)
                        .font(GS.font(.caption))
                        .foregroundStyle(line.kind == .late ? GS.status("blocked") : GS.mutedForeground)
                }
            }
            Spacer(minLength: 0)
            if line.href != nil {
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(GS.mutedForeground)
                    .accessibilityHidden(true)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private func tint(_ kind: DayLine.Kind) -> Color {
        switch kind {
        case .late, .dealLost: GS.status("blocked")
        case .done, .dealWon: GS.primary
        case .due, .dealStep: GS.status("todo")
        case .focus: GS.live
        }
    }
}
