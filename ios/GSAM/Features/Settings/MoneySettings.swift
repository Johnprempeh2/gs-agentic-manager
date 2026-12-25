import SwiftUI

// Money: budgets and their stops, what was spent, and the plan.

// MARK: - API

struct BudgetPolicy: Decodable, Equatable, Identifiable, Sendable {
    let policyId: String
    let scopeType: String
    let scopeId: String
    var scopeName: String
    var windowKind: String
    var amount: Int
    var observedAmount: Int
    var warnPercent: Int
    var hardStopEnabled: Bool
    var notifyEnabled: Bool
    var status: String? = nil
    var paused: Bool? = nil

    var id: String { "\(scopeType):\(scopeId):\(windowKind)" }
}

struct BudgetIncident: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let scopeType: String
    var scopeName: String
    var amountLimit: Int
    var amountObserved: Int
}

struct BudgetOverview: Decodable, Equatable, Sendable {
    var policies: [BudgetPolicy]
    var activeIncidents: [BudgetIncident]
}

/// A budget as its form edits it.
struct BudgetDraft: Equatable, Sendable {
    var amount: String
    var warnPercent: Int
    var hardStop: Bool
    var notify: Bool

    init(amount: String = "", warnPercent: Int = 80, hardStop: Bool = true, notify: Bool = true) {
        self.amount = amount
        self.warnPercent = warnPercent
        self.hardStop = hardStop
        self.notify = notify
    }

    init(_ policy: BudgetPolicy) {
        self.init(amount: MoneyText.text(policy.amount), warnPercent: policy.warnPercent, hardStop: policy.hardStopEnabled, notify: policy.notifyEnabled)
    }
}

enum CostRange: String, CaseIterable, Sendable {
    case week, month, all
    var label: String {
        switch self {
        case .week: "7 days"
        case .month: "This month"
        case .all: "All time"
        }
    }

    /// The server's months run on UTC.
    func query(now: Date = .now) -> [String: String] {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        let from: Date? = switch self {
        case .week: calendar.date(byAdding: .day, value: -7, to: now)
        case .month: calendar.dateInterval(of: .month, for: now)?.start
        case .all: nil
        }
        return from.map { ["from": $0.formatted(.iso8601), "to": now.formatted(.iso8601)] } ?? [:]
    }
}

struct Costs: Equatable, Sendable {
    struct Summary: Decodable, Equatable, Sendable { var spendCents: Double; var budgetCents: Double }
    struct ByAgent: Decodable, Equatable, Sendable { var agentName: String? = nil; var costCents: Double; var tasksDone: Int? = nil }
    struct ByModel: Decodable, Equatable, Sendable { var provider: String; var model: String; var costCents: Double }
    struct ByProject: Decodable, Equatable, Sendable { var projectName: String? = nil; var costCents: Double }

    var summary: Summary
    var agents: [ByAgent] = []
    var models: [ByModel] = []
    var projects: [ByProject] = []
}

/// The plan as the server shows it: a client sees percentages, the operator amounts.
struct BillingView: Decodable, Equatable, Sendable {
    struct Account: Decodable, Equatable, Sendable {
        struct Module: Decodable, Equatable, Sendable {
            var key: String
            var feeCents: Double? = nil
            /// The name on the contract: "crm_write_back" is "CRM write-back".
            var title: String {
                switch key {
                case "crm": "CRM"
                case "crm_write_back": "CRM write-back"
                case "crm_two_way_sync": "CRM two-way sync"
                case "crm_migration": "CRM migration"
                case "website_seo": "Website SEO"
                case "website_publishing": "Website editing and publishing"
                default: key.replacingOccurrences(of: "_", with: " ").prefix(1).uppercased() + key.replacingOccurrences(of: "_", with: " ").dropFirst()
                }
            }
        }
        var planName: String? = nil
        var termKind: String? = nil
        var termStartsOn: String? = nil
        var serviceFeeCents: Double? = nil
        var currency: String? = nil
        var modules: [Module]? = nil
    }
    struct Status: Decodable, Equatable, Sendable {
        var state: String? = nil
        var renewsOn: String? = nil
        var accessEndsOn: String? = nil
        var currentPeriodEnd: String? = nil

        var title: String {
            switch state {
            case "scheduled": "Starts soon"
            case "active": "Active"
            case "not_renewing": "Not renewing"
            case "cancel_pending": "Cancelled"
            case "ended": "Ended"
            default: (state ?? "").replacingOccurrences(of: "_", with: " ").capitalized
            }
        }

