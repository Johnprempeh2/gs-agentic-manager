import SwiftUI
import TipKit
import UserNotifications

/// Desk (the website's Desk, John 19 Dec 2026): Decisions, one card per thing
/// that needs John, decided on the card with one thumb, and the newest
/// Deliverables; both filtered by project. The yes is the one filled button;
/// Not now and the rest sit beside it.
struct DecisionsView: View {
    enum Segment: String, CaseIterable, Identifiable {
        case decisions, deliverables
        var id: String { rawValue }
        var title: String { self == .decisions ? "Decisions" : "Deliverables" }
    }

    let model: DecisionsModel
    let session: Session
    /// Tasks already loaded elsewhere: a card's project when its rows do not say.
    var tasks: TasksModel?
    @State private var desk: DeskModel
    @State private var segment: Segment = .decisions
    /// A deliverable open on the full-screen review.
    @State private var reviewingDeliverable: WSLink<WSDeliverable>?
    /// A deliverable in no project, choosing one.
    @State private var addingToProject: WSLink<WSDeliverable>?
    @State private var pending: PendingInput?
    @State private var link: AppLink?
    @State private var decidedCount = 0
    @State private var showsDesk = false
    @State private var showsPutOff = false
    /// One tile open at a time, so the list stays a summary.
    @State private var expandedId: String?
    @State private var showsTriage = false
    /// High-stakes yeses ask for Face ID first.
    @State private var gate = DecisionGate()
    /// A review card open on the full-screen review.
    @State private var reviewing: CompanyDecision?
    @State private var toast: String?
    @Environment(\.scenePhase) private var scenePhase
    /// Alerts are on, so the empty screen need not ask.
    @State private var alertsOn = true

    init(model: DecisionsModel, session: Session, tasks: TasksModel? = nil) {
        self.model = model
        self.session = session
        self.tasks = tasks
        _desk = State(initialValue: DeskModel(session: session, onSessionEnded: model.onSessionEnded))
    }

    struct PendingInput: Identifiable {
        let decision: CompanyDecision
        let action: DecisionCardAction
        var id: String { decision.id + action.id }
    }

