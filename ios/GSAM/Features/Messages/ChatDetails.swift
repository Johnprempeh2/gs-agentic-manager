import Observation
import SwiftUI

// Who is in a chat with people, and how loud it is: mute, add and remove,
// when an agent joins in by itself, and leaving. Agent chats have a profile
// page instead. Shapes follow packages/shared/src/team-chat.ts.

extension GSAMClient {
    private struct MembersBody: Encodable { let userIds: [String], agentIds: [String] }

    func teamChat(id: String) async throws -> TeamChatSummary {
        try await send("GET", "/api/team-chats/\(id)")
    }

    func muteTeamChat(id: String, muted: Bool) async throws -> TeamChatSummary {
        try await send("PUT", "/api/team-chats/\(id)/mute", rawBody: JSONEncoder().encode(["muted": muted]))
    }

    /// On: the agent joins in when it can help. Off: only when someone names it.
    func setListening(chatId: String, agentId: String, listening: Bool) async throws -> TeamChatSummary {
        try await send("PUT", "/api/team-chats/\(chatId)/agents/\(agentId)/listening", rawBody: JSONEncoder().encode(["listening": listening]))
    }

    func addToTeamChat(id: String, userIds: [String], agentIds: [String]) async throws -> TeamChatSummary {
        try await send("POST", "/api/team-chats/\(id)/members", rawBody: JSONEncoder().encode(MembersBody(userIds: userIds, agentIds: agentIds)))
    }

    func removeFromTeamChat(id: String, member: TeamChatMember) async throws {
        // A person's id is not always a UUID.
        let person = member.id.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_."))) ?? member.id
        let _: Ignored = try await send("DELETE", "/api/team-chats/\(id)/members/\(member.type)/\(person)")
    }
}

@MainActor
@Observable
final class ChatDetailsModel {
    private(set) var chat: TeamChatSummary?
    /// Who could still be added.
    private(set) var people: [CompanyPerson] = []
    private(set) var agents: [Agent] = []
    /// Some of them did not arrive.
    private(set) var choicesMissing = false
    private(set) var working = false
    var error: String?

    let chatId: String
    let companyId: String
    let me: String?
    @ObservationIgnored private let client: GSAMClient

    init(client: GSAMClient, chatId: String, companyId: String, me: String?) {
        self.client = client
        self.chatId = chatId
        self.companyId = companyId
        self.me = me
    }

    var isGroup: Bool { chat?.kind == "group" }
    /// The reader first, then by name.
    func members(_ type: String) -> [TeamChatMember] {
        (chat?.members ?? []).filter { $0.type == type }.sorted {
            if ($0.id == me) != ($1.id == me) { return $0.id == me }
            return $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending
        }
    }
    var addablePeople: [CompanyPerson] { people.filter { person in !members("user").contains { $0.id == person.id } } }
    var addableAgents: [Agent] {
        agents.filter { agent in !members("agent").contains { $0.id == agent.id } }
            .sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
    }

    func load() async {
        await act { self.chat = try await self.client.teamChat(id: self.chatId) }
        guard isGroup else { return }
        await loadChoices()
    }

    func loadChoices() async {
        let people = await choices { try await client.people(companyId: companyId, except: me) }
        let agents = await choices { try await client.agents(companyId: companyId) }
        guard !Task.isCancelled else { return }
        if let people { self.people = people }
        if let agents { self.agents = agents }
        choicesMissing = people == nil || agents == nil
    }

    func mute(_ muted: Bool) async {
        await act { self.chat = try await self.client.muteTeamChat(id: self.chatId, muted: muted) }
    }

    func listen(_ agent: TeamChatMember, _ listening: Bool) async {
        await act { self.chat = try await self.client.setListening(chatId: self.chatId, agentId: agent.id, listening: listening) }
    }

    func add(people: Set<String>, agents: Set<String>) async -> Bool {
        await act { self.chat = try await self.client.addToTeamChat(id: self.chatId, userIds: people.sorted(), agentIds: agents.sorted()) }
    }

    func remove(_ member: TeamChatMember) async {
        await act {
            try await self.client.removeFromTeamChat(id: self.chatId, member: member)
            self.chat = try await self.client.teamChat(id: self.chatId)
        }
    }

    func leave() async -> Bool {
        guard let mine = members("user").first(where: { $0.id == me }) else { return false }
        return await act { try await self.client.removeFromTeamChat(id: self.chatId, member: mine) }
    }

    @discardableResult
    private func act(_ change: () async throws -> Void) async -> Bool {
        guard !working else { return false }
        working = true
        error = nil
        defer { working = false }
        do { try await change(); return true } catch { self.error = error.localizedDescription }
        return false
    }
}

struct ChatDetailsView: View {
    @State var model: ChatDetailsModel
    let title: String
    /// The members changed, so the thread can name them.
    let onChange: (TeamChatSummary) -> Void
    let onLeft: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var removing: TeamChatMember?
    @State private var leaving = false

