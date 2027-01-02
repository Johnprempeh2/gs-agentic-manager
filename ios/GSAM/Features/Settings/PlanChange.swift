import SwiftUI
import UserNotifications

// "Change my plan": pick parts to add or take away, read what will be sent,
// and send it to Greatstone as an upgrade ticket ("Get help"). No prices here:
// Greatstone agrees every change before it is made.

/// What to ask Greatstone about the plan.
enum PlanRequest: String, Identifiable {
    case change, renew
    var id: String { rawValue }
}

/// The parts of GSAM a plan can hold, in the server's order (`BILLING_MODULES`), in plain words.
enum PlanPart: String, CaseIterable, Identifiable {
    case crm, writeBack = "crm_write_back", twoWaySync = "crm_two_way_sync", migration = "crm_migration"
    case analytics = "website_analytics", seo = "website_seo", publishing = "website_publishing"
    case marketing, booking, strategy, board, knowledge = "advanced_knowledge", software = "software_development"

    var id: String { rawValue }
    var title: String { BillingView.Account.Module(key: rawValue).title }
    var detail: String {
        switch self {
        case .crm: "Contacts, deals and cases, and a view of the CRM you have"
        case .writeBack: "GSAM can also update the CRM you have"
        case .twoWaySync: "GSAM and the CRM you have, kept in step"
        case .migration: "Your old CRM's records, moved once"
        case .analytics: "Visitors and searches, from Google"
        case .seo: "Watches your site's search and health"
        case .publishing: "Agents change and publish your website"
        case .marketing: "A marketing team of agents, with a calendar"
        case .booking: "Appointments, and who is free when"
        case .strategy: "Your vision, down to the numbers you track"
        case .board: "A board pack, and sign-ins for board members"
        case .knowledge: "Checks that what your agents know is right"
        case .software: "Pull requests, test environments and previews"
        }
    }

    /// The part this one needs on the same plan.
    var needs: PlanPart? {
        switch self {
        case .writeBack, .twoWaySync, .migration: .crm
        case .board: .strategy
        default: nil
        }
    }
}

struct PlanChange: Equatable {
    /// Module keys, as on the plan.
    var add: Set<String> = []
    var remove: Set<String> = []
    var note = ""

    /// Not on the plan yet, and only what the plan, or this change, has the base for.
    func offered(owned: [String]) -> [PlanPart] {
        PlanPart.allCases.filter { part in
            !owned.contains(part.rawValue) && (part.needs.map { owned.contains($0.rawValue) || add.contains($0.rawValue) } ?? true)
        }
    }

    /// Leaving a part out leaves out what needs it.
    mutating func toggleAdd(_ part: PlanPart) {
        guard add.remove(part.rawValue) != nil else { add.insert(part.rawValue); return }
        for other in PlanPart.allCases where other.needs == part { add.remove(other.rawValue) }
    }

    /// What Greatstone reads.
    var summary: String {
        func names(_ keys: Set<String>) -> String { keys.map { BillingView.Account.Module(key: $0).title }.sorted().joined(separator: ", ") }
        let text = note.trimmingCharacters(in: .whitespacesAndNewlines)
        let lines = [add.isEmpty ? nil : "Add: \(names(add))", remove.isEmpty ? nil : "Take away: \(names(remove))", text.isEmpty ? nil : text]
        return String(lines.compactMap(\.self).joined(separator: "\n").prefix(SupportDraft.summaryMax))
    }
}

/// Plan requests still with Greatstone, so nobody has to ask twice.
struct OpenPlanRequests: View {
    let tickets: [SupportTicket]

    var body: some View {
        let open = tickets.filter { $0.kind == "upgrade" && !$0.closed }
        if !open.isEmpty {
            SettingsSection("With Greatstone") {
                ForEach(open) { ticket in
                    SettingsLink(value: .support) {
                        SettingsLabel(title: ticket.title, symbol: "paperplane",
                                      subtitle: ticket.replies?.last.map { "Greatstone: \($0.body)" } ?? "\(ticket.statusText), asked \(ticket.createdAt.formatted(.dateTime.day().month()))")
                            .lineLimit(3)
                    }
                }
            }
        }
    }
}

struct PlanRequestSheet: View {
    let context: SettingsContext
    let request: PlanRequest
    /// The parts on the plan now.
    let owned: [String]
    @State private var change = PlanChange()
    @State private var sent = false
    @State private var runner = SettingsRunner()

    private var unsaved: Bool { change != PlanChange() && !sent }

