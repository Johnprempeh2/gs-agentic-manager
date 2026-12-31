import SwiftUI

/// Pipelines: one card each, opening to a stage-by-stage board of its deals.
/// With only a card or two, the deals waiting on someone sit underneath.
struct WSPipelinesView: View {
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var model: WorkspaceListModel<WSPipeline>
    @State private var needsYou: [WSNeedsYou] = []
    @State private var watch: DealWatchModel
    @State private var sales: SalesModel
    private struct WatchRoute: Hashable {}
    private struct SalesRoute: Hashable {}
    #if DEBUG
    private struct DemoBoard: Hashable { let link: WSLink<WSPipeline>, deal: String }
    @State private var demoBoard: DemoBoard?
    #endif

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        _model = State(initialValue: .pipelines(session: session, onSessionEnded: onSessionEnded))
        _watch = State(initialValue: DealWatchModel(session: session, onSessionEnded: onSessionEnded))
        _sales = State(initialValue: SalesModel(session: session, onSessionEnded: onSessionEnded))
    }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 12) {
                if watch.summary ?? sales.summary != nil, !model.sections.isEmpty {
                    GSGroupedCard {
                        if let summary = sales.summary {
                            NavigationLink(value: SalesRoute()) {
                                TodayRow(symbol: "chart.bar", title: SalesView.title, detail: summary) {
                                    Image(systemName: "chevron.right").font(.caption.weight(.bold)).foregroundStyle(GS.mutedForeground).accessibilityHidden(true)
                                }
                            }
                            .buttonStyle(.plain)
                            .accessibilityElement(children: .combine)
                        }
                        DealWatchEntry(model: watch, route: WatchRoute())
                    }
                }
                ForEach(model.sections) { section in
                    if session.companies.count > 1 {
                        WSSectionHeader(title: section.company.name).padding(.top, 4)
                    }
                    ForEach(section.items) { pipeline in
                        NavigationLink(value: WSLink(company: section.company, item: pipeline)) {
                            WSPipelineCard(pipeline: pipeline)
                        }
                        .buttonStyle(.plain)
                    }
                }
                if model.all.count <= 2, !needsYou.isEmpty {
                    Text("Needs you")
                        .font(GS.font(.headline, .bold))
                        .foregroundStyle(GS.foreground)
                        .accessibilityAddTraits(.isHeader)
                        .padding(.top, 12)
                    ForEach(needsYou) { item in
                        NavigationLink(value: item.pipeline) {
                            WSNeedsYouRow(item: item, showsPipeline: model.all.count > 1)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
        .gsScrollEdgeFade()
        .refreshable { await load() }
        .overlay {
            WSListOverlay(
                model: model, noun: "pipelines", isEmpty: model.sections.isEmpty, isFiltered: false,
                emptySymbol: "rectangle.split.3x1", emptyMessage: "A pipeline follows each deal from the first call to the signature.",
                ask: .pipeline(session)
            )
        }
        .task {
            await load()
            #if DEBUG
            if let deal = DemoMode.opensDeal, let first = model.sections.first, let pipeline = first.items.first {
                DemoMode.opensDeal = nil
                demoBoard = DemoBoard(link: WSLink(company: first.company, item: pipeline), deal: deal)
            }
            #endif
        }
        .navigationDestination(for: WSLink<WSPipeline>.self) { link in
            WSPipelineBoardView(link: link, session: session, onSessionEnded: onSessionEnded)
        }
        .navigationDestination(for: WatchRoute.self) { _ in DealWatchView(model: watch) }
        .navigationDestination(for: SalesRoute.self) { _ in SalesView(model: sales) }
        #if DEBUG
        .opens($demoBoard) {
            WSPipelineBoardView(link: $0.link, session: session, onSessionEnded: onSessionEnded, dealId: $0.deal)
        }
        #endif
    }

    private func load() async {
        async let watched: Void = watch.load()
        async let added: Void = sales.load()
        await model.load()
        needsYou = await WSNeedsYou.load(model.all, client: session.client)
        _ = await (watched, added)
    }
}

/// A deal waiting on someone; opens its pipeline's board.
private struct WSNeedsYouRow: View {
    let item: WSNeedsYou
    let showsPipeline: Bool

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "exclamationmark.circle.fill")
                .font(.system(size: 20))
                .foregroundStyle(GS.status("todo"))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text(item.deal.case.title)
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.foreground)
                    .multilineTextAlignment(.leading)
                Text(detail)
                    .font(GS.font(.footnote))
                    .foregroundStyle(GS.mutedForeground)
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right")
                .font(.footnote.weight(.bold))
                .foregroundStyle(GS.mutedForeground)
                .accessibilityHidden(true)
        }
        .padding(14)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(GS.card))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(GS.border))
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens the board")
    }

    private var detail: String {
        var parts = [item.reason]
        if let stage = item.deal.stage?.name { parts.insert(stage, at: 0) }
        if showsPipeline { parts.insert(item.pipeline.item.name, at: 0) }
        if let entered = item.deal.stageEnteredAt { parts.append("moved \(entered.formatted(.relative(presentation: .named)))") }
        return parts.joined(separator: " · ")
    }
}

