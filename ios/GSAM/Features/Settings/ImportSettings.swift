import CryptoKit
import Observation
import SwiftUI

// Import a company: pick a file, choose where it goes, read every change it
// would make, then agree to it. The preview comes from the server; nothing is
// written until "Import", and nothing of yours is overwritten unless chosen.

/// How an import should go.
struct ImportChoices: Equatable, Sendable {
    /// Nil makes a new company.
    var into: String?
    var newName = ""
    var agents = true
    var projects = true
    var tasks = true
    /// `rename` keeps both, `skip` keeps yours, `replace` overwrites yours.
    var clash = "rename"
    /// The company's own name, description, logo and hiring approval. Only asked for an existing one.
    var replacesDetails = false
    var startsPaused = true
    /// The adapter to use for agents whose own is not on this server, by slug.
    var adapters: [String: String] = [:]

    var overwrites: Bool { into != nil && (clash == "replace" || replacesDetails) }

    /// The import fields the preview and the import share.
    var fields: [String: JSONValue] {
        let name = newName.trimmingCharacters(in: .whitespacesAndNewlines)
        return [
            // Skills arrive with the agents that use them.
            "include": .object(["company": .bool(into == nil || replacesDetails), "agents": .bool(agents), "projects": .bool(projects),
                                "issues": .bool(tasks), "skills": .bool(agents)]),
            "target": into.map { .object(["mode": .string("existing_company"), "companyId": .string($0)]) }
                ?? .object(["mode": .string("new_company"), "newCompanyName": name.isEmpty ? .null : .string(name)]),
            "collisionStrategy": .string(clash),
        ]
    }

    var importFields: [String: JSONValue] {
        var fields = fields
        fields["pauseAutomations"] = .bool(startsPaused)
        if !adapters.isEmpty { fields["adapterOverrides"] = .object(adapters.mapValues { .object(["adapterType": .string($0)]) }) }
        return fields
    }
}

struct ImportPreview: Decodable, Equatable, Sendable {
    struct Agent: Decodable, Equatable, Sendable { let slug: String; let action: String; let plannedName: String; var existingAgentId: String? = nil }
    struct Project: Decodable, Equatable, Sendable { let slug: String; let action: String; let plannedName: String; var existingProjectId: String? = nil }
    struct Task: Decodable, Equatable, Sendable { let slug: String; let action: String; let plannedTitle: String; var reason: String? = nil }
    struct Plan: Decodable, Equatable, Sendable {
        let companyAction: String
        var agentPlans: [Agent] = []
        var projectPlans: [Project] = []
        var issuePlans: [Task] = []
    }

    var targetCompanyName: String? = nil
    let plan: Plan
    let manifest: CompanyPackage.Manifest
    var envInputs: [CompanyPackage.Input]? = nil
    var warnings: [String] = []
    var errors: [String] = []

    /// One thing the import does.
    struct Change: Equatable, Identifiable {
        enum Kind: Equatable { case new, renamed(String), kept, overwritten }
        let id: String
        let name: String
        let kind: Kind

        var words: String {
            switch kind {
            case .new: "New"
            case let .renamed(name): name.isEmpty ? "New, under another name. Yours stays as it is." : "New, as \(name). Yours stays as it is."
            case .kept: "Skipped. Yours stays as it is."
            case .overwritten: "Overwrites yours"
            }
        }
    }

    var agents: [Change] {
        plan.agentPlans.map { plan in
            Change(id: "agent-\(plan.slug)", name: manifest.agents.first { $0.slug == plan.slug }?.name ?? plan.plannedName,
                   kind: Self.kind(plan.action, exists: plan.existingAgentId != nil, as: plan.plannedName))
        }
    }

    var projects: [Change] {
        plan.projectPlans.map { plan in
            Change(id: "project-\(plan.slug)", name: manifest.projects?.first { $0.slug == plan.slug }?.name ?? plan.plannedName,
                   kind: Self.kind(plan.action, exists: plan.existingProjectId != nil, as: plan.plannedName))
        }
    }

