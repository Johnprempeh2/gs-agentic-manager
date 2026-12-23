import SwiftUI

// Export the company: choose what, read what will be in it, make the file,
// share it. The file is on the phone only while the share sheet is open.

/// The finished file, in a folder of its own.
struct ExportFile: Identifiable {
    let id = UUID()
    let url: URL

    static var folder: URL { FileManager.default.temporaryDirectory.appending(path: "company-export") }

    init(_ data: Data, name: String) throws {
        Self.sweep()
        let safe = name.replacingOccurrences(of: "[^A-Za-z0-9._-]", with: "-", options: .regularExpression)
        try FileManager.default.createDirectory(at: Self.folder, withIntermediateDirectories: true)
        url = Self.folder.appending(path: "\(safe.isEmpty ? "company" : safe).zip")
        try data.write(to: url, options: [.atomic, .completeFileProtection])
    }

    /// Also when the app opens: it may have been closed with the sheet up.
    static func sweep() { try? FileManager.default.removeItem(at: folder) }
}

struct ExportFidelity: Decodable, Sendable {
    struct Warning: Decodable, Sendable { let message: String }
    var warnings: [Warning] = []
}

extension GSAMClient {
    private func exportFields(_ parts: Set<PackagePart>) -> [String: JSONValue] {
        ["include": .object(["company": .bool(true), "agents": .bool(true), "projects": .bool(true),
                             "issues": .bool(!parts.isDisjoint(with: [.tasks, .routines])), "skills": .bool(parts.contains(.skills))])]
    }

    func exportPreview(companyId: String, parts: Set<PackagePart>) async throws -> CompanyPackage {
        try await change("POST", "/api/companies/\(companyId)/exports/preview", exportFields(parts), timeout: 300)
    }

    /// Only the files named: what was shown is what is made.
    func exportCompany(companyId: String, parts: Set<PackagePart>, paths: [String]) async throws -> CompanyPackage {
        var fields = exportFields(parts)
        fields["selectedFiles"] = .strings(paths)
        return try await change("POST", "/api/companies/\(companyId)/exports", fields, timeout: 600)
    }

    func exportLeavesOut(companyId: String) async -> [String] {
        let report: ExportFidelity? = try? await send("GET", "/api/companies/\(companyId)/export/fidelity")
        return report?.warnings.map(\.message) ?? []
    }

    /// The share sheet's file, with no secret in it.
    func exportFile(companyId: String, parts: Set<PackagePart>, paths: [String], includingValues: Bool) async throws -> ExportFile {
        let package = try await exportCompany(companyId: companyId, parts: parts, paths: paths)
        return try ExportFile(try package.zipped(includingValues: includingValues), name: package.rootPath)
    }
}

