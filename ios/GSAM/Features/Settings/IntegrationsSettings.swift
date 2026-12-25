import SwiftUI

// Links in and out: deadlines in a calendar app, addresses other tools post
// tasks to, and addresses GSAM posts updates to.

struct CalendarFeed: Decodable, Equatable, Sendable { let enabled: Bool; var lastFetchedAt: Date? = nil }

struct InboundHook: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let name: String
    let path: String
    var assigneeAgentId: String? = nil
    var enabled: Bool
    var useCount: Int? = nil
    var lastError: String? = nil
    /// Only when it was just made.
    var token: String? = nil
}

struct OutboundHook: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let name: String
    let maskedUrl: String
    let events: [String]
    var enabled: Bool
    var lastDeliveryOk: Bool? = nil
    var lastError: String? = nil
    var signingSecret: String? = nil

    static let events: [(id: String, label: String)] = [
        ("task.created", "A task is created"), ("task.done", "A task is done"), ("task.blocked", "A task is blocked"),
        ("decision.needed", "A decision is needed"), ("client.stage_changed", "A client moves stage"),
    ]
}

struct OutboundDraft: Equatable {
    var name = ""
    var url = ""
    var events: Set<String> = ["decision.needed"]
    var ready: Bool {
        !name.trimmingCharacters(in: .whitespaces).isEmpty && !events.isEmpty
            && url.trimmingCharacters(in: .whitespaces).hasPrefix("https://") && URL(string: url.trimmingCharacters(in: .whitespaces))?.host() != nil
    }
}

extension GSAMClient {
    func calendarFeed(companyId: String) async throws -> CalendarFeed { try await send("GET", "/api/companies/\(companyId)/calendar-feed") }

    /// The private address, given this once.
    func turnOnCalendarFeed(companyId: String) async throws -> String {
        struct Feed: Decodable { let path: String }
        let feed: Feed = try await change("POST", "/api/companies/\(companyId)/calendar-feed")
        return address(feed.path)
    }

    func turnOffCalendarFeed(companyId: String) async throws { try await change("DELETE", "/api/companies/\(companyId)/calendar-feed") }

    func address(_ path: String) -> String { baseURL.absoluteString.trimmingSuffix("/") + path }

    func inboundHooks(companyId: String) async throws -> [InboundHook] { try await send("GET", "/api/companies/\(companyId)/inbound-task-hooks") }
    func addInboundHook(companyId: String, name: String, agentId: String?) async throws -> InboundHook {
        try await change("POST", "/api/companies/\(companyId)/inbound-task-hooks", ["name": .string(name), "assigneeAgentId": agentId.map(JSONValue.string) ?? .null])
    }

    func outboundHooks(companyId: String) async throws -> [OutboundHook] { try await send("GET", "/api/companies/\(companyId)/outbound-webhooks") }
    func addOutboundHook(companyId: String, _ draft: OutboundDraft) async throws -> OutboundHook {
        try await change("POST", "/api/companies/\(companyId)/outbound-webhooks", [
            "name": .string(draft.name.trimmingCharacters(in: .whitespaces)), "url": .string(draft.url.trimmingCharacters(in: .whitespaces)),
            "events": .array(draft.events.sorted().map(JSONValue.string)),
        ])
    }

    /// `kind` is `inbound-task-hooks` or `outbound-webhooks`.
    func setHook(companyId: String, kind: String, id: String, enabled: Bool) async throws {
        try await change("PATCH", "/api/companies/\(companyId)/\(kind)/\(id)", ["enabled": .bool(enabled)])
    }
    func deleteHook(companyId: String, kind: String, id: String) async throws { try await change("DELETE", "/api/companies/\(companyId)/\(kind)/\(id)") }
    func testOutboundHook(companyId: String, id: String) async throws -> Bool {
        struct Delivery: Decodable { let ok: Bool }
        let delivery: Delivery = try await change("POST", "/api/companies/\(companyId)/outbound-webhooks/\(id)/test")
        return delivery.ok
    }
}

