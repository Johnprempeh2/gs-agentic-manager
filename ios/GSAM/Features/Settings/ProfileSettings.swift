import SwiftUI

// You: name, photo, password, sign-in history and who may tidy your inbox.

struct UserProfile: Decodable, Equatable, Sendable {
    let id: String
    var name: String? = nil
    var email: String? = nil
    var image: String? = nil
}

struct SignInEvent: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    var outcome: String? = nil
    var ipAddress: String? = nil
    var userAgent: String? = nil
    /// Whose it was, in the operator's list of everyone.
    var user: PersonSummary? = nil
    let at: Date

    var device: String { WebSession(id: id, userAgent: userAgent).deviceName }
    var label: String {
        switch outcome {
        case "signed_in": "Signed in"
        case "wrong_password": "Wrong password"
        case "code_needed": "Asked for a code"
        default: outcome?.replacingOccurrences(of: "_", with: " ").capitalized ?? "Sign-in"
        }
    }
}

/// Whether agents may archive tasks out of this person's inbox.
struct InboxTidyPolicy: Codable, Equatable, Sendable {
    var mode: String
    var allowedAgentIds: [String]
}

extension GSAMClient {
    func profile() async throws -> UserProfile { await keepFace(try await send("GET", "/api/auth/profile")) }

    private func keepFace(_ profile: UserProfile) async -> UserProfile {
        await Faces.shared.keep([(profile.id, profile.name, profile.image)])
        return profile
    }

    /// The server replaces both, so the photo goes back with the name.
    func updateProfile(name: String, image: String?) async throws -> UserProfile {
        await keepFace(try await change("PATCH", "/api/auth/profile", ["name": .string(name), "image": image.map(JSONValue.string) ?? .null]))
    }

    func setProfilePhoto(_ profile: UserProfile, companyId: String, _ photo: ChatUpload) async throws {
        struct Asset: Decodable { let contentPath: String }
        let asset: Asset = try await upload("/api/companies/\(companyId)/assets/images", file: photo, fields: ["namespace": "profiles/\(profile.id)"])
        _ = try await updateProfile(name: profile.name ?? "", image: asset.contentPath)
    }

    func signInHistory() async throws -> [SignInEvent] {
        struct Page: Decodable { let events: [SignInEvent] }
        let page: Page = try await send("GET", "/api/auth/sign-in-history")
        return page.events
    }

    func inboxTidyPolicy(companyId: String) async throws -> InboxTidyPolicy {
        try await send("GET", "/api/companies/\(companyId)/users/me/inbox-agent-policy")
    }

    func setInboxTidyPolicy(companyId: String, _ policy: InboxTidyPolicy) async throws {
        try await change("PUT", "/api/companies/\(companyId)/users/me/inbox-agent-policy", [
            "mode": .string(policy.mode),
            "allowedAgentIds": .array(policy.mode == "allowlist" ? policy.allowedAgentIds.sorted().map(JSONValue.string) : []),
        ])
    }
}

struct ProfileSettingsView: View {
    let context: SettingsContext

    var body: some View {
        SettingsScroll {
            if let client = context.client {
                SettingsLoad { try await client.profile() } content: { profile, reload in
                    ProfileForm(client: client, companyId: context.companyId, profile: profile, reload: reload)
                }
                if let company = context.companyId {
                    SettingsLoad {
                        async let policy = client.inboxTidyPolicy(companyId: company)
                        async let agents = client.agents(companyId: company)
                        return (try await policy, try await agents)
                    } content: { loaded, _ in
                        InboxTidyForm(client: client, companyId: company, policy: loaded.0, agents: loaded.1)
                    }
                }
            }
        }
        .settingsPage("Your profile")
    }
}

private struct ProfileForm: View {
    let client: GSAMClient
    let companyId: String?
    let profile: UserProfile
    let reload: () async -> Void
    @State private var name: SettingsEditor<String>
    @State private var runner = SettingsRunner()
    /// The gem the picker opens with.
    @State private var gem: GemLook?

    init(client: GSAMClient, companyId: String?, profile: UserProfile, reload: @escaping () async -> Void) {
        self.client = client
        self.companyId = companyId
        self.profile = profile
        self.reload = reload
        _name = State(initialValue: SettingsEditor(profile.name ?? ""))
    }

    private var trimmed: String { name.draft.trimmingCharacters(in: .whitespaces) }

