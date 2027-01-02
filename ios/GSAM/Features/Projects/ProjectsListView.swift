import SwiftUI

/// Where the Projects screens go: a project, its task map (or a task's),
/// and a task. One type, so these never clash with the destinations of the
/// stack that holds the list.
enum ProjectRoute: Hashable {
    /// `opening`: a session in it that a link opened.
    case project(WSLink<WSProject>, opening: SessionLink? = nil)
    case map(TaskMapSource)
    case task(TaskRow)
    case session(FocusRoute)
}

extension Notification.Name {
    /// A project's page saved a change: an edit, archived or brought back.
    static let gsamProjectEdited = Notification.Name("gsam.projectEdited")
}

extension View {
    /// Where a project's page goes, for every stack that can open one.
    func projectRoutes(session: Session, tasks: TasksModel, onSessionEnded: @escaping @MainActor () -> Void) -> some View {
        modifier(ProjectRoutes(session: session, tasks: tasks, onSessionEnded: onSessionEnded))
    }
}

/// What a task map shows: a project's tree or one task's.
enum TaskMapSource: Hashable {
    case project(WSLink<WSProject>)
    case task(company: Company, id: String, title: String)

    var company: Company {
        switch self {
        case let .project(link): link.company
        case let .task(company, _, _): company
        }
    }

    var title: String {
        switch self {
        case let .project(link): link.item.name
        case let .task(_, _, title): title
        }
    }

    static func == (lhs: TaskMapSource, rhs: TaskMapSource) -> Bool { lhs.key == rhs.key }
    func hash(into hasher: inout Hasher) { hasher.combine(key) }
    private var key: String {
        switch self {
        case let .project(link): "p:\(link.item.id)"
        case let .task(_, id, _): "t:\(id)"
        }
    }
}

