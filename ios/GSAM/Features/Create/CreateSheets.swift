import SwiftUI

/// The shell every "New" and "Edit" sheet shares: Settings' glass cards, Cancel and Create in
/// the bar, what is still missing under the fields, and the server's answer
/// in plain words when it says no. The sheet stays open with what was typed.
struct CreateSheet<Fields: View>: View {
    let title: String
    /// The first required field left blank; Create waits until it is nil.
    let problem: String?
    let failure: String?
    let saving: Bool
    /// Something was typed: leaving asks first.
    let unsaved: Bool
    var action = "Create"
    let onCreate: () async -> Void
    @ViewBuilder let fields: () -> Fields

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
                ToolbarItem(placement: .cancellationAction) { CancelButton(unsaved: unsaved) }
                ToolbarItem(placement: .confirmationAction) {
                    if saving {
                        ProgressView()
                    } else {
                        Button(action) { Task { await onCreate() } }
                            .keyboardShortcut(.return)
                            .disabled(problem != nil)
                            .accessibilityHint(problem ?? "")
                    }
                }
            }
        }
        .presentationDetents([.large])
        .interactiveDismissDisabled(unsaved || saving)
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

/// The last thing on an edit form. It can be undone from the page, so it takes one tap.
private struct ArchiveSection: View {
    let noun: String
    let unsaved: Bool
    let isDisabled: Bool
    let archive: () async -> Void

    var body: some View {
        SettingsSection {
            Button("Archive this \(noun)", role: .destructive) { Task { await archive() } }
                .frame(maxWidth: .infinity, minHeight: GS.Size.control, alignment: .leading)
                .disabled(unsaved || isDisabled)
        } footer: {
            Text(unsaved ? "Save your changes first, or cancel them." : "It leaves your lists. Nothing is deleted, and you can bring it back.")
        }
    }
}

/// On the page of something archived.
struct ArchivedCard: View {
    let title: String
    let bringBack: () async throws -> Void
    @State private var isWorking = false
    @State private var failure: String?

