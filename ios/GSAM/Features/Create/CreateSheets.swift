import SwiftUI

/// The shell every "New" sheet shares: Settings' glass cards, Cancel and Create in
/// the bar, what is still missing under the fields, and the server's answer
/// in plain words when it says no. The sheet stays open with what was typed.
struct CreateSheet<Fields: View>: View {
    let title: String
    /// The first required field left blank; Create waits until it is nil.
    let problem: String?
    let failure: String?
    let saving: Bool
    let onCreate: () async -> Void
    @ViewBuilder let fields: () -> Fields
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            SettingsScroll {
                fields()
                if let failure {
                    SettingsSection {
                        Label(failure, systemImage: "exclamationmark.triangle.fill")
                            .font(GS.font(.subheadline, .medium))
                            .foregroundStyle(GS.destructive)
                    }
                }
            }
            .font(GS.font(.body))
            .tint(GS.primary)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    if saving {
                        ProgressView()
                    } else {
                        Button("Create") { Task { await onCreate() } }
                            .disabled(problem != nil)
                            .accessibilityHint(problem ?? "")
                    }
                }
            }
        }
        .presentationDetents([.large])
    }
}

/// Which company a new item goes in, shown only with more than one.
struct CreateCompanyPicker: View {
    let session: Session
    @Binding var companyId: String

    var body: some View {
        if session.companies.count > 1 {
            SettingsSection("Company") {
                SettingsPicker("Company", selection: $companyId) {
                    ForEach(session.companies) { Text($0.name).tag($0.id) }
                }
            }
        }
    }
}

/// The required-field hint under a sheet's first section.
private struct MissingHint: View {
    let problem: String?
    var body: some View {
        if let problem { Text(problem) }
    }
}

/// Runs one create: Create spins, a failure stays on the sheet.
@MainActor
private func attempt<Item>(_ saving: Binding<Bool>, _ failure: Binding<String?>, _ work: () async throws -> Item) async -> Item? {
    saving.wrappedValue = true
    defer { saving.wrappedValue = false }
    do {
        let item = try await work()
        failure.wrappedValue = nil
        return item
    } catch {
        failure.wrappedValue = error.localizedDescription
        return nil
    }
}

// MARK: Project

struct NewProjectSheet: View {
    let session: Session
    let onCreated: (WSLink<WSProject>) -> Void
    @State private var companyId: String
    @State private var name = ""
    @State private var details = ""
    @State private var leadAgentId = ""
    @State private var agents: [Agent] = []
    @State private var saving = false
    @State private var failure: String?
    @FocusState private var focused: Bool

    init(session: Session, onCreated: @escaping (WSLink<WSProject>) -> Void) {
        self.session = session
        self.onCreated = onCreated
        _companyId = State(initialValue: session.companies.first?.id ?? "")
    }

    private var problem: String? { CreateCheck.problem([("a name", name)]) }

    var body: some View {
        CreateSheet(title: "New project", problem: problem, failure: failure, saving: saving, onCreate: create) {
            SettingsSection {
                TextField("Name", text: $name)
                    .font(GS.font(.body, .semibold))
                    .focused($focused)
                TextField("What is it for? (optional)", text: $details, axis: .vertical)
                    .lineLimit(3 ... 8)
            } footer: { MissingHint(problem: problem) }
            CreateCompanyPicker(session: session, companyId: $companyId)
            SettingsSection {
                SettingsPicker("Lead", selection: $leadAgentId) {
                    Text("Nobody yet").tag("")
                    ForEach(agents) { Text($0.name).tag($0.id) }
                }
            } footer: {
                Text("The lead agent plans the work and keeps it moving.")
            }
        }
        .onAppear { focused = true }
        .onChange(of: companyId) { leadAgentId = "" }
        .task(id: companyId) {
            agents = ((try? await session.client.agents(companyId: companyId)) ?? []).filter { $0.status != "terminated" }
        }
    }

