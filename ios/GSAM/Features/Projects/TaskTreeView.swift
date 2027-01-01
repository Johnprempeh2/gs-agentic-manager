import SwiftUI

/// Loads a task map: the project's tree or one task's, and the team for names.
@MainActor
@Observable
final class TaskTreeModel {
    private(set) var state: LoadState<TaskMap> = .loading
    private(set) var agents: [String: Agent] = [:]

    @ObservationIgnored let source: TaskMapSource
    @ObservationIgnored let session: Session
    @ObservationIgnored let onSessionEnded: @MainActor () -> Void

    init(source: TaskMapSource, session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.source = source
        self.session = session
        self.onSessionEnded = onSessionEnded
    }

    var map: TaskMap? {
        guard case let .loaded(map) = state else { return nil }
        return map
    }

    var agentNames: [String: String] { agents.mapValues(\.name) }

    func load() async {
        if case .failed = state { state = .loading }
        let client = session.client
        do {
            async let team = client.agents(companyId: source.company.id)
            let map: TaskMap
            switch source {
            case let .project(link):
                map = TaskMap.build(try await client.projectTree(id: link.item.id), project: (link.item.id, link.item.name))
            case let .task(_, id, _):
                map = TaskMap.build(try await client.taskTree(id: id))
            }
            // Names only decorate the cards.
            agents = Dictionary(((try? await team) ?? []).map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
            state = .loaded(map)
        } catch is CancellationError {
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            state = .failed(message: error.localizedDescription)
        }
    }

    /// The task screen's row for a card.
    func row(_ id: String) -> TaskRow? {
        guard let map, let node = map.node(id), !(map.isProjectRoot && id == map.rootId) else { return nil }
        let task = TaskItem.stub(id: node.id, companyId: source.company.id, identifier: node.identifier, title: node.title,
                                 status: node.status, agentId: node.agentId, userId: node.userId)
        var names = agentNames
        names[session.account.userId] = session.account.user?.name ?? "You"
        return TaskRow(company: source.company, task: task, agent: node.agentId.flatMap { agents[$0] }, names: names)
    }
}

/// The Task map: the web's task tree on the phone. The root on top, its
/// sub-tasks in rows, the chain holding it up drawn dashed, and what to do
/// about it above. Pinch, drag, double-tap to fit; an outline for VoiceOver.
struct TaskTreeView: View {
    let source: TaskMapSource
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var model: TaskTreeModel
    @State private var showFinished = false
    @State private var outline: Bool
    @State private var focus: TaskMapFocus?
    @State private var opened: TaskRow?
    /// The summary folded to one line; kept for the session.
    @State private var collapsed = TaskMapSummary.collapsedThisSession
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.dynamicTypeSize) private var typeSize
    private let pins = TaskPins.shared

    init(source: TaskMapSource, session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.source = source
        self.session = session
        self.onSessionEnded = onSessionEnded
        _model = State(initialValue: TaskTreeModel(source: source, session: session, onSessionEnded: onSessionEnded))
        // The outline for VoiceOver and the largest text sizes: map cards are fixed-size.
        _outline = State(initialValue: UIAccessibility.isVoiceOverRunning || UIApplication.shared.preferredContentSizeCategory.isAccessibilityCategory)
    }

