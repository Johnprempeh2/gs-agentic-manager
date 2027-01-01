import SwiftUI

// People: who is in the company, what each may do, invites and requests to join.

// MARK: - API

enum MemberRole: String, CaseIterable, Identifiable, Sendable {
    case owner, admin, `operator`, viewer
    var id: String { rawValue }
    var label: String { rawValue.capitalized }

    /// The website's words for each role.
    var summary: String {
        switch self {
        case .owner: "Sees and can do everything: people, money, secrets, settings and any approval."
        case .admin: "Runs the company day to day: agents, secrets, budgets, settings and any approval. Cannot change people's permissions."
        case .operator: "Works with agents and tasks and decides what is routed to them. Cannot hire agents, change secrets or budgets, or delete work."
        case .viewer: "Reads only. Can ask agents questions but cannot change anything."
        }
    }
}

struct PersonSummary: Decodable, Equatable, Hashable, Sendable {
    let id: String
    var name: String? = nil
    var email: String? = nil
    var image: String? = nil

    var display: String { [name, email].compactMap { $0 }.first { !$0.isEmpty } ?? id }
}

struct CompanyMember: Decodable, Equatable, Identifiable, Sendable {
    struct Grant: Codable, Equatable, Sendable {
        let permissionKey: String
        var scope: JSONValue? = nil
    }
    struct Handover: Decodable, Equatable, Sendable {
        var canHandOver: Bool? = nil
        var handOverReason: String? = nil
        var canRestore: Bool? = nil
        var restoreReason: String? = nil
    }
    struct TwoStep: Decodable, Equatable, Sendable {
        var enabled: Bool? = nil
        var canReset: Bool? = nil
        var resetReason: String? = nil
    }

    let id: String
    let principalId: String
    var status: String
    var membershipRole: String? = nil
    var user: PersonSummary? = nil
    var grants: [Grant]? = nil
    var handover: Handover? = nil
    var twoStep: TwoStep? = nil

    var name: String { user?.display ?? principalId }
    var role: MemberRole? { membershipRole.flatMap { MemberRole(rawValue: $0 == "member" ? "operator" : $0) } }
    var statusLabel: String { status == "pending" ? "Not active yet" : status.capitalized }

    static let allowListKey = "agents:allowlist"
    static let reviewKey = "reviews:override"

    /// The only agents they may work with; nil when there is no limit.
    var agentLimit: Set<String>? {
        guard let grant = grants?.first(where: { $0.permissionKey == Self.allowListKey }) else { return nil }
        guard case let .object(scope)? = grant.scope, case let .array(ids)? = scope["agentIds"] else { return [] }
        return Set(ids.compactMap { if case let .string(id) = $0 { id } else { nil } })
    }

    var reviewsForOthers: Bool { grants?.contains { $0.permissionKey == Self.reviewKey } ?? false }

    /// The whole permission set with this page's two choices changed. The
    /// server replaces the set, so every other permission must go back too.
    func grants(reviewsForOthers: Bool, agentLimit: Set<String>?) -> [Grant] {
        var kept = (grants ?? []).filter { ![Self.allowListKey, Self.reviewKey].contains($0.permissionKey) }
        if reviewsForOthers { kept.append(Grant(permissionKey: Self.reviewKey)) }
        if let agentLimit {
            kept.append(Grant(permissionKey: Self.allowListKey, scope: .object(["agentIds": .array(agentLimit.sorted().map(JSONValue.string))])))
        }
        return kept
    }
}

struct MemberList: Decodable, Equatable, Sendable {
    struct Access: Decodable, Equatable, Sendable {
        var currentUserId: String? = nil
        var canManageMembers: Bool? = nil
    }
    var members: [CompanyMember]
    var access: Access? = nil
}

