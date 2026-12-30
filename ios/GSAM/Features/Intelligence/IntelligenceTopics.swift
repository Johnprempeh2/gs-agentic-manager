import SwiftUI

/// One topic the company's agents follow for Intelligence
/// (`intelligenceTopicSchema` in `packages/shared`).
struct IntelTopic: Codable, Equatable, Identifiable, Sendable {
    /// Made from the first name, and never changed after: rankings are kept under it.
    let key: String
    var label: String
    var covers = ""
    var sources: [String] = []
    var keywords: [String] = []
    var leaderboard = false
    var scoreLabel: String?

    var id: String { key }

    init(key: String, label: String, covers: String = "") {
        (self.key, self.label, self.covers) = (key, label, covers)
    }

    init(from decoder: Decoder) throws {
        let box = try decoder.container(keyedBy: CodingKeys.self)
        key = try box.decode(String.self, forKey: .key)
        label = try box.decode(String.self, forKey: .label)
        covers = try box.decodeIfPresent(String.self, forKey: .covers) ?? ""
        sources = try box.decodeIfPresent([String].self, forKey: .sources) ?? []
        keywords = try box.decodeIfPresent([String].self, forKey: .keywords) ?? []
        leaderboard = try box.decodeIfPresent(Bool.self, forKey: .leaderboard) ?? false
        scoreLabel = try box.decodeIfPresent(String.self, forKey: .scoreLabel)
    }

    /// The server's own rule (`intelligenceTopicKey`): "Café bars" is "cafe_bars", then "cafe_bars_2".
    static func key(for label: String, taken: [String]) -> String {
        let words = label.lowercased().decomposedStringWithCompatibilityMapping.unicodeScalars
            .split { !("a" ... "z" ~= $0 || "0" ... "9" ~= $0) }.map { String($0) }
        let base = words.isEmpty ? "topic" : String(words.joined(separator: "_").prefix(34))
        guard taken.contains(base) else { return base }
        return (2...).lazy.map { "\(base)_\($0)" }.first { !taken.contains($0) } ?? base
    }

    /// One item per line, or between commas: trimmed, no repeats, inside the server's limits.
    static func list(_ text: String, commas: Bool = false, longest: Int) -> [String] {
        var seen: Set<String> = []
        return Array(text.split { $0.isNewline || (commas && $0 == ",") }
            .map { String($0.trimmingCharacters(in: .whitespaces).prefix(longest)) }
            .filter { !$0.isEmpty && seen.insert($0).inserted }
            .prefix(40))
    }
}

struct IntelTopics: Codable, Equatable, Sendable {
    /// The server refuses more.
    static let most = 12

    /// False until an owner or admin chooses for the first time.
    var configured: Bool? = false
    var topics: [IntelTopic] = []
    var sectionTitles: [String: String]? = [:]

    /// Starting points that suit any company; each can be reworded.
    static let ideas: [(label: String, covers: String)] = [
        ("Our industry", "News, launches and changes in our industry that affect our customers or our work."),
        ("Competitors", "What our competitors launch, charge and say, and what it means for us."),
        ("AI and automation", "AI tools and agents worth using at work, and what has changed since yesterday."),
        ("Rules and regulation", "New laws, guidance and deadlines we need to act on."),
        ("Markets and the economy", "Prices, interest rates and spending that affect our customers."),
        ("Marketing and sales", "Ideas that are working for businesses like ours, and how to try them."),
        ("People and hiring", "Pay, skills and employment changes that matter to a business like ours."),
        ("Cyber security", "New scams and weak spots that could reach a business like ours, and what to do."),
    ]

    var spare: [(label: String, covers: String)] { Self.ideas.filter { !has($0.label) } }
    var isFull: Bool { topics.count >= Self.most }

    /// Two topics may not share a name.
    func has(_ label: String, except key: String? = nil) -> Bool {
        topics.contains { $0.key != key && $0.label.trimmingCharacters(in: .whitespaces).lowercased() == label.trimmingCharacters(in: .whitespaces).lowercased() }
    }