    private func create() async {
        guard let company = session.companies.first(where: { $0.id == companyId }) else { return }
        let project = await attempt($saving, $failure) {
            try await session.client.createProject(
                companyId: company.id, name: name.trimmingCharacters(in: .whitespacesAndNewlines),
                description: CreateCheck.optional(details), leadAgentId: leadAgentId.isEmpty ? nil : leadAgentId
            )
        }
        if let project { onCreated(WSLink(company: company, item: project)) }
    }
}

// MARK: Goal

struct NewGoalSheet: View {
    let session: Session
    let onCreated: (WSLink<WSGoal>) -> Void
    @State private var companyId: String
    @State private var title = ""
    @State private var details = ""
    @State private var saving = false
    @State private var failure: String?
    @FocusState private var focused: Bool

    init(session: Session, onCreated: @escaping (WSLink<WSGoal>) -> Void) {
        self.session = session
        self.onCreated = onCreated
        _companyId = State(initialValue: session.companies.first?.id ?? "")
    }

    private var problem: String? { CreateCheck.problem([("a title", title)]) }

    var body: some View {
        CreateSheet(title: "New goal", problem: problem, failure: failure, saving: saving, onCreate: create) {
            SettingsSection {
                TextField("What do you want to achieve?", text: $title, axis: .vertical)
                    .font(GS.font(.body, .semibold))
                    .lineLimit(1 ... 3)
                    .focused($focused)
                TextField("How you will know it is done (optional)", text: $details, axis: .vertical)
                    .lineLimit(3 ... 8)
            } footer: { MissingHint(problem: problem) }
            CreateCompanyPicker(session: session, companyId: $companyId)
        }
        .onAppear { focused = true }
    }

    private func create() async {
        guard let company = session.companies.first(where: { $0.id == companyId }) else { return }
        let goal = await attempt($saving, $failure) {
            try await session.client.createGoal(
                companyId: company.id, title: title.trimmingCharacters(in: .whitespacesAndNewlines),
                description: CreateCheck.optional(details)
            )
        }
        if let goal { onCreated(WSLink(company: company, item: goal)) }
    }
}

// MARK: Client

struct NewClientSheet: View {
    static let statuses = [("target", "Target"), ("prospect", "Prospect"), ("client", "Client")]

    let session: Session
    let onCreated: (WSLink<WSOrganisation>) -> Void
    @State private var companyId: String
    @State private var name = ""
    @State private var website = ""
    @State private var status = "prospect"
    @State private var saving = false
    @State private var failure: String?
    @FocusState private var focused: Bool

    init(session: Session, onCreated: @escaping (WSLink<WSOrganisation>) -> Void) {
        self.session = session
        self.onCreated = onCreated
        _companyId = State(initialValue: session.companies.first?.id ?? "")
    }

    private var problem: String? { CreateCheck.problem([("the organisation's name", name)]) }

    var body: some View {
        CreateSheet(title: "New client", problem: problem, failure: failure, saving: saving, onCreate: create) {
            SettingsSection {
                TextField("Organisation name", text: $name)
                    .font(GS.font(.body, .semibold))
                    .textContentType(.organizationName)
                    .focused($focused)
                TextField("Website (optional)", text: $website)
                    .keyboardType(.URL)
                    .textContentType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            } footer: { MissingHint(problem: problem) }
            SettingsSection {
                Picker("Status", selection: $status) {
                    ForEach(Self.statuses, id: \.0) { Text($0.1).tag($0.0) }
                }
                .pickerStyle(.segmented)
                .sensoryFeedback(.selection, trigger: status)
            }
            CreateCompanyPicker(session: session, companyId: $companyId)
        }
        .onAppear { focused = true }
    }

    private func create() async {
        guard let company = session.companies.first(where: { $0.id == companyId }) else { return }
        let org = await attempt($saving, $failure) {
            try await session.client.createOrganisation(
                companyId: company.id, name: name.trimmingCharacters(in: .whitespacesAndNewlines),
                status: status, website: CreateCheck.optional(website)
            )
        }
        if let org { onCreated(WSLink(company: company, item: org)) }
    }
}

// MARK: Deal

