import SwiftUI

/// Team live: the company's agents as a living ecosystem. The lead in the
/// middle, the team around it in crews by the work they do, lines to each
/// agent's manager and lighter ones between agents who work together, a
/// soft glow on whoever is working. Refreshes every 15 seconds while open.
struct TeamLiveView: View {
    let agents: AgentsModel
    let tasks: TasksModel
    let messages: ConversationsModel
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    /// Its own, so refreshing here never disturbs Today's cards.
    @State private var decisions: DecisionsModel
    @State private var companyId: String?
    @State private var selected: String?
    @State private var showsList = false
    @State private var path = NavigationPath()
    @Environment(\.dismiss) private var dismiss
    /// On a wide iPad the card sits beside the map instead of over its bottom.
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var width: CGFloat = 0
    private var cardBeside: Bool { sizeClass == .regular && width >= 1000 }

    init(agents: AgentsModel, tasks: TasksModel, messages: ConversationsModel, session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.agents = agents
        self.tasks = tasks
        self.messages = messages
        self.session = session
        self.onSessionEnded = onSessionEnded
        _decisions = State(initialValue: DecisionsModel(session: session, onSessionEnded: onSessionEnded))
        #if DEBUG
        _selected = State(initialValue: DemoMode.teamSelection)
        #endif
    }

    private var rows: [AgentRow] {
        guard case let .loaded(rows) = agents.state else { return [] }
        let company = companyId ?? rows.first?.company.id
        return rows.filter { $0.company.id == company }
    }

    private var waiting: Set<String> {
        guard case let .loaded(cards) = decisions.state else { return [] }
        return Set(cards.compactMap(\.card.waiting?.id))
    }

    /// The team's chats, for who works with whom.
    private var chats: [Conversation] {
        guard case let .loaded(all) = messages.state, let company = rows.first?.company.id else { return [] }
        return all.filter { $0.company.id == company }
    }

    private var companies: [Company] {
        guard case let .loaded(rows) = agents.state else { return [] }
        var seen = Set<String>()
        return rows.map(\.company).filter { seen.insert($0.id).inserted }
    }