    mutating func add(_ label: String, covers: String = "") {
        let label = String(label.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60))
        guard !label.isEmpty, !isFull, !has(label) else { return }
        topics.append(IntelTopic(key: IntelTopic.key(for: label, taken: topics.map(\.key)), label: label, covers: covers))
    }

    /// Agents give the first topics the most room.
    mutating func moveToTop(_ key: String) {
        guard let index = topics.firstIndex(where: { $0.key == key }) else { return }
        topics.insert(topics.remove(at: index), at: 0)
    }

    /// Nil when it can be saved, else why not.
    var problem: String? {
        if topics.contains(where: { $0.label.trimmingCharacters(in: .whitespaces).isEmpty }) { return "Every topic needs a name." }
        if let twice = topics.first(where: { has($0.label, except: $0.key) }) { return "Two topics are called \(twice.label)." }
        return nil
    }

    /// What the reader sends their lead when nothing writes the report yet.
    var request: String {
        "Please write our Intelligence report every morning, using the gsam-intelligence skill. Follow the topics in Intelligence: \(topics.map(\.label).joined(separator: ", "))."
    }
}

extension GSAMClient {
    func intelTopics(companyId: String) async throws -> IntelTopics {
        try await send("GET", "/api/companies/\(companyId)/intelligence/settings")
    }

    /// Replaces the whole list; its order is the order agents work in.
    func saveIntelTopics(companyId: String, _ value: IntelTopics) async throws {
        struct Body: Encodable { let topics: [IntelTopic]; let sectionTitles: [String: String] }
        let body = try JSONEncoder().encode(Body(topics: value.topics, sectionTitles: value.sectionTitles ?? [:]))
        let _: Ignored = try await send("PUT", "/api/companies/\(companyId)/intelligence/settings", rawBody: body)
    }
}

// MARK: - The page

/// What the company's agents follow: pick, add, reword, put first, remove.
struct IntelTopicsView: View {
    let model: IntelligenceModel
    @State private var draft: IntelTopics
    @State private var own = ""
    @State private var path: [String] = []
    @State private var runner = SettingsRunner()
    @Environment(\.dismiss) private var dismiss
    private let start: IntelTopics

    init(model: IntelligenceModel) {
        self.model = model
        start = model.topics ?? IntelTopics()
        _draft = State(initialValue: model.topics ?? IntelTopics())
    }