    var body: some View {
        VStack(spacing: 0) {
            switch model.state {
            case .loading:
                TaskMapSkeleton()
            case let .failed(message):
                GSEmptyState(title: "Could not load the task map", symbol: "wifi.exclamationmark", message: message) {
                    Button("Try again") { Task { await model.load() } }.buttonStyle(GSPrimaryButtonStyle())
                }
                .frame(maxHeight: .infinity)
            case let .loaded(map):
                content(map)
            }
        }
        .background(GS.background)
        .navigationTitle("Task map")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    withAnimation(reduceMotion ? nil : .snappy) { outline.toggle() }
                } label: {
                    Label(outline ? "Map" : "Outline", systemImage: outline ? "point.3.connected.trianglepath.dotted" : "list.bullet.indent")
                }
                .accessibilityHint(outline ? "Shows the tasks as a map" : "Shows the tasks as a nested list")
            }
        }
        .navigationDestination(item: $opened) { row in
            TaskDetailView(row: row, model: TasksModel(session: session, onSessionEnded: onSessionEnded), session: session, onSessionEnded: onSessionEnded)
        }
        .task { await model.load() }
    }

    @ViewBuilder
    private func content(_ map: TaskMap) -> some View {
        let visible = map.visibleChildren(showFinished: showFinished)
        let path = map.criticalPath
        let hold = map.holdUp
        let empty = map.nodes.count <= (map.isProjectRoot ? 1 : 0)
        let summary = TaskMapSummary(title: source.title, map: map, hold: hold, agentNames: model.agentNames, me: session.account.userId,
                                     showFinished: $showFinished, collapsed: collapsed, onCollapse: setCollapsed) { id in
            if let hold, hold.isOutside, id == hold.holderId { opened = model.row(id) ?? outsideRow(map, id) }
            else if outline { opened = model.row(id) }
            else { focus = TaskMapFocus(id: id) }
        }
        if empty {
            summary
            GSEmptyState(title: "No tasks in this project", symbol: "checklist", message: "Once the lead plans the work, the map shows how it fits together.")
                .frame(maxHeight: .infinity)
        } else if outline {
            // The summary scrolls with the outline, so large text never pushes the list off screen.
            TaskMapOutline(map: map, children: visible.children, hidden: visible.hidden, path: Set(path), agents: model.agents,
                           companyId: source.company.id, pins: pins, header: summary) { opened = model.row($0) }
                .gsTransition(.opacity)
        } else if typeSize.isAccessibilitySize {
            ScrollView { summary }.frame(maxHeight: 320)
            canvas(map, visible: visible, path: path)
        } else {
            summary
            canvas(map, visible: visible, path: path)
        }
    }

    private func canvas(_ map: TaskMap, visible: (children: [String: [String]], hidden: [String: Int]), path: [String]) -> some View {
            TaskMapCanvas(map: map, children: visible.children, hidden: visible.hidden, path: path, agents: model.agents,
                          companyId: source.company.id, pins: pins, focus: focus, onInteract: { if !collapsed { setCollapsed(true) } }) { opened = model.row($0) }
                .gsTransition(.opacity)
                .sensoryFeedback(.selection, trigger: focus)
    }

    /// Folds or unfolds the summary; no animation under Reduce Motion.
    private func setCollapsed(_ value: Bool) {
        TaskMapSummary.collapsedThisSession = value
        if reduceMotion { collapsed = value } else { withAnimation(.snappy) { collapsed = value } }
    }

    private func outsideRow(_ map: TaskMap, _ id: String) -> TaskRow? {
        guard let node = map.outside[id] else { return nil }
        let task = TaskItem.stub(id: id, companyId: source.company.id, identifier: node.identifier, title: node.title, status: node.status,
                                 agentId: node.agentId, userId: node.userId)
        return TaskRow(company: source.company, task: task, agent: node.agentId.flatMap { model.agents[$0] }, names: model.agentNames)
    }
}

/// A request to bring a card on screen; a fresh one each tap.
struct TaskMapFocus: Equatable {
    let id: String
    var nonce = UUID()
}

// MARK: Summary

private struct TaskMapSummary: View {
    let title: String
    let map: TaskMap
    let hold: TaskMap.HoldUp?
    let agentNames: [String: String]
    let me: String
    @Binding var showFinished: Bool
    let collapsed: Bool
    let onCollapse: (Bool) -> Void
    let onJump: (String) -> Void

