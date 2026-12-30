import SwiftUI

// "Get help": tickets to Greatstone, with their replies and files.

struct SupportTicket: Decodable, Equatable, Identifiable, Sendable {
    struct Reply: Decodable, Equatable, Identifiable, Sendable { let id: String; let body: String; let sentAt: Date }
    struct File: Decodable, Equatable, Identifiable, Sendable { let id: String; let name: String; var sentAt: Date? = nil }

    let id: String
    let kind: String
    let title: String
    let summary: String
    let priority: String
    let status: String
    var hubOwner: String? = nil
    var firstResponseDueAt: Date? = nil
    var firstResponseAt: Date? = nil
    let createdAt: Date
    /// Why Greatstone could not take it yet; a later sync tries again.
    var refusedReason: String? = nil
    /// Only the list sends these, not the answer to opening a ticket.
    var replies: [Reply]? = nil
    var attachments: [File]? = nil

    /// The server refuses edits after this.
    var closed: Bool { ["resolved", "closed"].contains(status) }
    var statusText: String {
        switch status {
        case "queued": "Waiting to be sent"
        case "in_progress": "In progress"
        default: status.capitalized
        }
    }
}

struct SupportDraft: Equatable {
    static let titleMax = 200, summaryMax = 4000
    var kind = "support"
    var title = ""
    var summary = ""
    var priority = "P3"

    var problem: String? {
        if title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "Give it a title." }
        if title.count > Self.titleMax { return "Keep the title under \(Self.titleMax) characters." }
        if summary.count > Self.summaryMax { return "Keep the details under \(Self.summaryMax) characters." }
        return nil
    }
}

extension GSAMClient {
    func supportTickets(companyId: String) async throws -> [SupportTicket] { try await send("GET", "/api/companies/\(companyId)/client-support/tickets") }

    func openSupportTicket(companyId: String, _ draft: SupportDraft) async throws -> SupportTicket {
        try await change("POST", "/api/companies/\(companyId)/client-support/tickets", [
            "kind": .string(draft.kind),
            "title": .string(draft.title.trimmingCharacters(in: .whitespacesAndNewlines)),
            "summary": .string(draft.summary),
            // Only a platform fault can be urgent.
            "priority": .string(draft.kind == "support" ? draft.priority : "P3"),
        ])
    }

    func editSupportTicket(companyId: String, id: String, title: String, summary: String) async throws {
        try await change("PATCH", "/api/companies/\(companyId)/client-support/tickets/\(id)", ["title": .string(title), "summary": .string(summary)])
    }

    func attachToSupportTicket(companyId: String, id: String, file: ChatUpload) async throws {
        try await change("POST", "/api/companies/\(companyId)/client-support/tickets/\(id)/attachments", [
            "name": .string(file.filename), "contentType": .string(file.contentType), "contentBase64": .string(file.data.base64EncodedString()),
        ], timeout: 60)
    }
}

struct SupportSettingsView: View {
    let context: SettingsContext

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId {
                SettingsLoad { try await client.supportTickets(companyId: company) } content: { tickets, reload in
                    if context.canWrite { NewTicketForm(client: client, companyId: company, reload: reload) }
                    ForEach(tickets) { TicketCard(client: client, companyId: company, ticket: $0, canEdit: context.canWrite && !$0.closed, reload: reload) }
                }
            }
            // Help is needed most when GSAM itself is down, so this row asks nothing of it.
            SettingsSection {
                Link(destination: URL(string: "mailto:\(GSAMEnquiry.address)?subject=Help%20with%20GSAM")!) {
                    SettingsLabel(title: "Email Greatstone", symbol: "envelope", subtitle: GSAMEnquiry.address)
                }
            } footer: {
                Text("For when GSAM is down or this page does not load.")
            }
        }
        .settingsPage("Get help")
    }
}

private struct NewTicketForm: View {
    let client: GSAMClient
    let companyId: String
    let reload: () async -> Void
    @State private var editor = SettingsEditor(SupportDraft())