    var body: some View {
        let links = TeamLive.links(rows.map(\.agent), chats: chats)
        let nodes = TeamLive.nodes(rows, waiting: waiting, links: links)
        GSStack(path: $path) {
            ZStack {
                TeamLiveBackground()
                if showsList {
                    TeamLiveList(nodes: nodes) { selected = $0 }
                        .padding(.top, 96)
                } else {
                    TeamLiveMap(nodes: nodes, links: links, leadId: rows.first(where: \.isLead)?.id, selected: $selected)
                        // Its names stop growing here, so the space between agents does too.
                        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                        // The whole team fits below the fade and above the mask's lower edge.
                        .padding(.vertical, 24)
                        // Zoomed in, the map stays below the header and fades
                        // out at its top edge instead of running under the title.
                        .mask {
                            VStack(spacing: 0) {
                                LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom).frame(height: 24)
                                Rectangle()
                            }
                        }
                        .padding(.top, 96)
                        .padding(.bottom, selected == nil || cardBeside ? 0 : 196)
                        .padding(.trailing, selected != nil && cardBeside ? Self.panelWidth + 24 : 0)
                }
            }
            .overlay(alignment: .top) { header(nodes) }
            .overlay(alignment: cardBeside ? .topTrailing : .bottom) {
                if let node = nodes.first(where: { $0.id == selected }) {
                    TeamLiveCard(node: node, messages: messages) { selected = nil }
                        .frame(maxWidth: cardBeside ? Self.panelWidth : 560)
                        .padding(.horizontal, cardBeside ? 16 : 12)
                        .padding(.top, cardBeside ? 76 : 0)
                        .padding(.bottom, 8)
                        .gsTransition(.move(edge: cardBeside ? .trailing : .bottom).combined(with: .opacity))
                        .id(node.id)
                }
            }
            .overlay {
                switch agents.state {
                case .loading:
                    ProgressView().tint(GS.foreground)
                case let .failed(message):
                    GSEmptyState(title: "Could not load the team", symbol: "wifi.exclamationmark", message: message) {
                        Button("Try again") { Task { await agents.load() } }
                            .buttonStyle(GSPrimaryButtonStyle())
                    }
                case .loaded:
                    if nodes.isEmpty {
                        GSEmptyState(title: "No agents yet", symbol: "person.3", message: "Your first agent leads the team and hires the rest with you.") {
                            Button("Hire an agent") { NotificationRouter.shared.openFromOutside(.open("gsam://settings/hire")) }
                                .buttonStyle(GSPrimaryButtonStyle())
                        }
                    }
                }
            }
            .animation(.smooth(duration: 0.45), value: selected)
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: TaskRow.self) { row in
                TaskDetailView(row: row, model: tasks, session: session, onSessionEnded: onSessionEnded)
            }
            .navigationDestination(for: RunWatchRoute.self) { route in
                RunWatchView(row: route.row, messages: messages, session: session, onSessionEnded: onSessionEnded)
            }
            .navigationDestination(for: Conversation.self) { conversation in
                ChatView(
                    model: ChatModel(conversation: conversation, session: session, onSessionEnded: onSessionEnded),
                    showsCompany: session.companies.count > 1
                )
            }
        }
        .askAboutHost(session: session, messages: messages, onSessionEnded: onSessionEnded)
        .preferredColorScheme(.dark)
        .task {
            // Chat needs the chats to open an agent's existing conversation.
            if case .loading = messages.state { await messages.loadIfStale() }
        }
        .task {
            while !Task.isCancelled {
                async let a: Void = agents.load()
                async let b: Void = decisions.load()
                _ = await (a, b)
                try? await Task.sleep(for: .seconds(15))
            }
        }
    }

    private static let panelWidth: CGFloat = 380

    private func header(_ nodes: [TeamLiveNode]) -> some View {
        HStack(spacing: 10) {
            Button { dismiss() } label: {
                Image(systemName: "xmark")
                    .font(.body.weight(.semibold))
                    .gsIconButton()
            }
            .foregroundStyle(GS.foreground)
            .gsGlass(cornerRadius: 22, interactive: true)
            .accessibilityLabel("Close")

            VStack(spacing: 2) {
                titleLine
                Text(TeamLive.summary(nodes))
                    .font(GS.font(.footnote, .medium))
                    .foregroundStyle(GS.mutedForeground)
                    .contentTransition(.numericText())
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
            }
            // A bar of a fixed height, so its words stop growing where the system's own bars do.
            .dynamicTypeSize(...DynamicTypeSize.accessibility1)
            .frame(maxWidth: .infinity)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)

            Button { showsList.toggle() } label: {
                Image(systemName: showsList ? "circle.hexagongrid" : "list.bullet")
                    .font(.body.weight(.semibold))
                    .gsIconButton()
            }
            .foregroundStyle(GS.foreground)
            .gsGlass(cornerRadius: 22, interactive: true)
            .accessibilityLabel(showsList ? "Show as map" : "Show as list")
        }
        .gsClearsWindowButtons()
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .animation(.smooth, value: TeamLive.summary(nodes))
    }

    @ViewBuilder
    private var titleLine: some View {
        let title = HStack(spacing: 6) {
            Circle().fill(TeamLiveColors.emerald).frame(width: 7, height: 7)
                .shadow(color: TeamLiveColors.emerald, radius: 4)
                .accessibilityHidden(true)
            Text(companies.count > 1 ? (companies.first { $0.id == (companyId ?? companies.first?.id) }?.name ?? "Team view") : "Team view")
                .font(GS.font(.headline, .bold))
                .foregroundStyle(GS.foreground)
                .lineLimit(1)
            if companies.count > 1 {
                Image(systemName: "chevron.up.chevron.down").font(.caption).foregroundStyle(GS.mutedForeground)
            }
        }
        if companies.count > 1 {
            Menu {
                ForEach(companies) { company in
                    Button(company.name) { companyId = company.id; selected = nil }
                }
            } label: { title }
        } else {
            title
        }
    }
}