    /// Folded or not, for as long as the app runs.
    nonisolated(unsafe) static var collapsedThisSession = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        if collapsed { line } else { full }
    }

    /// "7 of 17 done · 3 blocked", a thin bar and a chevron. The line
    /// unfolds the summary; the red count jumps to what holds it up.
    private var line: some View {
        let progress = map.progress
        return GSAdaptiveStack(spacing: 10) {
            Button { onCollapse(false) } label: {
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 5) {
                        Text("\(progress.done) of \(progress.total) done")
                            .font(GS.font(.subheadline, .bold))
                            .foregroundStyle(GS.foreground)
                        ProjectProgressBar(fraction: progress.total == 0 ? nil : Double(progress.done) / Double(progress.total))
                            .frame(maxWidth: 160)
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(Spoken.progress(progress))
            .accessibilityHint("Shows the summary")
            if progress.blocked > 0, let hold {
                Button { onJump(hold.holderId) } label: {
                    Label("\(progress.blocked) blocked", systemImage: "hand.raised.fill")
                        .font(GS.font(.subheadline, .bold))
                        .foregroundStyle(GS.status("blocked"))
                        .fixedSize()
                        .padding(.horizontal, 10)
                        .frame(minHeight: 44)
                        // 0.07: red text on a stronger wash falls under 4.5:1.
                        .background(Capsule().fill(GS.status("blocked").opacity(0.07)))
                }
                .buttonStyle(.plain)
                .accessibilityHint("Shows what is holding this up")
            }
            Button { onCollapse(false) } label: {
                Image(systemName: "chevron.down")
                    .font(.footnote.weight(.bold))
                    .foregroundStyle(GS.mutedForeground)
                    .gsIconButton()
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Show the summary")
            .accessibilityInputLabels(["Show the summary", "Unfold"])
        }
        .padding(.leading, 16)
        .padding(.trailing, 6)
        .padding(.vertical, 4)
        .gsTransition(.opacity.combined(with: .move(edge: .top)))
    }

    private var full: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Text(title)
                    .font(GS.font(.headline, .bold))
                    .foregroundStyle(GS.foreground)
                    .lineLimit(2)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 0)
                Button { onCollapse(true) } label: {
                    Image(systemName: "chevron.up")
                        .font(.footnote.weight(.bold))
                        .foregroundStyle(GS.mutedForeground)
                        .gsIconButton()
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Fold the summary")
                .accessibilityInputLabels(["Fold the summary", "Fold"])
            }
            TaskProgressSummary(progress: map.progress)
            if let hold { holdCard(hold) }
            Toggle(isOn: $showFinished.animation(reduceMotion ? nil : .snappy)) {
                Text("Show finished work").font(GS.font(.subheadline, .medium)).foregroundStyle(GS.foreground)
            }
            .tint(GS.primary)
            .frame(minHeight: 44)
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 4)
        .gsTransition(.opacity)
    }

    private func holdCard(_ hold: TaskMap.HoldUp) -> some View {
        let blocked = map.node(hold.blockedId)
        let holder = map.node(hold.holderId)
        let who = map.waitingOn(hold.holderId, agentNames: agentNames, me: me)
        let action = holder?.unblockAction
        return Button { onJump(hold.holderId) } label: {
            HStack(alignment: .top, spacing: 12) {
                Image(systemName: "hand.raised.fill")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(GS.status("blocked"))
                    .frame(width: 32, height: 32)
                    .background(Circle().fill(GS.status("blocked").opacity(0.14)))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    Text("What is holding this up")
                        .font(GS.font(.caption, .bold))
                        .foregroundStyle(GS.status("blocked"))
                        .fixedSize(horizontal: false, vertical: true)
                    Text(sentence(blocked: blocked, holder: holder, same: hold.blockedId == hold.holderId))
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.foreground)
                        .multilineTextAlignment(.leading)
                        .fixedSize(horizontal: false, vertical: true)
                    if let who {
                        Text("Waiting on \(who)" + (action.map { ": \($0)" } ?? ""))
                            .font(GS.font(.caption))
                            .foregroundStyle(GS.mutedForeground)
                            .gsLineLimit(2)
                    }
                }
                Spacer(minLength: 0)
                Image(systemName: hold.isOutside ? "arrow.up.right" : "scope")
                    .font(.footnote.weight(.bold))
                    .foregroundStyle(GS.mutedForeground)
                    .padding(.top, 8)
                    .accessibilityHidden(true)
            }
            .padding(12)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(GS.status("blocked").opacity(0.07)))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(GS.status("blocked").opacity(0.35)))
            .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        }
        .buttonStyle(.plain)
        .accessibilityHint(hold.isOutside ? "Opens the task" : "Shows the task on the map")
    }

    private func name(_ node: TaskMap.Node?) -> String {
        guard let node else { return "A task" }
        return [node.identifier, "“\(node.title)”"].compactMap { $0 }.joined(separator: " ")
    }

    private func sentence(blocked: TaskMap.Node?, holder: TaskMap.Node?, same: Bool) -> String {
        same ? "\(name(blocked)) is blocked" : "\(name(blocked)) waits on \(name(holder))"
    }
}

// MARK: Canvas

private struct TaskMapCanvas: View {
    let map: TaskMap
    let children: [String: [String]]
    let hidden: [String: Int]
    let path: [String]
    let agents: [String: Agent]
    let companyId: String
    let pins: TaskPins
    let focus: TaskMapFocus?
    /// The person panned or zoomed.
    let onInteract: () -> Void
    let onOpen: (String) -> Void