    var body: some View {
        NavigationStack {
            SettingsScroll {
                if sent {
                    GSEmptyState(title: "Sent to Greatstone", symbol: "paperplane.fill", message: "The answer shows in Settings, Get help. Nothing changes until you agree it.")
                } else {
                    form
                }
            }
            .navigationTitle(request == .change ? "Change my plan" : "Start it again")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { CancelButton(title: sent ? "Done" : "Cancel", question: "Discard this request?", unsaved: unsaved) } }
            .settingsErrors(runner)
        }
        .font(GS.font(.body))
        .tint(GS.primary)
        .interactiveDismissDisabled(unsaved)
        .sensoryFeedback(.success, trigger: sent)
        .sensoryFeedback(.selection, trigger: change.add)
        .sensoryFeedback(.selection, trigger: change.remove)
    }

    @ViewBuilder
    private var form: some View {
        if request == .change {
            let offered = change.offered(owned: owned)
            if !offered.isEmpty {
                SettingsSection("Add") {
                    ForEach(offered) { part in
                        row(part.title, detail: part.detail, picked: change.add.contains(part.rawValue), symbol: "plus.circle") { change.toggleAdd(part) }
                    }
                }
            }
            if !owned.isEmpty {
                SettingsSection("Take away") {
                    ForEach(owned, id: \.self) { key in
                        row(BillingView.Account.Module(key: key).title, picked: change.remove.contains(key), symbol: "minus.circle") {
                            if change.remove.remove(key) == nil { change.remove.insert(key) }
                        }
                    }
                }
            }
        }
        SettingsSection {
            SettingsField(title: "Anything Greatstone should know?", text: $change.note,
                          prompt: request == .change ? "For example: pay monthly" : "Optional", lines: 2...8)
        }
        if !change.summary.isEmpty {
            SettingsSection("What Greatstone will read") {
                Text(change.summary).font(GS.font(.subheadline)).foregroundStyle(GS.foreground).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        VStack(alignment: .leading, spacing: GS.Space.s) {
            Button { Task { await send() } } label: { Text("Send to Greatstone").frame(maxWidth: .infinity) }
                .buttonStyle(GSPrimaryButtonStyle())
                .disabled(runner.busy || (request == .change && change.summary.isEmpty))
            Text(request == .change && change.summary.isEmpty ? "Pick a part first, or write what you need." : "Your company name goes with it. Nothing changes until you agree it.")
                .font(GS.font(.caption)).foregroundStyle(GS.mutedForeground).padding(.horizontal, GS.Space.s)
        }
    }

    private func row(_ title: String, detail: String? = nil, picked: Bool, symbol: String, tap: @escaping () -> Void) -> some View {
        Button(action: tap) {
            HStack(spacing: GS.Space.m) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).foregroundStyle(GS.foreground)
                    if let detail { Text(detail).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground) }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                Image(systemName: picked ? "checkmark.circle.fill" : symbol)
                    .font(.title3).foregroundStyle(picked ? GS.primary : GS.mutedForeground).accessibilityHidden(true)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(picked ? .isSelected : [])
    }

    private func send() async {
        guard let client = context.client, let companyId = context.companyId else { return }
        let draft = SupportDraft(kind: "upgrade", title: request == .change ? "Change our plan" : "Start our plan again", summary: change.summary)
        sent = await runner.run("Send to Greatstone") { _ = try await client.openSupportTicket(companyId: companyId, draft) }
    }
}

/// "Your plan renews soon": one alert on this device, two weeks before.
enum RenewalReminder {
    static let identifier = "gsam.plan.renewal"

    /// Nine in the morning, two weeks before the plan renews; nil once that has passed.
    static func date(renewsOn: String?, now: Date = .now, calendar: Calendar = .current) -> Date? {
        let parts = (renewsOn ?? "").prefix(10).split(separator: "-").compactMap { Int($0) }
        guard parts.count == 3,
              let day = calendar.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 9)),
              let date = calendar.date(byAdding: .day, value: -14, to: day), date > now else { return nil }
        return date
    }

    static func request(renewsOn: String?, now: Date = .now, calendar: Calendar = .current) -> UNNotificationRequest? {
        guard let renewsOn, let date = date(renewsOn: renewsOn, now: now, calendar: calendar) else { return nil }
        let content = UNMutableNotificationContent()
        content.title = "Your GSAM plan renews soon"
        content.body = "It renews on \(BillingSettingsView.day(renewsOn)). Tap to look at it."
        content.sound = .default
        content.userInfo = ["link": "gsam://settings/billing"]
        return UNNotificationRequest(identifier: identifier, content: content, trigger: UNCalendarNotificationTrigger(
            dateMatching: calendar.dateComponents([.year, .month, .day, .hour, .minute], from: date), repeats: false))
    }

    /// Whether it is on. One that is set follows a new date, and goes when the plan no longer renews.
    // ponytail: only when the plan page opens; a plan cancelled on the website keeps its alert until then.
    static func sync(renewsOn: String?) async -> Bool {
        let center = UNUserNotificationCenter.current()
        guard await center.pendingNotificationRequests().contains(where: { $0.identifier == identifier }) else { return false }
        guard let request = request(renewsOn: renewsOn) else { off(); return false }
        return (try? await center.add(request)) != nil
    }

    /// False when alerts are off for GSAM.
    static func on(renewsOn: String?) async -> Bool {
        guard let request = request(renewsOn: renewsOn), await DecisionAlerts.requestPermission() else { return false }
        return (try? await UNUserNotificationCenter.current().add(request)) != nil
    }

    static func off() { UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [identifier]) }
}