enum TeamLiveColors {
    static let emerald = Color(uiColor: UIColor(rgb: 0x34D399))
    static var deep: Color { Color(rgb: ThemeChoice.current.shade(dark: true).glow.0) }
    static var night: Color { Color(rgb: ThemeChoice.current.shade(dark: true).today) }
}

/// The theme's own light falling to near black, with a breath of its accent up top.
private struct TeamLiveBackground: View {
    var body: some View {
        ZStack {
            TeamLiveColors.night
            RadialGradient(colors: [TeamLiveColors.deep, TeamLiveColors.night.opacity(0)], center: .center, startRadius: 0, endRadius: 520)
            RadialGradient(colors: [GS.primary.opacity(0.07), .clear], center: .top, startRadius: 0, endRadius: 360)
        }
        .ignoresSafeArea()
        .accessibilityHidden(true)
    }
}

// MARK: Map

private struct TeamLiveMap: View {
    let nodes: [TeamLiveNode]
    let links: [TeamLive.Link]
    let leadId: String?
    @Binding var selected: String?
    @State private var zoom: CGFloat = 1
    @GestureState private var pinch: CGFloat = 1
    @State private var pan: CGSize = .zero
    @GestureState private var drag: CGSize = .zero
    /// Worked out when the team or screen changes, not on every pinch frame.
    @State private var layout = TeamLive.Layout()
    /// Where the overview's crew badges sit, with the layout.
    @State private var badges: [TeamLive.Crew: CGPoint] = [:]
    @State private var viewport: CGSize = .zero
    @ScaledMetric(relativeTo: .caption) private var spacing: CGFloat = 104
    @Environment(\.horizontalSizeClass) private var sizeClass
    /// On iPad the rings open out to use the space; fit still shrinks it if needed.
    private var layoutSpacing: CGFloat { sizeClass == .regular ? spacing * 1.5 : spacing }
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// What the layout depends on.
    private struct LayoutKey: Equatable {
        let agents: [Agent]
        let leadId: String?
        let links: [TeamLive.Link]
        let size: CGSize
        let spacing: CGFloat
    }

    /// Start with the whole team in view.
    private func fitScale(_ size: CGSize) -> CGFloat {
        min(1, size.width / max(layout.size.width, 1), size.height / max(layout.size.height, 1))
    }