/// What moves, and to whom, when somebody leaves.
struct HandoverPlan: Decodable, Equatable, Sendable {
    struct Item: Decodable, Equatable, Identifiable, Sendable {
        let ref: String
        let title: String
        var kind: String? = nil
        var detail: String? = nil
        var blocker: String? = nil
        var warning: String? = nil
        var id: String { ref }
    }
    var items: [Item]
    var blockers: [String]
    var warnings: [String]
}

struct CompanyInvite: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    var humanRole: String? = nil
    var state: String
    var expiresAt: Date? = nil
    var createdAt: Date? = nil
    var invitedByUser: PersonSummary? = nil
}

struct NewInvite: Decodable, Equatable, Sendable {
    let inviteUrl: String
    var expiresAt: Date? = nil
}

struct JoinRequest: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    var requestType: String? = nil
    var requestEmailSnapshot: String? = nil
    var agentName: String? = nil
    var requesterUser: PersonSummary? = nil
    var createdAt: Date? = nil

    var name: String { requesterUser?.display ?? agentName ?? requestEmailSnapshot ?? "Someone" }
}

extension GSAMClient {
    func members(companyId: String, archived: Bool = false) async throws -> MemberList {
        let list: MemberList = try await send("GET", "/api/companies/\(companyId)/members", query: archived ? ["includeArchived": "true"] : [:])
        await Faces.shared.keep(list.members.map { ($0.principalId, $0.user?.name, $0.user?.image) })
        return list
    }

    func updateMember(companyId: String, id: String, role: MemberRole?, status: String) async throws {
        var fields: [String: JSONValue] = ["status": .string(status)]
        if let role { fields["membershipRole"] = .string(role.rawValue) }
        try await change("PATCH", "/api/companies/\(companyId)/members/\(id)", fields)
    }

    func setMemberGrants(companyId: String, id: String, _ grants: [CompanyMember.Grant]) async throws {
        try await change("PATCH", "/api/companies/\(companyId)/members/\(id)/permissions", [
            "grants": .array(grants.map { .object(["permissionKey": .string($0.permissionKey), "scope": $0.scope ?? .null]) }),
        ])
    }

    /// `dryRun` answers with the plan and changes nothing.
    func handOver(companyId: String, memberId: String, to successor: String, removeInstanceAdmin: Bool = false, dryRun: Bool) async throws -> HandoverPlan {
        var fields: [String: JSONValue] = ["successorUserId": .string(successor), "overrides": .array([]), "dryRun": .bool(dryRun)]
        if removeInstanceAdmin { fields["removeInstanceAdmin"] = .bool(true) }
        return try await change("POST", "/api/companies/\(companyId)/members/\(memberId)/handover", fields)
    }

    func restoreMember(companyId: String, id: String) async throws {
        try await change("POST", "/api/companies/\(companyId)/members/\(id)/restore")
    }

    func resetMemberTwoStep(companyId: String, id: String) async throws {
        try await change("POST", "/api/companies/\(companyId)/members/\(id)/two-step/reset")
    }

    func invites(companyId: String) async throws -> [CompanyInvite] {
        struct Page: Decodable { let invites: [CompanyInvite] }
        let page: Page = try await send("GET", "/api/companies/\(companyId)/invites", query: ["limit": "50", "offset": "0"])
        return page.invites
    }

    func createInvite(companyId: String, role: MemberRole) async throws -> NewInvite {
        try await change("POST", "/api/companies/\(companyId)/invites", [
            "allowedJoinTypes": .string("human"), "humanRole": .string(role.rawValue), "agentMessage": .null,
        ])
    }

    func revokeInvite(id: String) async throws { try await change("POST", "/api/invites/\(id)/revoke") }

    func joinRequests(companyId: String) async throws -> [JoinRequest] {
        try await send("GET", "/api/companies/\(companyId)/join-requests", query: ["status": "pending_approval"])
    }

    func answerJoinRequest(companyId: String, id: String, approve: Bool) async throws {
        try await change("POST", "/api/companies/\(companyId)/join-requests/\(id)/\(approve ? "approve" : "reject")")
    }
}