/// A deal on one pipeline's board. Its company is the pipeline's, so there is
/// no company picker; every deal needs a client.
struct NewDealSheet: View {
    let model: PipelineBoardModel
    let onCreated: (WSCase) -> Void
    @State private var title = ""
    @State private var summary = ""
    @State private var organisationId = ""
    @State private var stageKey = ""
    @State private var clients: LoadState<[WSOrganisation]> = .loading
    @State private var saving = false
    @State private var failure: String?
    @FocusState private var focused: Bool

    /// Deals start in an open stage, never a closed one.
    private var stages: [WSStage] { model.stages.filter { !["done", "cancelled"].contains($0.kind ?? "") } }

    private var problem: String? {
        CreateCheck.problem([("a title", title), ("a client", organisationId)])
    }

    var body: some View {
        CreateSheet(title: "New deal", problem: problem, failure: failure, saving: saving, onCreate: create) {
            SettingsSection {
                TextField("Deal title", text: $title, axis: .vertical)
                    .font(GS.font(.body, .semibold))
                    .lineLimit(1 ... 3)
                    .focused($focused)
                TextField("Summary (optional)", text: $summary, axis: .vertical)
                    .lineLimit(3 ... 8)
            } footer: { MissingHint(problem: problem) }
            SettingsSection {
                switch clients {
                case .loading:
                    LabeledContent("Client") { ProgressView() }
                case let .failed(message):
                    Label(message, systemImage: "wifi.exclamationmark").foregroundStyle(GS.destructive)
                case let .loaded(orgs) where orgs.isEmpty:
                    Text("This company has no clients yet. Add one in Clients first.")
                        .foregroundStyle(GS.mutedForeground)
                case let .loaded(orgs):
                    SettingsPicker("Client", selection: $organisationId) {
                        Text("Choose").tag("")
                        ForEach(orgs) { Text($0.name).tag($0.id) }
                    }
                }
                if !stages.isEmpty {
                    SettingsPicker("Stage", selection: $stageKey) {
                        ForEach(stages) { Text($0.name).tag($0.key) }
                    }
                }
            } footer: {
                Text("It goes on the \(model.pipeline.name) board.")
            }
        }
        .onAppear {
            focused = true
            if stageKey.isEmpty { stageKey = stages.first?.key ?? "" }
        }
        .task { await loadClients() }
    }

    private func loadClients() async {
        guard let company = model.company else { return }
        do {
            let orgs = try await model.session.client.wsOrganisations(companyId: company.id)
            clients = .loaded(orgs.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending })
        } catch {
            clients = .failed(message: error.localizedDescription)
        }
    }

    private func create() async {
        let deal = await attempt($saving, $failure) {
            try await model.session.client.createDeal(
                pipelineId: model.pipeline.id, title: title.trimmingCharacters(in: .whitespacesAndNewlines),
                organisationId: organisationId, stageKey: stageKey.isEmpty ? nil : stageKey,
                summary: CreateCheck.optional(summary)
            )
        }
        if let deal { onCreated(deal) }
    }
}

// MARK: The + button

/// A list screen's "+": opens its New sheet, then refreshes the list and
/// opens what was made.
struct NewItemButton<Item: Hashable, Sheet: View, Destination: View>: ViewModifier {
    let label: String
    var isEnabled = true
    let reload: () async -> Void
    @ViewBuilder let sheet: (_ created: @escaping (Item) -> Void) -> Sheet
    @ViewBuilder let destination: (Item) -> Destination
    @State private var showing = false
    @State private var opened: Item?

    func body(content: Content) -> some View {
        content
            .toolbar {
                if isEnabled {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { showing = true } label: { Image(systemName: "plus") }
                            .accessibilityLabel(label)
                    }
                }
            }
            #if DEBUG
            .onAppear {
                if DemoMode.opensNewItem { DemoMode.opensNewItem = false; showing = true }
            }
            #endif
            .sheet(isPresented: $showing) {
                sheet { item in
                    showing = false
                    opened = item
                    Task { await reload() }
                }
            }
            .navigationDestination(item: $opened, destination: destination)
    }
}