    /// The server's plan leaves skills out, so they are matched here its way: by key or short name.
    func skills(have: [CompanySkill], clash: String) -> [Change] {
        (manifest.skills ?? []).map { skill in
            let exists = have.contains { $0.key == skill.key || $0.slug?.lowercased() == skill.slug.lowercased() }
            let kind: Change.Kind = !exists ? .new : clash == "replace" ? .overwritten : clash == "skip" ? .kept : .renamed("")
            return Change(id: "skill-\(skill.key)", name: skill.name ?? skill.slug, kind: kind)
        }
    }

    private static func kind(_ action: String, exists: Bool, as name: String) -> Change.Kind {
        switch action {
        case "skip": .kept
        case "update": .overwritten
        default: exists ? .renamed(name) : .new
        }
    }

    /// Settings that arrive without a value, for someone to fill in after.
    var toFillIn: [CompanyPackage.Input] { (envInputs ?? []).filter { !$0.hasValue } }

    /// Agents whose adapter this server does not offer; none when that is not known.
    func missingAdapters(offered: [ServerAdapter]) -> [CompanyPackage.Manifest.Agent] {
        let usable = Set(offered.filter { $0.disabled != true }.map(\.type))
        let coming = Set(plan.agentPlans.filter { $0.action != "skip" }.map(\.slug))
        guard !usable.isEmpty else { return [] }
        return manifest.agents.filter { agent in coming.contains(agent.slug) && agent.adapterType.map { !usable.contains($0) } ?? false }
    }
}

struct ImportResult: Decodable, Equatable, Sendable {
    struct Company: Decodable, Equatable, Sendable { let id: String; var name: String? = nil }
    struct Item: Decodable, Equatable, Sendable { var action: String? = nil }
    let company: Company
    var agents: [Item]? = nil
    var skills: [Item]? = nil
    var projects: [Item]? = nil
    var routines: [Item]? = nil
    var warnings: [String]? = nil

    /// "3 agents, 1 project": what arrived, not what was skipped.
    var words: String {
        let counts = [("agent", agents), ("skill", skills), ("project", projects), ("routine", routines)].compactMap { name, items -> String? in
            let count = (items ?? []).filter { $0.action != "skipped" }.count
            return count == 0 ? nil : "\(count) \(name)\(count == 1 ? "" : "s")"
        }
        return counts.isEmpty ? "Done." : "Brought in " + counts.formatted(.list(type: .and)) + "."
    }
}

// MARK: - Sending

extension GSAMClient {
    /// Larger files go up in parts, as on the website, so a dropped connection
    /// does not start them again.
    static let importPartsAbove = 48 * 1024 * 1024
    static let importPartSize = 32 * 1024 * 1024

    func importPreview(_ file: ChatUpload, _ choices: ImportChoices, partsAbove: Int = importPartsAbove, partSize: Int = importPartSize) async throws -> ImportPreview {
        if file.data.count > partsAbove {
            let transfer = try await uploadInParts(file.data, partSize: partSize)
            return try await change("POST", "/api/companies/import/transfers/\(transfer)/preview", choices.fields, timeout: 600)
        }
        return try await upload("/api/companies/import/preview", file: file, fileField: "package", fields: ["meta": try Self.meta(choices.fields)], timeout: 600)
    }

    /// Starts the import on the server and waits for it to finish there.
    func importCompany(_ file: ChatUpload, _ choices: ImportChoices, partsAbove: Int = importPartsAbove, partSize: Int = importPartSize) async throws -> ImportResult {
        let started: ImportJob
        if file.data.count > partsAbove {
            let transfer = try await uploadInParts(file.data, partSize: partSize)
            started = try await change("POST", "/api/companies/import/transfers/\(transfer)/apply", choices.importFields, query: ["async": "1"], timeout: 600)
        } else {
            started = try await upload("/api/companies/import", query: ["async": "1"], file: file, fileField: "package", fields: ["meta": try Self.meta(choices.importFields)], timeout: 600)
        }
        let result = try await finishedImport(started.job.id)
        agentsStore.clear()
        return result
    }

    private static func meta(_ fields: [String: JSONValue]) throws -> String { String(decoding: try JSONEncoder().encode(fields), as: UTF8.self) }