        /// The server cancels a plan that has started or is about to.
        var canCancel: Bool { state == "active" || state == "scheduled" }
        /// Cancelled or not renewing: only Greatstone can start it again.
        var canAskToRenew: Bool { ["not_renewing", "cancel_pending", "ended"].contains(state ?? "") }
    }
    struct Invoice: Decodable, Equatable, Sendable {
        var reference: String? = nil
        var periodStart: String? = nil
        var periodEnd: String? = nil
        var amountCents: Double? = nil
        var currency: String? = nil
        var status: String? = nil
        var url: String? = nil
    }
    struct Usage: Decodable, Equatable, Sendable {
        /// Use past the allowance, in the account's currency.
        struct Extra: Decodable, Equatable, Sendable { var state: String? = nil; var amountCents: Double? = nil; var currency: String? = nil }
        var extraUsage: Extra? = nil
        var usedPercent: Double? = nil
        var forecastPercent: Double? = nil
        var daysElapsed: Int? = nil
        var daysInWindow: Int? = nil
    }
    var account: Account? = nil
    var status: Status? = nil
    var invoices: [Invoice]? = nil
    var usage: Usage? = nil
}

extension GSAMClient {
    func budgetOverview(companyId: String) async throws -> BudgetOverview {
        try await send("GET", "/api/companies/\(companyId)/budgets/overview")
    }

    /// Every field goes: the server resets the ones left out to its defaults.
    func setBudget(companyId: String, scopeType: String, scopeId: String, windowKind: String, _ draft: BudgetDraft) async throws {
        guard let cents = MoneyText.cents(draft.amount) else { throw GSAMError.server(status: 0, message: "Enter an amount like 250.") }
        try await change("POST", "/api/companies/\(companyId)/budgets/policies", [
            "scopeType": .string(scopeType), "scopeId": .string(scopeId), "windowKind": .string(windowKind),
            "amount": .number(Double(cents)), "warnPercent": .number(Double(draft.warnPercent)),
            "hardStopEnabled": .bool(draft.hardStop), "notifyEnabled": .bool(draft.notify),
        ])
    }

    /// Raises the budget and starts again, or (nil) keeps everything stopped.
    func resolveBudgetIncident(companyId: String, id: String, raiseTo cents: Int?) async throws {
        try await change("POST", "/api/companies/\(companyId)/budget-incidents/\(id)/resolve", cents.map {
            ["action": .string("raise_budget_and_resume"), "amount": .number(Double($0))]
        } ?? ["action": .string("keep_paused")])
    }

    func costs(companyId: String, range: CostRange) async throws -> Costs {
        let query = range.query()
        let base = "/api/companies/\(companyId)/costs/"
        async let summary: Costs.Summary = send("GET", base + "summary", query: query)
        async let agents: [Costs.ByAgent] = send("GET", base + "by-agent", query: query)
        async let models: [Costs.ByModel] = send("GET", base + "by-provider", query: query)
        async let projects: [Costs.ByProject] = send("GET", base + "by-project", query: query)
        return Costs(summary: try await summary, agents: try await agents, models: try await models, projects: try await projects)
    }

    func billing() async throws -> BillingView { try await send("GET", "/api/instance/billing-account") }

    /// Stops the renewal. Access stays to the end of what is paid.
    func cancelPlan() async throws { try await change("POST", "/api/instance/billing-account/cancel") }
}

/// "$1,250" from cents.
func dollars(_ cents: Int?) -> String { money(Double(cents ?? 0), digits: 0) }

func money(_ cents: Double, currency: String? = nil, digits: Int = 2) -> String {
    (cents / 100).formatted(.currency(code: currency?.uppercased() ?? "USD").precision(.fractionLength(digits)))
}

// MARK: - Budgets