    @State private var zoom: CGFloat = 1
    @GestureState private var pinch: CGFloat = 1
    @State private var pan: CGSize = .zero
    @GestureState private var drag: CGSize = .zero
    @State private var viewport: CGSize = .zero
    @State private var highlighted: String?
    /// Worked out when the tree changes, not on every pinch frame.
    @State private var layout = TaskMapLayout()
    @State private var ids: [String] = []
    /// The first layout has picked where the map opens.
    @State private var opened = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Card titles are 14pt: under this the map shows branch summaries instead.
    static let readableScale: CGFloat = 0.68
    /// Where a big map opens: two cards across a phone.
    static let openScale: CGFloat = 0.8
    private static let margin: CGFloat = 24
    /// A branch narrower than this on screen gets no summary: they would pile up.
    static let minBadgeWidth: CGFloat = 68

    private func fitScale(_ size: CGSize, _ layout: TaskMapLayout) -> CGFloat {
        min(1, (size.width - Self.margin) / max(layout.size.width, 1), (size.height - Self.margin) / max(layout.size.height, 1))
    }

    private func maxZoom(_ fit: CGFloat) -> CGFloat { max(3, 1.6 / max(fit, 0.01)) }

    var body: some View {
        GeometryReader { geo in
            let fit = fitScale(geo.size, layout)
            let scale = fit * zoom * pinch
            let detailed = scale >= Self.readableScale - 0.001
            let blockedPath = path.contains { map.nodes[$0]?.isBlocked == true }
            ZStack(alignment: .topLeading) {
                TaskMapLines(layout: layout, path: path, pathColor: blockedPath ? GS.status("blocked") : GS.primary)
                ForEach(ids, id: \.self) { id in
                    if let frame = layout.frames[id], let node = map.nodes[id] {
                        card(node, detailed: detailed, onPath: path.contains(id))
                            .frame(width: frame.width, height: frame.height)
                            .position(x: frame.midX, y: frame.midY)
                    }
                }
            }
            .frame(width: layout.size.width, height: layout.size.height)
            .frame(width: geo.size.width, height: geo.size.height)
            .scaleEffect(scale)
            .offset(x: pan.width + drag.width, y: pan.height + drag.height)
            .overlay {
                if !detailed { summaries(layout, scale: scale, viewport: geo.size) }
            }
            .animation(.easeInOut(duration: 0.2), value: detailed)
            .contentShape(Rectangle())
            .gesture(
                MagnifyGesture()
                    .updating($pinch) { value, state, _ in state = value.magnification }
                    .onChanged { _ in onInteract() }
                    .onEnded { value in zoom = min(max(zoom * value.magnification, 1), maxZoom(fit)) }
            )
            .simultaneousGesture(
                DragGesture(minimumDistance: 10)
                    .updating($drag) { value, state, _ in state = value.translation }
                    .onChanged { _ in onInteract() }
                    .onEnded { value in pan.width += value.translation.width; pan.height += value.translation.height }
            )
            .onTapGesture(count: 2) {
                onInteract()
                move { if zoom > 1.05 { zoom = 1; pan = .zero } else { zoom = min(1 / fit, maxZoom(fit)); pan = .zero } }
            }
            .overlay(alignment: .bottomTrailing) { controls(fit: fit) }
            .clipped()
            .onChange(of: children, initial: true) { _, children in
                layout = TaskMapLayout.make(root: map.rootId, children: children)
                ids = layout.frames.keys.sorted()
                if !opened, focus == nil { opened = openOnRoot(viewport: geo.size) }
            }
            .onAppear {
                viewport = geo.size
                if !opened, focus == nil { opened = openOnRoot(viewport: geo.size) }
            }
            .onChange(of: geo.size) { _, size in viewport = size }
            .onChange(of: focus, initial: true) { _, request in
                guard let request, let frame = layout.frames[request.id] else { return }
                show(frame, in: layout, fit: fitScale(viewport == .zero ? geo.size : viewport, layout), scale: max(1, fit * zoom))
                highlighted = request.id
            }
        }
        #if DEBUG
        .task {
            // `-GSAMDemo taskmap`: open on what holds the project up.
            guard DemoProjects.focusesHoldUp, let id = map.holdUp?.holderId, layout.frames[id] != nil else { return }
            try? await Task.sleep(for: .seconds(1))
            show(layout.frames[id]!, in: layout, fit: fitScale(viewport, layout), scale: 1)
            highlighted = id
            // The screenshot shows the folded summary, as after a pan, unless asked to keep it open.
            if !UserDefaults.standard.bool(forKey: "GSAMMapExpanded") { onInteract() }
        }
        #endif
    }

