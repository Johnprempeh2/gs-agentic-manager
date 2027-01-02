import PhotosUI
import SwiftUI

// The company: its name and logo, hiring, who may answer agents' cards, and
// stopping or archiving it.

// MARK: - API

/// The company as its settings page reads it (`GET /api/companies/:id`).
struct CompanyDetail: Decodable, Equatable, Sendable {
    let id: String
    let name: String
    var description: String? = nil
    var issuePrefix: String? = nil
    var status: String? = nil
    var pausedAt: Date? = nil
    var logoUrl: String? = nil
    var requireBoardApprovalForNewAgents: Bool? = nil
    var minimumWageHourlyCents: Int? = nil
    var budgetMonthlyCents: Int? = nil
    var spentMonthlyCents: Int? = nil
    /// Who may answer each kind of card an agent posts, where narrowed.
    var interactionResolverGovernance: [String: [String: JSONValue]]? = nil
}

extension GSAMClient {
    func companyDetail(id: String) async throws -> CompanyDetail {
        await shown(try await send("GET", "/api/companies/\(id)"))
    }

    /// Its name and logo, as just read or saved, everywhere the app shows them.
    private func shown(_ company: CompanyDetail) async -> CompanyDetail {
        await Faces.shared.keep([(company.id, company.name, CompanyLogo.picture(company.logoUrl))])
        return company
    }

    /// Any of the fields the website's company page saves.
    func updateCompany(id: String, _ fields: [String: JSONValue]) async throws -> CompanyDetail {
        await shown(try await change("PATCH", "/api/companies/\(id)", fields))
    }

    /// The company's monthly budget, through the budget endpoint so the
    /// server's spending ceiling applies.
    func setCompanyBudget(id: String, cents: Int) async throws {
        try await change("PATCH", "/api/companies/\(id)/budgets", ["budgetMonthlyCents": .number(Double(cents))])
    }

    func setCompanyLogo(id: String, _ image: ChatUpload) async throws {
        struct Asset: Decodable { let assetId: String }
        let asset: Asset = try await upload("/api/companies/\(id)/logo", file: image)
        _ = try await updateCompany(id: id, ["logoAssetId": .string(asset.assetId)])
    }

    func pauseCompany(id: String, reason: String) async throws {
        try await change("POST", "/api/companies/\(id)/pause", reason.isEmpty ? [:] : ["reason": .string(reason)])
    }

    /// Resuming is a named act: who, and why.
    func resumeCompany(id: String, person: String, reason: String) async throws {
        try await change("POST", "/api/companies/\(id)/resume", ["operator": .string(person), "reason": .string(reason)])
    }

    func archiveCompany(id: String) async throws { try await change("POST", "/api/companies/\(id)/archive") }
}

/// Money typed by hand.
enum MoneyText {
    /// "12.50" or "12,50" as 1250; nil when it is not an amount.
    static func cents(_ text: String) -> Int? {
        let text = text.trimmingCharacters(in: .whitespaces)
        guard text.wholeMatch(of: /\d{1,8}([.,]\d{1,2})?/) != nil,
              let value = Decimal(string: text.replacingOccurrences(of: ",", with: "."), locale: Locale(identifier: "en_US_POSIX"))
        else { return nil }
        return NSDecimalNumber(decimal: value * 100).intValue
    }

    static func text(_ cents: Int?) -> String {
        guard let cents else { return "" }
        return cents % 100 == 0 ? String(cents / 100) : String(format: "%d.%02d", cents / 100, cents % 100)
    }
}

/// Who may answer one kind of card (`interactionResolverGovernance`).
enum AnswerRule {
    static let kinds: [(key: String, title: String)] = [
        ("suggest_tasks", "Suggested tasks"), ("ask_user_questions", "Questions for people"),
        ("request_confirmation", "Confirmations"), ("request_checkbox_confirmation", "Checkbox confirmations"),
        ("request_item_verdicts", "Item verdicts"), ("connection_intent", "Connection requests"),
        ("ask_agent", "Questions for other agents"), ("request_draft_review", "Draft reviews"),
        ("request_steps", "Step-by-step cards"),
    ]
    static let choices: [(key: String, title: String)] = [("not_creator", "Anyone but who asked"), ("human_only", "People only")]

    typealias Rules = [String: [String: JSONValue]]

    static func value(_ rules: Rules, kind: String, field: String) -> String {
        if case let .string(value)? = rules[kind]?[field] { value } else { "" }
    }

