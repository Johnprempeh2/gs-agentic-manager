import SwiftUI

// Who may run the whole server, and which companies each person can open.

struct ServerPerson: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    var name: String? = nil
    var email: String? = nil
    var image: String? = nil
    var isInstanceAdmin: Bool? = nil
    var activeCompanyMembershipCount: Int? = nil

    var title: String { [name, email].compactMap { $0 }.first { !$0.isEmpty } ?? id }
}

struct ServerPersonAccess: Decodable, Equatable, Sendable {
    struct Membership: Decodable, Equatable, Identifiable, Sendable {
        let id: String
        let companyId: String
        var companyName: String? = nil
        var membershipRole: String? = nil
        var status: String? = nil
    }
    var user: ServerPerson? = nil
    var companyAccess: [Membership]

    var open: Set<String> { Set(companyAccess.filter { $0.status == "active" }.map(\.companyId)) }
}

extension GSAMClient {
    func serverPeople(_ query: String) async throws -> [ServerPerson] {
        try await send("GET", "/api/admin/users", query: ["query": query.trimmingCharacters(in: .whitespaces)])
    }

    func serverPerson(id: String) async throws -> ServerPersonAccess { try await send("GET", "/api/admin/users/\(id)/company-access") }

    func setServerOperator(id: String, _ on: Bool) async throws {
        try await change("POST", "/api/admin/users/\(id)/\(on ? "promote" : "demote")-instance-admin")
    }

    /// The server takes the whole list, so only this change is applied to what it says now.
    func setCompanyAccess(id: String, from old: Set<String>, to new: Set<String>) async throws {
        let now = try await serverPerson(id: id).open
        let next = now.subtracting(old.subtracting(new)).union(new.subtracting(old))
        try await change("PUT", "/api/admin/users/\(id)/company-access", ["companyIds": .strings(next.sorted())])
    }

    /// Every company on the server, for its operators.
    func everyCompany() async throws -> [Company] { try await send("GET", "/api/companies") }
}

struct InstanceAccessView: View {
    let context: SettingsContext
    @State private var query = ""
    @State private var people: [ServerPerson]?
    @State private var failure: String?

    var body: some View {
        SettingsScroll {
            if let client = context.client, context.access.instanceAdmin {
                SettingsSection {
                    SettingsField(title: "Find someone", text: $query, prompt: "Name or email")
                        .autocorrectionDisabled().textInputAutocapitalization(.never)
                }
                .task(id: query) {
                    if people != nil { try? await Task.sleep(for: .milliseconds(300)) }
                    guard !Task.isCancelled else { return }
                    do {
                        let found = try await client.serverPeople(query)
                        guard !Task.isCancelled else { return }
                        people = found
                        failure = nil
                    } catch {
                        if !Task.isCancelled { failure = settingsReason(error) }
                    }
                }
                if let failure {
                    SettingsSection { Text(failure).foregroundStyle(GS.destructive) }
                }
                if let people {
                    SettingsSection {
                        if people.isEmpty { Text("Nobody matches.").foregroundStyle(GS.mutedForeground) }
                        ForEach(people) { person in
                            SettingsLink(value: .instancePerson(person.id)) {
                                SettingsFact(title: person.title, detail: person.email,
                                             value: person.isInstanceAdmin == true ? "Runs the server" : "\(person.activeCompanyMembershipCount ?? 0) \(person.activeCompanyMembershipCount == 1 ? "company" : "companies")")
                            }
                        }
                    } footer: {
                        Text(people.count >= 50 ? "Showing the first 50. Search to find others." : "Everyone with a sign-in on this server.")
                    }
                } else if failure == nil {
                    ProgressView().frame(maxWidth: .infinity)
                }
            } else {
                SettingsSection { Text("Only the server's operators can see this.").foregroundStyle(GS.mutedForeground) }
            }
        }
        .settingsPage("Instance access")
    }
}