    var body: some View {
        GeometryReader { geo in
            let fit = fitScale(geo.size)
            let scale = fit * zoom * pinch
            // Fitted round a big team, names would be too small to read: the
            // map shows crews as labelled clusters until you zoom in.
            let showsNames = TeamLive.showsNames(at: scale)
            let showsTasks = TeamLive.showsTasks(at: scale)
            ZStack {
                TeamLiveLinks(nodes: nodes, links: TeamLive.shown(links, in: layout, selected: selected), layout: layout, spacing: layoutSpacing, selected: selected)
                ForEach(nodes) { node in
                    if let point = layout.points[node.id] {
                        TeamLiveStar(node: node, isLead: node.id == leadId, isSelected: selected == node.id, showsName: showsNames, showsTask: showsTasks) {
                            selected = selected == node.id ? nil : node.id
                        }
                        .position(point)
                    }
                }
                ForEach(layout.clusters) { cluster in
                    let members = nodes.filter { cluster.members.contains($0.id) }
                    TeamLiveCrewName(
                        crew: cluster.crew,
                        working: members.filter { $0.activity == .working }.count,
                        needsYou: members.filter(\.needsYou).count,
                        isBadge: !showsNames,
                        summary: TeamLive.crewSummary(cluster, nodes: nodes)
                    ) { focus(cluster) }
                    // Held at its screen size whatever the zoom.
                    .scaleEffect(1 / max(scale, 0.01))
                    .position(showsNames ? cluster.label : badges[cluster.crew] ?? cluster.label)
                }
            }
            .frame(width: layout.size.width, height: layout.size.height)
            .frame(width: geo.size.width, height: geo.size.height)
            .scaleEffect(scale)
            .offset(x: pan.width + drag.width, y: pan.height + drag.height)
            .animation(.smooth(duration: 0.6), value: nodes)
            .animation(.smooth(duration: 0.6), value: layout)
            .animation(.easeInOut(duration: 0.25), value: showsNames)
            .contentShape(Rectangle())
            .gesture(
                MagnifyGesture()
                    .updating($pinch) { value, state, _ in state = value.magnification }
                    .onEnded { value in zoom = min(max(zoom * value.magnification, 1), TeamLive.maxZoom(fit: fit)) }
            )
            .simultaneousGesture(
                DragGesture(minimumDistance: 10)
                    .updating($drag) { value, state, _ in state = value.translation }
                    .onEnded { value in pan.width += value.translation.width; pan.height += value.translation.height }
            )
            .onTapGesture(count: 2) {
                move {
                    // In far enough that names read, or back out to the whole team.
                    if zoom > 1.05 { zoom = 1; pan = .zero } else { zoom = min(max(2, 1 / fit), TeamLive.maxZoom(fit: fit)) }
                }
            }
            .onTapGesture { selected = nil }
            .onChange(of: LayoutKey(agents: nodes.map(\.row.agent), leadId: leadId, links: links, size: geo.size, spacing: layoutSpacing), initial: true) { _, key in
                // The first map shows at once, already fitted; later changes glide.
                let first = layout.points.isEmpty
                var transaction = Transaction()
                transaction.disablesAnimations = first
                withTransaction(transaction) {
                    viewport = key.size
                    layout = TeamLive.layout(key.agents, leadId: key.leadId, links: key.links, in: key.size, spacing: key.spacing, margin: 76)
                    badges = TeamLive.badges(layout, scale: fitScale(key.size))
                }
                #if DEBUG
                if first, !layout.points.isEmpty, let crew = DemoMode.teamCrew,
                   let cluster = layout.clusters.first(where: { "\($0.crew)" == crew }) {
                    Task { try? await Task.sleep(for: .seconds(1.5)); focus(cluster) }
                }
                #endif
            }
        }
    }

    /// Glides, or under Reduce Motion simply changes.
    private func move(_ change: () -> Void) {
        if reduceMotion { change() } else { withAnimation(.smooth(duration: 0.6), change) }
    }

    /// Zooms to a crew, names at full size.
    private func focus(_ cluster: TeamLive.Cluster) {
        let target = TeamLive.focus(cluster, in: layout, spacing: layoutSpacing, viewport: viewport, fit: fitScale(viewport))
        move { zoom = target.zoom; pan = target.pan }
    }
}

/// A crew's name, in its tint. In the overview, a badge with how many of
/// its agents work and need you; tap it to zoom to the crew.
private struct TeamLiveCrewName: View {
    let crew: TeamLive.Crew
    let working: Int
    let needsYou: Int
    let isBadge: Bool
    let summary: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            if isBadge {
                VStack(spacing: 3) {
                    Text(crew.title)
                        .font(GS.font(size: TeamLive.badgeNameSize, .semibold, relativeTo: .footnote))
                        .foregroundStyle(crew.tint)
                    HStack(spacing: 8) {
                        if working > 0 {
                            HStack(spacing: 4) {
                                Circle().fill(TeamLiveColors.emerald).frame(width: 6, height: 6)
                                Text("\(working) working")
                            }
                            .foregroundStyle(GS.foreground.opacity(0.85))
                        }
                        if needsYou > 0 {
                            Label("\(needsYou)", systemImage: "hand.raised.fill")
                                .labelStyle(.titleAndIcon)
                                .foregroundStyle(GS.primary)
                        }
                        if working == 0, needsYou == 0 {
                            Text("Quiet").foregroundStyle(GS.mutedForeground)
                        }
                    }
                    .font(GS.font(size: TeamLive.badgeCountSize, .medium, relativeTo: .caption))
                }
                .lineLimit(1)
                .fixedSize()
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .gsGlass(cornerRadius: 14, tint: crew.tint.opacity(0.08))
                .gsTransition(.opacity.combined(with: .scale(scale: 0.92)))
            } else {
                Text(crew.title.uppercased())
                    .font(GS.font(size: TeamLive.crewNameSize, .semibold, relativeTo: .caption2))
                    .tracking(1.2)
                    .foregroundStyle(crew.tint.opacity(0.85))
                    .lineLimit(1)
                    .fixedSize()
                    .padding(.vertical, 4)
                    .gsTransition(.opacity)
            }
        }
        .buttonStyle(.plain)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(summary)
        .accessibilityAddTraits(.isButton)
        .accessibilityHint("Zooms in to the crew")
    }
}