// MARK: - The list

struct MembersSettingsView: View {
    let context: SettingsContext
    @State private var runner = SettingsRunner()

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId {
                SettingsLoad(denied: context.canManage ? "Only an owner can see and change members. You can still invite someone below." : "Only an owner can see and change members.") {
                    try await client.members(companyId: company, archived: true)
                } content: { list, _ in
                    people(list.members.filter { $0.status != "archived" }, title: "People", me: list.access?.currentUserId)
                    people(list.members.filter { $0.status == "archived" }, title: "Removed people", me: nil)
                }
                JoinRequestsSection(client: client, companyId: company, runner: runner)
                if context.canManage {
                    SettingsSection {
                        SettingsLink(value: .invites) {
                            SettingsLabel(title: "Invite someone", symbol: "person.badge.plus", subtitle: "Make a link and send it")
                        }
                    }
                }
            }
        }
        .settingsErrors(runner)
        .settingsPage("Members and roles")
    }

    private func people(_ members: [CompanyMember], title: String, me: String?) -> some View {
        SettingsSection(title) {
            ForEach(members) { member in
                SettingsLink(value: .member(member.id)) {
                    HStack(spacing: GS.Space.m) {
                        Avatar(name: member.name, who: member.principalId, size: 40).settingsPicture(width: 40)
                        SettingsFact(
                            title: member.name + (member.principalId == me ? " (you)" : ""),
                            detail: member.status == "active" ? member.user?.email : member.statusLabel,
                            value: member.role?.label
                        )
                    }
                }
            }
        }
    }
}

private struct JoinRequestsSection: View {
    let client: GSAMClient
    let companyId: String
    let runner: SettingsRunner
    @State private var requests: [JoinRequest] = []
    @State private var failure: String?

    var body: some View {
        SettingsSection {
            if let failure {
                Text(failure).foregroundStyle(GS.mutedForeground)
                Button("Try again") { Task { await load() } }
            }
            ForEach(requests) { request in
                VStack(alignment: .leading, spacing: GS.Space.xs) {
                    SettingsFact(title: request.name, detail: request.requestType == "agent" ? "An agent" : request.requesterUser?.email ?? request.requestEmailSnapshot)
                    SettingsActionButton(title: "Let them in", runner: runner, question: "Let \(request.name) join the company?", sensitive: true) {
                        try await answer(request, approve: true)
                    }
                    SettingsActionButton(title: "Turn down", runner: runner, role: .destructive, question: "Turn down \(request.name)?") {
                        try await answer(request, approve: false)
                    }
                }
                .buttonStyle(.borderless)
            }
        } header: {
            Text("Waiting to join")
        }
        // Nobody waiting, or a role that may not see them: the section draws nothing.
        .task { await load() }
    }

    private func load() async {
        do {
            requests = try await client.joinRequests(companyId: companyId)
            failure = nil
        } catch GSAMError.forbidden {
            requests = []
        } catch is CancellationError {
        } catch {
            failure = error.localizedDescription
        }
    }

    private func answer(_ request: JoinRequest, approve: Bool) async throws {
        try await client.answerJoinRequest(companyId: companyId, id: request.id, approve: approve)
        requests.removeAll { $0.id == request.id }
    }
}

// MARK: - One person

struct MemberSettingsView: View {
    let context: SettingsContext
    let memberId: String

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId {
                SettingsLoad(denied: "Only an owner can see and change members.") {
                    async let list = client.members(companyId: company, archived: true)
                    async let agents = client.agents(companyId: company)
                    return try await (list, agents)
                } content: { loaded, reload in
                    if let member = loaded.0.members.first(where: { $0.id == memberId }) {
                        MemberForm(client: client, companyId: company, member: member, list: loaded.0, agents: loaded.1, reload: reload)
                    } else {
                        Text("This person is no longer in the company.").foregroundStyle(GS.mutedForeground)
                    }
                }
            }
        }
        .settingsPage("Member")
    }
}