struct InstancePersonView: View {
    let context: SettingsContext
    let userId: String

    struct Loaded { let person: ServerPersonAccess; let companies: [Company] }

    var body: some View {
        SettingsScroll {
            if let client = context.client, context.access.instanceAdmin {
                SettingsLoad(denied: "Only the server's operators can see this.") {
                    async let person = client.serverPerson(id: userId)
                    async let companies = client.everyCompany()
                    return try await Loaded(person: person, companies: companies)
                } content: { loaded, reload in
                    InstancePersonForm(client: client, me: context.access.userId ?? context.access.user?.id, userId: userId, loaded: loaded, reload: reload)
                }
            }
        }
        .settingsPage("Person")
    }
}

private struct InstancePersonForm: View {
    let client: GSAMClient
    let me: String?
    let userId: String
    let loaded: InstancePersonView.Loaded
    let reload: () async -> Void
    @State private var editor: SettingsEditor<Set<String>>
    @State private var runner = SettingsRunner()

    init(client: GSAMClient, me: String?, userId: String, loaded: InstancePersonView.Loaded, reload: @escaping () async -> Void) {
        self.client = client
        self.me = me
        self.userId = userId
        self.loaded = loaded
        self.reload = reload
        _editor = State(initialValue: SettingsEditor(loaded.person.open))
    }

    private var name: String { loaded.person.user?.title ?? userId }
    private var runsServer: Bool { loaded.person.user?.isInstanceAdmin ?? false }

    static func operatorWarning(_ on: Bool, name: String, isMe: Bool) -> SettingsWarning {
        if on { return SettingsWarning(title: "Let \(name) run the server?", message: "They can open every company and change every setting on this server, including who else runs it.", confirm: "Let them") }
        return SettingsWarning(title: isMe ? "Stop running the server yourself?" : "Stop \(name) running the server?",
                               message: isMe ? "You lose these server pages at once, and only another operator can give them back. If nobody else runs this server, nobody will be able to."
                                   : "They can no longer manage this server. The companies they can open stay as they are.",
                               confirm: "Remove")
    }

    var body: some View {
        SettingsSection {
            SettingsFact(title: name, detail: loaded.person.user?.email)
            SettingsSwitch(title: "Runs the server", detail: "Can change every company and server setting.", isOn: runsServer, runner: runner,
                           warn: { Self.operatorWarning($0, name: name, isMe: userId == me) }) { on in
                try await client.setServerOperator(id: userId, on)
                await reload()
            }
        }
        .settingsErrors(runner)
        SettingsSection {
            ForEach(loaded.companies) { company in
                Toggle(isOn: Binding(get: { editor.draft.contains(company.id) }, set: { on in
                    if on { editor.draft.insert(company.id) } else { editor.draft.remove(company.id) }
                })) {
                    let role = loaded.person.companyAccess.first { $0.companyId == company.id && $0.status == "active" }?.membershipRole
                    SettingsFact(title: company.name, detail: role.map { MemberRole(rawValue: $0 == "member" ? "operator" : $0)?.label ?? $0.capitalized })
                }
            }
            SettingsSaveRow(editor: editor, title: "Save company access", warn: { draft in
                let lost = editor.saved.subtracting(draft).count, gained = draft.subtracting(editor.saved).count
                return SettingsWarning(title: "Change which companies \(name) can open?",
                                       message: [gained > 0 ? "They can work in \(gained) more." : nil, lost > 0 ? "They are locked out of \(lost), and their permissions there are removed." : nil].compactMap { $0 }.joined(separator: " "),
                                       confirm: "Save")
            }) { draft in
                try await client.setCompanyAccess(id: userId, from: editor.saved, to: draft)
                await reload()
            }
        } header: {
            Text("Companies they can open")
        } footer: {
            Text("New access starts as an operator of that company; change it under Members. Owners, admins and people who run the server cannot be removed here.")
        }
    }
}
