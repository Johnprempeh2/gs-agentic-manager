import SwiftUI

/// Pipelines: one card each, opening to a stage-by-stage board of its deals.
struct WSPipelinesView: View {
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var model: WorkspaceListModel<WSPipeline>

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        _model = State(initialValue: .pipelines(session: session, onSessionEnded: onSessionEnded))
    }

    var body: some View {
        List {
            ForEach(model.sections) { section in
                Section {
                    ForEach(section.items) { pipeline in
                        NavigationLink(value: WSLink(company: section.company, item: pipeline)) {
                            WSPipelineCard(pipeline: pipeline)
                        }
                        .buttonStyle(.plain)
                        .listRowBackground(GS.background)
                        .listRowSeparator(.hidden)
                        .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 6, trailing: 16))
                    }
                } header: {
                    if session.companies.count > 1 { WSSectionHeader(title: section.company.name) }
                }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .refreshable { await model.load() }
        .overlay {
            WSListOverlay(
                model: model, noun: "pipelines", isEmpty: model.sections.isEmpty, isFiltered: false,
                emptySymbol: "rectangle.split.3x1", emptyMessage: "Set up a pipeline on the website to track deals here."
            )
        }
        .task { await model.load() }
        .navigationDestination(for: WSLink<WSPipeline>.self) { link in
            WSPipelineBoardView(pipeline: link.item, session: session, onSessionEnded: onSessionEnded)
        }
    }
}

struct WSPipelineCard: View {
    let pipeline: WSPipeline

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline) {
                Text(pipeline.name)
                    .font(GS.font(.title3, .bold))
                    .foregroundStyle(GS.foreground)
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
                    .lineLimit(2)
            }
            HStack(spacing: 16) {
                stat("\(pipeline.openCaseCount ?? 0)", "open deal\(pipeline.openCaseCount == 1 ? "" : "s")", symbol: "briefcase.fill")
                if let attention = pipeline.attentionCount, attention > 0 {
                    stat("\(attention)", "need you", symbol: "exclamationmark.circle.fill")
                }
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
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens the board")
    }

    private func stat(_ value: String, _ label: String, symbol: String) -> some View {
        HStack(spacing: 5) {
            Image(systemName: symbol).foregroundStyle(GS.primary)
            Text(value).font(GS.font(.headline, .bold)).monospacedDigit()
            Text(label).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
        }
        .foregroundStyle(GS.foreground)
    }
}

/// The stages in order with how many deals sit in each, as a bar of steps.
private struct WSStageStrip: View {
    let stages: [WSStage]

    var body: some View {
        let ordered = stages.sorted { ($0.position ?? 0) < ($1.position ?? 0) }
        let most = max(1, ordered.compactMap(\.openCaseCount).max() ?? 1)
        HStack(alignment: .bottom, spacing: 4) {
            ForEach(ordered) { stage in
                let count = stage.openCaseCount ?? 0
                VStack(spacing: 4) {
                    Text("\(count)")
                        .font(GS.font(.caption2, .bold))
                        .monospacedDigit()
                        .foregroundStyle(count > 0 ? GS.foreground : GS.mutedForeground)
                    RoundedRectangle(cornerRadius: 3, style: .continuous)
                        .fill(count > 0 ? GS.primary : GS.muted)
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

/// A pipeline's deals, one stage per page: swipe across stages, tap a stage
/// in the strip to jump, and move a deal from its card.
struct WSPipelineBoardView: View {
    @State private var model: PipelineBoardModel
    @State private var page: String?

    init(pipeline: WSPipeline, session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        _model = State(initialValue: PipelineBoardModel(pipeline: pipeline, session: session, onSessionEnded: onSessionEnded))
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
        .background(GS.background)
        .navigationTitle(model.pipeline.name)
        .navigationBarTitleDisplayMode(.inline)
        .task { await model.load() }
        .sensoryFeedback(.success, trigger: model.moves)
        .sensoryFeedback(.warning, trigger: model.notice) { _, new in new != nil }
        .alert("Deal not moved", isPresented: Binding(get: { model.notice != nil }, set: { if !$0 { model.notice = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(model.notice ?? "")
        }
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
                GSEmptyState(title: "No stages yet", symbol: "rectangle.split.3x1", message: "Add stages to this pipeline on the website.")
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
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .top, spacing: 8) {
                VStack(alignment: .leading, spacing: 4) {
                    if let key = deal.case.caseKey {
                        Text(key)
                            .font(.system(.caption, design: .monospaced))
                            .foregroundStyle(GS.mutedForeground)
                    }
                    Text(deal.case.title)
                        .font(GS.font(size: 16, .bold, relativeTo: .body))
                        .foregroundStyle(GS.foreground)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
                Spacer(minLength: 0)
                moveMenu
            }
            if let summary = deal.case.summary, !summary.isEmpty {
                Text(summary)
                    .font(GS.font(.subheadline))
                    .foregroundStyle(GS.mutedForeground)
                    .lineLimit(3)
            }
            if let entered = deal.stageEnteredAt {
                Label("Here since \(entered.formatted(.relative(presentation: .named)))", systemImage: "clock")
                    .font(GS.font(.caption, .medium))
                    .foregroundStyle(GS.mutedForeground)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(GS.card))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(GS.border))
        .opacity(moving ? 0.6 : 1)
        .overlay { if moving { ProgressView() } }
        .contextMenu { moveButtons }
        .accessibilityElement(children: .combine)
        .accessibilityActions { moveButtons }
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