    var body: some View {
        content
            .gsReadableWidth()
            .gsScreen("Desk", trailing: {
                if model.phoneCards.count >= 2 {
                    Button { showsTriage = true } label: {
                        Label("One at a time", systemImage: "rectangle.stack")
                    }
                    .accessibilityHint("Decide one card at a time")
                }
            }, controls: {
                GSPicker("Show", selection: $segment, options: [
                    .init(.decisions, Segment.decisions.title, count: model.phoneCards.isEmpty ? nil : model.phoneCards.count),
                    .init(.deliverables, Segment.deliverables.title),
                ])
            })
            .fullScreenCover(isPresented: $showsTriage) {
                TriageView(model: model, session: session)
            }
            .reviewCover($reviewing, session: session, onSessionEnded: model.onSessionEnded) { message in
                toast = message
                Task { await model.load() }
            }
            .reviewToast($toast)
            .task { await desk.loadProjects() }
            // Again after each send: it may have been a Not now.
            .task(id: model.working.isEmpty) { if model.working.isEmpty { await model.loadPutOff() } }
            .task(id: segment == .deliverables ? selection : nil) {
                guard segment == .deliverables else { return }
                // In turn: the first load says whether the scan is needed.
                await desk.showDeliverables(selection)
                await desk.loadUnlinked()
            }
            .fullScreenCover(item: $reviewingDeliverable) { target in
                ReviewView(model: ReviewModel(company: target.company, deliverable: target.item, session: session, onSessionEnded: model.onSessionEnded)) { message in
                    toast = message
                    Task { await desk.showDeliverables(selection, force: true) }
                }
            }
            .sheet(item: $addingToProject) { target in
                AddToProjectSheet(deliverable: target, projects: desk.companyProjects[target.company.id] ?? []) { project in
                    addingToProject = nil
                    Task {
                        if await desk.addToProject(target, project: project) { toast = "Added to \(project.name)" }
                    }
                }
            }
            .alert("Not added", isPresented: Binding(get: { desk.linkError != nil }, set: { if !$0 { desk.linkError = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(desk.linkError ?? "")
            }
            .task {
                #if DEBUG
                if DemoMode.opensDeskDeliverables { DemoMode.opensDeskDeliverables = false; segment = .deliverables }
                if DemoDesk.opensAddToProject {
                    DemoDesk.opensAddToProject = false
                    segment = .deliverables
                    await desk.loadProjects()
                    await desk.showDeliverables(DeskFilter.none)
                    await desk.loadUnlinked()
                    desk.select(DeskFilter.none)
                    try? await Task.sleep(for: .seconds(1))
                    addingToProject = desk.serverCountsUnfiled == true
                        ? desk.deliverables.all.first { $0.item.project == nil } : desk.unlinked.first
                }
                #endif
                await model.loadIfStale()
                // A single decision opens on its own: nothing to choose between.
                if model.phoneCards.count == 1 { expandedId = model.phoneCards.first?.id }
                #if DEBUG
                if DemoMode.explainDemo { expandedId = model.phoneCards.first?.id }
                if DemoMode.opensTriage { DemoMode.opensTriage = false; showsTriage = true }
                if DemoMode.opensReviewCard { DemoMode.opensReviewCard = false; reviewing = model.phoneCards.first { $0.card.opensReview } }
                #endif
                openNotifiedCard()
            }
            .onChange(of: NotificationRouter.shared.openCardId) { _, id in
                if id != nil { Task { await model.load(); openNotifiedCard() } }
            }
        .sheet(item: $pending) { pending in
            if pending.action.type == "answer" {
                QuestionAnswerSheet(decision: pending.decision, client: session.client, session: session, onSessionEnded: model.onSessionEnded) {
                    decidedCount += 1; Task { await model.load() }
                }
            } else {
            ActionInputSheet(decision: pending.decision, action: pending.action) { value in
                self.pending = nil
                Task { await act(pending.action, on: pending.decision, value: value) }
            }
            }
        }
        .appLink($link, session: session, onSessionEnded: model.onSessionEnded)
        // The page may have answered it, paused it or brought it back.
        .onChange(of: link == nil) { _, closed in
            guard closed else { return }
            Task { await model.load(); await model.loadPutOff() }
        }
        .alert("Not done", isPresented: Binding(get: { model.actionError != nil }, set: { if !$0 { model.actionError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(model.actionError ?? "")
        }
        .decisionGate(gate)
        .overlay(alignment: .bottom) { DecisionUndoBar(model: model) }
        .animation(.snappy, value: model.held)
        // Leaving the screen or the app sends what is held; it is never dropped.
        .onDisappear { model.flush() }
        .onChange(of: scenePhase) { _, phase in if phase == .background { model.flush() } }
        .sensoryFeedback(.success, trigger: decidedCount)
        .sensoryFeedback(.warning, trigger: model.actionError) { _, new in new != nil }
    }

    /// One ScrollView from the first frame so the large title stays large;
    /// loading and errors sit over it.
    private var content: some View {
        ScrollView {
            LazyVStack(spacing: GS.Space.m) {
                header
                if segment == .decisions { decisionsList } else { deliverablesList }
            }
            .padding(.bottom, GS.Space.xl)
            .accessibilityRotor("Decisions", entries: shownCards, entryLabel: \.card.title)
        }
        .modifier(SwipeContainer())
        .gsScrollEdgeFade()
        .gsRefreshable {
            async let projects: Void = desk.loadProjects(force: true)
            if segment == .decisions {
                await model.load()
                await model.loadPutOff()
            } else {
                await desk.showDeliverables(selection, force: true)
                await desk.loadUnlinked(force: true)
            }
            await projects
        }
        .overlay { overlay }
    }

    @ViewBuilder
    private var overlay: some View {
        if segment == .decisions { stateOverlay } else { deliverablesOverlay }
    }

    // MARK: Desk: segments and project chips

    /// Every card's project, worked out once per render from what is loaded.
    private var taskProjects: [String: String] {
        guard let tasks, case let .loaded(rows) = tasks.state else { return [:] }
        return Dictionary(rows.compactMap { row in row.task.projectId.map { (row.task.id, $0) } }, uniquingKeysWith: { a, _ in a })
    }

    private func project(_ decision: CompanyDecision, _ lookup: [String: String]) -> DeskProject? {
        DeskFilter.project(for: decision.card, taskProjects: lookup, projects: desk.projects)
    }

    /// What the chips count: the cards on Decisions, the files on Deliverables.
    private var segmentProjects: [DeskProject?] {
        switch segment {
        case .decisions:
            let lookup = taskProjects
            return (model.phoneCards + model.deskCards).map { project($0, lookup) }
        case .deliverables:
            return desk.deliverables.all.map { $0.item.deskProject(desk.projects) }
        }
    }

    private var chips: [DeskFilter.Chip] {
        if segment == .deliverables {
            let facets = desk.deliverables.facetProjects
            let unlinked = desk.unlinkedCount
            guard DeskFilter.showsDeliverableChips(facets: facets, unlinked: unlinked) else { return [] }
            return DeskFilter.deliverableChips(facets: facets, starred: desk.starred, projects: desk.projects,
                                               totals: desk.chipTotals, unlinked: unlinked)
        }
        let items = segmentProjects
        guard DeskFilter.showsChips(items) else { return [] }
        return DeskFilter.chips(items, starred: desk.starred, projects: desk.projects)
    }

    /// The chosen chip, or All when the chips are hidden or no longer offer it.
    private var selection: String { DeskFilter.effective(desk.selection, chips: chips) }

    private var shownCards: [CompanyDecision] {
        let lookup = taskProjects, selection = selection
        return model.phoneCards.filter { DeskFilter.keeps(project($0, lookup), selection: selection) }
    }

    private var shownDeskCards: [CompanyDecision] {
        let lookup = taskProjects, selection = selection
        return model.deskCards.filter { DeskFilter.keeps(project($0, lookup), selection: selection) }
    }

    /// The server filters by project; this also drops rows left from the
    /// last chip while the new one loads. On an older server Not in a
    /// project lists the scanned unlinked ones.
    private var shownDeliverables: [WSLink<WSDeliverable>] {
        let selection = selection
        if selection == DeskFilter.none, desk.serverCountsUnfiled != true { return desk.unlinked }
        return desk.deliverables.all.filter { DeskFilter.keeps($0.item.deskProject(desk.projects), selection: selection) }
    }

    /// The project chips; Decisions | Deliverables is the screen's picker.
    @ViewBuilder
    private var header: some View {
        let chips = chips
        if !chips.isEmpty {
                WSChips(
                    chips: chips.map { chip in
                        WSChips.Chip(id: chip.id, label: chip.label, count: chip.count,
                                     symbol: chip.pinned ? "star.fill" : nil,
                                     dot: chip.id == DeskFilter.all || chip.id == DeskFilter.none ? nil : Color(projectHex: chip.color))
                    },
                selection: Binding(get: { selection }, set: { desk.select($0) })
            )
        }
    }

    @ViewBuilder
    private var decisionsList: some View {
        let lookup = taskProjects
        let cards = shownCards
        let deskCards = shownDeskCards
        Group {
            #if compiler(>=6.4)
            if #available(iOS 27, *), cards.contains(where: { $0.card.swipeYes != nil }) { TipView(GSTips.SwipeDecision()).gsTip() }
            #endif
            ForEach(Array(cards.enumerated()), id: \.element.id) { place, decision in
                // A card moves when one above it is answered or a new one comes in.
                swipeable(cardView(decision, project: project(decision, lookup)).settles(on: place), decision)
            }
            if cards.isEmpty, deskCards.isEmpty, selection != DeskFilter.all, !model.phoneCards.isEmpty || !model.deskCards.isEmpty {
                GSEmptyState(title: "Nothing here needs you", symbol: "checkmark.circle",
                             message: "No decisions wait on this project. Pick All to see the rest.") {}
                    .padding(.top, 40)
            }
            if !deskCards.isEmpty {
                DisclosureGroup(isExpanded: $showsDesk) {
                    VStack(spacing: 14) {
                        ForEach(deskCards) { decision in
                            cardView(decision, project: project(decision, lookup))
                        }
                    }
                    .padding(.top, 10)
                } label: {
                    Text("Needs your computer (\(deskCards.count))")
                        .font(GS.font(.subheadline, .bold))
                        .foregroundStyle(GS.mutedForeground)
                        .frame(minHeight: GS.Size.control)
                }
                .tint(GS.mutedForeground)
            }
            if selection == DeskFilter.all, !model.putOff.isEmpty { putOffList }
        }
        .padding(.horizontal, GS.Space.margin)
    }

    /// What Not now paused, folded away until asked for.
    private var putOffList: some View {
        DisclosureGroup(isExpanded: $showsPutOff) {
            GSGroupedCard {
                ForEach(model.putOff) { row in
                    PutOffRow(row: row, company: session.companies.count > 1 ? row.company.name : nil,
                              isWorking: model.working.contains(row.id),
                              onOpen: { open("/\(row.company.issuePrefix ?? row.company.id)/issues/\(row.task.identifier ?? row.id)") }) {
                        Task { if await model.bringBack(row) { toast = "\(row.task.listTitle) is back" } }
                    }
                }
            }
        } label: {
            Text("Put off (\(model.putOff.count))")
                .font(GS.font(.subheadline, .bold))
                .foregroundStyle(GS.mutedForeground)
                .frame(minHeight: GS.Size.control)
        }
        .tint(GS.mutedForeground)
    }

    private var deliverablesList: some View {
        Group {
            if selection == DeskFilter.none, !shownDeliverables.isEmpty {
                Text("These aren\u{2019}t in any project yet. Add each to the project it was made for.")
                    .font(GS.font(.footnote))
                    .foregroundStyle(GS.mutedForeground)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            ForEach(shownDeliverables) { link in
                VStack(alignment: .leading, spacing: 6) {
                    Button { open(link) } label: {
                        DeskDeliverableRow(deliverable: link.item, project: link.item.deskProject(desk.projects),
                                           company: session.companies.count > 1 ? link.company.name : nil)
                    }
                    .buttonStyle(.plain)
                    .disabled(!link.item.canOpen)
                    .contextMenu { AskAboutButton(AskAbout.deliverable(link)) }
                    if link.item.project == nil, link.item.issue != nil {
                        AddToProjectButton(working: desk.linking.contains(link.id)) { addingToProject = link }
                    }
                }
            }
            if selection != DeskFilter.none || desk.serverCountsUnfiled == true {
                DeliverablesMoreRow(feed: desk.deliverables)
            }
        }
        .padding(.horizontal, GS.Space.margin)
    }

    private var deliverablesOverlay: some View {
        WSListOverlay(
            feed: desk.deliverables, noun: "deliverables", isEmpty: shownDeliverables.isEmpty, isFiltered: selection != DeskFilter.all,
            emptySymbol: "shippingbox", emptyMessage: "Reports, decks and proposals your agents finish show here.",
            ask: .deliverable(session)
        )
    }

    /// A file or a live site opens on the review screen; anything else as its task.
    private func open(_ target: WSLink<WSDeliverable>) {
        if target.item.opensOnReview {
            reviewingDeliverable = target
        } else if let task = target.taskLink(client: session.client) {
            link = task
        }
    }

    private func cardView(_ decision: CompanyDecision, project: DeskProject? = nil) -> some View {
        DecisionCardView(
            decision: decision,
            isWorking: model.working.contains(decision.id),
            showsCompany: session.companies.count > 1,
            project: project,
            isExpanded: expandedId == decision.id,
            onToggle: {
                withAnimation(.snappy(duration: 0.25)) {
                    expandedId = expandedId == decision.id ? nil : decision.id
                }
            },
            onAction: { action in handle(action, on: decision) },
            onOpen: { open(decision.card.task?.href) }
        )
        .contextMenu { AskAboutButton(AskAbout.decision(decision)) }
    }

    private func swiped(_ action: DecisionCardAction, on decision: CompanyDecision) {
        GSTips.SwipeDecision().invalidate(reason: .actionPerformed)
        handle(action, on: decision)
    }

    /// Leading full swipe decides (when nothing needs typing); trailing is Not now.
    /// ScrollView swipe actions need iOS 27; before that the buttons do it.
    @ViewBuilder
    private func swipeable(_ card: some View, _ decision: CompanyDecision) -> some View {
        #if compiler(>=6.4)
        if #available(iOS 27, *) {
            card
                .swipeActions(edge: .leading, allowsFullSwipe: true) {
                    if let primary = decision.card.swipeYes {
                        Button(primary.label, systemImage: "checkmark") { swiped(primary, on: decision) }
                            .tint(SwipeContainer.emerald)
                    }
                }
                .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                    if let notNow = decision.card.notNowAction {
                        Button(notNow.label, systemImage: "clock") { swiped(notNow, on: decision) }
                            .tint(SwipeContainer.slate)
                    }
                }
        } else {
            card
        }
        #else
        card
        #endif
    }

    @ViewBuilder
    private var stateOverlay: some View {
        switch model.state {
        case .loading:
            ProgressView()
        case let .failed(message):
            GSEmptyState(title: "Could not load decisions", symbol: "wifi.exclamationmark", message: message) {
                Button("Try again") { Task { await model.load() } }
                    .buttonStyle(GSPrimaryButtonStyle())
            }
        case .loaded:
            if model.phoneCards.isEmpty, model.deskCards.isEmpty, !showsPutOff || model.putOff.isEmpty {
                GSEmptyState(
                    title: "Nothing needs you",
                    symbol: "checkmark.circle",
                    message: "Agents ask here when they need an approval or an answer from you."
                ) {
                    if FirstRun.decisionsAction(alertsOn: alertsOn) == .turnOnAlerts {
                        Button("Turn on decision alerts") {
                            Task {
                                await FirstRun.turnOnAlerts { link = $0 }
                                alertsOn = FirstRun.alertsOn(await FirstRun.alertStatus())
                            }
                        }
                        .buttonStyle(GSPrimaryButtonStyle())
                    }
                }
                .task(id: scenePhase) { alertsOn = FirstRun.alertsOn(await FirstRun.alertStatus()) }
            }
        }
    }

    /// The card a tapped notification is about: open it, and a question in its Answer sheet.
    private func openNotifiedCard() {
        guard let id = NotificationRouter.shared.openCardId, case .loaded = model.state else { return }
        NotificationRouter.shared.openCardId = nil
        guard let decision = model.phoneCards.first(where: { $0.card.id == id }) else { return }
        expandedId = decision.id
        if !decision.card.answerRefs.isEmpty { pending = PendingInput(decision: decision, action: .answerQuestions) }
        else if decision.card.opensReview { reviewing = decision }
    }

        private func handle(_ action: DecisionCardAction, on decision: CompanyDecision) {
        if action.type == "link" {
            open(action.href)
        } else if action.type == "review" {
            reviewing = decision
        } else if action.input != nil || action.type == "answer" {
            pending = PendingInput(decision: decision, action: action)
        } else if action.type == "request" {
            gate.ask(action, on: decision) { hold(action, on: decision) }
        }
    }

    /// The card leaves now; the request goes when the Undo bar runs out.
    private func hold(_ action: DecisionCardAction, on decision: CompanyDecision) {
        decidedCount += 1
        if expandedId == decision.id { expandedId = nil }
        model.hold(action, on: decision)
    }

    private func act(_ action: DecisionCardAction, on decision: CompanyDecision, value: String?) async {
        if await model.run(action, on: decision, value: value) {
            decidedCount += 1
        }
    }

    private func open(_ href: String?) {
        link = href.map { AppLink(href: $0, server: session.client.baseURL) }
    }
}

/// Lets cards in a ScrollView take swipe actions (iOS 27 and later).
struct SwipeContainer: ViewModifier {
    /// Fixed brand shades so white swipe labels stay readable in dark mode too.
    static let emerald = Color(red: 0x1B / 255, green: 0x50 / 255, blue: 0x39 / 255)
    static let slate = Color(red: 0x4F / 255, green: 0x57 / 255, blue: 0x50 / 255)

    func body(content: Content) -> some View {
        #if compiler(>=6.4)
        if #available(iOS 27, *) {
            content.swipeActionsContainer()
        } else {
            content
        }
        #else
        content
        #endif
    }
}

struct WebPage: Identifiable {
    let url: URL
    var id: String { url.absoluteString }
}

struct DecisionCardView: View {
    let decision: CompanyDecision
    let isWorking: Bool
    var showsCompany = false
    /// The project it belongs to, a small chip in the project's colour (Desk).
    var project: DeskProject? = nil
    var isExpanded = false
    var onToggle: () -> Void = {}
    let onAction: (DecisionCardAction) -> Void
    let onOpen: () -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    private var card: DecisionCard { decision.card }
    /// At accessibility sizes rows stack and nothing truncates.
    private var isLarge: Bool { typeSize.isAccessibilitySize }
    private var row: AnyLayout {
        isLarge ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))
    }

    /// The collapsed action row, whose Details button is the one way to open;
    /// the header chevron shows only when that button does not.
    private var showsDetailsButton: Bool {
        !isExpanded && card.atDesk == nil && (card.primaryAction != nil || card.notNowAction != nil)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: GS.Space.m) {
            tile

            // What the agent attached: screenshots, documents, pages (APP-21).
            let files = card.previewAttachments
            if !files.isEmpty {
                FileGallery(files: files)
            }

            if isExpanded {
                details
            } else if showsDetailsButton {
                quickActions
            }
        }
        .padding(.leading, GS.Space.l + GS.Size.accent)
        .padding(.trailing, GS.Space.l)
        .padding(.vertical, GS.Space.m)
        .background(RoundedRectangle(cornerRadius: GS.Radius.card, style: .continuous).fill(GS.card))
        .overlay(RoundedRectangle(cornerRadius: GS.Radius.card, style: .continuous).strokeBorder(GS.border))
        // Severity: a thin accent inside the card, not a heavy rule on its edge.
        .overlay(alignment: .leading) {
            Capsule()
                .fill(GS.severity(card.severity))
                .frame(width: GS.Size.accent)
                .padding(.vertical, GS.Space.l)
                .padding(.leading, GS.Space.s)
                .accessibilityHidden(true)
        }
        .opacity(isWorking ? 0.6 : 1)
        .accessibilityElement(children: .contain)
    }

    /// The tile: one meta line, the title, what is asked; one tap to open.
    private var tile: some View {
        Button(action: onToggle) {
            VStack(alignment: .leading, spacing: GS.Space.s) {
                header
                Text(card.title)
                    .font(GS.font(size: 16, .semibold, relativeTo: .headline))
                    .foregroundStyle(GS.foreground)
                    .multilineTextAlignment(.leading)
                    .lineLimit(isExpanded || isLarge ? nil : 2)
                if isExpanded {
                    LongAskText(text: card.decision) { GS.font(size: 14, $0 ? .semibold : .regular, relativeTo: .subheadline) }
                        .foregroundStyle(GS.foreground)
                } else {
                    // The buttons below decide in one tap: show what is asked, not its first words.
                    Text(LongAsk.short(card.decision))
                        .font(GS.font(size: 14, relativeTo: .subheadline))
                        .foregroundStyle(GS.mutedForeground)
                        .multilineTextAlignment(.leading)
                        .lineLimit(isLarge ? nil : 3)
                    LongAskHint(text: card.decision)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        // Severity is a colour stripe: say it, with who asks and how long it has waited.
        .accessibilityLabel(card.spokenSummary(company: showsCompany ? decision.company.name : nil) + (project.map { ", \($0.name)" } ?? ""))
        .accessibilityValue(card.decision)
        .accessibilityInputLabels([card.title, card.kindLabel])
        .accessibilityHint(isExpanded ? "Hides the details" : "Shows the details and actions")
        .accessibilityActions {
            if card.atDesk == nil, let primary = card.primaryAction {
                Button(primary.label) { onAction(primary) }
            }
            if let notNow = card.notNowAction {
                Button(notNow.label) { onAction(notNow) }
            }
        }
    }

    /// One tap decides or snoozes; the rest is behind Details.
    private var quickActions: some View {
        row {
            if let primary = card.primaryAction { compactPrimaryButton(primary) }
            if let notNow = card.notNowAction {
                NotNowButton(action: notNow, run: onAction) { plainFace(notNow) }.disabled(isWorking).accessibilityHint(notNow.description)
            }
            if !isLarge { Spacer(minLength: 0) }
            Button(action: onToggle) {
                Image(systemName: "chevron.down")
                    .font(.subheadline.weight(.bold))
                    .foregroundStyle(GS.foreground)
                    .gsIconButton()
                    .background(Circle().fill(GS.muted).padding(GS.Space.xs))
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Details")
        }
    }

    /// One meta line: the project's dot and name, how long it has waited,
    /// then the kind ("Innovation Day · Waiting 2 hrs · Approval").
    private var header: some View {
        HStack(alignment: isLarge ? .firstTextBaseline : .center, spacing: GS.Space.s) {
            HStack(alignment: isLarge ? .firstTextBaseline : .center, spacing: GS.Space.xs) {
                // Who is waiting for the answer.
                if let agent = card.waiting, Faces.shared.path(agent.id) != nil {
                    Avatar(name: agent.name, who: agent.id, size: 24)
                }
                if let project {
                    Circle().fill(Color(projectHex: project.color))
                        .frame(width: GS.Space.s, height: GS.Space.s)
                        .accessibilityHidden(true)
                }
                Text(Self.metaLine(project: project?.name, company: showsCompany ? decision.company.name : nil,
                                   waiting: card.waitingLabel(), kind: card.kindLabel))
                    .font(GS.font(.caption, .medium))
                    .foregroundStyle(GS.mutedForeground)
                    .lineLimit(isLarge ? nil : 1)
            }
            Spacer(minLength: 0)
            if !showsDetailsButton {
                Image(systemName: "chevron.down")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(GS.mutedForeground)
                    .rotationEffect(.degrees(isExpanded ? 180 : 0))
            }
        }
    }

    @ViewBuilder
    private var details: some View {
        VStack(alignment: .leading, spacing: GS.Space.l) {
            VStack(alignment: .leading, spacing: 14) {
                fact("Why", card.why.text)
                if let waiting = card.waiting { fact("Waiting", waiting.name) }
                fact("Next", card.nextStep)
            }

            if let recommendation = card.recommendation, !recommendation.text.isEmpty {
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: "sparkles").foregroundStyle(GS.primary)
                    Text("\(recommendation.by?.name ?? "The agent") recommends: \(recommendation.text)")
                        .font(GS.font(.subheadline))
                        .foregroundStyle(GS.foreground)
                }
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(GS.muted))
            }

            DecisionExplainBox { ExplainDecision.input(card, wordCap: $0) }

            DecisionChoices(card: card)

            if let command = card.atDesk?.command {
                Text(command)
                    .font(.system(.footnote, design: .monospaced))
                    .textSelection(.enabled)
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(RoundedRectangle(cornerRadius: 10).fill(GS.muted))
                DeskCommandActions(id: card.id, title: card.title, command: command)
            }

            if card.task?.href != nil {
                Button(action: onOpen) {
                    Label("Open the task", systemImage: "arrow.up.right.square")
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.primary)
                        .frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }

            actions
        }
        .gsTransition(.opacity.combined(with: .move(edge: .top)))
    }

    private var actions: some View {
        row {
            if let primary = card.primaryAction {
                primaryButton(primary)
            }
            if let notNow = card.notNowAction {
                NotNowButton(action: notNow, run: onAction) { secondaryFace(notNow) }.disabled(isWorking).accessibilityHint(notNow.description)
            }
            if !isLarge { Spacer(minLength: 0) }
            if !card.otherActions.isEmpty {
                Menu {
                    ForEach(card.otherActions) { action in
                        Button {
                            onAction(action)
                        } label: {
                            Text(action.label)
                            Text(action.disabledReason ?? action.description)
                        }
                        .disabled(action.disabledReason != nil)
                    }
                } label: {
                    Label("More", systemImage: "ellipsis")
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.foreground)
                        .fixedSize()
                        .padding(.horizontal, 14)
                        .frame(maxWidth: isLarge ? .infinity : nil, minHeight: 44)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GS.border))
                }
                .disabled(isWorking)
            }
        }
    }

    /// "Innovation Day · Waiting 2 hrs · Approval": the collapsed card's meta line.
    /// A dot stays with the words before it, so a wrapped line never starts with one.
    static func metaLine(project: String?, company: String?, waiting: String, kind: String) -> String {
        [project, company, waiting, kind].compactMap { $0 }.joined(separator: "\u{00A0}· ")
    }

    /// The collapsed card's yes: a small filled capsule.
    private func compactPrimaryButton(_ primary: DecisionCardAction) -> some View {
        Button {
            onAction(primary)
        } label: {
            HStack(spacing: GS.Space.xs) {
                if isWorking { ProgressView().tint(GS.primaryForeground) }
                Text(primary.label).multilineTextAlignment(.center)
            }
            .font(GS.font(.subheadline, .semibold))
            .padding(.horizontal, GS.Space.l)
            .padding(.vertical, GS.Space.s)
            .frame(maxWidth: isLarge ? .infinity : nil)
            .contentShape(Capsule())
        }
        .buttonStyle(GSPrimaryButtonStyle(shape: .capsule))
        .disabled(isWorking)
        .accessibilityHint(primary.description)
    }

    /// The collapsed card's Not now: words only.
    private func plainFace(_ action: DecisionCardAction) -> some View {
        Text(action.label)
            .font(GS.font(.subheadline, .semibold))
            .foregroundStyle(GS.mutedForeground)
            .padding(.horizontal, GS.Space.s)
            .frame(minHeight: GS.Size.control)
            .contentShape(Rectangle())
    }

    private func primaryButton(_ primary: DecisionCardAction) -> some View {
        Button {
            onAction(primary)
        } label: {
            HStack(spacing: 6) {
                if isWorking { ProgressView().tint(GS.primaryForeground) }
                Text(primary.label).multilineTextAlignment(.center)
            }
            .frame(maxWidth: isLarge ? .infinity : nil)
        }
        .buttonStyle(GSPrimaryButtonStyle())
        .disabled(isWorking)
        .accessibilityHint(primary.description)
    }

    /// Not now, outlined beside the yes, as on Today.
    private func secondaryFace(_ action: DecisionCardAction) -> some View {
        Text(action.label)
            .font(GS.font(.subheadline, .semibold))
            .foregroundStyle(GS.foreground)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: !isLarge, vertical: false)
            .padding(.horizontal, 14)
            .padding(.vertical, isLarge ? 8 : 0)
            .frame(maxWidth: isLarge ? .infinity : nil, minHeight: 44)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GS.border))
            .contentShape(Rectangle())
    }

    private func fact(_ label: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(label.uppercased())
                .font(GS.font(.caption2, .bold))
                .tracking(0.8)
                .foregroundStyle(GS.mutedForeground)
            Text(text)
                .font(GS.font(.subheadline))
                .foregroundStyle(GS.foreground)
        }
    }
}