    /// The import runs on the server whatever happens to this phone's
    /// connection, so only the server's own word ends the wait.
    func finishedImport(_ id: String) async throws -> ImportResult {
        while true {
            do {
                let job = try await (send("GET", "/api/companies/import/jobs/\(id)") as ImportJob).job
                if job.status == "failed" { throw ImportStopped(message: job.error?.message ?? "The import stopped on the server.") }
                if job.status == "succeeded" {
                    if let result = job.importResult { return result }
                    if let company = job.result { return ImportResult(company: .init(id: company.companyId)) }
                    throw GSAMError.unreadableResponse
                }
            } catch GSAMError.server(404, _) {
                throw ImportStopped(message: "The server no longer knows this import. It may have restarted halfway.")
            } catch GSAMError.cannotReach {
            } catch let GSAMError.server(status, _) where status == 429 || status >= 500 {
            }
            try await Task.sleep(for: .seconds(1))
        }
    }

    /// Sends the parts the server does not have yet, and answers the transfer's id.
    private func uploadInParts(_ data: Data, partSize: Int) async throws -> String {
        func sum(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }
        let parts = stride(from: 0, to: data.count, by: partSize).map { data[data.startIndex + $0 ..< data.startIndex + min($0 + partSize, data.count)] }
        let made: ImportTransfer = try await change("POST", "/api/companies/import/transfers", [
            "totalBytes": .number(Double(data.count)), "zipSha256": .string(sum(data)), "partSizeBytes": .number(Double(partSize)),
            "parts": .array(parts.enumerated().map { .object(["index": .number(Double($0.offset)), "byteSize": .number(Double($0.element.count)), "sha256": .string(sum($0.element))]) }),
        ], timeout: 120)
        if made.alreadyCompleted == true {
            throw GSAMError.server(status: 409, message: "This exact file was already imported\(made.company?.name.map { " into \($0)" } ?? ""). Export it again to import it again.")
        }
        for index in made.missingParts ?? [] where parts.indices.contains(index) {
            let _: Ignored = try await send("PUT", "/api/companies/import/transfers/\(made.transferId)/parts/\(index)", rawBody: Data(parts[index]), contentType: "application/octet-stream", timeout: 600)
        }
        return made.transferId
    }
}

/// The import started and then did not finish.
struct ImportStopped: LocalizedError {
    let message: String
    var errorDescription: String? { "\(message) Some of it may already be there: check the company before you try again." }
}

private struct ImportTransfer: Decodable {
    let transferId: String
    var alreadyCompleted: Bool? = nil
    var missingParts: [Int]? = nil
    var company: ImportResult.Company? = nil
}

private struct ImportJob: Decodable {
    struct Job: Decodable {
        struct Failure: Decodable { let message: String }
        struct Landed: Decodable { let companyId: String }
        let id: String
        let status: String
        var error: Failure? = nil
        var result: Landed? = nil
        var importResult: ImportResult? = nil
    }
    let job: Job
}

// MARK: - The page's state

@MainActor
@Observable
final class ImportModel {
    enum Phase: Equatable { case idle, reading, importing, done(ImportResult) }

    let client: GSAMClient
    var choices: ImportChoices {
        didSet {
            guard choices.fields != oldValue.fields else { return }
            // What was shown is no longer what would happen.
            preview = nil
            choices.adapters = [:]
        }
    }
    private(set) var file: ChatUpload?
    private(set) var preview: ImportPreview?
    private(set) var skills: [ImportPreview.Change] = []
    private(set) var adapters: [ServerAdapter] = []
    private(set) var phase = Phase.idle
    var error: String?
    @ObservationIgnored let gate: SensitiveGate

    init(client: GSAMClient, choices: ImportChoices, gate: SensitiveGate = SensitiveGate()) {
        self.client = client
        self.choices = choices
        self.gate = gate
    }

    var busy: Bool { phase == .reading || phase == .importing }
    var ready: Bool { preview.map { $0.errors.isEmpty } ?? false }

