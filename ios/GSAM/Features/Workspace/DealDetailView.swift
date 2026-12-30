import SwiftUI

/// One thing that happened to a deal (moved, edited, a task linked…).
struct WSCaseEvent: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let kind: String
    let createdAt: Date
    let actorAgentName: String?

    /// "stage_changed" → "Stage changed".
    var label: String {
        let words = kind.replacingOccurrences(of: "_", with: " ").replacingOccurrences(of: ".", with: " ")
        return words.prefix(1).uppercased() + words.dropFirst()
    }
}

extension GSAMClient {
    func wsDealEvents(id: String) async throws -> [WSCaseEvent] {
        try await send("GET", "/api/cases/\(id)/events", query: ["limit": "30"])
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

    private var deal: WSCaseRow? { model.columns.lazy.flatMap(\.deals).first { $0.id == dealId } }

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
        .task { await loadEvents() }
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
                    HStack(spacing: 8) {
                        if let stage = deal.stage?.name ?? model.stages[safe: stageIndex]?.name {
                            WSPill(text: stage, symbol: "flag", color: GS.primary)
                        }
                        if let amount = deal.amount {
                            WSPill(
                                text: amount.currency.map { amount.value.formatted(.currency(code: $0).precision(.fractionLength(0))) }
                                    ?? amount.value.formatted(.number.precision(.fractionLength(0 ... 2))),
                                symbol: "banknote",
                                color: GS.primary
                            )
                        }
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

            let fields = Self.fieldRows(deal.case.fields)
            if !fields.isEmpty {
                SettingsSection("Details") {
                    ForEach(fields, id: \.0) { key, value in
                        LabeledContent(key) {
                            Text(value).multilineTextAlignment(.trailing)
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
                            Text([event.actorAgentName, event.createdAt.formatted(.relative(presentation: .named))].compactMap { $0 }.joined(separator: " · "))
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

    /// The pipeline's own fields as readable rows (value and currency show above).
    static func fieldRows(_ fields: [String: JSONValue]?) -> [(String, String)] {
        guard let fields else { return [] }
        let skip: Set<String> = ["value", "amount", "dealValue", "deal_value", "currency"]
        return fields
            .filter { !skip.contains($0.key) }
            .compactMap { key, value -> (String, String)? in
                let text: String? = switch value {
                case let .string(s): s.isEmpty ? nil : s
                case let .number(n): n.formatted()
                case let .bool(b): b ? "Yes" : "No"
                case let .array(items): items.isEmpty ? nil : "\(items.count) items"
                case .object, .null: nil
                }
                return text.map { (humanize(key), $0) }
            }
            .sorted { $0.0 < $1.0 }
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