struct WSPipelineCard: View {
    let pipeline: WSPipeline
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Text(pipeline.name)
                    .font(GS.font(.title3, .bold))
                    .foregroundStyle(GS.foreground)
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 8)
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.bold))
                    .foregroundStyle(GS.mutedForeground)
                    .accessibilityHidden(true)
            }
            if let description = pipeline.description, !description.isEmpty {
                Text(description)
                    .font(GS.font(.subheadline))
                    .foregroundStyle(GS.mutedForeground)
                    .multilineTextAlignment(.leading)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 3)
            }
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 16) { stats }
                VStack(alignment: .leading, spacing: 6) { stats }
            }
            if let stages = pipeline.stages, !stages.isEmpty {
                WSStageStrip(stages: stages)
            }
            if let last = pipeline.lastActivityAt {
                Text("Last activity \(last.formatted(.relative(presentation: .named)))")
                    .font(GS.font(.caption))
                    .foregroundStyle(GS.mutedForeground)
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .gsGlass(cornerRadius: 22)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens the board")
    }

    @ViewBuilder
    private var stats: some View {
        let open = pipeline.openCaseCount ?? 0
        stat(open, open == 1 ? "open deal" : "open deals", symbol: "briefcase.fill")
        if let attention = pipeline.attentionCount, attention > 0 {
            stat(attention, "need you", symbol: "exclamationmark.circle.fill")
        }
    }

    /// Number and words in one Text, so a big text size wraps between words,
    /// never letter by letter.
    private func stat(_ value: Int, _ label: String, symbol: String) -> some View {
        Label {
            Text("\(Text("\(value)").font(GS.font(.headline, .bold)).monospacedDigit()) \(Text(label).foregroundStyle(GS.mutedForeground))")
                .font(GS.font(.footnote))
                .fixedSize(horizontal: false, vertical: true)
        } icon: {
            Image(systemName: symbol).foregroundStyle(GS.primary)
        }
        .foregroundStyle(GS.foreground)
    }
}