struct IntegrationsSettingsView: View {
    let context: SettingsContext

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId {
                SettingsSection {
                    SettingsLink(value: .connectors) { SettingsLabel(title: "Connectors", symbol: "app.connected.to.app.below.fill", subtitle: "Apps your agents use") }
                }
                SettingsLoad(denied: "Only people who manage connections can see these. Ask an owner or admin.") {
                    async let feed = client.calendarFeed(companyId: company)
                    async let inbound = client.inboundHooks(companyId: company)
                    async let outbound = client.outboundHooks(companyId: company)
                    async let agents = client.agents(companyId: company)
                    return try await Loaded(feed: feed, inbound: inbound, outbound: outbound, agents: (try? agents) ?? [])
                } content: { loaded, reload in
                    IntegrationSections(client: client, companyId: company, loaded: loaded, reload: reload)
                }
            }
        }
        .settingsPage("Integrations")
    }

    struct Loaded { let feed: CalendarFeed; let inbound: [InboundHook]; let outbound: [OutboundHook]; let agents: [Agent] }
}

private struct IntegrationSections: View {
    struct Inbound: Equatable { var name = ""; var agentId: String? }
    let client: GSAMClient
    let companyId: String
    let loaded: IntegrationsSettingsView.Loaded
    let reload: () async -> Void
    @State private var runner = SettingsRunner()
    @State private var inbound = SettingsEditor(Inbound())
    @State private var outbound = SettingsEditor(OutboundDraft())
    /// Addresses and keys the server shows once. In memory only.
    @State private var feedAddress: String?
    @State private var made: InboundHook?
    @State private var signing: String?
    @State private var tested: [String: Bool] = [:]

    var body: some View {
        SettingsSection {
            if let feedAddress { OneTimeValue(title: "Your private calendar address", value: feedAddress) }
            if loaded.feed.enabled {
                SettingsActionButton(title: "Make a new address", runner: runner, question: "Make a new address?", message: "The old address stops working.") { try await turnOn() }
                SettingsActionButton(title: "Turn off", runner: runner, role: .destructive, question: "Turn the calendar feed off?") {
                    try await client.turnOffCalendarFeed(companyId: companyId)
                    feedAddress = nil
                    await reload()
                }
            } else {
                SettingsActionButton(title: "Turn on", runner: runner) { try await turnOn() }
            }
        } header: {
            Text("Deadlines in your calendar")
        } footer: {
            Text("Shows task and goal dates in Apple, Google or Outlook Calendar. In the \(UIDevice.current.model)'s Calendar: Calendars, Add Calendar, Add Subscription Calendar. Anyone with the address can see your deadlines.")
        }
        .settingsErrors(runner)

        SettingsSection {
            if let made, let token = made.token {
                OneTimeValue(title: "Address for \(made.name)", value: client.address(made.path))
                OneTimeValue(title: "Its token", value: token)
            }
            ForEach(loaded.inbound) { hook in
                hookRow(hook.name, detail: hook.lastError ?? "Used \(hook.useCount ?? 0) times", kind: "inbound-task-hooks", id: hook.id, enabled: hook.enabled)
            }
            SettingsField(title: "New address for", text: $inbound.draft.name, prompt: "Website enquiry form")
            SettingsPicker("Tasks go to", selection: $inbound.draft.agentId) {
                Text("Nobody yet").tag(String?.none)
                ForEach(loaded.agents.filter { $0.status != "terminated" }) { Text($0.name).tag(Optional($0.id)) }
            }
            SettingsSaveRow(editor: inbound, title: "Make the address", valid: !inbound.draft.name.trimmingCharacters(in: .whitespaces).isEmpty) { draft in
                made = try await client.addInboundHook(companyId: companyId, name: draft.name.trimmingCharacters(in: .whitespaces), agentId: draft.agentId)
                await reload()
            }
            .onChange(of: inbound.phase) { _, phase in if phase == .saved { inbound.reset(to: Inbound()) } }
        } header: {
            Text("Tasks from other tools")
        } footer: {
            Text("A form or Zapier posts to the address and each request becomes a task. An agent you pick starts at once and uses its budget.")
        }

        SettingsSection {
            if let signing { OneTimeValue(title: "Signing secret (Slack and Teams do not need it)", value: signing) }
            ForEach(loaded.outbound) { hook in
                hookRow(hook.name, detail: tested[hook.id].map { $0 ? "The test arrived." : "The test did not arrive." } ?? hook.lastError ?? hook.maskedUrl,
                        kind: "outbound-webhooks", id: hook.id, enabled: hook.enabled)
            }
            SettingsField(title: "Name", text: $outbound.draft.name, prompt: "Slack client updates")
            SettingsField(title: "Address", text: $outbound.draft.url, prompt: "https://")
                .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
            ForEach(OutboundHook.events, id: \.id) { event in
                Toggle(event.label, isOn: Binding(get: { outbound.draft.events.contains(event.id) }, set: { on in
                    if on { outbound.draft.events.insert(event.id) } else { outbound.draft.events.remove(event.id) }
                }))
            }
            SettingsSaveRow(editor: outbound, title: "Add the address", valid: outbound.draft.ready) { draft in
                signing = try await client.addOutboundHook(companyId: companyId, draft).signingSecret
                await reload()
            }
            .onChange(of: outbound.phase) { _, phase in if phase == .saved { outbound.reset(to: OutboundDraft()) } }
        } header: {
            Text("Updates to Slack or Teams")
        } footer: {
            Text("In Slack or Teams, add the Incoming Webhooks app to a channel and paste the address it gives you.")
        }
        .onDisappear { feedAddress = nil; made = nil; signing = nil }
    }