private struct MemberForm: View {
    struct Draft: Equatable {
        var role: MemberRole?
        var status: String
        var reviewsForOthers: Bool
        var agentLimit: Set<String>?
    }

    let client: GSAMClient
    let companyId: String
    let member: CompanyMember
    let list: MemberList
    let agents: [Agent]
    let reload: () async -> Void
    @State private var editor: SettingsEditor<Draft>
    @State private var runner = SettingsRunner()
    @State private var confirming = false

    init(client: GSAMClient, companyId: String, member: CompanyMember, list: MemberList, agents: [Agent], reload: @escaping () async -> Void) {
        self.client = client
        self.companyId = companyId
        self.member = member
        self.list = list
        self.agents = agents
        self.reload = reload
        _editor = State(initialValue: SettingsEditor(Draft(
            role: member.role, status: member.status, reviewsForOthers: member.reviewsForOthers, agentLimit: member.agentLimit
        )))
    }

    private var canManage: Bool { list.access?.canManageMembers ?? true }
    private var seesEveryAgent: Bool { editor.draft.role == .owner || editor.draft.role == .admin }

    var body: some View {
        SettingsSection {
            HStack(spacing: GS.Space.m) {
                Avatar(name: member.name, who: member.principalId, size: 64)
                SettingsFact(title: member.name, detail: member.user?.email)
            }
        }
        .settingsErrors(runner)
        if member.status == "archived" { removed } else { active }
    }

    @ViewBuilder
    private var removed: some View {
        SettingsSection {
            if member.handover?.canRestore == true {
                SettingsActionButton(title: "Bring them back", runner: runner, question: "Bring \(member.name) back into the company?", sensitive: true) {
                    try await client.restoreMember(companyId: companyId, id: member.id)
                    await reload()
                }
            } else {
                Text(member.handover?.restoreReason ?? "This person was removed.").foregroundStyle(GS.mutedForeground)
            }
        } header: {
            Text("Removed")
        }
    }