/// The stages in order with how many deals sit in each, as a bar of steps;
/// at accessibility text sizes, a plain list of "Stage — count".
private struct WSStageStrip: View {
    let stages: [WSStage]
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        let ordered = stages.sorted { ($0.position ?? 0) < ($1.position ?? 0) }
        if typeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 4) {
                ForEach(ordered) { stage in
                    Text("\(stage.name) — \(stage.openCaseCount ?? 0)")
                        .font(GS.font(.footnote, .medium))
                        .foregroundStyle((stage.openCaseCount ?? 0) > 0 ? GS.foreground : GS.mutedForeground)
                }
            }
        } else {
            bars(ordered)
        }
    }

    private func bars(_ ordered: [WSStage]) -> some View {
        let most = max(1, ordered.compactMap(\.openCaseCount).max() ?? 1)
        // Solid lime shouts at night: soften it there.
        let fill = colorScheme == .dark ? GS.primary.opacity(0.7) : GS.primary
        return HStack(alignment: .bottom, spacing: 4) {
            ForEach(ordered) { stage in
                let count = stage.openCaseCount ?? 0
                VStack(spacing: 4) {
                    Text("\(count)")
                        .font(GS.font(.caption2, .bold))
                        .monospacedDigit()
                        .foregroundStyle(count > 0 ? GS.foreground : GS.mutedForeground)
                    RoundedRectangle(cornerRadius: 3, style: .continuous)
                        .fill(count > 0 ? fill : GS.border)
                        .frame(height: 4 + 18 * CGFloat(count) / CGFloat(most))
                    Text(stage.name)
                        .font(GS.font(.caption2, .medium))
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
                .frame(maxWidth: .infinity)
            }
        }
        .accessibilityElement()
        .accessibilityLabel(ordered.map { "\($0.name) \($0.openCaseCount ?? 0)" }.joined(separator: ", "))
    }
}

// MARK: Board

/// Says so when a move did not land.
private struct DealNotice: ViewModifier {
    @Bindable var model: PipelineBoardModel

    func body(content: Content) -> some View {
        content
            .sensoryFeedback(.warning, trigger: model.notice) { _, new in new != nil }
            .alert("Deal not moved", isPresented: Binding(get: { model.notice != nil }, set: { if !$0 { model.notice = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(model.notice ?? "")
            }
    }
}

/// One deal on its own, finished or not, for a link to it: Back goes to where the link was.
struct WSDealPage: View {
    let dealId: String
    @State private var model: PipelineBoardModel

    init(link: WSLink<WSPipeline>, dealId: String, session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.dealId = dealId
        _model = State(initialValue: PipelineBoardModel(pipeline: link.item, session: session, company: link.company, onSessionEnded: onSessionEnded))
    }

    var body: some View {
        WSDealDetailView(dealId: dealId, model: model)
            .task { await model.load() }
            .navigationDestination(for: WSLink<WSOrganisation>.self) { link in
                WSClientDetailView(link: link, session: model.session, onSessionEnded: model.onSessionEnded)
            }
            .modifier(DealNotice(model: model))
    }
}

/// A pipeline's deals, one stage per page: swipe across stages, tap a stage
/// in the strip to jump, and move a deal from its card.
struct WSPipelineBoardView: View {
    @State private var model: PipelineBoardModel
    @State private var page: String?

    /// A deal to open as soon as the board shows (a link to one deal).
    @State private var openDeal: WSDealRef?
    @State private var showingNewDeal = false

    init(link: WSLink<WSPipeline>, session: Session, onSessionEnded: @escaping @MainActor () -> Void, dealId: String? = nil) {
        _model = State(initialValue: PipelineBoardModel(pipeline: link.item, session: session, company: link.company, onSessionEnded: onSessionEnded))
        _openDeal = State(initialValue: dealId.map(WSDealRef.init))
    }

    var body: some View {
        VStack(spacing: 0) {
            if !model.columns.isEmpty {
                stageStrip
                board
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .overlay { stateOverlay }
        .gsTopGlow(height: 420)
        .navigationTitle(model.pipeline.name)
        .navigationBarTitleDisplayMode(.inline)
        .pageLink(model.pipeline.name, "pipelines/\(model.pipeline.id)", company: model.company)
        .task { await model.load() }
        .navigationDestination(for: WSLink<WSOrganisation>.self) { link in
            WSClientDetailView(link: link, session: model.session, onSessionEnded: model.onSessionEnded)
        }
        .navigationDestination(for: WSDealRef.self) { ref in
            WSDealDetailView(dealId: ref.id, model: model)
        }
        .opens($openDeal) { ref in
            WSDealDetailView(dealId: ref.id, model: model)
        }
        .toolbar {
            if model.company != nil, !model.columns.isEmpty {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showingNewDeal = true } label: { Image(systemName: "plus") }
                        .accessibilityLabel("New deal")
                }
            }
        }
        .sheet(isPresented: $showingNewDeal) {
            DealSheet(model: model) { deal in
                showingNewDeal = false
                Task {
                    await model.load()
                    openDeal = WSDealRef(id: deal.id)
                }
            }
        }
        .sensoryFeedback(.success, trigger: model.moves)
        .modifier(DealNotice(model: model))
    }

    @ViewBuilder
    private var stateOverlay: some View {
        switch model.state {
        case .loading:
            ProgressView()
        case let .failed(message):
            GSEmptyState(title: "Could not load the board", symbol: "wifi.exclamationmark", message: message) {
                Button("Try again") { Task { await model.load() } }.buttonStyle(GSPrimaryButtonStyle())
            }
        case let .loaded(columns):
            if columns.isEmpty {
                GSEmptyState(title: "No stages yet", symbol: "rectangle.split.3x1", message: "Ask your lead agent to add stages to this pipeline.")
            }
        }
    }

    private var current: String? { page ?? model.columns.first?.id }

    private var stageStrip: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    ForEach(model.columns) { column in
                        let selected = column.id == current
                        Button {
                            withAnimation(.snappy) { page = column.id }
                        } label: {
                            HStack(spacing: 6) {
                                Text(column.stage.name).font(GS.font(.subheadline, .semibold))
                                Text("\(column.deals.count)")
                                    .font(GS.font(.caption, .bold))
                                    .monospacedDigit()
                                    .contentTransition(.numericText())
                                    .padding(.horizontal, 7)
                                    .frame(minWidth: 22, minHeight: 22)
                                    .background(Capsule().fill(selected ? GS.primaryForeground.opacity(0.2) : GS.muted))
                            }
                            .foregroundStyle(selected ? GS.primaryForeground : GS.foreground)
                            .padding(.horizontal, 12)
                            .frame(minHeight: 44)
                            .background(Capsule().fill(selected ? GS.primary : GS.card))
                            .overlay(Capsule().strokeBorder(selected ? Color.clear : GS.border))
                        }
                        .buttonStyle(.plain)
                        .id(column.id)
                        .accessibilityLabel("\(column.stage.name), \(column.deals.count) deal\(column.deals.count == 1 ? "" : "s")")
                        .accessibilityAddTraits(selected ? .isSelected : [])
                    }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
                .animation(.snappy, value: model.columns.map(\.deals.count))
            }
            .onChange(of: page) { _, id in
                guard let id else { return }
                withAnimation(.snappy) { proxy.scrollTo(id, anchor: .center) }
            }
        }
    }