    /// A map too big to read whole opens on its main goal, the root, near
    /// the top at reading size; Fit and pinching out still show it all.
    /// False until there is a viewport to open in.
    private func openOnRoot(viewport: CGSize) -> Bool {
        guard viewport.height > 0, let root = layout.frames[map.rootId] else { return false }
        let fit = fitScale(viewport, layout)
        guard fit < Self.readableScale else { return true }
        let scale = min(Self.openScale, maxZoom(fit) * fit)
        zoom = scale / fit
        // Root's top `margin` below the viewport's top, centred across.
        pan = CGSize(width: -(root.midX - layout.size.width / 2) * scale,
                     height: Self.margin - viewport.height / 2 - (root.minY - layout.size.height / 2) * scale)
        return true
    }

    /// Centres a card at `scale` (screen points per map point).
    private func show(_ frame: CGRect, in layout: TaskMapLayout, fit: CGFloat, scale: CGFloat) {
        let target = min(max(scale / max(fit, 0.01), 1), maxZoom(fit))
        let applied = fit * target
        move {
            zoom = target
            pan = CGSize(width: -(frame.midX - layout.size.width / 2) * applied,
                         height: -(frame.midY - layout.size.height / 2) * applied)
        }
    }

    private func move(_ change: () -> Void) {
        if reduceMotion { change() } else { withAnimation(.smooth(duration: 0.5), change) }
    }