    var body: some View {
        SettingsSection {
            SettingsPicker("What kind", selection: $editor.draft.kind) {
                Text("Something is wrong").tag("support")
                Text("Quality review").tag("quality-review")
                Text("Upgrade").tag("upgrade")
            }
            if editor.draft.kind == "support" {
                SettingsPicker("How urgent", selection: $editor.draft.priority) {
                    Text("Everything is stopped").tag("P1")
                    Text("Part of it is stopped").tag("P2")
                    Text("It can wait").tag("P3")
                }
            }
            SettingsField(title: "Title", text: $editor.draft.title)
            SettingsField(title: "What happened", text: $editor.draft.summary, lines: 3...10)
            SettingsSaveRow(editor: editor, title: "Send to Greatstone", valid: editor.draft.problem == nil) { draft in
                _ = try await client.openSupportTicket(companyId: companyId, draft)
                await reload()
            }
            .onChange(of: editor.phase) { _, phase in
                // Sent: the ticket is in the list below, so the form is ready for another.
                if phase == .saved { editor.reset(to: SupportDraft()) }
            }
        } header: {
            Text("Ask for help")
        } footer: {
            Text(note)
        }
    }

    private var note: String {
        switch editor.draft.kind {
        case "upgrade": "This does not approve a purchase or any spend. A person at Greatstone contacts you to agree it."
        case "quality-review": "Optional and separate from support. Greatstone reviews the quality of your setup."
        default: "Greatstone gets the title, details, kind, urgency and any picture you add. Nothing else leaves your server."
        }
    }
}

private struct TicketCard: View {
    struct Words: Equatable { var title: String; var summary: String }
    let client: GSAMClient
    let companyId: String
    let ticket: SupportTicket
    let canEdit: Bool
    let reload: () async -> Void
    @State private var editor: SettingsEditor<Words>
    @State private var runner = SettingsRunner()

    init(client: GSAMClient, companyId: String, ticket: SupportTicket, canEdit: Bool, reload: @escaping () async -> Void) {
        self.client = client
        self.companyId = companyId
        self.ticket = ticket
        self.canEdit = canEdit
        self.reload = reload
        _editor = State(initialValue: SettingsEditor(Words(title: ticket.title, summary: ticket.summary)))
    }

    var body: some View {
        SettingsSection {
            SettingsFact(title: ticket.title, detail: status, value: ticket.statusText)
            if ticket.refusedReason != nil { Text("Greatstone could not take this ticket yet. It goes on a later sync.").foregroundStyle(GS.mutedForeground) }
            if !canEdit, !ticket.summary.isEmpty { Text(ticket.summary) }
            ForEach(ticket.replies ?? []) { reply in
                VStack(alignment: .leading, spacing: 2) {
                    Text("Greatstone, \(reply.sentAt.formatted(date: .abbreviated, time: .shortened))").font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                    Text(reply.body).textSelection(.enabled)
                }
            }
            ForEach(ticket.attachments ?? []) { SettingsFact(title: $0.name, detail: $0.sentAt == nil ? "Not sent yet" : "Sent") }
            if canEdit {
                SettingsFold("Change the words") {
                    VStack(alignment: .leading, spacing: GS.Space.m) {
                        SettingsField(title: "Title", text: $editor.draft.title)
                        SettingsField(title: "What happened", text: $editor.draft.summary, lines: 3...10)
                        SettingsSaveRow(editor: editor, valid: SupportDraft(title: editor.draft.title, summary: editor.draft.summary).problem == nil) { words in
                            try await client.editSupportTicket(companyId: companyId, id: ticket.id, title: words.title, summary: words.summary)
                            await reload()
                        }
                    }
                    .padding(.top, GS.Space.s)
                }
                if (ticket.attachments ?? []).count < 5 {
                    PhotoPickButton(title: "Add a picture", runner: runner) { photo in
                        try await client.attachToSupportTicket(companyId: companyId, id: ticket.id, file: photo)
                        await reload()
                    }
                }
            }
        }
        .settingsErrors(runner)
    }

    private var status: String {
        if let reply = ticket.replies?.last { return "Replied \(reply.sentAt.formatted(.relative(presentation: .named)))" }
        if let due = ticket.firstResponseDueAt, ticket.firstResponseAt == nil { return "First reply due \(due.formatted(date: .abbreviated, time: .shortened))" }
        return "Opened \(ticket.createdAt.formatted(.relative(presentation: .named)))"
    }
}