extension TeamLive.Crew {
    /// The crew's own hue from the avatar palette, so the map stays in the
    /// app's colours: green builders, lime review, teal research, amber
    /// client work, coral marketing, slate operations.
    var tint: Color {
        let index = [0, 1, 2, 3, 5, 4][rawValue]
        let hue = AvatarTint.palette[index]
        return Color(uiColor: GS.dynamicUI(light: hue.lightInk, dark: hue.darkInk))
    }
}

/// A soft cloud of its tint behind each crew, a line from each agent to its
/// manager and a lighter dotted one between agents who work together. Lines
/// bend a little, like threads. Drawn once per change, not per frame.
private struct TeamLiveLinks: View {
    let nodes: [TeamLiveNode]
    let links: [TeamLive.Link]
    let layout: TeamLive.Layout
    let spacing: CGFloat
    let selected: String?

    var body: some View {
        Canvas { context, _ in
            // One blurred shape round each crew's agents: a shared tint, not a ring.
            let reach = spacing * 0.6
            for cluster in layout.clusters {
                var cloud = Path()
                for point in cluster.members.compactMap({ layout.points[$0] }) {
                    cloud.addEllipse(in: CGRect(x: point.x - reach, y: point.y - reach, width: reach * 2, height: reach * 2))
                }
                context.drawLayer { layer in
                    layer.addFilter(.blur(radius: spacing * 0.22))
                    layer.fill(cloud, with: .color(cluster.crew.tint.opacity(0.13)))
                }
            }
            let working = Set(nodes.filter { $0.activity == .working }.map(\.id))
            for link in links {
                guard let from = layout.points[link.from], let to = layout.points[link.to] else { continue }
                switch link.kind {
                case .manager:
                    let live = working.contains(link.to)
                    context.stroke(
                        thread(from, to, bend: 0.08),
                        with: .linearGradient(
                            Gradient(colors: [TeamLiveColors.emerald.opacity(live ? 0.55 : 0.16), TeamLiveColors.emerald.opacity(live ? 0.25 : 0.06)]),
                            startPoint: from, endPoint: to
                        ),
                        lineWidth: live ? 1.4 : 1
                    )
                case .together:
                    let live = (working.contains(link.from) && working.contains(link.to)) || link.from == selected || link.to == selected
                    context.stroke(
                        thread(from, to, bend: 0.18),
                        with: .color(live ? TeamLiveColors.emerald.opacity(0.4) : .white.opacity(0.16)),
                        style: StrokeStyle(lineWidth: 1, lineCap: .round, dash: [1, 5])
                    )
                }
            }
        }
        .accessibilityHidden(true)
    }

    /// A gentle curve from `a` to `b`, bowed sideways by `bend` of its length.
    private func thread(_ a: CGPoint, _ b: CGPoint, bend: CGFloat) -> Path {
        let mid = CGPoint(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2)
        let control = CGPoint(x: mid.x - (b.y - a.y) * bend, y: mid.y + (b.x - a.x) * bend)
        var path = Path()
        path.move(to: a)
        path.addQuadCurve(to: b, control: control)
        return path
    }
}