struct BudgetsSettingsView: View {
    let context: SettingsContext
    @State private var runner = SettingsRunner()

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId {
                SettingsLoad {
                    async let overview = client.budgetOverview(companyId: company)
                    async let agents = client.agents(companyId: company)
                    return (try await overview, (try? await agents) ?? [])
                } content: { loaded, reload in
                    page(client: client, company: company, overview: loaded.0, agents: loaded.1, reload: reload)
                }
            }
            SettingsSection {
                SettingsLink(value: .costs) { SettingsLabel(title: "Costs", symbol: "chart.bar.doc.horizontal", subtitle: "By agent, model and project") }
                SettingsLink(value: .billing) { SettingsLabel(title: "Plan and billing", symbol: "creditcard") }
            }
        }
        .settingsErrors(runner)
        .settingsPage("Budgets and spend")
    }

    @ViewBuilder
    private func page(client: GSAMClient, company: String, overview: BudgetOverview, agents: [Agent], reload: @escaping () async -> Void) -> some View {
        ForEach(overview.activeIncidents) { incident in
            IncidentSection(incident: incident, canManage: context.canManage, runner: runner) { cents in
                try await client.resolveBudgetIncident(companyId: company, id: incident.id, raiseTo: cents)
                await reload()
            }
        }
        let companyPolicy = overview.policies.filter { $0.scopeType == "company" }
        policies(companyPolicy, title: "Company", client: client, company: company, reload: reload)
        if companyPolicy.isEmpty, context.canManage {
            SettingsSection("Company") {
                NewBudgetForm(client: client, companyId: company, title: "Set a monthly budget", scopes: [("company", company, context.company?.name ?? "Company")], reload: reload)
            }
        }
        policies(overview.policies.filter { $0.scopeType == "agent" }, title: "Agents", client: client, company: company, reload: reload)
        policies(overview.policies.filter { $0.scopeType == "project" }, title: "Projects", client: client, company: company, reload: reload)
        let without = agents.filter { agent in agent.status != "terminated" && !overview.policies.contains { $0.scopeId == agent.id } }
        if context.canManage, !without.isEmpty {
            SettingsSection("Add") {
                NewBudgetForm(client: client, companyId: company, title: "Give an agent a budget", scopes: without.map { ("agent", $0.id, $0.name) }, reload: reload)
            }
        }
        if !context.canManage {
            SettingsSection { Text("Only owners and admins can change budgets.").foregroundStyle(GS.mutedForeground) }
        }
    }

    private func policies(_ list: [BudgetPolicy], title: String, client: GSAMClient, company: String, reload: @escaping () async -> Void) -> some View {
        SettingsSection(title) {
            ForEach(list) { policy in
                let meter = BudgetMeter(title: policy.scopeName, spent: policy.observedAmount, limit: policy.amount > 0 ? policy.amount : nil,
                                        note: policy.windowKind == "lifetime" ? "in total" : "this month")
                if context.canManage {
                    DisclosureGroup {
                        BudgetForm(editor: SettingsEditor(BudgetDraft(policy))) { draft in
                            try await client.setBudget(companyId: company, scopeType: policy.scopeType, scopeId: policy.scopeId, windowKind: policy.windowKind, draft)
                            await reload()
                        }
                    } label: { meter }
                } else {
                    meter
                }
            }
        }
    }
}

private struct BudgetForm: View {
    @State private var editor: SettingsEditor<BudgetDraft>
    let save: (BudgetDraft) async throws -> Void

    init(editor: SettingsEditor<BudgetDraft>, save: @escaping (BudgetDraft) async throws -> Void) {
        _editor = State(initialValue: editor)
        self.save = save
    }

    var body: some View {
        VStack(alignment: .leading, spacing: GS.Space.m) { BudgetFields(editor: editor, save: save) }
            .padding(.top, GS.Space.m)
    }
}

private struct BudgetFields: View {
    @Bindable var editor: SettingsEditor<BudgetDraft>
    var valid = true
    let save: (BudgetDraft) async throws -> Void

    var body: some View {
        SettingsField(title: "Limit in dollars", text: $editor.draft.amount, prompt: "0").keyboardType(.decimalPad)
        Stepper("Warn at \(editor.draft.warnPercent)%", value: $editor.draft.warnPercent, in: 5 ... 95, step: 5)
        Toggle("Stop work at the limit", isOn: $editor.draft.hardStop)
        Toggle("Tell people about it", isOn: $editor.draft.notify)
        SettingsSaveRow(editor: editor, title: "Save the budget", valid: valid && MoneyText.cents(editor.draft.amount) != nil, save: save)
    }
}

private struct NewBudgetForm: View {
    let client: GSAMClient
    let companyId: String
    let title: String
    let scopes: [(type: String, id: String, name: String)]
    let reload: () async -> Void
    @State private var scope = ""
    @State private var editor = SettingsEditor(BudgetDraft())