    @ViewBuilder
    private func card(_ node: TaskMap.Node, detailed: Bool, onPath: Bool) -> some View {
        let isRoot = node.id == map.rootId
        let pinned = pins.isPinned(node.id, in: companyId)
        let label = isRoot && map.isProjectRoot
            ? "Project, \(node.title), \(Spoken.progress(map.progress))"
            : node.spokenLabel(agent: node.agentId.flatMap { agents[$0]?.name }, kids: children[node.id]?.count ?? 0, onPath: onPath, pinned: pinned)
        if detailed {
            Button { if !(isRoot && map.isProjectRoot) { onOpen(node.id) } } label: {
                TaskMapCard(node: node, agent: node.agentId.flatMap { agents[$0] }, isProjectRoot: isRoot && map.isProjectRoot,
                            progress: isRoot ? map.progress : nil, hiddenDone: hidden[node.id] ?? 0, onPath: onPath,
                            pinned: pinned, highlighted: highlighted == node.id)
            }
            .buttonStyle(.plain)
            .contextMenu {
                if !(isRoot && map.isProjectRoot) {
                    Button { onOpen(node.id) } label: { Label("Open task", systemImage: "arrow.up.right") }
                    Button { pins.toggle(node.id, in: companyId) } label: {
                        Label(pinned ? "Unpin" : "Pin", systemImage: pinned ? "pin.slash" : "pin")
                    }
                }
            }
            .accessibilityLabel(label)
            .accessibilityHint(isRoot && map.isProjectRoot ? "" : "Opens the task")
        } else {
            // Too small to read: the branch summaries say it instead.
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .fill(GS.status(node.status).opacity(node.isFinished ? 0.18 : 0.3))
                .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .strokeBorder(onPath ? (node.isBlocked ? GS.status("blocked") : GS.primary) : GS.status(node.status).opacity(0.6), lineWidth: onPath ? 6 : 2))
                .accessibilityHidden(true)
        }
    }

    /// One summary per branch under the root, held at screen size.
    private func summaries(_ layout: TaskMapLayout, scale: CGFloat, viewport: CGSize) -> some View {
        let offset = CGSize(width: pan.width + drag.width, height: pan.height + drag.height)
        func screen(_ rect: CGRect) -> CGRect {
            CGRect(x: viewport.width / 2 + (rect.minX - layout.size.width / 2) * scale + offset.width,
                   y: viewport.height / 2 + (rect.minY - layout.size.height / 2) * scale + offset.height,
                   width: rect.width * scale, height: rect.height * scale)
        }
        let branches = [map.rootId] + (children[map.rootId] ?? [])
        // The root's summary sits inside the canvas, not cut off above it; a
        // branch's sits below the root's, so the two never cover each other.
        let rootRect = layout.frames[map.rootId].map(screen) ?? .zero
        let rootY = rootRect.minY + max(rootRect.height / 2, 40)
        return ZStack(alignment: .topLeading) {
            ForEach(branches, id: \.self) { id in
                if let box = id == map.rootId ? layout.frames[id] : layout.boxes[id], let node = map.nodes[id],
                   id == map.rootId || box.width * scale >= Self.minBadgeWidth {
                    let rect = screen(box)
                    TaskMapBranchBadge(node: node, counts: branchCounts(id), isRoot: id == map.rootId)
                        .frame(width: max(id == map.rootId ? 150 : 64, rect.width - 4))
                        .position(x: rect.midX, y: id == map.rootId ? rootY : max(rect.minY + 30, rootY + 90))
                        .onTapGesture {
                            // Into the branch, names readable.
                            show(id == map.rootId ? box : CGRect(x: box.minX, y: box.minY, width: box.width, height: min(box.height, 360)),
                                 in: layout, fit: fitScale(viewport, layout), scale: max(Self.readableScale + 0.05, min(1, (viewport.width - 24) / box.width)))
                        }
                }
            }
        }
        .frame(width: viewport.width, height: viewport.height, alignment: .topLeading)
        .allowsHitTesting(true)
    }

    private func branchCounts(_ id: String) -> TaskMap.Progress {
        var result = TaskMap.Progress()
        var stack = id == map.rootId ? (map.children[id] ?? []) : [id]
        while let current = stack.popLast() {
            if let node = map.nodes[current] {
                switch node.status {
                case "done": result.done += 1
                case "cancelled": break
                case "blocked": result.blocked += 1
                case "in_progress", "in_review": result.active += 1
                default: result.notStarted += 1
                }
            }
            stack.append(contentsOf: map.children[current] ?? [])
        }
        return result
    }

    private func controls(fit: CGFloat) -> some View {
        VStack(spacing: 0) {
            zoomButton("plus.magnifyingglass", "Zoom in") { zoom = min(zoom * 1.5, maxZoom(fit)) }
            Divider().frame(width: 28)
            zoomButton("minus.magnifyingglass", "Zoom out") { zoom = max(zoom / 1.5, 1); if zoom == 1 { pan = .zero } }
            Divider().frame(width: 28)
            zoomButton("arrow.down.right.and.arrow.up.left", "Fit the whole map") { zoom = 1; pan = .zero }
        }
        .gsGlass(cornerRadius: 22)
        .padding(16)
    }

    private func zoomButton(_ symbol: String, _ label: String, _ action: @escaping () -> Void) -> some View {
        Button { onInteract(); move(action) } label: {
            Image(systemName: symbol)
                .font(.system(size: 17, weight: .semibold))
                .foregroundStyle(GS.foreground)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

/// The connector lines and the dashed critical path, in one Canvas.
private struct TaskMapLines: View {
    let layout: TaskMapLayout
    let path: [String]
    let pathColor: Color

    var body: some View {
        Canvas { context, _ in
            var lines = Path()
            for edge in layout.edges {
                guard let from = layout.frames[edge.from], let to = layout.frames[edge.to] else { continue }
                if edge.stacked {
                    let spine = from.minX + TaskMapLayout.stackInset / 2
                    lines.move(to: CGPoint(x: spine, y: from.maxY))
                    lines.addLine(to: CGPoint(x: spine, y: to.midY - 10))
                    lines.addQuadCurve(to: CGPoint(x: spine + 10, y: to.midY), control: CGPoint(x: spine, y: to.midY))
                    lines.addLine(to: CGPoint(x: to.minX, y: to.midY))
                } else if !edge.via.isEmpty {
                    lines.move(to: CGPoint(x: from.midX, y: from.maxY))
                    for point in edge.via { lines.addLine(to: point) }
                    lines.addLine(to: CGPoint(x: to.midX, y: to.minY))
                } else {
                    let midY = from.maxY + TaskMapLayout.gapY / 2
                    lines.move(to: CGPoint(x: from.midX, y: from.maxY))
                    lines.addLine(to: CGPoint(x: from.midX, y: midY))
                    lines.addLine(to: CGPoint(x: to.midX, y: midY))
                    lines.addLine(to: CGPoint(x: to.midX, y: to.minY))
                }
            }
            context.stroke(lines, with: .color(GS.mutedForeground.opacity(0.4)), lineWidth: 1.5)

            var critical = Path()
            let points = path.compactMap { layout.frames[$0].map { CGPoint(x: $0.midX, y: $0.midY) } }
            if let first = points.first {
                critical.move(to: first)
                for point in points.dropFirst() { critical.addLine(to: point) }
            }
            context.stroke(critical, with: .color(pathColor), style: StrokeStyle(lineWidth: 3.5, lineCap: .round, lineJoin: .round, dash: [9, 7]))
        }
        .frame(width: layout.size.width, height: layout.size.height)
        .accessibilityHidden(true)
    }
}

/// A card: key, status, title, who has it, and a blocked badge.
private struct TaskMapCard: View {
    let node: TaskMap.Node
    let agent: Agent?
    let isProjectRoot: Bool
    let progress: TaskMap.Progress?
    let hiddenDone: Int
    let onPath: Bool
    let pinned: Bool
    let highlighted: Bool

    var body: some View {
        let tint = GS.status(node.status)
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                if isProjectRoot {
                    Image(systemName: "folder.fill").font(.system(size: 11, weight: .bold)).foregroundStyle(GS.primary)
                    Text("Project").font(GS.font(size: 11, .bold, relativeTo: .caption2)).foregroundStyle(GS.mutedForeground)
                } else {
                    Image(systemName: TaskItem.statusSymbol(node.status)).font(.system(size: 11, weight: .bold)).foregroundStyle(tint).accessibilityHidden(true)
                    if let key = node.identifier {
                        Text(key).font(GS.font(size: 11, .semibold, relativeTo: .caption2).monospacedDigit()).foregroundStyle(GS.mutedForeground)
                    }
                }
                Spacer(minLength: 0)
                if pinned { Image(systemName: "pin.fill").font(.system(size: 10, weight: .bold)).foregroundStyle(GS.primary) }
                if node.isKey, !isProjectRoot { Image(systemName: "star.fill").font(.system(size: 10, weight: .bold)).foregroundStyle(GS.status("todo")) }
            }
            Text(node.title)
                .font(.custom(GS.Weight.semibold.rawValue, fixedSize: 14))
                .foregroundStyle(GS.foreground)
                .strikethrough(node.status == "cancelled")
                .lineLimit(2)
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
            Spacer(minLength: 0)
            HStack(spacing: 6) {
                if let progress {
                    Text("\(progress.done) of \(progress.total) done")
                        .font(.custom(GS.Weight.medium.rawValue, fixedSize: 11))
                        .foregroundStyle(GS.mutedForeground)
                } else if let agent {
                    Avatar(name: agent.name, imagePath: agent.avatarPath, size: 18)
                    Text(agent.name).font(.custom(GS.Weight.medium.rawValue, fixedSize: 11)).foregroundStyle(GS.mutedForeground).lineLimit(1)
                } else if let person = node.userId {
                    let name = Faces.shared.name(person) ?? "A person"
                    Avatar(name: name, who: person, size: 18)
                    Text(name).font(.custom(GS.Weight.medium.rawValue, fixedSize: 11)).foregroundStyle(GS.mutedForeground).lineLimit(1)
                } else if !isProjectRoot {
                    Text("No one yet").font(.custom(GS.Weight.medium.rawValue, fixedSize: 11)).foregroundStyle(GS.mutedForeground)
                }
                Spacer(minLength: 0)
                if node.isBlocked {
                    Text("Blocked")
                        .font(.custom(GS.Weight.bold.rawValue, fixedSize: 10))
                        .foregroundStyle(GS.status("blocked"))
                        .padding(.horizontal, 6).padding(.vertical, 2)
                        .background(Capsule().fill(GS.status("blocked").opacity(0.07)))
                } else if hiddenDone > 0 {
                    Text("+\(hiddenDone) done").font(.custom(GS.Weight.medium.rawValue, fixedSize: 10)).foregroundStyle(GS.status("done"))
                }
            }
        }
        .padding(.leading, 14)
        .padding([.trailing, .vertical], 10)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(GS.card))
        .overlay(alignment: .leading) {
            UnevenRoundedRectangle(topLeadingRadius: 14, bottomLeadingRadius: 14, style: .continuous)
                .fill(isProjectRoot ? GS.primary : tint)
                .frame(width: 5)
        }
        .overlay {
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .strokeBorder(borderColor, lineWidth: highlighted ? 3 : onPath ? 2 : 1)
        }
        .shadow(color: .black.opacity(0.08), radius: 6, y: 2)
        .opacity(node.isFinished ? 0.7 : 1)
        .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
    }

    private var borderColor: Color {
        if highlighted { return GS.primary }
        if onPath { return node.isBlocked ? GS.status("blocked") : GS.primary }
        return GS.border
    }


}