/// Asks for what an action needs (a reason, an answer, an agent) before sending.
struct ActionInputSheet: View {
    let decision: CompanyDecision
    let action: DecisionCardAction
    let onSubmit: (String) -> Void
    @State private var value = ""
    @FocusState private var focused: Bool

    private var input: DecisionCardInput? { action.input }
    /// Only for words: a picked option is quick to pick again.
    private var unsaved: Bool { !["agent", "choice"].contains(input?.type ?? "") && CancelButton.typed(value) }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(action.description)
                        .font(GS.font(.subheadline))
                        .foregroundStyle(GS.mutedForeground)
                }
                if let input {
                    Section(input.label) {
                        switch input.type {
                        case "agent":
                            Picker(input.label, selection: $value) {
                                Text("Choose").tag("")
                                ForEach(decision.agents) { agent in
                                    Text(agent.name).tag(agent.id)
                                }
                            }
                            .pickerStyle(.inline)
                            .labelsHidden()
                        case "choice":
                            Picker(input.label, selection: $value) {
                                ForEach(input.options ?? [], id: \.value) { option in
                                    Text(option.label).tag(option.value)
                                }
                            }
                            .pickerStyle(.inline)
                            .labelsHidden()
                        default:
                            TextField("Type here", text: $value, axis: .vertical)
                                .lineLimit(3 ... 8)
                                .focused($focused)
                        }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(GS.background)
            .navigationTitle(action.label)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { CancelButton(unsaved: unsaved) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(action.label) { onSubmit(value) }
                        .disabled((input?.required ?? false) && value.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .onAppear {
                if input?.type == "choice", value.isEmpty, let first = input?.options?.first { value = first.value }
                focused = input?.type == "text"
            }
        }
        .presentationDetents([.medium, .large])
    }
}

/// What a question card can be answered with, to read before opening it.
struct DecisionChoices: View {
    let card: DecisionCard

    var body: some View {
        ForEach(Array(card.questions.enumerated()), id: \.offset) { _, question in
            VStack(alignment: .leading, spacing: 6) {
                // One question is what the card asks already.
                if CatchUp.plainText(question.prompt) != card.decision { Text(RichText.words(question.prompt)).font(GS.font(.subheadline, .semibold)) }
                ForEach(question.options, id: \.id) { option in
                    Label(option.label, systemImage: option.recommended ? "star.circle.fill" : "circle")
                        .font(GS.font(.subheadline))
                        .foregroundStyle(option.recommended ? GS.primary : GS.mutedForeground)
                        .accessibilityValue(option.recommended ? "Recommended" : "")
                }
            }
        }
    }
}

/// "Approved: Release v2 to live" with Undo, while the model holds it.
struct DecisionUndoBar: View {
    let model: DecisionsModel
    var bottomPadding: CGFloat = 8
    var onUndo: (CompanyDecision) -> Void = { _ in }

    var body: some View {
        if let held = model.held {
            GSUndoBar(symbol: "clock.arrow.circlepath", text: "\(held.action.label): \(held.decision.card.title)", bottomPadding: bottomPadding, undo: undo)
        }
    }

    private func undo() {
        withAnimation(.snappy) {
            if let decision = model.undo() { onUndo(decision) }
        }
    }
}

/// A card that needs the computer: copy its command, or get a nudge at the desk.
private struct DeskCommandActions: View {
    let id: String
    let title: String
    let command: String
    @State private var copied = false
    @State private var reminded: String?
    @State private var remindError: String?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 8))
        layout {
            Button {
                UIPasteboard.general.string = command
                copied = true
                Task {
                    try? await Task.sleep(for: .seconds(2))
                    copied = false
                }
            } label: {
                Label(copied ? "Copied" : "Copy command", systemImage: copied ? "checkmark" : "doc.on.doc")
                    .contentTransition(.symbolEffect(.replace))
            }
            .sensoryFeedback(.success, trigger: copied) { _, new in new }
            Menu {
                Button("In 1 hour") { remind(at: Date(timeIntervalSinceNow: 3600), "in 1 hour") }
                Button(Self.evening.label) { remind(at: Self.evening.date, Self.evening.label.lowercased()) }
            } label: {
                Label(reminded.map { "Reminder set \($0)" } ?? "Remind me at my desk", systemImage: reminded == nil ? "bell" : "bell.fill")
            }
        }
        .font(GS.font(.subheadline, .semibold))
        .foregroundStyle(GS.primary)
        .buttonStyle(.plain)
        .frame(minHeight: 44)
        .sensoryFeedback(.warning, trigger: remindError) { _, new in new != nil }
        .alert("No reminder set", isPresented: Binding(get: { remindError != nil }, set: { if !$0 { remindError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(remindError ?? "")
        }
    }

    /// 18:00 today, or tomorrow once that has passed.
    static var evening: (date: Date, label: String) {
        let calendar = Calendar.current
        let today = calendar.date(bySettingHour: 18, minute: 0, second: 0, of: .now) ?? .now
        return today > .now
            ? (today, "This evening at 18:00")
            : (calendar.date(byAdding: .day, value: 1, to: today) ?? today, "Tomorrow at 18:00")
    }

    private func remind(at date: Date, _ when: String) {
        Task {
            let center = UNUserNotificationCenter.current()
            guard (try? await center.requestAuthorization(options: [.alert, .sound])) == true else {
                remindError = "Notifications are off for GSAM. Turn them on in Settings to get desk reminders."
                return
            }
            let content = UNMutableNotificationContent()
            content.title = "At your desk: \(title)"
            content.body = command
            content.sound = .default
            let parts = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: date)
            let request = UNNotificationRequest(
                identifier: "desk-\(id)",
                content: content,
                trigger: UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)
            )
            do {
                try await center.add(request)
                reminded = when
            } catch {
                remindError = error.localizedDescription
            }
        }
    }
}