    /// A picked file, checked before it leaves the phone.
    func pick(_ result: Result<URL, Error>) {
        do {
            let url = try result.get()
            let opened = url.startAccessingSecurityScopedResource()
            defer { if opened { url.stopAccessingSecurityScopedResource() } }
            choose(name: url.lastPathComponent, data: try Data(contentsOf: url, options: .mappedIfSafe))
        } catch { self.error = "That file could not be read. Try saving it to Files first." }
    }

    func choose(name: String, data: Data) {
        guard name.lowercased().hasSuffix(".zip"), data.starts(with: [0x50, 0x4B, 0x03, 0x04]) else {
            error = "Choose a company file exported from GSAM. It ends in .zip."
            return
        }
        guard data.count <= 1024 * 1024 * 1024 else {
            error = "That file is over 1 GB, the most the server takes."
            return
        }
        file = ChatUpload(data: data, filename: name, contentType: "application/zip")
        preview = nil
    }

    func look() async {
        guard let file, !busy else { return }
        phase = .reading
        defer { phase = .idle }
        do { try await read(file) } catch { self.error = reason(error) }
    }

    private func read(_ file: ChatUpload) async throws {
        let asked = choices
        async let offered = try? client.adapters()
        let preview = try await client.importPreview(file, asked)
        // Without the list of skills nobody could tell which are overwritten.
        let have: [CompanySkill] = if let id = asked.into, asked.agents { try await client.skills(companyId: id) } else { [] }
        adapters = await offered ?? []
        skills = asked.agents ? preview.skills(have: have, clash: asked.clash) : []
        for agent in preview.missingAdapters(offered: adapters) where choices.adapters[agent.slug] == nil {
            let usable = adapters.filter { $0.disabled != true }.map(\.type)
            choices.adapters[agent.slug] = usable.contains("claude_local") ? "claude_local" : usable.first
        }
        self.preview = preview
    }

    /// What to say before it starts: every thing of yours it would overwrite, by name.
    var warning: SettingsWarning? {
        guard let preview else { return nil }
        let place = choices.into == nil ? "a new company" : preview.targetCompanyName ?? "this company"
        let lost = overwritten
        guard !lost.isEmpty else {
            return SettingsWarning(title: "Import into \(place)?", message: "Nothing you already have is overwritten.", confirm: "Import")
        }
        return SettingsWarning(title: "Overwrite what you have in \(place)?",
                               message: "This replaces \(lost.formatted(.list(type: .and))). It cannot be undone.", confirm: "Overwrite and import")
    }

    var overwritten: [String] {
        guard let preview else { return [] }
        let company = preview.plan.companyAction == "update" ? ["the company's name, description, logo and hiring approval"] : []
        return company + (preview.agents + preview.projects + skills).filter { $0.kind == .overwritten }.map(\.name)
    }

    func start() async {
        guard let file, ready, !busy else { return }
        phase = .importing
        guard await gate.allow("Import a company") else { phase = .idle; return }
        do {
            // Someone may have added an agent with the same name since: look
            // again, and stop when more would be overwritten than was shown.
            if choices.overwrites {
                let shown = (preview, skills)
                try await read(file)
                guard shown == (preview, skills) else {
                    phase = .idle
                    error = "The company changed since you looked, so nothing was imported. Read the changes again."
                    return
                }
            }
            phase = .done(try await client.importCompany(file, choices))
        } catch {
            phase = .idle
            self.error = reason(error)
        }
    }

    private func reason(_ error: Error) -> String {
        error is CancellationError ? "Stopped waiting. The import may still finish on the server." : settingsReason(error)
    }
}

// MARK: - The page

struct ImportCompanyView: View {
    let context: SettingsContext
    @State private var model: ImportModel?