    var body: some View {
        SettingsFold(title) {
            VStack(alignment: .leading, spacing: GS.Space.m) {
                if scopes.count > 1 {
                    SettingsPicker("Agent", selection: $scope) {
                        Text("Choose").tag("")
                        ForEach(scopes, id: \.id) { Text($0.name).tag($0.id) }
                    }
                }
                BudgetFields(editor: editor, valid: chosen != nil) { draft in
                    guard let chosen else { return }
                    try await client.setBudget(companyId: companyId, scopeType: chosen.type, scopeId: chosen.id, windowKind: "calendar_month_utc", draft)
                    scope = ""
                    await reload()
                }
            }
            .padding(.top, GS.Space.m)
        }
    }

    private var chosen: (type: String, id: String, name: String)? {
        scopes.count == 1 ? scopes[0] : scopes.first { $0.id == scope }
    }
}

/// Work stopped at a budget: raise it, or leave it stopped.
private struct IncidentSection: View {
    let incident: BudgetIncident
    let canManage: Bool
    let runner: SettingsRunner
    let resolve: (Int?) async throws -> Void
    @State private var amount = ""

    private var cents: Int? { MoneyText.cents(amount).flatMap { $0 > incident.amountObserved ? $0 : nil } }

    var body: some View {
        SettingsSection {
            SettingsFact(title: incident.scopeName, detail: "Spent \(money(Double(incident.amountObserved))) of \(money(Double(incident.amountLimit)))", value: "Stopped")
            if canManage {
                SettingsField(title: "New limit in dollars", text: $amount, prompt: MoneyText.text(incident.amountLimit)).keyboardType(.decimalPad)
                SettingsActionButton(title: "Raise the budget and start again", runner: runner, question: "Raise the budget to \(cents.map { money(Double($0)) } ?? "")?") {
                    try await resolve(cents)
                }
                .disabled(cents == nil)
                SettingsActionButton(title: "Keep it stopped", runner: runner, role: .destructive, question: "Keep \(incident.scopeName) stopped?") { try await resolve(nil) }
            }
        } header: {
            Text("Stopped at its budget")
        } footer: {
            Text(canManage ? "The new limit must be more than what is already spent." : "Only owners and admins can raise a budget.")
        }
    }
}

struct BudgetMeter: View {
    let title: String
    let spent: Int?
    let limit: Int?
    var note: String?