    var body: some View {
        NavigationStack(path: $path) {
            SettingsScroll {
                Text(model.canManage ? "Your agents read these before they write each report. The first ones get the most room."
                    : "Your agents read these before they write each report. An owner or admin can change them.")
                    .font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground).padding(.horizontal, GS.Space.s)
                if !draft.topics.isEmpty {
                    SettingsSection("Following") { ForEach(draft.topics) { row($0) } }
                }
                if model.canManage { add }
            }
            .navigationTitle("Topics")
            .navigationBarTitleDisplayMode(.inline)
            .navigationDestination(for: String.self) { key in
                if let index = draft.topics.firstIndex(where: { $0.key == key }) {
                    IntelTopicForm(topic: $draft.topics[index],
                                   toTop: index == 0 ? nil : { leave { $0.moveToTop(key) } },
                                   stop: { leave { $0.topics.removeAll { $0.key == key } } })
                }
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { CancelButton(title: model.canManage ? "Cancel" : "Done", question: "Discard your changes?", unsaved: draft != start) }
                if model.canManage {
                    ToolbarItem(placement: .confirmationAction) {
                        if runner.busy { ProgressView() } else {
                            Button("Save") { Task { await save() } }.disabled(draft == start)
                        }
                    }
                }
            }
            .settingsErrors(runner)
        }
        .font(GS.font(.body))
        .tint(GS.primary)
        .interactiveDismissDisabled(draft != start)
        .sensoryFeedback(.selection, trigger: draft.topics.map(\.key))
    }

    @ViewBuilder
    private func row(_ topic: IntelTopic) -> some View {
        let text = VStack(alignment: .leading, spacing: 2) {
            Text(topic.label.isEmpty ? "No name" : topic.label).foregroundStyle(GS.foreground)
            if !topic.covers.isEmpty { Text(topic.covers).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground).lineLimit(2) }
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        if model.canManage {
            NavigationLink(value: topic.key) { SettingsChevron { text } }.buttonStyle(.plain)
        } else {
            text
        }
    }

    @ViewBuilder
    private var add: some View {
        if draft.isFull {
            Text("That is the most you can follow: \(IntelTopics.most). Stop following one to add another.")
                .font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground).padding(.horizontal, GS.Space.s)
        } else {
            SettingsSection("Add your own") {
                HStack(spacing: GS.Space.s) {
                    TextField("Topic name", text: $own, prompt: Text("For example: Wedding venues"))
                        .submitLabel(.done).onSubmit(addOwn)
                    Button("Add", action: addOwn).fontWeight(.semibold).buttonStyle(.borderless)
                        .disabled(own.trimmingCharacters(in: .whitespaces).isEmpty || draft.has(own))
                }
            }
            if !draft.spare.isEmpty {
                SettingsSection("Ideas") {
                    ForEach(draft.spare, id: \.label) { idea in
                        Button { withAnimation(.snappy) { draft.add(idea.label, covers: idea.covers) } } label: {
                            HStack(spacing: GS.Space.m) {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(idea.label).foregroundStyle(GS.foreground)
                                    Text(idea.covers).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                                }
                                .multilineTextAlignment(.leading)
                                Spacer(minLength: 0)
                                Image(systemName: "plus.circle").font(.title3).foregroundStyle(GS.primary).accessibilityHidden(true)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint("Follows it")
                    }
                }
            }
        }
    }

    /// Goes back to the list first, so the change is seen there.
    private func leave(_ change: @escaping (inout IntelTopics) -> Void) {
        path = []
        Task {
            try? await Task.sleep(for: .milliseconds(400))
            withAnimation(.snappy) { change(&draft) }
        }
    }

    private func addOwn() {
        guard !draft.has(own) else { return }
        withAnimation(.snappy) { draft.add(own) }
        own = ""
    }

    private func save() async {
        if let problem = draft.problem { runner.error = problem; return }
        if await runner.run("Save topics", { try await model.save(draft) }) { dismiss() }
    }
}

/// One topic's words. The page's Save sends them.
private struct IntelTopicForm: View {
    @Binding var topic: IntelTopic
    let toTop: (() -> Void)?
    let stop: () -> Void
    @State private var sources: String
    @State private var keywords: String

    init(topic: Binding<IntelTopic>, toTop: (() -> Void)?, stop: @escaping () -> Void) {
        _topic = topic
        (self.toTop, self.stop) = (toTop, stop)
        _sources = State(initialValue: topic.wrappedValue.sources.joined(separator: "\n"))
        _keywords = State(initialValue: topic.wrappedValue.keywords.joined(separator: ", "))
    }

    var body: some View {
        SettingsScroll {
            SettingsSection {
                SettingsField(title: "Name", text: limited($topic.label, 60))
                SettingsField(title: "What to look for, and why it matters", text: limited($topic.covers, 600), prompt: "For example: new venues near us, and what they charge", lines: 3 ... 8)
            }
            SettingsSection("Helpful, not needed") {
                SettingsField(title: "Look here first (one on each line)", text: $sources, prompt: "For example: Financial Times", lines: 2 ... 8)
                SettingsField(title: "Words to search for (with commas between)", text: $keywords, prompt: "For example: venue, open day", lines: 1 ... 4)
                Toggle("Rank it in Rankings", isOn: $topic.leaderboard)
            }
            SettingsSection {
                if let toTop { Button("Move to the top", action: toTop).foregroundStyle(GS.primary) }
                Button("Stop following", role: .destructive, action: stop).foregroundStyle(GS.destructive)
            }
        }
        .navigationTitle(topic.label)
        .navigationBarTitleDisplayMode(.inline)
        .onChange(of: sources) { topic.sources = IntelTopic.list(sources, longest: 200) }
        .onChange(of: keywords) { topic.keywords = IntelTopic.list(keywords, commas: true, longest: 60) }
    }

    private func limited(_ text: Binding<String>, _ most: Int) -> Binding<String> {
        Binding { text.wrappedValue } set: { text.wrappedValue = String($0.prefix(most)) }
    }
}
