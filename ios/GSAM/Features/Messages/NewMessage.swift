import SwiftUI

/// New message: a person (a direct chat), a new group of people and agents,
/// or an agent, like the website's New message (APP-19).
struct NewMessageSheet: View {
    let model: ConversationsModel
    let onPick: (Conversation) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var search = ""
    /// The person whose chat is being opened.
    @State private var starting: String?
    @State private var error: String?

    var body: some View {
        NavigationStack {
            SettingsScroll {
                ForEach(model.agents) { entry in
                    let people = filtered(model.people.first { $0.company.id == entry.company.id }?.people ?? [])
                    if search.isEmpty {
                        SettingsSection {
                            NavigationLink {
                                NewGroupView(model: model, company: entry.company, agents: entry.agents, onCreate: onPick)
                            } label: {
                                SettingsChevron {
                                    SettingsLabel(title: model.agents.count > 1 ? "New group in \(entry.company.name)" : "New group", symbol: "person.2")
                                        .font(GS.font(.body, .semibold))
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    if !people.isEmpty {
                        SettingsSection(header(entry, "People")) {
                            ForEach(people) { person in
                                Button {
                                    start(person, in: entry.company)
                                } label: {
                                    HStack(spacing: 12) {
                                        Avatar(name: person.name, size: 40)
                                        Text(person.name)
                                            .font(GS.font(.body, .semibold))
                                            .foregroundStyle(GS.foreground)
                                        Spacer()
                                        if starting == person.id { ProgressView() }
                                    }
                                    .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .disabled(starting != nil)
                                .accessibilityHint("Opens your direct chat")
                            }
                        }
                    }
                    SettingsSection(header(entry, "Agents")) {
                        ForEach(filtered(entry.agents)) { agent in
                            Button {
                                onPick(model.conversation(for: agent, in: entry.company))
                            } label: {
                                AgentPickRow(agent: agent)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .tint(GS.primary)
            .searchable(text: $search, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search people and agents")
            .navigationTitle("New message")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
            .task { await model.loadPeople() }
            .alert("Could not start that chat", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(error ?? "")
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func header(_ entry: CompanyAgents, _ title: String) -> String {
        model.agents.count > 1 ? "\(title) · \(entry.company.name)" : title
    }

    private func start(_ person: CompanyPerson, in company: Company) {
        starting = person.id
        Task {
            defer { starting = nil }
            do {
                onPick(try await model.startDirect(with: person, in: company))
            } catch {
                self.error = error.localizedDescription
            }
        }
    }

    private func filtered<Item: Identifiable>(_ items: [Item]) -> [Item] where Item: Named {
        let query = search.trimmingCharacters(in: .whitespaces)
        let sorted = items.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
        guard !query.isEmpty else { return sorted }
        return sorted.filter { $0.name.localizedCaseInsensitiveContains(query) }
    }
}

protocol Named { var name: String { get } }
extension Agent: Named {}
extension CompanyPerson: Named {}

private struct AgentPickRow: View {
    let agent: Agent

    var body: some View {
        HStack(spacing: 12) {
            Avatar(name: agent.name, imagePath: agent.avatarPath, size: 40, live: agent.isWorking)
            VStack(alignment: .leading, spacing: 2) {
                Text(agent.name)
                    .font(GS.font(.body, .semibold))
                    .foregroundStyle(GS.foreground)
                if let title = agent.title, !title.isEmpty {
                    Text(title)
                        .font(GS.font(.footnote))
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(1)
                }
            }
        }
    }
}

/// A new group: a name, then the people and agents in it.
struct NewGroupView: View {
    let model: ConversationsModel
    let company: Company
    let agents: [Agent]
    let onCreate: (Conversation) -> Void
    @State private var title = ""
    @State private var people: Set<String> = []
    @State private var chosenAgents: Set<String> = []
    @State private var creating = false
    @State private var error: String?

    private var everyone: [CompanyPerson] {
        model.people.first { $0.company.id == company.id }?.people ?? []
    }

    private var canCreate: Bool {
        !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !(people.isEmpty && chosenAgents.isEmpty) && !creating
    }

    var body: some View {
        SettingsScroll {
            SettingsSection {
                TextField("Group name", text: $title)
                    .font(GS.font(.body))
                    .submitLabel(.done)
            }
            if !everyone.isEmpty {
                SettingsSection("People") {
                    ForEach(everyone) { person in
                        pickRow(person.name, picked: people.contains(person.id)) { people.formSymmetricDifference([person.id]) }
                    }
                }
            }
            SettingsSection("Agents") {
                ForEach(agents.sorted { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }) { agent in
                    pickRow(agent.name, picked: chosenAgents.contains(agent.id)) { chosenAgents.formSymmetricDifference([agent.id]) }
                }
            }
        }
        .tint(GS.primary)
        .navigationTitle("New group")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                if creating {
                    ProgressView()
                } else {
                    Button("Create", action: create).disabled(!canCreate)
                }
            }
        }
        .alert("Could not make the group", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(error ?? "")
        }
    }

    private func pickRow(_ name: String, picked: Bool, toggle: @escaping () -> Void) -> some View {
        Button(action: toggle) {
            HStack(spacing: 12) {
                Avatar(name: name, size: 36)
                Text(name)
                    .font(GS.font(.body))
                    .foregroundStyle(GS.foreground)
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

    private func create() {
        creating = true
        Task {
            defer { creating = false }
            do {
                onCreate(try await model.startGroup(
                    title: title,
                    people: everyone.filter { people.contains($0.id) },
                    agents: agents.filter { chosenAgents.contains($0.id) },
                    in: company
                ))
            } catch {
                self.error = error.localizedDescription
            }
        }
    }
}