    private var fraction: Double {
        guard let limit, limit > 0 else { return 0 }
        return min(Double(spent ?? 0) / Double(limit), 1)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            GSAdaptiveStack {
                Text(title).font(GS.font(.body, .semibold)).foregroundStyle(GS.foreground)
                Spacer()
                Text([limit.map { "\(dollars(spent)) of \(dollars($0))" } ?? "\(dollars(spent)), no limit", note].compactMap { $0 }.joined(separator: " "))
                    .font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
            }
            if limit != nil {
                ProgressView(value: fraction)
                    .tint(fraction >= 1 ? GS.destructive : fraction >= 0.8 ? .orange : GS.primary)
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - Costs

struct CostsSettingsView: View {
    let context: SettingsContext
    @State private var range = CostRange.month

    var body: some View {
        SettingsScroll {
            GSPicker("Period", selection: $range, options: CostRange.allCases.map { .init($0, $0.label) })
            if let client = context.client, let company = context.companyId {
                SettingsLoad { try await client.costs(companyId: company, range: range) } content: { costs, _ in
                    SettingsSection {
                        LabeledContent("Spent", value: money(costs.summary.spendCents))
                        if costs.summary.budgetCents > 0 { LabeledContent("Budget", value: money(costs.summary.budgetCents)) }
                    }
                    rows("By agent", costs.agents.map { ($0.agentName ?? "Unknown agent", $0.tasksDone.map { "\($0) tasks finished" }, $0.costCents) })
                    rows("By model", costs.models.map { ($0.model, AgentHarness.maker($0.provider), $0.costCents) })
                    rows("By project", costs.projects.map { ($0.projectName ?? "No project", nil, $0.costCents) })
                }
                // A new period is a new read.
                .id(range)
            }
        }
        .settingsPage("Costs")
    }

    private func rows(_ title: String, _ items: [(name: String, detail: String?, cents: Double)]) -> some View {
        let sorted = items.sorted { $0.cents > $1.cents }
        return SettingsSection(title) {
            ForEach(sorted.indices, id: \.self) { index in
                SettingsFact(title: sorted[index].name, detail: sorted[index].detail, value: money(sorted[index].cents))
            }
        }
    }
}

// MARK: - Billing

struct BillingSettingsView: View {
    let context: SettingsContext
    @State private var runner = SettingsRunner()
    @State private var asking: PlanRequest?
    @State private var enquires = false
    @State private var reminds = false
    @State private var alertsOff = false

    var body: some View {
        SettingsScroll {
            if let client = context.client {
                SettingsLoad(denied: "Your role can't see the plan. Ask an owner.") {
                    // The plan still shows when the requests do not load.
                    async let tickets = try? client.supportTickets(companyId: context.companyId ?? "")
                    return (try await client.billing(), await tickets ?? [])
                } content: { (loaded: (BillingView, [SupportTicket]), reload) in
                    let billing = loaded.0
                    if let account = billing.account {
                        PlanCard(account: account, status: billing.status)
                    } else {
                        SettingsSection("Plan") {
                            Text("No plan is recorded for this server.").foregroundStyle(GS.mutedForeground)
                            Button { enquires = true } label: { SettingsChevron { SettingsLabel(title: "Talk to Greatstone about a plan", symbol: "bubble.left.and.text.bubble.right") } }
                                .buttonStyle(.plain)
                        }
                    }
                    OpenPlanRequests(tickets: loaded.1)
                    if billing.account != nil, let company = context.company { PlanWorkSection(client: client, company: company) }
                    if let usage = billing.usage, let used = usage.usedPercent { allowance(usage, used: used) }
                    if let account = billing.account, let modules = account.modules, !modules.isEmpty {
                        SettingsSection("What you have") {
                            ForEach(modules, id: \.key) { module in
                                SettingsFact(title: module.title, value: module.feeCents.map { money($0, currency: account.currency) } ?? "Included")
                            }
                        }
                    }
                    invoices(billing.invoices ?? [])
                    if billing.account != nil { manage(billing, client: client, reload: reload) }
                }
            }
        }
        .settingsPage("Plan and billing")
        .settingsErrors(runner)
        .sheet(isPresented: $enquires) { NewToGSAMView(purpose: .plan, company: context.company?.name ?? "") }
    }

    private func allowance(_ usage: BillingView.Usage, used: Double) -> some View {
        SettingsSection("AI allowance this month") {
            VStack(alignment: .leading, spacing: 6) {
                Text("\(Int(used.rounded()))% used").font(GS.font(.body, .semibold))
                ProgressView(value: min(max(used / 100, 0), 1)).tint(used >= 100 ? GS.destructive : GS.primary)
                if let forecast = usage.forecastPercent {
                    Text("On course for \(Int(forecast.rounded()))% by the end of the month").font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                }
            }
            .accessibilityElement(children: .combine)
            if let extra = usage.extraUsage, extra.state == "priced", let cents = extra.amountCents {
                SettingsFact(title: "Extra use", detail: "Past the allowance, so far this month", value: money(cents, currency: extra.currency))
            }
        }
    }

    @ViewBuilder
    private func manage(_ billing: BillingView, client: GSAMClient, reload: @escaping () async -> Void) -> some View {
        SettingsSection {
            if context.canWrite {
                Button { asking = .change } label: { SettingsChevron { SettingsLabel(title: "Change my plan", symbol: "slider.horizontal.3", subtitle: "Add or take away parts") } }
                    .buttonStyle(.plain)
                if billing.status?.canAskToRenew == true {
                    Button { asking = .renew } label: { SettingsChevron { SettingsLabel(title: "Start it again", symbol: "arrow.clockwise") } }
                        .buttonStyle(.plain)
                }
            }
            if let date = RenewalReminder.date(renewsOn: billing.status?.renewsOn) {
                Toggle(isOn: Binding(get: { reminds }, set: { on in Task { await remind(on, renewsOn: billing.status?.renewsOn) } })) {
                    SettingsLabel(title: "Renewal reminder", symbol: "bell",
                                  subtitle: alertsOff ? "Alerts are off for GSAM. Turn them on in iOS Settings." : "On \(date.formatted(.dateTime.day().month().year())), on this device")
                }
            }
            SettingsLink(value: .support) { SettingsLabel(title: "Get help", symbol: "lifepreserver") }
            if context.canManage, billing.status?.canCancel == true {
                SettingsActionButton(title: "Cancel plan", runner: runner, role: .destructive, question: "Cancel your plan?", message: Self.cancelMessage(billing.status), sensitive: true) {
                    try await client.cancelPlan()
                    await reload()
                }
                .foregroundStyle(GS.destructive)
            }
        } header: { Text("Manage") } footer: {
            Text(context.canManage ? "Greatstone agrees every change with you before it is made." : "Owners and admins can cancel the plan.")
        }
        .task(id: billing.status?.renewsOn) { reminds = await RenewalReminder.sync(renewsOn: billing.status?.renewsOn) }
        .sheet(item: $asking, onDismiss: { Task { await reload() } }) {
            PlanRequestSheet(context: context, request: $0, owned: (billing.account?.modules ?? []).map(\.key))
        }
    }

    private func remind(_ on: Bool, renewsOn: String?) async {
        if on {
            reminds = await RenewalReminder.on(renewsOn: renewsOn)
            alertsOff = !reminds
        } else {
            RenewalReminder.off()
            reminds = false
        }
    }

    static func cancelMessage(_ status: BillingView.Status?) -> String {
        let until = status?.currentPeriodEnd.map { "You keep GSAM until \(day($0)). " } ?? "You keep GSAM to the end of what you have paid for. "
        return until + "It will not renew. Only Greatstone can start it again."
    }

    private func invoices(_ list: [BillingView.Invoice]) -> some View {
        SettingsSection("Invoices") {
            ForEach(list.indices, id: \.self) { index in
                let invoice = list[index]
                let url = IntelligenceModel.web(invoice.url)
                let fact = SettingsFact(
                    title: invoice.reference ?? "Invoice",
                    detail: [[invoice.periodStart, invoice.periodEnd].compactMap { $0.map(Self.day) }.joined(separator: " to "), invoice.status?.capitalized]
                        .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "),
                    value: invoice.amountCents.map { money($0, currency: invoice.currency) }
                )
                if let url {
                    Link(destination: url) { SettingsChevron { fact } }.buttonStyle(.plain).accessibilityHint("Opens the invoice in your browser")
                } else { fact }
            }
        }
    }

    /// "2026-12-01" as "1 Dec 2026", in no time zone but its own.
    static func day(_ text: String) -> String {
        guard let date = try? Date(String(text.prefix(10)), strategy: .iso8601.year().month().day()) else { return text }
        return date.formatted(Date.FormatStyle(timeZone: .gmt).day().month(.abbreviated).year())
    }
}

/// What the agents finished lately, beside what the plan costs.
struct PlanWork: Equatable {
    struct Agent: Equatable, Identifiable {
        let id: String
        let name: String
        /// Newest first.
        let tasks: [TaskItem]
    }

    static let days = 30
    /// The agents that finished something, busiest first.
    let agents: [Agent]
    /// The server sends 500 tasks at most, so there may be more.
    let isAtLeast: Bool

    /// Nil when no agent finished anything.
    init?(tasks: [TaskItem], agents: [GSAM.Agent], now: Date) {
        let start = Self.start(now)
        var seen = Set<String>()
        let done = tasks.filter { $0.status == "done" && $0.finishedAt >= start && $0.assigneeAgentId != nil && seen.insert($0.id).inserted }
        guard !done.isEmpty else { return nil }
        let names = Dictionary(agents.map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first })
        self.agents = Dictionary(grouping: done, by: { $0.assigneeAgentId ?? "" })
            .map { id, tasks in Agent(id: id, name: names[id] ?? "An agent since removed", tasks: tasks.sorted { $0.finishedAt > $1.finishedAt }) }
            .sorted { ($0.tasks.count, $1.name) > ($1.tasks.count, $0.name) }
        isAtLeast = tasks.count >= 500
    }

    var finished: Int { agents.reduce(0) { $0 + $1.tasks.count } }
    var total: String { isAtLeast ? "\(finished) or more" : finished.formatted() }

    /// Counts only: a task's title can name a client.
    func summary(company: String) -> String {
        (["\(company): what our GSAM agents did in the last \(Self.days) days", "", "Tasks finished: \(total)"]
            + agents.map { "- \($0.name): \($0.tasks.count)" }).joined(separator: "\n")
    }

    static func start(_ now: Date) -> Date { now.addingTimeInterval(-Double(days) * 86_400) }
}

/// Loads on its own, so a long list never holds the plan up. Nothing finished, nothing shown.
private struct PlanWorkSection: View {
    let client: GSAMClient
    let company: Company
    @State private var work: PlanWork?
    @State private var isLoading = true
    @State private var failed = false
    @State private var showsTasks = false

    var body: some View {
        SettingsSection("What your agents did in the last \(PlanWork.days) days") {
            if let work {
                Button { showsTasks = true } label: {
                    SettingsChevron { SettingsFact(title: "Tasks finished", value: work.total) }.frame(minHeight: GS.Size.control).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                SettingsFact(title: "Agents that did the work", value: work.agents.count.formatted())
                if let first = work.agents.first { SettingsFact(title: "Busiest", value: "\(first.name), \(WeekRecap.count(first.tasks.count, "task"))") }
            } else if isLoading {
                HStack(spacing: GS.Space.m) {
                    ProgressView()
                    Text("Counting finished work").foregroundStyle(GS.mutedForeground)
                }
                .accessibilityElement(children: .combine)
            } else if failed {
                Text("Finished work did not load. Open this page again to retry.").foregroundStyle(GS.mutedForeground)
            }
        }
        .navigationDestination(isPresented: $showsTasks) {
            if let work { PlanWorkView(work: work, company: company.name) }
        }
        .task(id: company.id) {
            isLoading = true
            let now = Date.now
            async let tasks = client.doneTasks(companyId: company.id, since: PlanWork.start(now))
            async let agents = client.agents(companyId: company.id)
            let found = try? await (tasks, agents)
            guard !Task.isCancelled else { return }
            work = found.flatMap { PlanWork(tasks: $0.0, agents: $0.1, now: now) }
            (failed, isLoading) = (found == nil, false)
        }
    }
}

/// The finished tasks, by agent, and a summary to share with whoever approves the bill.
private struct PlanWorkView: View {
    let work: PlanWork
    let company: String
    /// Enough to see what an agent does; the count says the rest.
    private static let shown = 20

    var body: some View {
        SettingsScroll {
            ForEach(work.agents) { agent in
                SettingsSection {
                    ForEach(agent.tasks.prefix(Self.shown)) { task in
                        SettingsFact(title: task.title, detail: task.finishedAt.formatted(.dateTime.weekday(.wide).day().month()))
                    }
                    if agent.tasks.count > Self.shown {
                        Text("And \(agent.tasks.count - Self.shown) more").font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
                    }
                } header: {
                    Text("\(agent.name) · \(WeekRecap.count(agent.tasks.count, "task"))")
                }
            }
        }
        .navigationTitle("Finished work")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                ShareLink(item: work.summary(company: company)) { Label("Share a summary", systemImage: "square.and.arrow.up") }
            }
        }
    }
}

/// The plan at a glance: its name, whether it renews and when, and the fee.
private struct PlanCard: View {
    let account: BillingView.Account
    let status: BillingView.Status?