/// One agent: its gem, a glow while it works, its name, and what it is on.
private struct TeamLiveStar: View {
    let node: TeamLiveNode
    let isLead: Bool
    let isSelected: Bool
    /// Off in the overview, where they would be too small to read; the gem
    /// stays put, so names fade in and out round it.
    var showsName = true
    var showsTask = true
    let action: () -> Void
    @Environment(\.motion) private var motion

    private var size: CGFloat { isLead ? 64 : 50 }

    var body: some View {
        Button(action: action) {
            VStack(spacing: 6) {
                ZStack {
                    if node.activity == .working { glow }
                    if isSelected {
                        Circle().stroke(GS.primary, lineWidth: 2).frame(width: size + 12, height: size + 12)
                    }
                    Avatar(name: node.row.agent.name, imagePath: node.row.agent.avatarPath, size: size, live: node.activity == .working)
                        .overlay(alignment: .topTrailing) {
                            if node.needsYou { NeedsYouBadge().offset(x: 3, y: -3) }
                        }
                }
                .frame(width: size, height: size)
                Text(node.row.agent.name)
                    .font(GS.font(size: TeamLive.nameSize, .bold, relativeTo: .caption))
                    .foregroundStyle(GS.foreground)
                    .lineLimit(1)
                    .opacity(showsName ? 1 : 0)
                if let task = node.task {
                    Text(task.task.title)
                        .font(GS.font(size: TeamLive.taskSize, .medium, relativeTo: .caption2))
                        .foregroundStyle(GS.foreground.opacity(0.85))
                        .lineLimit(1)
                        .truncationMode(.tail)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 4)
                        .frame(maxWidth: 128)
                        .fixedSize(horizontal: false, vertical: true)
                        .gsGlass(cornerRadius: 10, tint: TeamLiveColors.emerald.opacity(0.12))
                        .opacity(showsTask ? 1 : 0)
                        .transition(.opacity.combined(with: .scale(scale: 0.9)))
                }
            }
            .frame(width: 136)
            // Dimmed, not faded out: the name stays readable for low vision.
            .opacity(node.activity == .paused ? 0.75 : 1)
            .saturation(node.activity == .paused ? 0 : 1)
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(node.accessibilityLabel)
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : .isButton)
        .accessibilityHint("Shows the agent's card")
    }

    /// A soft emerald halo that breathes; still under Reduce Motion, in Low
    /// Power Mode and in the background.
    @ViewBuilder
    private var glow: some View {
        let halo = Circle()
            .fill(RadialGradient(colors: [TeamLiveColors.emerald.opacity(0.7), TeamLiveColors.emerald.opacity(0.18), TeamLiveColors.emerald.opacity(0)], center: .center, startRadius: size * 0.35, endRadius: size * 1.15))
            .frame(width: size * 2.3, height: size * 2.3)
            .allowsHitTesting(false)
        if !motion.allows(visible: true) {
            halo
        } else {
            halo.phaseAnimator([false, true]) { content, up in
                content.scaleEffect(up ? 1.1 : 0.86).opacity(up ? 1 : 0.55)
            } animation: { _ in .easeInOut(duration: 2.4) }
        }
    }
}

private struct NeedsYouBadge: View {
    var body: some View {
        Image(systemName: "hand.raised.fill")
            .font(.system(size: 9, weight: .bold))
            .foregroundStyle(GS.primaryForeground)
            .frame(width: 20, height: 20)
            .background(Circle().fill(GS.primary))
            .overlay(Circle().stroke(TeamLiveColors.night, lineWidth: 2))
            .accessibilityHidden(true)
    }
}

// MARK: Card and list

private struct TeamLiveCard: View {
    let node: TeamLiveNode
    let messages: ConversationsModel
    let onClose: () -> Void