    private var board: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            LazyHStack(alignment: .top, spacing: 10) {
                ForEach(model.columns) { column in
                    WSStageColumnView(column: column, model: model)
                        .containerRelativeFrame(.horizontal) { length, _ in length - 52 }
                        .id(column.id)
                }
            }
            .scrollTargetLayout()
        }
        .contentMargins(.horizontal, 16, for: .scrollContent)
        .scrollTargetBehavior(.viewAligned)
        .scrollPosition(id: $page)
    }
}

private struct WSStageColumnView: View {
    let column: WSColumn
    let model: PipelineBoardModel

    var body: some View {
        ScrollView {
            LazyVStack(spacing: 10) {
                if column.deals.isEmpty {
                    VStack(spacing: 6) {
                        Image(systemName: "tray")
                            .font(.system(size: 28))
                            .foregroundStyle(GS.mutedForeground)
                            .accessibilityHidden(true)
                        Text("No deals in \(column.stage.name)")
                            .font(GS.font(.subheadline, .semibold))
                            .foregroundStyle(GS.mutedForeground)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 40)
                    .background(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(GS.border, style: StrokeStyle(lineWidth: 1, dash: [5, 4])))
                }
                ForEach(column.deals) { deal in
                    WSDealCard(deal: deal, model: model)
                        .transition(.asymmetric(insertion: .scale(scale: 0.95).combined(with: .opacity), removal: .opacity))
                }
            }
            .padding(.top, 4)
            .padding(.bottom, 24)
            .animation(.snappy, value: column.deals.map(\.id))
        }
        .gsScrollEdgeFade()
        .scrollIndicators(.hidden)
        .refreshable { await model.load() }
    }
}