    @ViewBuilder
    private var active: some View {
        SettingsSection {
            SettingsPicker("Role", selection: $editor.draft.role) {
                if editor.draft.role == nil { Text("Not set").tag(MemberRole?.none) }
                ForEach(MemberRole.allCases) { Text($0.label).tag(Optional($0)) }
            }
            SettingsPicker("Status", selection: $editor.draft.status) {
                Text("Active").tag("active")
                Text("Suspended").tag("suspended")
                if member.status == "pending" { Text("Not active yet").tag("pending") }
            }
        } header: {
            Text("What they can do")
        } footer: {
            Text(editor.draft.status == "suspended"
                 ? "Suspended: they stay listed but cannot open the company."
                 : editor.draft.role?.summary ?? "Choose a role.")
        }
        .disabled(!canManage)

        SettingsSection {
            Toggle("Approve or send back reviews for other people", isOn: $editor.draft.reviewsForOthers)
            if !seesEveryAgent {
                Toggle("Limit which agents they work with", isOn: Binding(
                    get: { editor.draft.agentLimit != nil },
                    set: { editor.draft.agentLimit = $0 ? (member.agentLimit ?? []) : nil }
                ))
                if editor.draft.agentLimit != nil {
                    ForEach(agents.filter { $0.status != "terminated" }) { agent in
                        Toggle(agent.name, isOn: Binding(
                            get: { editor.draft.agentLimit?.contains(agent.id) ?? false },
                            set: { on in
                                if on { editor.draft.agentLimit?.insert(agent.id) } else { editor.draft.agentLimit?.remove(agent.id) }
                            }
                        ))
                        .padding(.leading, GS.Space.l)
                    }
                }
            }
        } header: {
            Text("Extra permissions")
        } footer: {
            Text(seesEveryAgent ? "Owners and admins can work with every agent."
                 : editor.draft.agentLimit == nil ? "They can work with every agent."
                 : "They can chat with and give work to only the agents switched on here.")
        }
        .disabled(!canManage)

        SettingsSection {
            Button { confirming = true } label: {
                HStack {
                    Text("Save changes").font(GS.font(.body, .semibold))
                    Spacer()
                    if editor.phase == .saving { ProgressView() }
                    if editor.phase == .saved { Label("Saved", systemImage: "checkmark").foregroundStyle(GS.mutedForeground) }
                }
            }
            .disabled(!canManage || !editor.dirty || editor.phase == .saving)
            .confirmationDialog("Change what \(member.name) can do?", isPresented: $confirming, titleVisibility: .visible) {
                Button("Save changes") { Task { await save() } }
            }
            if case let .failed(reason) = editor.phase { Text(reason).font(GS.font(.footnote)).foregroundStyle(GS.destructive) }
        } footer: {
            if !canManage { Text("Only an owner can change people's permissions.") }
        }

        if member.twoStep?.enabled == true {
            SettingsSection {
                if member.twoStep?.canReset == true {
                    SettingsActionButton(title: "Reset two-step sign-in", runner: runner, role: .destructive,
                                         question: "Reset two-step sign-in for \(member.name)?",
                                         message: "Use this when they have lost their phone. They sign in with only their password until they set it up again.", sensitive: true) {
                        try await client.resetMemberTwoStep(companyId: companyId, id: member.id)
                        await reload()
                    }
                } else {
                    Text(member.twoStep?.resetReason ?? "You cannot reset this person's two-step sign-in.").foregroundStyle(GS.mutedForeground)
                }
            } header: {
                Text("Two-step sign-in is on")
            }
        }

        if member.principalId != list.access?.currentUserId {
            if member.handover?.canHandOver == true {
                HandoverSection(client: client, companyId: companyId, member: member, runner: runner, reload: reload,
                                others: list.members.filter { $0.id != member.id && $0.status == "active" })
            } else if let reason = member.handover?.handOverReason {
                SettingsSection { Text(reason).foregroundStyle(GS.mutedForeground) } header: { Text("Remove") }
            }
        }
    }

    private func save() async {
        guard await runner.gate.allow("Change what \(member.name) can do") else { return }
        let before = editor.saved
        await editor.save { draft in
            // Owners and admins see every agent: a limit left behind would come back with a later role change.
            let limit = draft.role == .owner || draft.role == .admin ? nil : draft.agentLimit
            if draft.role != before.role || draft.status != before.status {
                try await client.updateMember(companyId: companyId, id: member.id, role: draft.role, status: draft.status)
            }
            if draft.reviewsForOthers != before.reviewsForOthers || limit != before.agentLimit {
                try await client.setMemberGrants(companyId: companyId, id: member.id, member.grants(reviewsForOthers: draft.reviewsForOthers, agentLimit: limit))
            }
        }
        await reload()
    }
}

/// Removing someone: who takes over, what moves, then the removal.
private struct HandoverSection: View {
    let client: GSAMClient
    let companyId: String
    let member: CompanyMember
    let runner: SettingsRunner
    let reload: () async -> Void
    let others: [CompanyMember]
    @State private var successor = ""
    @State private var removeInstanceAdmin = false
    @State private var plan: HandoverPlan?