    var body: some View {
        NavigationStack {
            SettingsScroll {
                if let chat = model.chat {
                    loaded(chat)
                } else if model.error == nil {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, GS.Space.xxl)
                }
                if let error = model.error {
                    SettingsSection {
                        Label(error, systemImage: "exclamationmark.triangle.fill").foregroundStyle(GS.destructive)
                        if model.chat == nil { Button("Try again") { Task { await model.load() } } }
                    }
                }
            }
            .font(GS.font(.body))
            .tint(GS.primary)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { dismiss() } } }
            .task { await model.load() }
            .onChange(of: model.chat) { _, chat in if let chat { onChange(chat) } }
        }
        .presentationDetents([.medium, .large])
    }

    @ViewBuilder
    private func loaded(_ chat: TeamChatSummary) -> some View {
        SettingsSection {
            Toggle(isOn: Binding(get: { chat.muted }, set: { value in Task { await model.mute(value) } })) {
                SettingsLabel(title: "Mute", symbol: "bell.slash", subtitle: "You still hear when someone names you")
            }
            .disabled(model.working)
        }
        SettingsSection("People") {
            ForEach(model.members("user"), id: \.id) { person in row(person) }
        }
        if model.isGroup {
            SettingsSection {
                ForEach(model.members("agent"), id: \.id) { agent in
                    row(agent)
                    Toggle("Joins in by itself", isOn: Binding(get: { agent.listening == true }, set: { value in Task { await model.listen(agent, value) } }))
                        .font(GS.font(.subheadline))
                        .accessibilityLabel("\(agent.name) joins in by itself")
                        .disabled(model.working)
                }
            } header: { Text("Agents") } footer: {
                Text("Off: the agent answers only when someone names it.")
            }
            SettingsSection {
                NavigationLink { AddToChatView(model: model) } label: {
                    SettingsChevron { SettingsLabel(title: "Add people or agents", symbol: "person.badge.plus") }
                }
                .buttonStyle(.plain)
                Button("Leave the group", role: .destructive) { leaving = true }
                    .font(GS.font(.body))
                    .foregroundStyle(GS.destructive)
                    .disabled(model.working)
                    .confirmationDialog("Leave \(title)?", isPresented: $leaving, titleVisibility: .visible) {
                        Button("Leave", role: .destructive) {
                            Task { if await model.leave() { dismiss(); onLeft() } }
                        }
                    } message: { Text("You will not see it any more. Someone in the group can add you back.") }
            }
        }
    }

    private func row(_ member: TeamChatMember) -> some View {
        HStack(spacing: 12) {
            Avatar(name: member.name, who: member.id, size: 40)
            Text(member.id == model.me ? "\(member.name) (you)" : member.name).font(GS.font(.body)).foregroundStyle(GS.foreground)
            Spacer()
            if model.isGroup, member.id != model.me {
                Button { removing = member } label: {
                    Image(systemName: "minus.circle").foregroundStyle(GS.destructive).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(model.working)
                .accessibilityLabel("Remove \(member.name)")
                .confirmationDialog("Remove \(member.name)?", isPresented: Binding(get: { removing == member }, set: { if !$0 { removing = nil } }), titleVisibility: .visible) {
                    Button("Remove", role: .destructive) { Task { await model.remove(member) } }
                } message: { Text("The group sees that you removed them.") }
            }
        }
    }
}

private struct AddToChatView: View {
    let model: ChatDetailsModel
    @Environment(\.dismiss) private var dismiss
    @State private var people: Set<String> = []
    @State private var agents: Set<String> = []

    var body: some View {
        SettingsScroll {
            if model.choicesMissing { ChoicesMissing { await model.loadChoices() } }
            else if model.addablePeople.isEmpty, model.addableAgents.isEmpty {
                SettingsSection { Text("Everyone is already here.").foregroundStyle(GS.mutedForeground) }
            }
            SettingsSection("People") {
                ForEach(model.addablePeople) { person in
                    ChatPickRow(name: person.name, who: person.id, picked: people.contains(person.id)) { people.formSymmetricDifference([person.id]) }
                }
            }
            SettingsSection("Agents") {
                ForEach(model.addableAgents) { agent in
                    ChatPickRow(name: agent.name, who: agent.id, picked: agents.contains(agent.id)) { agents.formSymmetricDifference([agent.id]) }
                }
            }
            if let error = model.error {
                Label(error, systemImage: "exclamationmark.triangle.fill").foregroundStyle(GS.destructive)
            }
        }
        .font(GS.font(.body))
        .navigationTitle("Add to the group")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                if model.working { ProgressView() } else {
                    Button("Add") { Task { if await model.add(people: people, agents: agents) { dismiss() } } }
                        .disabled(people.isEmpty && agents.isEmpty)
                }
            }
        }
    }
}

/// A person or agent to tick, for a new group or an existing one.
struct ChatPickRow: View {
    let name: String
    let who: String
    let picked: Bool
    let toggle: () -> Void

    var body: some View {
        Button(action: toggle) {
            HStack(spacing: 12) {
                Avatar(name: name, who: who, size: 40)
                Text(name).font(GS.font(.body)).foregroundStyle(GS.foreground)
                Spacer()
                Image(systemName: picked ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(picked ? GS.primary : GS.mutedForeground)
                    .accessibilityHidden(true)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(picked ? .isSelected : [])
    }
}