    var body: some View {
        WSCard {
            GSAdaptiveStack(spacing: GS.Space.s) {
                SettingsLabel(title: "Archived", symbol: "archivebox", subtitle: "Not in your lists. Search still finds it.")
                    .font(GS.font(.body))
                    .frame(maxWidth: .infinity, alignment: .leading)
                BringBackButton(title: title, isWorking: isWorking, hint: "Puts it back in your lists") {
                    Task { _ = await attempt($isWorking, $failure, bringBack) }
                }
            }
            if let failure { Text(failure).font(GS.font(.footnote)).foregroundStyle(GS.destructive) }
        }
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
    @State private var choicesMissing = false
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
        CreateSheet(title: "New project", problem: problem, failure: failure, saving: saving, unsaved: CancelButton.typed(name, details), onCreate: create) {
            SettingsSection {
                TextField("Name", text: $name)
                    .font(GS.font(.body, .semibold))
                    .focused($focused)
                TextField("What is it for? (optional)", text: $details, axis: .vertical)
                    .lineLimit(3 ... 8)
            } footer: { MissingHint(problem: problem) }
            CreateCompanyPicker(session: session, companyId: $companyId)
            if choicesMissing { ChoicesMissing { await loadChoices() } }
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
        .task(id: companyId) { await loadChoices() }
    }

    private func loadChoices() async {
        let agents = await choices { try await session.client.agents(companyId: companyId) }
        guard !Task.isCancelled else { return }
        if let agents { self.agents = agents.filter { $0.status != "terminated" } }
        choicesMissing = agents == nil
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
        CreateSheet(title: "New goal", problem: problem, failure: failure, saving: saving, unsaved: CancelButton.typed(title, details), onCreate: create) {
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
    @State private var status: String
    @State private var contact = BusinessCard()
    /// Made, but its contact did not save: Create tries only the contact again.
    @State private var made: WSLink<WSOrganisation>?
    @State private var saving = false
    @State private var failure: String?
    @FocusState private var focused: Bool

    /// Starts in the group the list shows, such as Clients; a former client or All starts as a prospect.
    init(session: Session, status: String = "", onCreated: @escaping (WSLink<WSOrganisation>) -> Void) {
        self.session = session
        self.onCreated = onCreated
        _companyId = State(initialValue: session.companies.first?.id ?? "")
        _status = State(initialValue: Self.statuses.contains { $0.0 == status } ? status : "prospect")
    }

    private var problem: String? {
        let hasContact = contact != BusinessCard()
        return CreateCheck.problem([("the organisation's name", name)] + (hasContact ? [("the contact's name", contact.name)] : []))
    }

    var body: some View {
        CreateSheet(title: "New client", problem: problem, failure: failure, saving: saving, unsaved: CancelButton.typed(name, website) || contact != BusinessCard(), onCreate: create) {
            SettingsSection { ScanCardButton(onCard: fill) }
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
            SettingsSection("Contact (optional)") { ContactFields(contact: $contact) }
            CreateCompanyPicker(session: session, companyId: $companyId)
        }
        // Closed after the client was made without its contact: show the client.
        .onDisappear { if let made { onCreated(made) } }
    }

    /// The card's company and website go on the client, the rest on its contact.
    private func fill(_ card: BusinessCard) {
        if !card.company.isEmpty { name = card.company }
        if !card.website.isEmpty { website = card.website }
        contact = card.person
        if card.company.isEmpty { focused = true }
    }

    private func create() async {
        if made == nil {
            guard let company = session.companies.first(where: { $0.id == companyId }) else { return }
            made = await attempt($saving, $failure) {
                WSLink(company: company, item: try await session.client.createOrganisation(
                    companyId: company.id, name: name.trimmingCharacters(in: .whitespacesAndNewlines),
                    status: status, website: CreateCheck.optional(website)
                ))
            }
        }
        guard let link = made else { return }
        if CreateCheck.optional(contact.name) != nil {
            let saved = await attempt($saving, $failure) {
                try await session.client.createContact(contact, at: link)
            }
            guard saved != nil else {
                failure = "The client was added, but not its contact. \(failure ?? "") Tap Create to try the contact again."
                return
            }
        }
        made = nil
        onCreated(link)
    }
}

// MARK: Contact

private struct ContactFields: View {
    @Binding var contact: BusinessCard

    var body: some View {
        SettingsField(title: "Name", text: $contact.name).textContentType(.name)
        SettingsField(title: "Job title", text: $contact.role).textContentType(.jobTitle)
        SettingsField(title: "Email", text: $contact.email)
            .keyboardType(.emailAddress).textContentType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
        SettingsField(title: "Phone", text: $contact.phone).keyboardType(.phonePad).textContentType(.telephoneNumber)
    }
}

/// Someone new at a client you already have, or `editing` someone who is there.
struct ContactSheet: View {
    let link: WSLink<WSOrganisation>
    let session: Session
    var editing: WSContact?
    var onArchived: (WSContact) -> Void = { _ in }
    let onSaved: () -> Void
    @State private var contact: BusinessCard
    @State private var saving = false
    @State private var failure: String?

    init(link: WSLink<WSOrganisation>, session: Session, editing: WSContact? = nil,
         onArchived: @escaping (WSContact) -> Void = { _ in }, onSaved: @escaping () -> Void) {
        (self.link, self.session, self.editing, self.onArchived, self.onSaved) = (link, session, editing, onArchived, onSaved)
        _contact = State(initialValue: editing?.draft ?? BusinessCard())
    }

    private var problem: String? { CreateCheck.problem([("the contact's name", contact.name)]) }

    var body: some View {
        CreateSheet(title: editing == nil ? "New contact" : "Edit contact", problem: problem, failure: failure, saving: saving,
                    unsaved: contact != (editing?.draft ?? BusinessCard()), action: editing == nil ? "Create" : "Save") {
            let saved = await attempt($saving, $failure) {
                guard let editing else { _ = try await session.client.createContact(contact, at: link); return }
                let changes = editing.changes(to: contact)
                if !changes.isEmpty { _ = try await session.client.updateContact(editing.id, at: link, changes) }
            }
            if saved != nil { onSaved() }
        } fields: {
            if editing == nil { SettingsSection { ScanCardButton { contact = $0.person } } }
            SettingsSection {
                ContactFields(contact: $contact)
            } header: {
                Text(link.item.name)
            } footer: { MissingHint(problem: problem) }
            if let editing {
                ArchiveSection(noun: "contact", unsaved: contact != editing.draft, isDisabled: saving) {
                    if await attempt($saving, $failure, { try await session.client.archiveContact(editing.id, at: link, true) }) != nil { onArchived(editing) }
                }
            }
        }
    }
}

extension WSContact {
    var draft: BusinessCard {
        var card = BusinessCard()
        (card.name, card.role, card.email, card.phone) = (name, role ?? "", email ?? "", phone ?? "")
        return card
    }

    func changes(to card: BusinessCard) -> [String: JSONValue] {
        CreateCheck.changes([("name", name, card.name), ("role", role, card.role), ("email", email, card.email), ("phone", phone, card.phone)])
    }
}

// MARK: Edit project

struct ProjectDraft: Equatable {
    var name, details, status, lead, due: String

    init(_ project: WSProject) {
        name = project.name
        details = project.description ?? ""
        status = project.status ?? "backlog"
        lead = project.leadAgentId ?? ""
        due = String((project.targetDate ?? "").prefix(10))
    }

    func changes(from project: WSProject) -> [String: JSONValue] {
        let old = ProjectDraft(project)
        return CreateCheck.changes([
            ("name", old.name, name), ("description", old.details, details), ("status", old.status, status),
            ("leadAgentId", old.lead, lead), ("targetDate", old.due, due),
        ])
    }
}

struct EditProjectSheet: View {
    let link: WSLink<WSProject>
    let session: Session
    let onSaved: (WSProject) -> Void
    @State private var draft: ProjectDraft
    @State private var agents: [Agent] = []
    @State private var choicesMissing = false
    @State private var saving = false
    @State private var failure: String?

    init(link: WSLink<WSProject>, session: Session, onSaved: @escaping (WSProject) -> Void) {
        (self.link, self.session, self.onSaved) = (link, session, onSaved)
        _draft = State(initialValue: ProjectDraft(link.item))
    }

    private var problem: String? { CreateCheck.problem([("a name", draft.name)]) }

    var body: some View {
        CreateSheet(title: "Edit project", problem: problem, failure: failure, saving: saving,
                    unsaved: draft != ProjectDraft(link.item), action: "Save", onCreate: save) {
            SettingsSection {
                SettingsField(title: "Name", text: $draft.name)
                SettingsField(title: "What is it for?", text: $draft.details, lines: 2 ... 8)
            } footer: { MissingHint(problem: problem) }
            if choicesMissing { ChoicesMissing { await loadAgents() } }
            SettingsSection {
                SettingsPicker("Status", selection: $draft.status) {
                    ForEach(WSProject.statuses, id: \.self) { Text(WSProject.parts(of: $0).label).tag($0) }
                }
                SettingsPicker("Lead", selection: $draft.lead) {
                    Text("Nobody yet").tag("")
                    // The lead is there before the list is, and if they have left.
                    if !draft.lead.isEmpty, !agents.contains(where: { $0.id == draft.lead }) { Text("Current lead").tag(draft.lead) }
                    ForEach(agents) { Text($0.name).tag($0.id) }
                }
                DayRows(toggle: "Target date", label: "Finish by", day: $draft.due)
            }
            if link.item.archivedAt == nil {
                ArchiveSection(noun: "project", unsaved: draft != ProjectDraft(link.item), isDisabled: saving) {
                    if let project = await attempt($saving, $failure, { try await session.client.archiveProject(link.item.id, true) }) { onSaved(project) }
                }
            }
        }
        .task { await loadAgents() }
    }

    private func loadAgents() async {
        let agents = await choices { try await session.client.agents(companyId: link.company.id) }
        guard !Task.isCancelled else { return }
        if let agents { self.agents = agents.filter { $0.status != "terminated" } }
        choicesMissing = agents == nil
    }

    private func save() async {
        let changes = draft.changes(from: link.item)
        let saved = await attempt($saving, $failure) {
            changes.isEmpty ? link.item : try await session.client.updateProject(link.item.id, changes)
        }
        if let saved { onSaved(saved) }
    }
}

// MARK: Edit goal

struct GoalDraft: Equatable {
    var title, details, status, due: String

    init(_ goal: WSGoal) {
        title = goal.title
        details = goal.description ?? ""
        status = goal.status ?? "planned"
        due = String((goal.targetDate ?? "").prefix(10))
    }

    func changes(from goal: WSGoal) -> [String: JSONValue] {
        let old = GoalDraft(goal)
        return CreateCheck.changes([
            ("title", old.title, title), ("description", old.details, details), ("status", old.status, status), ("targetDate", old.due, due),
        ])
    }
}

struct EditGoalSheet: View {
    let goal: WSGoal
    let session: Session
    let onSaved: () -> Void
    @State private var draft: GoalDraft
    @State private var saving = false
    @State private var failure: String?

    init(goal: WSGoal, session: Session, onSaved: @escaping () -> Void) {
        (self.goal, self.session, self.onSaved) = (goal, session, onSaved)
        _draft = State(initialValue: GoalDraft(goal))
    }

    private var problem: String? { CreateCheck.problem([("a title", draft.title)]) }

    var body: some View {
        CreateSheet(title: "Edit goal", problem: problem, failure: failure, saving: saving,
                    unsaved: draft != GoalDraft(goal), action: "Save", onCreate: save) {
            SettingsSection {
                SettingsField(title: "Goal", text: $draft.title, lines: 1 ... 3)
                SettingsField(title: "How you will know it is done", text: $draft.details, lines: 2 ... 8)
            } footer: { MissingHint(problem: problem) }
            SettingsSection {
                SettingsPicker("Status", selection: $draft.status) {
                    // A draft waits for a person's yes; nothing goes back to it.
                    ForEach((goal.status == "draft" ? ["draft"] : []) + ["planned", "active", "achieved", "cancelled"], id: \.self) {
                        Text(WSGoal.parts(of: $0).label).tag($0)
                    }
                }
                DayRows(toggle: "Target date", label: "Reach it by", day: $draft.due)
            }
        }
    }

    private func save() async {
        let changes = draft.changes(from: goal)
        let saved = await attempt($saving, $failure) {
            if !changes.isEmpty { _ = try await session.client.updateGoal(goal.id, changes) }
        }
        if saved != nil { onSaved() }
    }
}

// MARK: Check in

/// How a goal is going: its number when it has one, a few words, and what is in the way.
struct CheckInDraft: Equatable {
    var number = "", note = "", blockers = ""

    init(_ goal: WSGoal) {
        number = goal.current?.formatted(.number.precision(.fractionLength(0 ... 6)).grouping(.never)) ?? ""
    }

    /// The number as this device writes it (3.5 or 3,5); nil when it is not one.
    var value: Double? { CreateCheck.optional(number).flatMap { try? Double($0, format: .number) } }

    /// One per line.
    var blockerList: [String] { blockers.split(whereSeparator: \.isNewline).compactMap { CreateCheck.optional(String($0)) } }

    /// What still has to be filled in. `last` is the number already on the goal.
    func problem(for goal: WSGoal, last: Double?) -> String? {
        if goal.takesNumber, CreateCheck.optional(number) != nil, value == nil { return "Write the number in figures." }
        if CreateCheck.optional(note) != nil { return nil }
        guard goal.takesNumber, blockerList.isEmpty else { return "Say how it is going." }
        return value == nil || value == last ? "Change the number, or say how it is going." : nil
    }
}

struct CheckInSheet: View {
    let goal: WSGoal
    let session: Session
    let onSaved: () -> Void
    @State private var draft: CheckInDraft
    /// The number on the goal, so trying again after a failed note never records it twice.
    @State private var last: Double?
    @State private var saving = false
    @State private var failure: String?

    init(goal: WSGoal, session: Session, onSaved: @escaping () -> Void) {
        (self.goal, self.session, self.onSaved) = (goal, session, onSaved)
        _draft = State(initialValue: CheckInDraft(goal))
        _last = State(initialValue: goal.current)
    }

    private var problem: String? { draft.problem(for: goal, last: last) }

    var body: some View {
        CreateSheet(title: "Check in", problem: problem, failure: failure, saving: saving,
                    unsaved: draft != CheckInDraft(goal), action: "Save", onCreate: save) {
            if goal.takesNumber {
                SettingsSection {
                    SettingsField(title: goal.unit.map { "\($0.prefix(1).uppercased() + $0.dropFirst()) now" } ?? "The number now", text: $draft.number)
                        .keyboardType(.numbersAndPunctuation)
                } footer: { if let line = goal.kpiLine { Text(line) } }
            }
            SettingsSection {
                SettingsField(title: "How is it going?", text: $draft.note, lines: 3 ... 10)
                SettingsField(title: "Is anything in the way? One on each line", text: $draft.blockers, lines: 1 ... 6)
            } footer: { MissingHint(problem: problem) }
        }
    }

    private func save() async {
        let saved = await attempt($saving, $failure) {
            if goal.takesNumber, let value = draft.value, value != last {
                try await session.client.setNumber(value, of: goal, on: TaskEditSheet.day(.now))
                last = value
            }
            if let note = CreateCheck.optional(draft.note) {
                try await session.client.checkIn(on: goal.id, note, blockers: draft.blockerList)
            }
        }
        if saved != nil { onSaved() }
    }
}

// MARK: Edit client

/// What a client's page lets a person change.
struct ClientDraft: Equatable {
    var name, website, phone, email, industry, country, status: String

    init(_ org: WSOrganisation) {
        name = org.name
        website = org.website.flatMap(CreateCheck.optional) ?? org.domain ?? ""
        phone = org.phone ?? ""
        email = org.email ?? ""
        industry = org.industry ?? ""
        country = org.country ?? ""
        status = org.status ?? ""
    }

    func changes(from org: WSOrganisation) -> [String: JSONValue] {
        let old = ClientDraft(org)
        // With no website of its own the field shows the domain, so that is what clearing it clears.
        let site = org.website.flatMap(CreateCheck.optional) == nil && CreateCheck.optional(website) == nil ? "domain" : "website"
        return CreateCheck.changes([
            ("name", old.name, name), (site, old.website, website), ("phone", old.phone, phone), ("email", old.email, email),
            ("industry", old.industry, industry), ("country", old.country, country), ("status", old.status, status),
        ])
    }
}

struct EditClientSheet: View {
    let link: WSLink<WSOrganisation>
    let session: Session
    let onSaved: () -> Void
    @State private var draft: ClientDraft
    @State private var saving = false
    @State private var failure: String?

    init(link: WSLink<WSOrganisation>, session: Session, onSaved: @escaping () -> Void) {
        (self.link, self.session, self.onSaved) = (link, session, onSaved)
        _draft = State(initialValue: ClientDraft(link.item))
    }

    private var problem: String? { CreateCheck.problem([("the organisation's name", draft.name)]) }

    var body: some View {
        CreateSheet(title: "Edit client", problem: problem, failure: failure, saving: saving,
                    unsaved: draft != ClientDraft(link.item), action: "Save", onCreate: save) {
            SettingsSection {
                SettingsField(title: "Name", text: $draft.name).textContentType(.organizationName)
                SettingsPicker("Status", selection: $draft.status) {
                    ForEach(NewClientSheet.statuses + [("former", "Former")], id: \.0) { Text($0.1).tag($0.0) }
                }
            } footer: { MissingHint(problem: problem) }
            SettingsSection("Get in touch") {
                SettingsField(title: "Phone", text: $draft.phone).keyboardType(.phonePad).textContentType(.telephoneNumber)
                SettingsField(title: "Email", text: $draft.email)
                    .keyboardType(.emailAddress).textContentType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                SettingsField(title: "Website", text: $draft.website)
                    .keyboardType(.URL).textContentType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
            }
            SettingsSection("About") {
                SettingsField(title: "Industry", text: $draft.industry)
                SettingsField(title: "Country", text: $draft.country).textContentType(.countryName)
            }
            if link.item.archivedAt == nil {
                ArchiveSection(noun: "client", unsaved: draft != ClientDraft(link.item), isDisabled: saving) {
                    if await attempt($saving, $failure, { try await session.client.archive(link, true) }) != nil { onSaved() }
                }
            }
        }
    }

    private func save() async {
        let saved = await attempt($saving, $failure) {
            let changes = draft.changes(from: link.item)
            if !changes.isEmpty { _ = try await session.client.updateOrganisation(link, changes) }
        }
        if saved != nil { onSaved() }
    }
}

// MARK: Deal

/// Search one company's organisations and pick one; there can be thousands.
struct ClientPickerSheet: View {
    let onPick: (WSOrganisation) -> Void
    @State private var model: ClientsModel
    @FocusState private var searchFocused: Bool
    @Environment(\.dismiss) private var dismiss

    init(session: Session, company: Company, onPick: @escaping (WSOrganisation) -> Void) {
        self.onPick = onPick
        _model = State(initialValue: ClientsModel(session: session, companies: [company], findsArchived: false))
    }

    var body: some View {
        NavigationStack {
            List {
                SearchField(text: $model.search, prompt: "Search clients", focused: $searchFocused)
                    .padding(.horizontal, 16)
                    .wsHeaderRow()
                if model.noMatch { GSNoMatch(title: "No clients match", message: "Try another word.") }
                ForEach(model.sections.flatMap(\.items)) { org in
                    Button { onPick(org); dismiss() } label: { WSClientRow(org: org, showsStatus: model.status.isEmpty) }
                        .wsRow()
                }
                if model.hasMore {
                    Button("Load more") { Task { await model.loadMore() } }.wsRow()
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(GS.background)
            .overlay {
                WSListOverlay(model: model, noun: "clients", isEmpty: model.sections.isEmpty && !model.noMatch,
                              emptySymbol: "building.2", emptyMessage: "Add one in Clients first.")
            }
            .navigationTitle("Choose a client")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .task(id: model.search) {
                if !model.search.isEmpty { try? await Task.sleep(for: .milliseconds(300)) }
                guard !Task.isCancelled else { return }
                await model.load()
            }
        }
    }
}

/// A deal on one pipeline's board. Its company is the pipeline's, so there is
/// no company picker; every deal needs a client.
struct NewDealSheet: View {
    let model: PipelineBoardModel
    let onCreated: (WSCase) -> Void
    @State private var title = ""
    @State private var summary = ""
    @State private var stageKey = ""
    @State private var client: WSOrganisation?
    @State private var choosing = false
    @State private var saving = false
    @State private var failure: String?
    @FocusState private var focused: Bool

    /// Deals start in an open stage, never a closed one.
    private var stages: [WSStage] { model.stages.filter { !["done", "cancelled"].contains($0.kind ?? "") } }

    private var problem: String? {
        CreateCheck.problem([("a title", title), ("a client", client?.id ?? "")])
    }

    var body: some View {
        CreateSheet(title: "New deal", problem: problem, failure: failure, saving: saving, unsaved: CancelButton.typed(title, summary), onCreate: create) {
            SettingsSection {
                TextField("Deal title", text: $title, axis: .vertical)
                    .font(GS.font(.body, .semibold))
                    .lineLimit(1 ... 3)
                    .focused($focused)
                TextField("Summary (optional)", text: $summary, axis: .vertical)
                    .lineLimit(3 ... 8)
            } footer: { MissingHint(problem: problem) }
            SettingsSection {
                Button { choosing = true } label: {
                    LabeledContent("Client") { Text(client?.name ?? "Choose") }
                }
                .foregroundStyle(GS.foreground)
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
        .sheet(isPresented: $choosing) {
            if let company = model.company {
                ClientPickerSheet(session: model.session, company: company) { client = $0 }
            }
        }
    }

    private func create() async {
        let deal = await attempt($saving, $failure) {
            try await model.session.client.createDeal(
                pipelineId: model.pipeline.id, title: title.trimmingCharacters(in: .whitespacesAndNewlines),
                organisationId: client?.id ?? "", stageKey: stageKey.isEmpty ? nil : stageKey,
                summary: CreateCheck.optional(summary)
            )
        }
        if let deal { onCreated(deal) }
    }
}

// MARK: The + button

/// The same New sheet, for the button on an empty list (`WSListOverlay`).
struct NewItemAction {
    let label: String
    let open: () -> Void
}

extension EnvironmentValues {
    @Entry var newItem: NewItemAction?
}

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
            .environment(\.newItem, isEnabled ? NewItemAction(label: label) { showing = true } : nil)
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
            .opens($opened, page: destination)
    }
}
