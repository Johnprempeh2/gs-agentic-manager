import SwiftUI

/// Search everything: the server's company search across every company,
/// with matches from what the phone already has shown at once. Results open
/// inside the app; tabs and cards through the app's own `gsam://` links.
struct SearchView: View {
    let agents: AgentsModel
    let decisions: DecisionsModel
    let messages: ConversationsModel
    let tasks: TasksModel
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    /// John's open focus sessions, found by title.
    let sessions: [PickUpModel.Row]

    @State private var query: String
    @State private var model: SearchModel
    @State private var recents: [String]
    @State private var path = NavigationPath()
    @State private var link: AppLink?
    @State private var showsTeamLive = false
    @State private var creating: SearchHit.Create?
    @State private var intelligence: IntelligenceModel
    /// What everybody may open, until the server says who this is.
    @State private var settings = SettingsCatalog.visible(access: .none, companyId: nil)
    @AppStorage(SavedStory.key) private var savedStories = Data()
    @FocusState private var focused: Bool
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @Environment(\.dynamicTypeSize) private var typeSize

    private let store = RecentSearches()

    init(
        agents: AgentsModel, decisions: DecisionsModel, messages: ConversationsModel, tasks: TasksModel,
        session: Session, onSessionEnded: @escaping @MainActor () -> Void, query: String = "", sessions: [PickUpModel.Row] = []
    ) {
        self.sessions = sessions
        self.agents = agents
        self.decisions = decisions
        self.messages = messages
        self.tasks = tasks
        self.session = session
        self.onSessionEnded = onSessionEnded
        _query = State(initialValue: query)
        _model = State(initialValue: SearchModel(session: session, onSessionEnded: onSessionEnded))
        _recents = State(initialValue: RecentSearches().items)
        _intelligence = State(initialValue: IntelligenceModel(session: session, onSessionEnded: onSessionEnded))
    }

    private var trimmed: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

    private var localHits: [SearchHit] {
        let rows: [AgentRow] = if case let .loaded(rows) = agents.state { rows } else { [] }
        let cards: [CompanyDecision] = if case let .loaded(cards) = decisions.state { cards } else { [] }
        let chats: [Conversation] = if case let .loaded(chats) = messages.state { chats } else { [] }
        return SearchHit.pages(trimmed, settings: settings) + SearchHit.local(trimmed, agents: rows, decisions: cards, chats: chats, sessions: sessions)
            + intelligence.find(trimmed, saved: SavedStory.stories(savedStories, companyId: intelligence.company?.id))
    }

    private var hits: [SearchHit] {
        SearchHit.merge(local: localHits, server: model.searched == trimmed ? model.server : [])
    }

