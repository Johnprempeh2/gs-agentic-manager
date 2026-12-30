import SwiftUI

/// One thing that happened to a deal (moved, edited, a task linked…).
struct WSCaseEvent: Decodable, Equatable, Identifiable, Sendable {
    struct Named: Decodable, Equatable, Sendable { let name: String }

    let id: String
    let type: String
    let createdAt: Date
    var toStage: Named?
    var actorAgent: Named?

    /// In plain words. One this version does not know: "drift_acknowledged" → "Drift acknowledged".
    var label: String {
        switch type {
        case "ingested": "Added"
        case "updated": "Details changed"
        case "transitioned", "transition_forced": "Moved to \(toStage?.name ?? "another stage")"
        case "transition_suggested": "A move was suggested"
        case "suggestion_resolved": "Suggestion answered"
        case "review_decided": "Review finished"
        case "conversation_opened": "Conversation started"
        case "issue_linked": "Linked to a task"
        case "issue_unlinked": "Task link removed"
        case "claimed": "Work started"
        case "lease_released", "lease_expired": "Work stopped"
        case "automation_executed": "Automation ran"
        case "automation_failed": "Automation needs attention"
        default: WSDealDetailView.humanize(type)
        }
    }
}

extension GSAMClient {
    /// The newest 50 things that happened to a deal, newest first.
    /// The server only counts from the oldest, so every page is read.
    func wsDealEvents(id: String) async throws -> [WSCaseEvent] {
        struct Page: Decodable {
            struct Place: Decodable { let nextOffset: Int? }
            let items: [WSCaseEvent]
            let pagination: Place
        }
        var events: [WSCaseEvent] = [], next: Int? = 0
        while let offset = next {
            let page: Page = try await send("GET", "/api/cases/\(id)/events", query: ["limit": "100", "offset": "\(offset)"])
            events += page.items
            next = page.pagination.nextOffset
        }
        return Array(events.reversed().prefix(50))
    }
}

/// Opens a deal from the board (by id, so it follows the deal when it moves).
struct WSDealRef: Hashable { let id: String }

/// A deal on its own: stage, value, client, every field the pipeline keeps,
/// moving it, and what happened to it.
struct WSDealDetailView: View {
    let dealId: String
    let model: PipelineBoardModel
    @State private var events: LoadState<[WSCaseEvent]> = .loading
    @State private var editing: WSCaseRow?

    private var deal: WSCaseRow? { model.deal(dealId) }

    var body: some View {
        Group {
            if let deal {
                content(deal)
            } else {
                GSEmptyState(title: "Deal closed or moved", symbol: "briefcase", message: "It is no longer open on this board.") { EmptyView() }
            }
        }
        .gsTopGlow(height: 420)
        .tint(GS.primary)
        .navigationTitle(deal?.case.caseKey ?? "Deal")
        .navigationBarTitleDisplayMode(.inline)
        .pageLink(deal?.case.title ?? "Deal", deal.map { "pipelines/\(model.pipeline.id)/items/\($0.id)" }, company: model.company)
        .toolbar {
            if let deal { ToolbarItem(placement: .topBarTrailing) { Button("Edit") { editing = deal } } }
        }
        .sheet(item: $editing) { deal in
            DealSheet(model: model, editing: deal) { _ in
                editing = nil
                Task { await loadEvents() }
            }
        }
        // Again after each move, so the history has it.
        .task(id: model.moves) { await loadEvents() }
        .refreshable { await model.load(); await loadEvents() }
    }