    private func hookRow(_ name: String, detail: String, kind: String, id: String, enabled: Bool) -> some View {
        VStack(alignment: .leading, spacing: GS.Space.s) {
            SettingsSwitch(title: name, detail: detail, isOn: enabled, runner: runner) { on in
                try await client.setHook(companyId: companyId, kind: kind, id: id, enabled: on)
                await reload()
            }
            HStack {
                if kind == "outbound-webhooks" {
                    SettingsActionButton(title: "Send a test", runner: runner) { tested[id] = try await client.testOutboundHook(companyId: companyId, id: id) }
                }
                SettingsActionButton(title: "Delete", runner: runner, role: .destructive, question: "Delete \(name)?", message: "Whatever uses this address stops working.", sensitive: true) {
                    try await client.deleteHook(companyId: companyId, kind: kind, id: id)
                    await reload()
                }
            }
            .buttonStyle(.borderless)
        }
    }

    private func turnOn() async throws {
        feedAddress = try await client.turnOnCalendarFeed(companyId: companyId)
        await reload()
    }
}

/// A value the server shows once, with a copy that clears itself.
struct OneTimeValue: View {
    let title: String
    let value: String

    var body: some View {
        VStack(alignment: .leading, spacing: GS.Space.xs) {
            Text("\(title). Shown once.").font(GS.font(.caption, .medium)).foregroundStyle(GS.mutedForeground)
            Text(value).font(.footnote.monospaced()).textSelection(.enabled).privacySensitive()
            Button("Copy") { copySecret(value) }.buttonStyle(.borderless)
        }
    }
}

/// Stays on this device and clears itself in two minutes.
@MainActor
func copySecret(_ text: String) {
    UIPasteboard.general.setItems([["public.utf8-plain-text": text]],
                                  options: [.localOnly: true, .expirationDate: Date.now.addingTimeInterval(120)])
    AccessibilityNotification.Announcement("Copied").post()
}