    var body: some View {
        GSStack(path: $path) {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 18) {
                    if trimmed.isEmpty { emptyQuery } else { results }
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 32)
            }
            .gsReadableWidth()
            .scrollDismissesKeyboard(.interactively)
            .scrollIndicators(.hidden)
            .safeAreaInset(edge: .top, spacing: 0) { searchBar }
            .background { AuroraBackground() }
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: TaskRow.self) { row in
                TaskDetailView(row: row, model: tasks, session: session, onSessionEnded: onSessionEnded)
            }
            .navigationDestination(for: AgentRow.self) { row in
                AgentDetailView(row: row, model: agents, messages: messages, session: session, onSessionEnded: onSessionEnded)
            }
            .navigationDestination(for: WSLink<WSGoal>.self) { link in
                WSGoalDetailView(link: link, session: session, onSessionEnded: onSessionEnded)
            }
            .navigationDestination(for: Conversation.self) { conversation in
                ChatView(
                    model: ChatModel(conversation: conversation, session: session, onSessionEnded: onSessionEnded),
                    showsCompany: session.companies.count > 1
                )
            }
            .navigationDestination(for: IntelFind.self) { IntelFindView(find: $0, model: intelligence, onSessionEnded: onSessionEnded) }
            .appLink($link, session: session, onSessionEnded: onSessionEnded, push: true)
        }
        .environment(\.gsamClient, session.client)
        .sheet(item: $creating) { kind in
            switch kind {
            case .session:
                NewSessionSheet(session: session, preferredProjectId: PickUpModel.pickUp(sessions).first?.project.id,
                                onSessionEnded: onSessionEnded) { link in
                    creating = nil
                    open(.session(link))
                }
            case .project: NewProjectSheet(session: session) { show(.project(prefix: $0.company.issuePrefix, id: $0.item.id)) }
            case .goal: NewGoalSheet(session: session) { show(.goal(prefix: $0.company.issuePrefix, id: $0.item.id)) }
            case .client: NewClientSheet(session: session) { show(.client(prefix: $0.company.issuePrefix, id: $0.item.id)) }
            }
        }
        .fullScreenCover(isPresented: $showsTeamLive) {
            TeamLiveView(agents: agents, tasks: tasks, messages: messages, session: session, onSessionEnded: onSessionEnded)
        }
        .task(id: trimmed) {
            // Debounced: the server is asked once typing pauses.
            guard !trimmed.isEmpty else { await model.search(""); return }
            try? await Task.sleep(for: .milliseconds(250))
            guard !Task.isCancelled else { return }
            await model.search(trimmed)
        }
        .task(id: trimmed.isEmpty) {
            // Read once, when the first word is typed. One that fails leaves the other results up.
            if !trimmed.isEmpty, intelligence.company == nil, intelligence.state == .loading { await intelligence.open() }
        }
        .task(id: trimmed.isEmpty) {
            guard !trimmed.isEmpty else { return }
            async let hidden = session.client.hiddenSettings()
            guard let access = try? await session.client.settingsAccess() else { return }
            let hide = await hidden
            let allowed = Set(session.companies.flatMap { SettingsCatalog.visible(access: access, companyId: $0.id, hidden: hide) })
            settings = SettingsCatalog.all.filter(allowed.contains)
        }
        .task {
            // Opened with words already in (a demo, a shortcut): results first, no keyboard.
            guard trimmed.isEmpty else { return }
            try? await Task.sleep(for: .milliseconds(350))
            focused = true
        }
    }

    // MARK: Search bar

    private var searchBar: some View {
        HStack(spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .foregroundStyle(GS.mutedForeground)
                    .accessibilityHidden(true)
                TextField("Tasks, chats, clients, settings", text: $query)
                    .font(GS.font(size: 17, .medium, relativeTo: .body))
                    .foregroundStyle(GS.foreground)
                    .focused($focused)
                    .submitLabel(.search)
                    .autocorrectionDisabled()
                    .textInputAutocapitalization(.never)
                    .onSubmit { remember() }
                    .accessibilityLabel("Search everything")
                if model.status == .searching {
                    ProgressView().controlSize(.small).accessibilityLabel("Searching")
                }
                if !query.isEmpty {
                    Button { query = ""; focused = true } label: {
                        Image(systemName: "xmark.circle.fill").foregroundStyle(GS.mutedForeground)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear search")
                }
            }
            .padding(.horizontal, 16)
            .frame(minHeight: 50)
            .contentShape(Rectangle())
            .onTapGesture { focused = true }
            .gsGlass(cornerRadius: 25, interactive: true)

            Button { dismiss() } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(GS.foreground)
                    .frame(width: 50, height: 50)
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .gsGlass(cornerRadius: 25, interactive: true)
            .accessibilityLabel("Close search")
        }
        .gsClearsWindowButtons()
        .padding(.horizontal, 16)
        .frame(maxWidth: Adaptive.readableWidth)
        .padding(.top, 8)
        .padding(.bottom, 10)
    }

    // MARK: Empty query

    @ViewBuilder
    private var emptyQuery: some View {
        header("Jump to")
        jumps
        if !recents.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline) {
                header("Recent")
                Spacer()
                Button("Clear") {
                    store.clear()
                    withAnimation(.snappy) { recents = [] }
                }
                .font(GS.font(.subheadline, .semibold))
                .foregroundStyle(GS.primary)
                .buttonStyle(.gsTap)
                .accessibilityLabel("Clear recent searches")
            }
            .padding(.top, 6)
            .padding(.bottom, -4)
            VStack(spacing: 0) {
                ForEach(Array(recents.enumerated()), id: \.element) { index, recent in
                    if index > 0 { Divider().padding(.leading, 48) }
                    Button { query = recent } label: {
                        HStack(spacing: 14) {
                            Image(systemName: "clock.arrow.circlepath")
                                .foregroundStyle(GS.mutedForeground)
                                .frame(width: 22)
                                .accessibilityHidden(true)
                            Text(recent)
                                .font(GS.font(.body, .medium))
                                .foregroundStyle(GS.foreground)
                                .gsLineLimit(1)
                            Spacer(minLength: 0)
                            Image(systemName: "arrow.up.left")
                                .font(.footnote.weight(.semibold))
                                .foregroundStyle(GS.mutedForeground)
                                .accessibilityHidden(true)
                        }
                        .padding(.horizontal, 14)
                        .frame(minHeight: 50)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Searches again")
                }
            }
            .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(GS.card.opacity(0.85)))
            .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(GS.border))
            }
        }
    }

    private var jumps: some View {
        let columns = [GridItem(.adaptive(minimum: typeSize.isAccessibilitySize ? 300 : 150), spacing: 10)]
        return LazyVGrid(columns: columns, spacing: 10) {
            jump("Desk", symbol: "tray.full", detail: decisions.knownCount.map { $0 > 0 ? "\($0) waiting" : "All clear" } ?? "What waits on you") {
                open(.deepLink(.decisions))
            }
            jump("Team view", symbol: "circle.hexagongrid", detail: agents.workingCount > 0 ? "\(agents.workingCount) working" : "The team map") {
                showsTeamLive = true
            }
            jump("New session", symbol: "bubble.left.and.text.bubble.right", detail: "A goal, worked on with your lead") {
                creating = .session
            }
            jump("Tasks", symbol: "checkmark.circle", detail: "Yours, and updates on them") { open(.deepLink(.tasks)) }
            jump("New task", symbol: "plus.circle", detail: "Hand work to an agent") { open(.deepLink(.newTask)) }
            jump("Your briefing", symbol: "waveform", detail: "Listen to your day") { open(.deepLink(.briefing)) }
        }
    }

    private func jump(_ title: String, symbol: String, detail: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 10) {
                Image(systemName: symbol)
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundStyle(GS.primary)
                    .frame(width: 40, height: 40)
                    .background(Circle().fill(GS.limeWash))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title)
                        .font(GS.font(.subheadline, .bold))
                        .foregroundStyle(GS.foreground)
                    Text(detail)
                        .font(GS.font(.caption))
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(2)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .gsGlass(cornerRadius: 20, interactive: true)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
    }

    // MARK: Results

    @ViewBuilder
    private var results: some View {
        let hits = hits
        statusNote
        if hits.isEmpty {
            if model.status == .done || model.status == .offline || model.status.isFailure {
                GSEmptyState(title: "No matches", symbol: "magnifyingglass", message: "Nothing matches \u{201C}\(trimmed)\u{201D}. Try fewer or other words.")
                    .frame(maxWidth: .infinity)
                    .padding(.top, 40)
            } else {
                ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
            }
        }
        ForEach(SearchHit.grouped(hits), id: \.kind) { group in
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .firstTextBaseline) {
                    header(group.kind.title)
                    Spacer()
                    Text("\(group.hits.count)")
                        .font(GS.font(.footnote, .semibold))
                        .foregroundStyle(GS.mutedForeground)
                        .accessibilityLabel(group.hits.count == 1 ? "1 result" : "\(group.hits.count) results")
                }
                VStack(spacing: 0) {
                    ForEach(Array(group.hits.enumerated()), id: \.element.id) { index, hit in
                        if index > 0 { Divider().padding(.leading, 62) }
                        Button { open(hit.target) } label: {
                            SearchHitRow(hit: hit, query: trimmed, showsCompany: session.companies.count > 1)
                        }
                        .buttonStyle(.plain)
                    }
                }
                .background(RoundedRectangle(cornerRadius: 20, style: .continuous).fill(GS.card.opacity(0.85)))
                .overlay(RoundedRectangle(cornerRadius: 20, style: .continuous).strokeBorder(GS.border))
            }
            .transition(.opacity)
        }
    }

    @ViewBuilder
    private var statusNote: some View {
        switch model.status {
        case .offline:
            note("wifi.slash", "GSAM is not answering. Showing matches from what's on this device.")
        case let .failed(message):
            note("exclamationmark.triangle", "Search could not reach every company. \(message)")
        default:
            EmptyView()
        }
    }

    private func note(_ symbol: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: symbol).foregroundStyle(GS.severity(.medium)).accessibilityHidden(true)
            Text(text).font(GS.font(.footnote, .medium)).foregroundStyle(GS.foreground)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .gsGlass(cornerRadius: 16)
        .accessibilityElement(children: .combine)
    }

    private func header(_ title: String) -> some View {
        Text(title)
            .font(GS.font(.footnote, .bold))
            .textCase(.uppercase)
            .kerning(1.1)
            .foregroundStyle(GS.mutedForeground)
            .accessibilityAddTraits(.isHeader)
    }

    // MARK: Opening

    private func remember() {
        store.add(trimmed)
        recents = store.items
    }

    /// Something just made: its sheet closes and its page opens.
    private func show(_ made: AppLink) {
        creating = nil
        link = made
    }

    private func open(_ target: SearchHit.Target) {
        if !trimmed.isEmpty { remember() }
        focused = false
        switch target {
        case let .screen(link): self.link = link
        case let .chat(conversation): path.append(conversation)
        case let .intelligence(find): path.append(find)
        case let .create(kind): creating = kind
        case .teamView: showsTeamLive = true
        case let .session(link):
            // Sessions live in Projects: Search closes and Home opens it there.
            dismiss()
            NotificationRouter.shared.openSession = link
        case let .deepLink(deepLink):
            dismiss()
            openURL(deepLink.url)
        }
    }
}