    /// The whole set with one choice changed; "" clears it (as the website does).
    static func applying(_ rules: Rules, kind: String, field: String, value: String) -> Rules {
        var rules = rules
        var entry = rules[kind] ?? [:]
        entry[field] = value.isEmpty ? nil : .string(value)
        rules[kind] = entry["defaultPolicy"] == nil && entry["cap"] == nil ? nil : entry
        return rules
    }
}

// MARK: - The page

struct CompanySettingsView: View {
    let context: SettingsContext

    var body: some View {
        SettingsScroll {
            if let client = context.client, let id = context.companyId {
                SettingsLoad { try await client.companyDetail(id: id) } content: { company, reload in
                    CompanyForm(client: client, company: company, canManage: context.canManage, reload: reload)
                }
            }
        }
        .settingsPage("Company")
    }
}

private struct CompanyForm: View {
    struct Details: Equatable { var name: String; var description: String }

    let client: GSAMClient
    let company: CompanyDetail
    let canManage: Bool
    let reload: () async -> Void
    @State private var details: SettingsEditor<Details>
    @State private var wage: SettingsEditor<String>
    @State private var runner = SettingsRunner()

    init(client: GSAMClient, company: CompanyDetail, canManage: Bool, reload: @escaping () async -> Void) {
        self.client = client
        self.company = company
        self.canManage = canManage
        self.reload = reload
        _details = State(initialValue: SettingsEditor(Details(name: company.name, description: company.description ?? "")))
        _wage = State(initialValue: SettingsEditor(MoneyText.text(company.minimumWageHourlyCents)))
    }

    private var wageIsValid: Bool { wage.draft.trimmingCharacters(in: .whitespaces).isEmpty || MoneyText.cents(wage.draft) != nil }

    var body: some View {
        SettingsSection {
            VStack(alignment: .leading, spacing: GS.Space.m) {
                CompanyLogo(id: company.id, name: company.name, height: 56)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(company.logoUrl == nil ? "No logo" : "Company logo")
                if canManage {
                    GSAdaptiveStack(spacing: GS.Space.l) {
                        PhotoPickButton(title: company.logoUrl == nil ? "Add a logo" : "Change the logo", runner: runner, prepare: { .logo($0) }) { image in
                            try await client.setCompanyLogo(id: company.id, image)
                            await reload()
                        }
                        if company.logoUrl != nil {
                            SettingsActionButton(title: "Remove the logo", runner: runner, role: .destructive, question: "Remove the company's logo?") {
                                _ = try await client.updateCompany(id: company.id, ["logoAssetId": .null])
                                await reload()
                            }
                        }
                    }
                    .buttonStyle(.borderless)
                }
            }
            .padding(.vertical, GS.Space.xs)
            if canManage {
                SettingsField(title: "Name", text: $details.draft.name)
                SettingsField(title: "Description", text: $details.draft.description, prompt: "What the company does", lines: 2...6)
                SettingsSaveRow(editor: details, valid: !details.draft.name.trimmingCharacters(in: .whitespaces).isEmpty) { draft in
                    let text = draft.description.trimmingCharacters(in: .whitespacesAndNewlines)
                    _ = try await client.updateCompany(id: company.id, [
                        "name": .string(draft.name.trimmingCharacters(in: .whitespaces)),
                        "description": text.isEmpty ? .null : .string(text),
                    ])
                }
            } else {
                LabeledContent("Name", value: company.name)
                if let description = company.description, !description.isEmpty {
                    Text(description).foregroundStyle(GS.mutedForeground)
                }
            }
            if let prefix = company.issuePrefix { LabeledContent("Task prefix", value: prefix) }
        } header: {
            Text("Organisation")
        } footer: {
            if !canManage { Text("Only owners and admins can change these.") }
        }
        .settingsErrors(runner)

        // The sample company has a name and a logo, and no rules of its own.
        if !SampleCompany.isOpen { rules }
    }