    var body: some View {
        SettingsSection {
            SettingsPicker("Who takes over", selection: $successor) {
                Text("Choose").tag("")
                ForEach(others) { Text($0.name).tag($0.principalId) }
            }
            if let plan {
                if plan.items.contains(where: { $0.kind == "instance_admin" }) {
                    Toggle("Also remove their server admin role", isOn: $removeInstanceAdmin)
                }
                ForEach(plan.items) { item in
                    SettingsFact(title: item.title, detail: [item.detail, item.warning, item.blocker].compactMap { $0 }.joined(separator: " "))
                }
                ForEach(plan.warnings + plan.blockers, id: \.self) { Text($0).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground) }
                if plan.blockers.isEmpty {
                    SettingsActionButton(title: "Hand over and remove", runner: runner, role: .destructive,
                                         question: "Remove \(member.name) from the company?",
                                         message: "Their work moves as listed and they lose access at once.", sensitive: true) {
                        _ = try await client.handOver(companyId: companyId, memberId: member.id, to: successor, removeInstanceAdmin: removeInstanceAdmin, dryRun: false)
                        await reload()
                    }
                }
            } else {
                SettingsActionButton(title: "See what moves", runner: runner) { try await preview() }
                    .disabled(successor.isEmpty)
            }
        } header: {
            Text("Remove from the company")
        } footer: {
            Text(plan == nil ? "First choose who takes over their work. Nothing changes until you confirm." : "This is what happens when you confirm.")
        }
        .onChange(of: successor) { plan = nil }
        .onChange(of: removeInstanceAdmin) { Task { await runner.run("See what moves") { try await preview() } } }
    }

    private func preview() async throws {
        plan = try await client.handOver(companyId: companyId, memberId: member.id, to: successor, removeInstanceAdmin: removeInstanceAdmin, dryRun: true)
    }
}

// MARK: - Invites

struct InvitesSettingsView: View {
    let context: SettingsContext
    @State private var runner = SettingsRunner()
    @State private var role = MemberRole.operator
    @State private var made: NewInvite?

    private var greeting: String { "Join \(context.company?.name ?? "us") on GSAM" }

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId {
                SettingsLoad(denied: "Your role can't invite people. Ask an owner or admin.") {
                    try await client.invites(companyId: company)
                } content: { invites, reload in
                    SettingsSection {
                        SettingsPicker("Role", selection: $role) {
                            ForEach(MemberRole.allCases) { Text($0.label).tag($0) }
                        }
                        SettingsActionButton(title: "Make an invite link", runner: runner, question: "Make a link that lets one person join as \(role.label)?", sensitive: true) {
                            made = try await client.createInvite(companyId: company, role: role)
                            await reload()
                        }
                        if let made, let url = URL(string: made.inviteUrl) {
                            ShareLink(item: url, subject: Text(greeting), message: Text("\(greeting). The link works once.")) {
                                Label("Send the link", systemImage: "square.and.arrow.up")
                            }
                            if let expires = made.expiresAt {
                                Text("Works once, until \(expires.formatted(date: .abbreviated, time: .shortened)). It is not shown again.")
                                    .font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                            }
                        }
                    } header: {
                        Text("New invite")
                    } footer: {
                        Text(role.summary)
                    }
                    SettingsSection {
                        SettingsLink(value: .anotherDevice) { SettingsLabel(title: "Get them on the app", symbol: "qrcode", subtitle: "Once they have joined") }
                    }
                    list(invites.filter { $0.state == "active" }, title: "Waiting to be used", client: client, reload: reload)
                    list(invites.filter { $0.state != "active" }, title: "Used or ended", client: client, reload: reload)
                }
            }
        }
        .settingsErrors(runner)
        .settingsPage("Invite someone")
    }

    private func list(_ invites: [CompanyInvite], title: String, client: GSAMClient, reload: @escaping () async -> Void) -> some View {
        SettingsSection(title) {
            ForEach(invites) { invite in
                HStack {
                    SettingsFact(
                        title: (invite.humanRole ?? "agent").capitalized,
                        detail: [invite.invitedByUser.map { "By \($0.display)" },
                                 invite.state == "active" ? invite.expiresAt.map { "ends \($0.formatted(.relative(presentation: .named)))" } : invite.state]
                            .compactMap { $0 }.joined(separator: ", ")
                    )
                    if invite.state == "active" {
                        SettingsActionButton(title: "Cancel", runner: runner, role: .destructive, question: "Cancel this invite?", message: "The link stops working at once.") {
                            try await client.revokeInvite(id: invite.id)
                            await reload()
                        }
                        .fixedSize()
                    }
                }
            }
        }
    }
}