private extension SearchModel.Status {
    var isFailure: Bool { if case .failed = self { true } else { false } }
}

/// One result: its glyph or avatar, the title and a line under it, with the
/// words searched for in bold.
struct SearchHitRow: View {
    let hit: SearchHit
    let query: String
    var showsCompany = false
    @ScaledMetric(relativeTo: .body) private var scaled: CGFloat = 36
    private var icon: CGFloat { min(scaled, 56) }
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        // At the largest text sizes the picture stands above the words, which broke in the middle beside it.
        GSAdaptiveStack(spacing: 12) {
            leading
            VStack(alignment: .leading, spacing: 3) {
                Text(Self.highlighted(hit.title, query: query, bold: GS.font(size: 15, .bold, relativeTo: .subheadline)))
                    .font(GS.font(size: 15, .semibold, relativeTo: .subheadline))
                    .foregroundStyle(GS.foreground)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                if let project = hit.project { ProjectChip(project: project) }
                if let detail {
                    Text(Self.highlighted(detail, query: query, bold: GS.font(size: 13, .bold, relativeTo: .footnote)))
                        .font(GS.font(size: 13, relativeTo: .footnote))
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(typeSize.isAccessibilitySize ? 4 : 2)
                }
            }
            if !typeSize.isAccessibilitySize {
                Spacer(minLength: 0)
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(GS.mutedForeground.opacity(0.6))
                    .accessibilityHidden(true)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityLabel([hit.kind == .other || hit.kind == .page ? nil : hit.kind == .intelligence ? hit.kind.title : String(hit.kind.title.dropLast()), hit.title, hit.project.map { "in \($0.name)" }, detail]
            .compactMap { $0 }.joined(separator: ", "))
        .accessibilityAddTraits(.isButton)
    }

    private var detail: String? {
        let parts = [hit.subtitle, showsCompany ? hit.company?.name : nil].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    @ViewBuilder
    private var leading: some View {
        if hit.kind == .agent || (hit.kind == .chat && hit.avatarPath != nil) {
            Avatar(name: hit.title, imagePath: hit.avatarPath, size: icon, live: hit.isWorking)
        } else if case let .chat(chat) = hit.target {
            ChatAvatar(chat: chat, size: icon)
        } else {
            let symbol = hit.kind == .task ? TaskItem.statusSymbol(hit.status ?? "todo") : hit.symbol ?? hit.kind.symbol
            let tint = hit.kind == .task ? GS.status(hit.status ?? "todo") : GS.primary
            Image(systemName: symbol)
                .font(.system(size: icon * 0.42, weight: .semibold))
                .foregroundStyle(tint)
                .frame(width: icon, height: icon)
                .background(Circle().fill(hit.kind == .task ? tint.opacity(0.14) : GS.limeWash))
                .accessibilityHidden(true)
        }
    }

    /// `text` with the query's words in bold and the brand colour.
    static func highlighted(_ text: String, query: String, bold: Font) -> AttributedString {
        var attributed = AttributedString(text)
        for range in SearchText.ranges(of: query, in: text) {
            guard let span = Range(range, in: attributed) else { continue }
            attributed[span].font = bold
            attributed[span].foregroundColor = GS.primary
        }
        return attributed
    }
}