    var body: some View {
        SettingsScroll {
            if let model { ImportForm(context: context, model: model) }
            else { SettingsSection { Text("Your role can't import a company. Ask an owner or admin.").foregroundStyle(GS.mutedForeground) } }
        }
        .settingsPage("Import a company")
        .onAppear {
            guard model == nil, let client = context.client, let id = context.companyId, context.canManage else { return }
            // Only the instance's operators may make a new company.
            model = ImportModel(client: client, choices: ImportChoices(into: context.access.instanceAdmin ? nil : id))
        }
        #if DEBUG
        .task {
            guard let page = DemoMode.pageId, page == "importPreview" || page == "importReplace", let model else { return }
            if page == "importReplace" { model.choices.into = context.companyId; model.choices.clash = "replace" }
            model.choose(name: "fernway.zip", data: Data([0x50, 0x4B, 0x03, 0x04]))
            await model.look()
        }
        #endif
    }
}

private struct ImportForm: View {
    let context: SettingsContext
    @Bindable var model: ImportModel
    @State private var picking = false
    @State private var warning: SettingsWarning?

    var body: some View {
        Group {
            if case let .done(result) = model.phase { finished(result) } else {
                source
                if model.file != nil { destination }
                if let preview = model.preview { changes(preview); go }
            }
        }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.zip]) { model.pick($0) }
        .alert("Not done", isPresented: Binding(get: { model.error != nil }, set: { if !$0 { model.error = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(model.error ?? "") }
    }

    private var source: some View {
        SettingsSection {
            if let file = model.file {
                SettingsFact(title: file.filename, detail: Int64(file.data.count).formatted(.byteCount(style: .file)))
            }
            Button(model.file == nil ? "Choose a file" : "Choose another file") { picking = true }.disabled(model.busy)
        } header: {
            Text("File")
        } footer: {
            Text("A .zip exported from GSAM. Only import one from someone you trust: its agents bring their own instructions and permissions.")
        }
    }

    private var destination: some View {
        SettingsSection {
            if context.access.instanceAdmin {
                SettingsPicker("Where it goes", selection: $model.choices.into) {
                    Text("A new company").tag(String?.none)
                    // Not its name: a long one is cut off in the menu at large text sizes.
                    if let company = context.company { Text("This company").tag(Optional(company.id)) }
                }
            } else if let company = context.company {
                SettingsFact(title: "Where it goes", value: company.name)
            }
            if model.choices.into == nil {
                SettingsField(title: "Name (optional)", text: $model.choices.newName, prompt: "As in the file")
            } else {
                SettingsPicker("If you already have one", selection: $model.choices.clash) {
                    Text("Keep both").tag("rename")
                    Text("Keep yours").tag("skip")
                    Text("Overwrite yours").tag("replace")
                }
                Toggle("Overwrite the company's name, logo and details", isOn: $model.choices.replacesDetails)
            }
            Toggle("Agents and skills", isOn: $model.choices.agents)
            Toggle("Projects", isOn: $model.choices.projects)
            Toggle("Tasks and routines", isOn: $model.choices.tasks)
            Toggle("Start agents and routines paused", isOn: $model.choices.startsPaused)
            Button { Task { await model.look() } } label: {
                HStack {
                    Text("See what will change").font(GS.font(.body, .semibold))
                    Spacer()
                    if model.phase == .reading { ProgressView() }
                }
                .contentShape(Rectangle())
            }
        } header: {
            Text("How")
        } footer: {
            Text("Nothing changes until you have read what will happen and agreed.")
        }
        .disabled(model.busy)
    }

    @ViewBuilder
    private func changes(_ preview: ImportPreview) -> some View {
        PackageNotes(title: "Why it can't be imported", notes: preview.errors)

        SettingsSection {
            switch preview.plan.companyAction {
            case "create": SettingsFact(title: newName(preview), detail: "New company")
            case "update": row(.init(id: "company", name: "\(preview.targetCompanyName ?? "Company"): name, description, logo and hiring approval", kind: .overwritten))
            default: SettingsFact(title: preview.targetCompanyName ?? "Company", detail: "Its name, logo and details stay as they are.")
            }
        } header: {
            Text("What will change")
        }
        list("Agents", preview.agents)
        list("Skills", model.skills)
        list("Projects", preview.projects)
        list("Tasks and routines", preview.plan.issuePlans.map { .init(id: "task-\($0.slug)", name: $0.plannedTitle, kind: $0.action == "skip" ? .kept : .new) },
             note: "Always added as new, so importing the same file twice makes two of each.")

        let missing = preview.missingAdapters(offered: model.adapters)
        if !missing.isEmpty {
            SettingsSection {
                ForEach(missing, id: \.slug) { agent in
                    SettingsPicker(agent.name, selection: Binding(get: { model.choices.adapters[agent.slug] ?? "" }, set: { model.choices.adapters[agent.slug] = $0 })) {
                        ForEach(model.adapters.filter { $0.disabled != true }) { Text($0.label ?? $0.type).tag($0.type) }
                    }
                }
            } header: {
                Text("What runs them")
            } footer: {
                Text("These agents ran on something this server doesn't have. Choose what they use here.")
            }
        }
        if !preview.toFillIn.isEmpty {
            SettingsSection {
                ForEach(preview.toFillIn, id: \.label) { Text($0.label).font(GS.font(.footnote, .medium)) }
            } header: {
                Text("To fill in afterwards")
            } footer: {
                Text("A file never carries secrets. Add these under each agent's variables.")
            }
        }
        // What is overwritten is already named above.
        PackageNotes(title: "Good to know", notes: preview.warnings.filter { !$0.hasSuffix("will be overwritten by import.") })
    }

    /// Long lists open on a tap; anything overwritten is always in view.
    @ViewBuilder
    private func list(_ title: String, _ changes: [ImportPreview.Change], note: String? = nil) -> some View {
        if !changes.isEmpty {
            let lost = changes.filter { $0.kind == .overwritten }
            let rest = changes.filter { $0.kind != .overwritten }
            SettingsSection {
                ForEach(lost) { row($0) }
                if rest.count > 8 {
                    DisclosureGroup("\(rest.count.formatted()) \(lost.isEmpty ? "" : "more ")added or kept") { LazyVStack(alignment: .leading, spacing: GS.Space.m) { ForEach(rest) { row($0) } }.padding(.top, GS.Space.s) }
                } else {
                    ForEach(rest) { row($0) }
                }
            } header: {
                Text("\(title) (\(changes.count.formatted()))")
            } footer: {
                if let note { Text(note) }
            }
        }
    }

    private func row(_ change: ImportPreview.Change) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(change.name).font(GS.font(.body, .semibold)).foregroundStyle(GS.foreground)
            Text(change.words).font(GS.font(.caption, change.kind == .overwritten ? .semibold : .regular))
                .foregroundStyle(change.kind == .overwritten ? GS.destructive : GS.mutedForeground)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private func newName(_ preview: ImportPreview) -> String {
        let typed = model.choices.newName.trimmingCharacters(in: .whitespacesAndNewlines)
        return typed.isEmpty ? preview.manifest.company?.name ?? "Imported company" : typed
    }

    private var go: some View {
        SettingsSection {
            Button(role: model.overwritten.isEmpty ? nil : .destructive) { warning = model.warning } label: {
                HStack {
                    Text("Import").font(GS.font(.body, .semibold))
                    Spacer()
                    if model.phase == .importing { ProgressView() }
                }
                .contentShape(Rectangle())
            }
            .disabled(!model.ready || model.busy)
            .settingsWarning($warning) { _ in Task { await model.start() } }
        } footer: {
            Text(model.phase == .importing ? "Importing. It carries on at the server if you leave this page." : model.choices.startsPaused
                ? "Agents and routines arrive paused. Start each one when you are ready." : "Agents and routines start working as soon as they arrive.")
        }
    }

    private func finished(_ result: ImportResult) -> some View {
        Group {
            SettingsSection {
                Label("Import finished", systemImage: "checkmark.circle.fill").font(GS.font(.headline, .semibold))
                Text(result.words)
                if model.choices.startsPaused { Text("Agents and routines are paused. Start each one from its own page.").foregroundStyle(GS.mutedForeground) }
                Button(result.company.name.map { "Go to \($0)" } ?? "Done") { Task { await context.companiesChanged(result.company.id) } }
            }
            PackageNotes(title: "Good to know", notes: result.warnings ?? [])
        }
        .onAppear { AccessibilityNotification.Announcement("Import finished").post() }
    }
}
