import SwiftUI

/// What an owner must know about the plan, on Today: an invoice past its date,
/// or a plan that ends soon or has ended. The AI allowance is not here: the
/// server puts that on the Desk.
struct PlanNotice: Equatable, Sendable {
    let title: String
    let detail: String
    let symbol: String

    /// What "Hide" remembers: another invoice, or another end date, shows again.
    var id: String { "\(title)|\(detail)" }

    static func of(_ billing: BillingView, now: Date) -> PlanNotice? {
        // Days as the server writes them ("2026-12-25"), so they sort as text.
        let soon = now.addingTimeInterval(30 * 86_400).formatted(.iso8601.year().month().day())
        let ends = billing.status?.accessEndsOn.map { String($0.prefix(10)) }
        if billing.status?.state == "ended" {
            return PlanNotice(title: "Your plan has ended", detail: ends.map { "It ended on \(BillingSettingsView.day($0)). " + restart } ?? restart, symbol: "calendar.badge.exclamationmark")
        }
        let overdue = (billing.invoices ?? []).filter { $0.status == "overdue" }
        if let first = overdue.first {
            let names = overdue.compactMap(\.reference).joined(separator: ", ")
            return overdue.count == 1
                ? PlanNotice(title: "An invoice is overdue", detail: [names, first.amountCents.map { money($0, currency: first.currency) }].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "), symbol: "exclamationmark.circle")
                : PlanNotice(title: "\(overdue.count) invoices are overdue", detail: names, symbol: "exclamationmark.circle")
        }
        if let ends, ends <= soon {
            return PlanNotice(title: "Your plan ends on \(BillingSettingsView.day(ends))", detail: "It will not renew. " + restart, symbol: "calendar.badge.exclamationmark")
        }
        return nil
    }

    private static let restart = "Ask Greatstone if you want to carry on."
}

@MainActor @Observable
final class PlanNoticeModel: FreshLoading {
    @ObservationIgnored var freshness: Freshness
    private(set) var notice: PlanNotice?
    @ObservationIgnored private let session: Session

    init(session: Session) {
        self.session = session
        freshness = Freshness(now: session.client.now)
    }

    /// Owners and admins only. One that does not load says nothing: the plan page says why.
    func load() async {
        guard let access = try? await session.client.settingsAccess() else { return }
        guard session.companies.contains(where: { access.canManageCompany($0.id) }) else { notice = nil; freshness.mark(); return }
        guard let billing = try? await session.client.billing() else { return }
        notice = PlanNotice.of(billing, now: session.client.now())
        freshness.mark()
    }
}

struct PlanNoticeCard: View {
    let model: PlanNoticeModel
    let open: () -> Void
    @AppStorage("gsam.planNotice.hidden") private var hidden = ""

    var body: some View {
        if let notice = model.notice, notice.id != hidden {
            HStack(spacing: GS.Space.s) {
                Button(action: open) {
                    TodayRow(symbol: notice.symbol, title: notice.title, detail: notice.detail) { EmptyView() }
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityHint("Opens your plan")
                Button { withAnimation(.snappy) { hidden = notice.id } } label: {
                    Image(systemName: "xmark").font(.footnote.weight(.semibold)).foregroundStyle(GS.mutedForeground)
                        .frame(width: GS.Size.control, height: GS.Size.control).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Hide")
            }
            .padding(.leading, GS.Space.l).padding(.trailing, GS.Space.xs).padding(.vertical, GS.Space.m)
            .gsClearCard()
        }
    }
}