    @ViewBuilder
    private var rules: some View {
        SettingsSection {
            SettingsSwitch(title: "Board approves new hires", isOn: company.requireBoardApprovalForNewAgents ?? false, runner: runner) { on in
                _ = try await client.updateCompany(id: company.id, ["requireBoardApprovalForNewAgents": .bool(on)])
                await reload()
            }
            .disabled(!canManage)
        } header: {
            Text("Hiring")
        } footer: {
            Text("When on, a new agent waits for a person to approve it.")
        }

        SettingsSection {
            SettingsField(title: "Hourly wage", text: $wage.draft, prompt: "Not set")
                .keyboardType(.decimalPad)
                .disabled(!canManage)
            if canManage {
                SettingsSaveRow(editor: wage, valid: wageIsValid) { text in
                    let cents = MoneyText.cents(text)
                    _ = try await client.updateCompany(id: company.id, ["minimumWageHourlyCents": cents.map { .number(Double($0)) } ?? .null])
                }
            }
        } header: {
            Text("Agent hours")
        } footer: {
            Text(wageIsValid ? "The dashboard values an hour of agents' work at this rate. Leave it empty to show hours only."
                 : "Enter an amount like 12.50, or leave it empty.")
        }

        answerRules
        if canManage { CompanyStopSections(client: client, company: company, runner: runner, reload: reload) }
    }

    /// Nine kinds of card, each with a usual audience and a limit; folded away.
    private var answerRules: some View {
        SettingsSection {
            SettingsFold("Who may answer agents' cards") {
                ForEach(AnswerRule.kinds, id: \.key) { kind in
                    VStack(alignment: .leading, spacing: GS.Space.xs) {
                        Text(kind.title).font(GS.font(.subheadline, .semibold))
                        rulePicker("Usually", kind: kind, field: "defaultPolicy", unset: "Anyone")
                        rulePicker("Never wider than", kind: kind, field: "cap", unset: "No limit")
                    }
                    .padding(.vertical, GS.Space.s)
                }
            }
            .disabled(!canManage || runner.busy)
        } footer: {
            Text("Anyone in the company, people or agents, can answer a card unless you narrow it here.")
        }
    }

    private func rulePicker(_ title: String, kind: (key: String, title: String), field: String, unset: String) -> some View {
        let rules = company.interactionResolverGovernance ?? [:]
        return SettingsPicker(title, selection: Binding(
            get: { AnswerRule.value(rules, kind: kind.key, field: field) },
            set: { value in
                Task {
                    await runner.run("Change who may answer") {
                        let next = AnswerRule.applying(rules, kind: kind.key, field: field, value: value)
                        _ = try await client.updateCompany(id: company.id, ["interactionResolverGovernance": .object(next.mapValues { .object($0) })])
                        await reload()
                    }
                }
            }
        )) {
            Text(unset).tag("")
            ForEach(AnswerRule.choices, id: \.key) { Text($0.title).tag($0.key) }
        }
        .accessibilityLabel("\(kind.title), \(title.lowercased())")
    }
}

// MARK: - Pause and archive

/// Its own page too, so "Pause the company" in search lands right on it.
struct CompanyStopSettingsView: View {
    let context: SettingsContext
    @State private var runner = SettingsRunner()

    var body: some View {
        SettingsScroll {
            if let client = context.client, let id = context.companyId {
                SettingsLoad { try await client.companyDetail(id: id) } content: { company, reload in
                    CompanyStopSections(client: client, company: company, runner: runner, reload: reload)
                }
            }
        }
        .settingsErrors(runner)
        .settingsPage("Pause or archive")
    }
}

private struct CompanyStopSections: View {
    let client: GSAMClient
    let company: CompanyDetail
    let runner: SettingsRunner
    let reload: () async -> Void
    @State private var person = ""
    @State private var reason = ""

    private var paused: Bool { company.status == "paused" }
    private var archived: Bool { company.status == "archived" }
    private var trimmedReason: String { reason.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var trimmedPerson: String { person.trimmingCharacters(in: .whitespaces) }

    var body: some View {
        SettingsSection {
            if paused {
                SettingsField(title: "Your name", text: $person)
                SettingsField(title: "Why it is starting again", text: $reason, lines: 1...4)
                SettingsActionButton(title: "Resume the company", runner: runner, question: "Resume \(company.name)?",
                                     message: "Routines start at their next time. Turn each connection back on under Connectors.", sensitive: true) {
                    try await client.resumeCompany(id: company.id, person: trimmedPerson, reason: trimmedReason)
                    reason = ""
                    await reload()
                }
                .disabled(trimmedPerson.isEmpty || trimmedReason.isEmpty || trimmedPerson.count > 200 || trimmedReason.count > 2000)
            } else if !archived {
                SettingsField(title: "Why (optional)", text: $reason, lines: 1...4)
                SettingsActionButton(title: "Pause the company", runner: runner, role: .destructive, question: "Pause \(company.name)?",
                                     message: "All running work, routines and connections stop at once. Nothing runs until someone resumes the company.", sensitive: true) {
                    try await client.pauseCompany(id: company.id, reason: trimmedReason)
                    reason = ""
                    await reload()
                }
                .disabled(trimmedReason.count > 2000)
            }
        } header: {
            Text(paused ? "Paused\(company.pausedAt.map { " since \($0.formatted(date: .abbreviated, time: .shortened))" } ?? "")" : "Pause")
        } footer: {
            Text(paused ? "Agents, routines and connections are stopped." : "Stops every agent, routine and connection straight away.")
        }

        SettingsSection {
            if archived {
                Text("This company is archived.").foregroundStyle(GS.mutedForeground)
            } else {
                SettingsActionButton(title: "Archive the company", runner: runner, role: .destructive, question: "Archive \(company.name)?",
                                     message: "It is hidden from everyone's list. Nothing is deleted.", sensitive: true) {
                    try await client.archiveCompany(id: company.id)
                    await reload()
                }
            }
        } header: {
            Text("Archive")
        } footer: {
            Text("Hides the company. Nothing is deleted.")
        }
    }
}

/// Picks one photo, shrinks it, and hands it to `work`.
struct PhotoPickButton: View {
    let title: String
    let runner: SettingsRunner
    var prepare: (Data) -> ChatUpload? = { .photo($0, name: "image") }
    let work: (ChatUpload) async throws -> Void
    @State private var picked: PhotosPickerItem?