/// A branch, summarised at screen size while the map is too small to read.
private struct TaskMapBranchBadge: View {
    let node: TaskMap.Node
    let counts: TaskMap.Progress
    let isRoot: Bool

    var body: some View {
        VStack(spacing: 3) {
            Text(node.title)
                .font(GS.font(size: 12, .bold, relativeTo: .caption))
                .foregroundStyle(GS.foreground)
                .multilineTextAlignment(.center)
                .lineLimit(3)
                .minimumScaleFactor(0.85)
            Text("\(counts.done)/\(counts.total) done")
                .font(GS.font(size: 11, .medium, relativeTo: .caption2))
                .foregroundStyle(GS.mutedForeground)
                .monospacedDigit()
            if counts.blocked > 0 {
                Text("\(counts.blocked) blocked")
                    .font(GS.font(size: 11, .bold, relativeTo: .caption2))
                    .foregroundStyle(GS.status("blocked"))
            }
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 7)
        .frame(maxWidth: .infinity)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(GS.card.opacity(0.94)))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(counts.blocked > 0 ? GS.status("blocked").opacity(0.6) : GS.border))
        .shadow(color: .black.opacity(0.1), radius: 6, y: 2)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint("Zooms in on this branch")
        .accessibilityAddTraits(.isButton)
    }
}