    var body: some View {
        VStack(alignment: .leading, spacing: GS.Space.m) {
            HStack(alignment: .firstTextBaseline) {
                Text(account.planName ?? "Your plan").font(GS.font(.title2, .bold)).foregroundStyle(GS.foreground)
                Spacer()
                if let status, !status.title.isEmpty {
                    WSPill(text: status.title, symbol: status.canCancel ? "checkmark.circle.fill" : "clock", color: GS.status(status.canCancel ? "done" : "todo"))
                }
            }
            if let fee = account.serviceFeeCents {
                Text("\(money(fee, currency: account.currency, digits: fee.truncatingRemainder(dividingBy: 100) == 0 ? 0 : 2)) \(account.termKind == "annual" ? "a year" : "a month")").font(GS.font(.title3, .semibold)).foregroundStyle(GS.foreground)
            }
            if let line { Text(line).font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground) }
        }
        .padding(GS.Space.xl)
        .frame(maxWidth: .infinity, alignment: .leading)
        .gsGlass(cornerRadius: GS.Radius.card, tint: GS.limeWash)
        .accessibilityElement(children: .combine)
    }

    private var line: String? {
        if status?.state == "ended", let end = status?.accessEndsOn { return "Ended on \(BillingSettingsView.day(end))" }
        if let end = status?.accessEndsOn { return "You keep GSAM until \(BillingSettingsView.day(end)). It will not renew." }
        if status?.state == "scheduled", let start = account.termStartsOn { return "Starts on \(BillingSettingsView.day(start))" }
        return status?.renewsOn.map { "Renews on \(BillingSettingsView.day($0))" }
    }
}