struct ExportCompanyView: View {
    let context: SettingsContext
    @State private var parts = PackagePart.usual
    @State private var package: CompanyPackage?
    @State private var leavesOut: [String] = []
    @State private var includesValues = false
    @State private var file: ExportFile?
    @State private var runner = SettingsRunner()

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.company, context.canManage {
                choose(client, company)
                if let package { contents(package); make(package, client, company) }
            } else {
                SettingsSection { Text("Your role can't export this company. Ask an owner or admin.").foregroundStyle(GS.mutedForeground) }
            }
        }
        .settingsErrors(runner)
        .settingsPage("Export the company")
        .sheet(item: $file, onDismiss: ExportFile.sweep) { file in
            ShareSheet(items: [file.url]) { _ in self.file = nil }.presentationDetents([.medium, .large])
        }
        #if DEBUG
        .task { if DemoMode.pageId == "exportPreview", let client = context.client, let company = context.company { await look(client, company) } }
        #endif
    }

    private func choose(_ client: GSAMClient, _ company: Company) -> some View {
        SettingsSection {
            ForEach(PackagePart.allCases) { part in
                Toggle(part.title, isOn: Binding(get: { parts.contains(part) }, set: { on in
                    if on { parts.insert(part) } else { parts.remove(part) }
                    package = nil
                }))
                .disabled(runner.busy || part == .attachments && parts.isDisjoint(with: [.tasks, .routines]))
            }
            Button { Task { await look(client, company) } } label: {
                HStack {
                    Text("See what will be in it").font(GS.font(.body, .semibold))
                    Spacer()
                    if runner.busy, package == nil { ProgressView() }
                }
                .contentShape(Rectangle())
            }
            .disabled(runner.busy)
        } header: {
            Text("What to export")
        } footer: {
            Text("Tasks and routines can be large, so they start off. Attachments go with their tasks.")
        }
    }

    private func look(_ client: GSAMClient, _ company: Company) async {
        await runner.run("See what will be in it") {
            async let out = client.exportLeavesOut(companyId: company.id)
            package = try await client.exportPreview(companyId: company.id, parts: parts)
            leavesOut = await out
        }
    }

    @ViewBuilder
    private func contents(_ package: CompanyPackage) -> some View {
        SettingsSection {
            SettingsFact(title: "Company", detail: "Name, description, logo and hiring approval")
            ForEach(PackagePart.allCases.filter(sends)) { part in
                SettingsFact(title: part.title, detail: Self.detail(part), value: package.count(part).formatted())
            }
        } header: {
            Text("What is in the file")
        } footer: {
            Text("This is private. Anyone who gets the file can read all of it, including anything typed into instructions, tasks or comments, even a password.")
        }

        let values = (package.manifest.envInputs ?? []).filter(\.hasValue)
        if !values.isEmpty {
            SettingsSection {
                Toggle("Include these values", isOn: $includesValues).disabled(runner.busy)
                ForEach(values, id: \.label) { Text($0.label).font(GS.font(.footnote, .medium)) }
            } header: {
                Text("Settings with a value")
            } footer: {
                Text("Agents and projects run with these. They are not marked as secret, but one could still hold a password. Left off, only the names go.")
            }
        }

        SettingsSection {
            Text("Secrets and their values, app sign-ins, API keys, people and their roles.")
            ForEach(Array(leavesOut.enumerated()), id: \.offset) { Text($0.element).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground) }
        } header: {
            Text("Not in the file")
        }

        PackageNotes(title: "Good to know", notes: package.warnings.filter { !$0.localizedCaseInsensitiveContains("terminated agent") })
    }

    private func make(_ package: CompanyPackage, _ client: GSAMClient, _ company: Company) -> some View {
        SettingsSection {
            SettingsActionButton(title: "Make the file", runner: runner, question: "Export \(company.name)?",
                                 message: "The file holds private company data\(includesValues ? ", with settings' values" : ""). Send it only to someone who may read all of it.", sensitive: true) {
                file = try await client.exportFile(companyId: company.id, parts: parts, paths: package.paths(for: parts), includingValues: includesValues)
            }
            if runner.busy { ProgressView("Making the file").frame(maxWidth: .infinity) }
        } footer: {
            Text("Then choose where it goes. The copy on this device is deleted when you close the share sheet.")
        }
    }

    private func sends(_ part: PackagePart) -> Bool {
        parts.contains(part) && (part != .attachments || !parts.isDisjoint(with: [.tasks, .routines]))
    }

    private static func detail(_ part: PackagePart) -> String {
        switch part {
        case .agents: "Profiles, instructions, models, budgets and permissions"
        case .projects: "Descriptions and settings"
        case .skills: "Their full text"
        case .routines: "What they do and when"
        case .tasks: "With every comment and document"
        case .attachments: "The files people and agents added"
        }
    }
}

/// What the server says about a package.
struct PackageNotes: View {
    let title: String
    let notes: [String]

    var body: some View {
        if !notes.isEmpty {
            SettingsSection {
                ForEach(Array(notes.enumerated()), id: \.offset) { Text($0.element).font(GS.font(.footnote)) }
            } header: {
                Text(title)
            }
        }
    }
}