    var body: some View {
        let row = node.row
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .center, spacing: 12) {
                Avatar(name: row.agent.name, imagePath: row.agent.avatarPath, size: 52, live: node.activity == .working)
                VStack(alignment: .leading, spacing: 3) {
                    Text(row.agent.name)
                        .font(GS.font(.title3, .bold))
                        .foregroundStyle(GS.foreground)
                    if let title = row.agent.title ?? row.agent.role {
                        Text(title)
                            .font(GS.font(.subheadline))
                            .foregroundStyle(GS.mutedForeground)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 4)
                Button(action: onClose) {
                    Image(systemName: "xmark")
                        .font(.footnote.weight(.bold))
                        .foregroundStyle(GS.mutedForeground)
                        .frame(width: 32, height: 32)
                        .background(Circle().fill(GS.muted.opacity(0.6)))
                        // A 44pt target around the 32pt disc.
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel("Close card")
            }
            HStack(spacing: 6) {
                AgentStatusPill(agent: row.agent)
                if node.needsYou {
                    Label("Needs you", systemImage: "hand.raised.fill")
                        .font(GS.font(.caption, .semibold))
                        .foregroundStyle(GS.primaryForeground)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(Capsule().fill(GS.primary))
                }
                if let manager = node.managerName {
                    Text("Reports to \(manager)")
                        .font(GS.font(.caption))
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(1)
                }
            }
            Text(nowLine)
                .font(GS.font(.subheadline, .medium))
                .foregroundStyle(node.task == nil ? GS.mutedForeground : GS.foreground)
                .lineLimit(3)
            HStack(spacing: 10) {
                NavigationLink(value: messages.conversation(for: row.agent, in: row.company)) {
                    Label("Chat", systemImage: "bubble.left.fill").frame(maxWidth: .infinity)
                }
                .buttonStyle(GSPrimaryButtonStyle())
                if node.activity == .working {
                    NavigationLink(value: RunWatchRoute(row: row)) {
                        Label("Watch", systemImage: "dot.radiowaves.left.and.right")
                            .font(GS.font(.body, .semibold))
                            .foregroundStyle(GS.foreground)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GS.border))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Watch it work")
                    .accessibilityHint("Shows \(row.agent.name)'s run live, step by step")
                } else if let task = openTask {
                    NavigationLink(value: task) {
                        Label("Open task", systemImage: "arrow.up.right")
                            .font(GS.font(.body, .semibold))
                            .foregroundStyle(GS.foreground)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GS.border))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(18)
        .gsGlass(cornerRadius: 28)
    }

    private var openTask: TaskRow? { node.task ?? node.row.current ?? node.row.tasks.first }

    private var nowLine: String {
        if let task = node.task {
            return "Working on \(task.task.identifier.map { "\($0) " } ?? "")\(task.task.title)"
        }
        if node.activity == .paused { return "Paused. Takes no new work." }
        let open = node.row.tasks.count
        return open == 0 ? "No open tasks" : "\(open) open task\(open == 1 ? "" : "s"), none started"
    }
}

/// The same team as a plain list, for VoiceOver and large text.
private struct TeamLiveList: View {
    let nodes: [TeamLiveNode]
    let onSelect: (String) -> Void

    var body: some View {
        List(nodes) { node in
            Button { onSelect(node.id) } label: {
                HStack(spacing: 12) {
                    Avatar(name: node.row.agent.name, imagePath: node.row.agent.avatarPath, size: 40, live: node.activity == .working)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(node.row.agent.name)
                            .font(GS.font(.subheadline, .bold))
                            .foregroundStyle(GS.foreground)
                        Text(node.task?.task.title ?? node.row.agent.statusLabel)
                            .font(GS.font(.footnote))
                            .foregroundStyle(GS.mutedForeground)
                    }
                    Spacer(minLength: 4)
                    if node.needsYou { NeedsYouBadge() }
                }
            }
            .listRowBackground(Color.clear)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(node.accessibilityLabel)
            .accessibilityAddTraits(.isButton)
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
    }
}