    private func content(_ deal: WSCaseRow) -> some View {
        let stageIndex = model.stages.firstIndex { $0.id == deal.case.stageId } ?? 0
        return SettingsScroll {
            SettingsSection {
                VStack(alignment: .leading, spacing: 10) {
                    Text(deal.case.title)
                        .font(GS.font(.title3, .bold))
                        .foregroundStyle(GS.foreground)
                    GSAdaptiveStack(spacing: 8) {
                        if let stage = deal.stage?.name ?? model.stages[safe: stageIndex]?.name {
                            WSPill(text: stage, symbol: "flag", color: GS.primary)
                        }
                        if let amount = deal.amountText { WSPill(text: amount, symbol: "banknote", color: GS.primary) }
                    }
                    if let entered = deal.stageEnteredAt {
                        Label(
                            "\(deal.isStale() ? "Stale · moved" : "Moved") to this stage \(entered.formatted(.relative(presentation: .named)))",
                            systemImage: deal.isStale() ? "clock.badge.exclamationmark" : "clock"
                        )
                        .font(GS.font(.caption, .semibold))
                        .foregroundStyle(deal.isStale() ? GS.status("todo") : GS.mutedForeground)
                    }
                    if let summary = deal.case.summary, !summary.isEmpty {
                        Text(summary)
                            .font(GS.font(.body))
                            .foregroundStyle(GS.foreground)
                    }
                    if deal.case.pendingSuggestion != nil {
                        Label("An agent suggested a change that waits on you", systemImage: "sparkles")
                            .font(GS.font(.footnote, .semibold))
                            .foregroundStyle(GS.primary)
                    }
                }
                .padding(.vertical, 4)
            }

            if let client = model.client(for: deal) {
                SettingsSection("Client") {
                    NavigationLink(value: client) {
                        SettingsChevron {
                            HStack(spacing: 10) {
                                Avatar(name: client.item.name, size: 32)
                                Text(client.item.name)
                                    .font(GS.font(.body, .semibold))
                                    .foregroundStyle(GS.foreground)
                                Spacer(minLength: 0)
                            }
                        }
                    }
                    .buttonStyle(.plain)
                }
            }

            SettingsSection("Move to") {
                ForEach(Array(model.stages.enumerated()), id: \.element.id) { index, stage in
                    // The current stage is a plain row, so the plain button style does not dim it.
                    if index == stageIndex {
                        Label(stage.name, systemImage: "checkmark.circle.fill")
                            .foregroundStyle(GS.primary)
                            .accessibilityLabel("\(stage.name), current stage")
                    } else {
                        Button {
                            Task { await model.move(deal, to: stage) }
                        } label: {
                            HStack {
                                Label(stage.name, systemImage: index > stageIndex ? "arrow.right.circle" : "arrow.left.circle")
                                    .foregroundStyle(GS.foreground)
                                Spacer()
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(model.moving.contains(deal.id))
                        .accessibilityLabel("Move to \(stage.name)")
                    }
                }
            }

            let fields = Self.fieldRows(deal.case.fields, model.pipeline.fieldDefinitions ?? [])
            if !fields.isEmpty {
                SettingsSection("Details") {
                    ForEach(fields, id: \.0) { key, value in
                        LabeledContent(key) {
                            Text(value).foregroundStyle(GS.mutedForeground).multilineTextAlignment(.trailing)
                        }
                        .font(GS.font(.subheadline))
                    }
                }
            }

            SettingsSection("History") {
                switch events {
                case .loading:
                    ProgressView()
                case let .failed(message):
                    Text(message).foregroundStyle(GS.mutedForeground)
                case let .loaded(items):
                    if items.isEmpty {
                        Text("Nothing yet.").foregroundStyle(GS.mutedForeground)
                    }
                    ForEach(items) { event in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(event.label).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                            Text([event.actorAgent?.name, event.createdAt.formatted(.relative(presentation: .named))].compactMap { $0 }.joined(separator: " · "))
                                .font(GS.font(.caption))
                                .foregroundStyle(GS.mutedForeground)
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            }
        }
        .sensoryFeedback(.success, trigger: model.moves)
    }

    /// The pipeline's own fields as readable rows, in its owner's order and words, then anything else
    /// the deal carries (value and currency show above).
    static func fieldRows(_ fields: [String: JSONValue]?, _ definitions: [WSPipelineField] = []) -> [(String, String)] {
        let skip = Set(WSCase.valueKeys + WSCase.currencyKeys)
        var rows: [(place: Int, label: String, text: String)] = []
        for (key, value) in fields ?? [:] where !skip.contains(key) {
            let place = definitions.firstIndex { $0.key == key }
            let text: String? = switch value {
            case let .string(s): s.isEmpty ? nil : place.map { definitions[$0].type } == "date" ? WSDay.label(s) ?? s : s
            case let .number(n): n.formatted()
            case let .bool(b): b ? "Yes" : "No"
            case let .array(items): items.isEmpty ? nil : choices(items) ?? "\(items.count) items"
            case .object, .null: nil
            }
            if let text { rows.append((place ?? definitions.count, place.map { definitions[$0].label } ?? humanize(key), text)) }
        }
        return rows.sorted { ($0.place, $0.label) < ($1.place, $1.label) }.map { ($0.label, $0.text) }
    }

    /// "Photos, Film"; nil when the list holds anything but words.
    private static func choices(_ items: [JSONValue]) -> String? {
        let words = items.compactMap { if case let .string(word) = $0 { word } else { nil } }
        return words.count == items.count ? words.joined(separator: ", ") : nil
    }

    /// "nextActivityDate" / "next_activity_date" → "Next activity date".
    static func humanize(_ key: String) -> String {
        var words = ""
        for char in key {
            if char == "_" || char == "-" { words.append(" ") }
            else if char.isUppercase, !words.isEmpty, words.last != " " { words.append(" "); words.append(Character(char.lowercased())) }
            else { words.append(char) }
        }
        return words.prefix(1).uppercased() + words.dropFirst()
    }

    private func loadEvents() async {
        do {
            events = .loaded(try await model.session.client.wsDealEvents(id: dealId))
        } catch GSAMError.signedOut {
            model.onSessionEnded()
        } catch {
            events = .failed(message: error.localizedDescription)
        }
    }
}

extension Array {
    subscript(safe index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}