struct WSDealCard: View {
    let deal: WSCaseRow
    let model: PipelineBoardModel

    private var others: [(offset: Int, element: WSStage)] {
        let stages = model.stages
        return Array(stages.enumerated()).filter { $0.element.id != deal.case.stageId }
    }

    private var currentIndex: Int { model.stages.firstIndex { $0.id == deal.case.stageId } ?? 0 }

    var body: some View {
        let moving = model.moving.contains(deal.id)
        let client = model.client(for: deal)
        HStack(alignment: .top, spacing: 4) {
            NavigationLink(value: WSDealRef(id: deal.id)) { details(client: client?.item) }
                .buttonStyle(.plain)
                .accessibilityHint("Opens the deal")
                .accessibilityActions { moveButtons }
            moveMenu
        }
        .padding(.leading, 14)
        .padding(.vertical, 6)
        .padding(.trailing, 2)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(GS.card))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(GS.border))
        .opacity(moving ? 0.6 : 1)
        .overlay { if moving { ProgressView() } }
        .contextMenu { moveButtons }
    }

    private func details(client: WSOrganisation?) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            VStack(alignment: .leading, spacing: 4) {
                if let key = deal.case.caseKey {
                    Text(key)
                        .font(GS.font(.caption).monospacedDigit())
                        .foregroundStyle(GS.mutedForeground)
                }
                Text(deal.case.title)
                    .font(GS.font(size: 16, .bold, relativeTo: .body))
                    .foregroundStyle(GS.foreground)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if let client {
                HStack(spacing: 8) {
                    Avatar(name: client.name, size: 24)
                    Text(client.name)
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.foreground)
                        .multilineTextAlignment(.leading)
                    Image(systemName: "chevron.right")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(GS.mutedForeground)
                        .accessibilityHidden(true)
                }
                .accessibilityElement(children: .combine)
                .accessibilityLabel("Client \(client.name)")
            }
            if let summary = deal.case.summary, !summary.isEmpty {
                Text(summary)
                    .font(GS.font(.subheadline))
                    .foregroundStyle(GS.mutedForeground)
                    .multilineTextAlignment(.leading)
                    .lineLimit(3)
            }
            if let amount = deal.amountText {
                WSPill(text: amount, symbol: "banknote", color: GS.primary).accessibilityLabel("Value \(amount)")
            }
            if let entered = deal.stageEnteredAt {
                let moved = entered.formatted(.relative(presentation: .named))
                if deal.isStale() {
                    Label("Stale · moved here \(moved)", systemImage: "clock.badge.exclamationmark")
                        .font(GS.font(.caption, .semibold))
                        .foregroundStyle(GS.status("todo"))
                } else {
                    Label("Moved here \(moved)", systemImage: "clock")
                        .font(GS.font(.caption, .medium))
                        .foregroundStyle(GS.mutedForeground)
                }
            }
        }
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }

    private var moveMenu: some View {
        Menu {
            moveButtons
        } label: {
            Image(systemName: "arrow.left.arrow.right.circle.fill")
                .font(.system(size: 24))
                .symbolRenderingMode(.hierarchical)
                .foregroundStyle(GS.primary)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .disabled(model.moving.contains(deal.id) || others.isEmpty)
        .accessibilityLabel("Move \(deal.case.title) to another stage")
    }

    @ViewBuilder
    private var moveButtons: some View {
        Section("Move to…") {
            ForEach(others, id: \.element.id) { index, stage in
                Button {
                    Task { await model.move(deal, to: stage) }
                } label: {
                    Label("Move to \(stage.name)", systemImage: index > currentIndex ? "arrow.right" : "arrow.left")
                }
            }
        }
    }
}