// MARK: Outline

/// The same tree as a nested list: each task indented under its parent.
private struct TaskMapOutline<Header: View>: View {
    let map: TaskMap
    let children: [String: [String]]
    let hidden: [String: Int]
    let path: Set<String>
    let agents: [String: Agent]
    let companyId: String
    let pins: TaskPins
    let header: Header
    let onOpen: (String) -> Void

    private var rows: [(id: String, depth: Int)] {
        var out: [(String, Int)] = []
        var stack: [(String, Int)] = [(map.rootId, 0)]
        while let (id, depth) = stack.popLast() {
            out.append((id, depth))
            stack.append(contentsOf: (children[id] ?? []).reversed().map { ($0, depth + 1) })
        }
        return out
    }

    var body: some View {
        List {
            header
                .listRowInsets(EdgeInsets())
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
            ForEach(rows, id: \.id) { row in
            if let node = map.nodes[row.id] {
                let isProject = map.isProjectRoot && row.id == map.rootId
                let pinned = pins.isPinned(row.id, in: companyId)
                Button { if !isProject { onOpen(row.id) } } label: {
                    HStack(spacing: 10) {
                        Image(systemName: isProject ? "folder.fill" : TaskItem.statusSymbol(node.status))
                            .font(.system(size: 15, weight: .semibold))
                            .foregroundStyle(isProject ? GS.primary : GS.status(node.status))
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(node.title).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                            Text([node.identifier, isProject ? nil : TaskItem.statusLabel(node.status), node.agentId.flatMap { agents[$0]?.name },
                                  hidden[row.id].map { "\($0) done hidden" }].compactMap { $0 }.joined(separator: " · "))
                                .font(GS.font(.caption))
                                .foregroundStyle(GS.mutedForeground)
                        }
                        Spacer(minLength: 0)
                        if path.contains(row.id), !isProject {
                            Image(systemName: "point.topleft.down.to.point.bottomright.curvepath")
                                .foregroundStyle(node.isBlocked ? GS.status("blocked") : GS.primary)
                                .accessibilityHidden(true)
                        }
                        if pinned { Image(systemName: "pin.fill").font(.caption).foregroundStyle(GS.primary).accessibilityHidden(true) }
                    }
                    .padding(.leading, CGFloat(row.depth) * 18)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .contextMenu {
                    if !isProject {
                        Button { pins.toggle(row.id, in: companyId) } label: { Label(pinned ? "Unpin" : "Pin", systemImage: pinned ? "pin.slash" : "pin") }
                    }
                }
                .accessibilityLabel((isProject ? "Project, \(node.title), \(Spoken.progress(map.progress))"
                    : node.spokenLabel(agent: node.agentId.flatMap { agents[$0]?.name }, kids: children[row.id]?.count ?? 0,
                                       onPath: path.contains(row.id), pinned: pinned))
                    + (row.depth > 0 ? ", level \(row.depth)" : ""))
                .accessibilityRemoveTraits(isProject ? .isButton : [])
                .listRowBackground(Color.clear)
            }
            }
        }
        .gsScrollEdgeFade()
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
    }
}

// MARK: Loading

private struct TaskMapSkeleton: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Capsule().fill(GS.muted).frame(width: 180, height: 16)
            Capsule().fill(GS.muted).frame(height: 8)
            RoundedRectangle(cornerRadius: 16, style: .continuous).fill(GS.muted).frame(height: 70)
            Spacer().frame(height: 20)
            HStack { Spacer(); RoundedRectangle(cornerRadius: 14).fill(GS.muted).frame(width: 150, height: 72); Spacer() }
            HStack(spacing: 14) {
                ForEach(0 ..< 3, id: \.self) { _ in RoundedRectangle(cornerRadius: 14).fill(GS.muted).frame(height: 72) }
            }
            Spacer()
        }
        .padding(16)
        .redacted(reason: .placeholder)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Loading the task map")
    }
}