/// Every project the reader can see: pinned first, then live work. The
/// Projects segment of the Projects tab, inside its NavigationStack.
struct ProjectsListView: View {
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    /// Side by side (iPad): a row selects its project for the detail column
    /// instead of pushing it. Nil on a phone.
    var selection: Binding<ProjectRoute?>? = nil
    /// Opens a project from code (a link, a new one) on the navigator's own path.
    let open: (ProjectRoute) -> Void
    @State private var model: ProjectsListModel
    @State private var tasks: TasksModel
    @State private var showsNewProject = false
    @FocusState private var searchFocused: Bool

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}, selection: Binding<ProjectRoute?>? = nil, open: @escaping (ProjectRoute) -> Void) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        self.selection = selection
        self.open = open
        _model = State(initialValue: ProjectsListModel(session: session, onSessionEnded: onSessionEnded))
        _tasks = State(initialValue: TasksModel(session: session, onSessionEnded: onSessionEnded))
    }

    var body: some View {
        Group {
            if let selection {
                List(selection: selection) { content }
            } else {
                List { content }
                    .modifier(ProjectRoutes(session: session, tasks: tasks, onSessionEnded: onSessionEnded))
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .gsScrollEdgeFade()
        .animation(.snappy, value: model.visible.map(\.id))
        .animation(.snappy, value: model.pinned.map(\.id))
        .overlay { overlay }
        .overlay(alignment: .bottomTrailing) {
            // As on Tasks and Messages: away while searching, and an empty list has its own button.
            if model.search.isEmpty, !searchFocused, !model.cards.isEmpty {
                GSNewButton("New project") { showsNewProject = true }
            }
        }
        .gsRefreshable { await model.load() }
        .task { await model.load() }
        // Side by side, this list never leaves the screen: a change has to reach it.
        .onReceive(NotificationCenter.default.publisher(for: .gsamProjectEdited)) { _ in Task { await model.load() } }
        .alert("Something went wrong", isPresented: Binding(get: { model.actionError != nil }, set: { if !$0 { model.actionError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(model.actionError ?? "")
        }
        .sheet(isPresented: $showsNewProject) {
            NewProjectSheet(session: session) { created in
                showsNewProject = false
                open(.project(created))
                Task { await model.load() }
            }
        }
        .onChange(of: NotificationRouter.shared.openProjectId, initial: true) { Task { await openLinked() } }
        .onChange(of: NotificationRouter.shared.openSession, initial: true) { Task { await openLinked() } }
        .onChange(of: model.cards.map(\.id)) { Task { await openLinked() } }
        .environment(\.gsamClient, session.client)
    }

    @ViewBuilder
    private var content: some View {
        VStack(spacing: GS.Space.s) {
            SearchField(text: $model.search, prompt: "Search projects", focused: $searchFocused)
                .padding(.horizontal, GS.Space.margin)
            WSChips(chips: ProjectFilter.allCases.map { filter in
                WSChips.Chip(id: filter.rawValue, label: filter.label, count: model.cards.isEmpty ? nil : model.cards.filter(filter.keeps).count)
            }, selection: Binding(get: { model.filter.rawValue }, set: { model.filter = ProjectFilter(rawValue: $0) ?? .active }))
        }
        .wsHeaderRow()

        if case .loading = model.state {
            ForEach(0 ..< 4, id: \.self) { _ in ProjectRowView.skeleton.wsCardRow() }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Loading projects")
        }
        if !model.cards.isEmpty, model.visible.isEmpty { GSNoMatch(title: "No projects match") }
        if !model.pinned.isEmpty {
            Section { rows(model.pinned) } header: { WSSectionHeader(title: "Pinned") }
        }
        if !model.unpinned.isEmpty {
            Section { rows(model.unpinned) } header: {
                if !model.pinned.isEmpty { WSSectionHeader(title: "Projects") }
            }
        }
        GSNewButton.Room()
    }

    private func openLinked() async {
        if let (project, session) = await model.takeLinkedSession() {
            open(.project(project, opening: session))
        } else if let link = model.takeLinkedProject() {
            open(.project(link))
        }
    }

    /// Open beside the list.
    private func isOpen(_ card: ProjectCard) -> Bool {
        if case let .project(link, _) = selection?.wrappedValue { link.id == card.link.id } else { false }
    }

    private func rows(_ cards: [ProjectCard]) -> some View {
        ForEach(cards) { card in
            NavigationLink(value: ProjectRoute.project(card.link)) {
                ProjectRowView(card: card, showsCompany: session.companies.count > 1)
            }
            .gsHidesDisclosure()
            .swipeActions(edge: .leading, allowsFullSwipe: true) {
                Button { Task { await model.toggleStar(card) } } label: {
                    Label(card.isStarred ? "Unpin" : "Pin", systemImage: card.isStarred ? "pin.slash" : "pin")
                }
                .tint(GS.primary)
            }
            .contextMenu {
                Button { Task { await model.toggleStar(card) } } label: {
                    Label(card.isStarred ? "Unpin" : "Pin to top", systemImage: card.isStarred ? "pin.slash" : "pin")
                }
                AskAboutButton(AskAbout.project(card.link))
            }
            .wsCardRow(selected: isOpen(card))
            .gsTransition(.opacity.combined(with: .move(edge: .top)))
        }
    }

    @ViewBuilder
    private var overlay: some View {
        switch model.state {
        case .loading:
            EmptyView()
        case let .failed(message):
            GSEmptyState(title: "Could not load projects", symbol: "wifi.exclamationmark", message: message) {
                Button("Try again") { Task { await model.load() } }.buttonStyle(GSPrimaryButtonStyle())
            }
        case .loaded:
            if model.cards.isEmpty, model.visible.isEmpty {
                GSEmptyState(
                    title: "Start your first project", symbol: "folder.badge.plus",
                    message: "A project gives your agents a goal. Your lead plans the tasks and keeps them moving."
                ) {
                    Button("New project") { showsNewProject = true }
                        .buttonStyle(GSPrimaryButtonStyle())
                }
            }
        }
    }
}

extension Color {
    /// A project's own colour ("#10B981"), else the brand colour.
    init(projectHex hex: String?) {
        guard let hex = hex?.trimmingCharacters(in: CharacterSet(charactersIn: "# ")), hex.count == 6,
              let value = UInt32(hex, radix: 16) else { self = GS.primary; return }
        self = Color(uiColor: UIColor(rgb: value))
    }
}

extension TimelineItem.Status {
    var pill: WSPill { WSPill(text: label, symbol: symbol, color: color) }
}

/// A project's colour tile, its initial on it.
struct ProjectTile: View {
    let project: WSProject
    var size: CGFloat = 44

    var body: some View {
        let tint = Color(projectHex: project.color)
        RoundedRectangle(cornerRadius: size * 0.28, style: .continuous)
            .fill(tint.opacity(0.18))
            .overlay(RoundedRectangle(cornerRadius: size * 0.28, style: .continuous).strokeBorder(tint.opacity(0.55)))
            .overlay {
                Text(String(project.name.prefix(1)).uppercased())
                    .font(.custom(GS.Weight.bold.rawValue, fixedSize: size * 0.42))
                    .foregroundStyle(tint)
            }
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

/// Done over total as a thin bar.
struct ProjectProgressBar: View {
    let fraction: Double?
    var tint: Color = GS.primary

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(GS.mutedForeground.opacity(0.18))
                Capsule().fill(tint).frame(width: geo.size.width * (fraction ?? 0))
            }
        }
        .frame(height: 6)
        .animation(.smooth, value: fraction)
        .accessibilityHidden(true)
    }
}

/// Up to three avatars, overlapping.
struct AvatarStack: View {
    let agents: [Agent]
    var size: CGFloat = 24

    var body: some View {
        HStack(spacing: -size * 0.3) {
            ForEach(agents) { agent in
                Avatar(name: agent.name, imagePath: agent.avatarPath, size: size)
                    .background(Circle().fill(GS.background).padding(-1.5))
            }
        }
        .accessibilityElement()
        .accessibilityLabel(agents.isEmpty ? "" : "Working: " + agents.map(\.name).formatted(.list(type: .and)))
    }
}

struct ProjectRowView: View {
    let card: ProjectCard
    var showsCompany = false

    var body: some View {
        let project = card.project
        GSAdaptiveStack(horizontal: .top, spacing: 14) {
            ProjectTile(project: project)
            VStack(alignment: .leading, spacing: 7) {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Text(project.name)
                        .font(GS.font(size: 16, .bold, relativeTo: .subheadline))
                        .foregroundStyle(GS.foreground)
                        .gsLineLimit(2)
                    if card.isStarred {
                        Image(systemName: "pin.fill")
                            .font(.caption2.weight(.bold))
                            .foregroundStyle(GS.primary)
                            .accessibilityLabel("Pinned")
                    }
                    Spacer(minLength: 0)
                    if !card.working.isEmpty { AvatarStack(agents: card.working) }
                }
                if let latest = card.latestSession {
                    HStack(alignment: .firstTextBaseline, spacing: 6) {
                        if card.hasUnread {
                            Circle().fill(GS.primary).frame(width: 8, height: 8)
                                .accessibilityLabel("Unread")
                        }
                        Text(latest.title)
                            .font(GS.font(.subheadline, card.hasUnread ? .bold : .medium))
                            .foregroundStyle(GS.foreground)
                            .gsLineLimit(1)
                        Spacer(minLength: 0)
                        Text(latest.at.formatted(.relative(presentation: .named, unitsStyle: .abbreviated)))
                            .font(GS.font(.caption2))
                            .foregroundStyle(card.hasUnread ? GS.primary : GS.mutedForeground)
                    }
                }
                GSAdaptiveStack(spacing: 6) {
                    if project.archivedAt != nil { WSPill.archived } else if let health = card.health() { health.pill }
                    if card.blocked > 0 {
                        WSPill(text: "\(card.blocked) blocked", symbol: "hand.raised.fill", color: GS.status("blocked"))
                    }
                }
                ProjectProgressBar(fraction: project.progress, tint: Color(projectHex: project.color))
                Text(caption)
                    .font(GS.font(.footnote))
                    .foregroundStyle(GS.mutedForeground)
                    .gsLineLimit(2)
            }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }

    private var caption: String {
        var parts: [String] = []
        if let total = card.project.taskCount, total > 0 { parts.append("\(card.project.doneTaskCount ?? 0) of \(total) done") }
        else { parts.append("No tasks yet") }
        if let next = card.next {
            parts.append("Next: \(next.title), \(WSDay.label(date: next.due))")
        } else if let due = WSDay.label(card.project.targetDate) {
            parts.append("due \(due)")
        }
        if showsCompany { parts.append(card.company.name) }
        return parts.joined(separator: " · ")
    }

    static var skeleton: some View {
        HStack(alignment: .top, spacing: 14) {
            RoundedRectangle(cornerRadius: 12, style: .continuous).fill(GS.muted).frame(width: 44, height: 44)
            VStack(alignment: .leading, spacing: 8) {
                Capsule().fill(GS.muted).frame(width: 170, height: 14)
                Capsule().fill(GS.muted).frame(width: 90, height: 18)
                Capsule().fill(GS.muted).frame(height: 6)
                Capsule().fill(GS.muted).frame(width: 200, height: 10)
            }
        }
        .padding(.vertical, 2)
        .redacted(reason: .placeholder)
    }
}

/// Where a ProjectRoute goes, for whichever stack holds the Projects screens.
struct ProjectRoutes: ViewModifier {
    let session: Session
    let tasks: TasksModel
    let onSessionEnded: @MainActor () -> Void

    func body(content: Content) -> some View {
        content.navigationDestination(for: ProjectRoute.self) { route in
            switch route {
            case let .project(link, opening): ProjectView(link: link, session: session, onSessionEnded: onSessionEnded, opening: opening)
            case let .map(source): TaskTreeView(source: source, session: session, onSessionEnded: onSessionEnded)
            case let .task(row): TaskDetailView(row: row, model: tasks, session: session, onSessionEnded: onSessionEnded)
            case let .session(route): FocusSessionView(route: route, session: session, onSessionEnded: onSessionEnded)
            }
        }
    }
}

/// The Projects screens. A phone pushes list → project → task map in one
/// stack. A wide screen (iPad) keeps the list on the left and the open
/// project, its map and its tasks in the detail column. One path either way
/// (its first entry is the open project), so resizing keeps what is open.
struct ProjectsNavigator: View {
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @Binding var path: [ProjectRoute]
    /// The list's large title; the Projects tab shows its picker instead.
    var title: String? = nil
    /// The Projects tab's Projects | Tasks | Updates picker, on the list
    /// column's root only (never the detail column).
    var picker: ProjectsPicker? = nil
    @State private var tasks: TasksModel
    @Environment(\.horizontalSizeClass) private var sizeClass

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void, path: Binding<[ProjectRoute]>, title: String? = nil, picker: ProjectsPicker? = nil) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        _path = path
        self.title = title
        self.picker = picker
        _tasks = State(initialValue: TasksModel(session: session, onSessionEnded: onSessionEnded))
    }

    var body: some View {
        Group {
            if sizeClass == .regular {
                NavigationSplitView {
                    titled(ProjectsListView(session: session, onSessionEnded: onSessionEnded, selection: Binding(
                        get: { path.first },
                        set: { path = $0.map { [$0] } ?? [] }
                    ), open: { path = [$0] }))
                } detail: {
                    NavigationStack(path: Binding(get: { Array(path.dropFirst()) }, set: { path = Array(path.prefix(1)) + $0 })) {
                        Group {
                            if case let .project(link, opening) = path.first {
                                ProjectView(link: link, session: session, onSessionEnded: onSessionEnded, opening: opening).id(path.first)
                            } else {
                                GSEmptyState(title: "Pick a project", symbol: "folder", message: "Choose a project on the left to see its tasks and its map.")
                                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                                    .gsTopGlow(height: 320)
                            }
                        }
                        .modifier(ProjectRoutes(session: session, tasks: tasks, onSessionEnded: onSessionEnded))
                    }
                }
                // Up behind the tab bar, which was left white.
                .ignoresSafeArea(.container, edges: .top)
            } else {
                NavigationStack(path: $path) {
                    titled(ProjectsListView(session: session, onSessionEnded: onSessionEnded, open: { path.append($0) }))
                }
            }
        }
        .environment(\.gsamClient, session.client)
    }

    @ViewBuilder
    private func titled(_ list: ProjectsListView) -> some View {
        if let picker {
            list.gsScreen("Projects", controls: { picker })
        } else if let title {
            list.navigationTitle(title).navigationBarTitleDisplayMode(.large)
        } else {
            list
        }
    }
}