    var body: some View {
        PhotosPicker(selection: $picked, matching: .images) {
            Text(title).multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
        }
        .disabled(runner.busy)
        .onChange(of: picked) { _, item in
            guard let item else { return }
            picked = nil
            Task {
                await runner.run(title) {
                    guard let data = try await item.loadTransferable(type: Data.self), let photo = prepare(data) else {
                        throw GSAMError.server(status: 0, message: "That photo could not be read. Choose another.")
                    }
                    try await work(photo)
                }
            }
        }
    }
}

/// Who leads the team: the agent that new chats, Ask, the widgets and Siri go to.
struct LeadSettingsView: View {
    let context: SettingsContext
    @State private var runner = SettingsRunner()

    var body: some View {
        SettingsScroll {
            if let client = context.client, let companyId = context.companyId {
                SettingsLoad {
                    async let agents = client.agents(companyId: companyId)
                    // Read again: this page may have changed it a moment ago.
                    async let companies = client.companies()
                    let team = try await agents.filter { $0.status != "terminated" }
                    return (team, team.lead(preferring: try await companies.first { $0.id == companyId }?.defaultChatAgentId)?.id)
                } content: { loaded, reload in
                    let (team, lead) = loaded
                    SettingsSection {
                        ForEach(team) { agent in row(agent, isLead: agent.id == lead, client: client, companyId: companyId, reload: reload) }
                    } footer: {
                        Text(context.canManage ? "New chats, Ask, the widgets and Siri go to your lead. It shares the work out to the others." : "Only an owner or admin can change the lead.")
                    }
                }
            }
        }
        .settingsErrors(runner)
        .settingsPage("Default lead")
        .sensoryFeedback(.selection, trigger: runner.busy) { was, _ in was }
    }

    private func row(_ agent: Agent, isLead: Bool, client: GSAMClient, companyId: String, reload: @escaping () async -> Void) -> some View {
        Button {
            Task {
                guard await runner.run("Change the lead", { try await client.makeLead(agent.id, companyId: companyId) }) else { return }
                NotificationRouter.shared.teamChanged += 1
                await reload()
            }
        } label: {
            HStack(spacing: GS.Space.m) {
                Avatar(name: agent.name, imagePath: agent.avatarPath, size: 40, live: agent.isWorking).settingsPicture(width: 40).accessibilityHidden(true)
                // A paused agent, or one still to be approved, cannot answer.
                SettingsFact(title: agent.name, detail: FirstRun.canWork(agent) ? agent.title : [agent.title, "Can't lead while it is paused or waiting for approval"].compactMap(\.self).joined(separator: " · "))
                Spacer(minLength: 0)
                Image(systemName: isLead ? "checkmark.circle.fill" : "circle")
                    .font(.title3)
                    .foregroundStyle(isLead ? GS.primary : GS.mutedForeground)
                    .contentTransition(.symbolEffect(.replace))
                    .accessibilityHidden(true)
            }
            .contentShape(Rectangle())
        }
        .foregroundStyle(GS.foreground)
        .disabled(!context.canManage || runner.busy || !FirstRun.canWork(agent))
        .allowsHitTesting(!isLead)
        .accessibilityAddTraits(isLead ? .isSelected : [])
    }
}