    var body: some View {
        SettingsSection {
            HStack(spacing: GS.Space.m) {
                Avatar(name: profile.name ?? "?", imagePath: profile.image, size: 64)
                    .accessibilityLabel(profile.image == nil ? "No picture" : "Your picture")
                if let companyId {
                    VStack(alignment: .leading, spacing: GS.Space.s) {
                        PhotoPickButton(title: profile.image == nil ? "Add a photo" : "Change photo", runner: runner) { photo in
                            try await client.setProfilePhoto(profile, companyId: companyId, photo)
                            await reload()
                        }
                        Button { gem = .random(newer: true, not: nil) } label: { Text("Make a gem").multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading) }
                        if profile.image != nil {
                            SettingsActionButton(title: "Remove picture", runner: runner, role: .destructive, question: "Remove your picture?") {
                                _ = try await client.updateProfile(name: profile.name ?? "", image: nil)
                                await reload()
                            }
                        }
                    }
                    .buttonStyle(.borderless)
                }
            }
            if companyId != nil {
                ScrollView(.horizontal, showsIndicators: false) {
                    LazyHStack(spacing: GS.Space.s) {
                        ForEach(GemLook.readyMade, id: \.look) { ready in
                            Button { gem = ready.look } label: {
                                Avatar(name: ready.title, imagePath: ready.look.path, size: 56, ground: GemArt.ground(ready.look))
                            }
                            .accessibilityLabel("\(ready.title) gem")
                        }
                    }
                }
                .buttonStyle(.plain)
                .contentMargins(.horizontal, GS.Space.l, for: .scrollContent)
                .padding(.horizontal, -GS.Space.l)
                .frame(height: 60)
            }
            SettingsField(title: "Name", text: $name.draft)
                .textContentType(.name)
            SettingsSaveRow(editor: name, valid: !trimmed.isEmpty && trimmed.count <= 120) { draft in
                _ = try await client.updateProfile(name: draft.trimmingCharacters(in: .whitespaces), image: profile.image)
                await reload()
            }
        } footer: {
            Text("Your name and picture show to your team and your agents.")
        }
        .settingsErrors(runner)
        .sheet(item: $gem) { start in
            if let companyId {
                // The phone draws it and keeps it as a photo, so it can be any gem on any server.
                LookSheet(name: profile.name ?? "You", title: "Your gem", start: start, knowsNewer: true, isPerson: true) { look, _ in
                    guard let gem = GemArt.portrait(look)?.jpegData(compressionQuality: 0.9) else { throw GSAMError.unreadableResponse }
                    try await client.setProfilePhoto(profile, companyId: companyId, ChatUpload(data: gem, filename: "gem.jpg", contentType: "image/jpeg"))
                    await reload()
                }
            }
        }

        SettingsSection {
            LabeledContent("Email", value: profile.email ?? "—")
            SettingsLink(value: .password(.changePassword)) { SettingsLabel(title: "Change password", symbol: "key.horizontal") }
            SettingsLink(value: .security) { SettingsLabel(title: "Two-step sign-in and devices", symbol: "lock.shield") }
        } header: {
            Text("Sign-in")
        } footer: {
            Text("GSAM cannot change a sign-in email yet, on this device or on the website.")
        }
    }
}

private struct InboxTidyForm: View {
    let client: GSAMClient
    let companyId: String
    let agents: [Agent]
    @State private var editor: SettingsEditor<InboxTidyPolicy>

    init(client: GSAMClient, companyId: String, policy: InboxTidyPolicy, agents: [Agent]) {
        self.client = client
        self.companyId = companyId
        self.agents = agents
        _editor = State(initialValue: SettingsEditor(policy))
    }

    var body: some View {
        SettingsSection {
            SettingsPicker("Who may archive", selection: $editor.draft.mode) {
                Text("Any of my agents").tag("open")
                Text("Only chosen agents").tag("allowlist")
                Text("No agents").tag("disabled")
            }
            if editor.draft.mode == "allowlist" {
                ForEach(agents.filter { $0.status != "terminated" }) { agent in
                    Toggle(agent.name, isOn: Binding(
                        get: { editor.draft.allowedAgentIds.contains(agent.id) },
                        set: { on in
                            editor.draft.allowedAgentIds.removeAll { $0 == agent.id }
                            if on { editor.draft.allowedAgentIds.append(agent.id) }
                        }
                    ))
                }
            }
            SettingsSaveRow(editor: editor) { try await client.setInboxTidyPolicy(companyId: companyId, $0) }
        } header: {
            Text("Let agents tidy my inbox")
        } footer: {
            Text("Agents may archive finished tasks out of your inbox. You can undo any of them.")
        }
    }
}

struct SignInHistoryView: View {
    let context: SettingsContext

    var body: some View {
        SettingsScroll {
            if let client = context.client {
                SettingsLoad { try await client.signInHistory() } content: { events, _ in
                    SignInEventList(events: events)
                }
            }
        }
        .settingsPage("Sign-in history")
    }
}

/// Sign-ins, newest first: this person's, or everyone's for the operator.
struct SignInEventList: View {
    let events: [SignInEvent]

    var body: some View {
        SettingsSection {
            if events.isEmpty { Text("Nothing yet.").foregroundStyle(GS.mutedForeground) }
            ForEach(events) { event in
                SettingsFact(
                    title: event.label,
                    detail: [event.user?.display, event.device, event.ipAddress, event.at.formatted(date: .abbreviated, time: .shortened)]
                        .compactMap { $0 }.joined(separator: " · ")
                )
            }
        } footer: {
            Text("If you do not recognise one, change your password.")
        }
    }
}
