import SwiftUI

/// One thing that happened to a deal (moved, edited, a task linked…).
struct WSCaseEvent: Decodable, Equatable, Identifiable, Sendable {
    struct Named: Decodable, Equatable, Sendable { let name: String }

    let id: String
    let type: String
    let createdAt: Date
    var toStage: Named?
    var actorAgent: Named?
    var payload: JSONValue?

    /// What an `updated` was about, when it was not the deal's own fields.
    private var action: String? {
        guard case let .object(payload)? = payload, case let .string(action)? = payload["action"] else { return nil }
        return action
    }

    /// In plain words. One this version does not know: "drift_acknowledged" → "Drift acknowledged".
    var label: String {
        switch type {
        case "ingested": "Added"
        case "updated":
            switch action {
            case "contact_added": "Person added"
            case "contact_updated": "Person\u{2019}s details changed"
            case "contact_removed": "Person removed"
            default: "Details changed"
            }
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
    @State private var people: LoadState<[WSContact]> = .loading
    /// The client's own contacts, to add from.
    @State private var atClient: [WSContact] = []
    @State private var editingPerson: WSContact?
    @State private var addsPerson = false
    @State private var isAdding = false
    @State private var addFailure: String?
    /// Why the deal is not here, once looked for.
    @State private var missing: String?
    @State private var work = WSLinkedWork()
    @State private var history: LoadState<WSClientHistory> = .loading
    @State private var openLink: AppLink?
    @State private var openFile: ChatAttachment?
    @State private var log: ContactLog?
    @State private var taskFrom: WSContactEntry?

    private var deal: WSCaseRow? { model.deal(dealId) }
    private var client: WSLink<WSOrganisation>? { deal.flatMap { model.client(for: $0) } }

    var body: some View {
        Group {
            if let deal {
                content(deal)
            } else if let missing {
                GSEmptyState(title: "Could not open this deal", symbol: "briefcase", message: missing) {
                    Button("Try again") { Task { await find() } }.buttonStyle(GSPrimaryButtonStyle())
                }
            } else {
                ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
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
        .sheet(isPresented: $addsPerson) {
            ContactSheet(home: home, session: model.session) {
                addsPerson = false
                Task { await peopleChanged() }
            }
        }
        .sheet(item: $editingPerson) { person in
            ContactSheet(home: home, session: model.session, editing: person, onGone: { _ in
                editingPerson = nil
                Task { await peopleChanged() }
            }) {
                editingPerson = nil
                Task { await peopleChanged() }
            }
        }
        // Again after each move, so the history has it.
        .task(id: model.moves) { await loadEvents() }
        .task { await loadPeople() }
        .task { await loadStory() }
        // Not on the board (it is finished, or the board is not here yet): ask for this one.
        .task(id: deal == nil) { if deal == nil { await find() } }
        .appLink($openLink, session: model.session, onSessionEnded: model.onSessionEnded, push: true)
        .filePreview(item: $openFile)
        .makesTask(from: $taskFrom, place: place, openLink: $openLink)
        .logsContact($log, place: place, people: atClient, taskFrom: $taskFrom)
        .task(id: client?.item.id) { await loadClientPeople() }
        .refreshable { await model.load(); await loadEvents(); await loadPeople(); await loadClientPeople(); await loadStory() }
        .goodMoment(Binding(get: { model.goodMoment }, set: { model.goodMoment = $0 }))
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
                            WSPill(text: stage, symbol: deal.case.terminalKind == nil ? "flag" : "flag.checkered", color: GS.primary)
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

            if let client {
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

            peopleSection(company: client?.item.name ?? "")

            if !model.stages.isEmpty { SettingsSection("Move to") {
                ForEach(Array(model.stages.enumerated()), id: \.element.id) { index, stage in
                    // The current stage is a plain row, so the plain button style does not dim it.
                    if index == stageIndex {
                        Label(stage.name, systemImage: "checkmark.circle.fill")
                            .foregroundStyle(GS.primary)
                            .frame(minHeight: GS.Size.control)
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
                            .frame(minHeight: GS.Size.control)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .disabled(model.moving.contains(deal.id))
                        .accessibilityLabel("Move to \(stage.name)")
                    }
                }
            } }

            let fields = Self.fieldRows(deal.case.fields, model.pipeline.dealFields)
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

            if !work.isEmpty {
                SettingsSection("Work") { WSWorkRows(work: work, prefix: model.company?.issuePrefix) { openLink = $0 } }
            }

            storySections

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

    @ViewBuilder
    private var storySections: some View {
        switch history {
        case .loading: EmptyView()
        case let .failed(message): SettingsSection("Calls, notes and emails") { Text(message).foregroundStyle(GS.mutedForeground) }
        case let .loaded(history):
            let contact = history.contact, files = history.files ?? []
            if !contact.isEmpty || client != nil {
                SettingsSection("Calls, notes and emails") {
                    WSContactRows(name: deal?.case.title ?? "Deal", entries: contact, place: place, taskFrom: $taskFrom)
                    if client != nil { LogContactRow(log: $log) }
                }
            }
            if !files.isEmpty { SettingsSection("Files") { WSContactFileRows(files: files, opening: $openFile) } }
        }
    }

    private var place: WSContactPlace? {
        client.map { WSContactPlace(client: $0, dealId: dealId, session: model.session, onSessionEnded: model.onSessionEnded, reload: loadStory) }
    }

    private var home: ContactHome { .deal(id: dealId, title: deal?.case.title ?? "Deal") }

    /// The client's contacts who are not on the deal yet.
    private var toAdd: [WSContact] {
        guard case let .loaded(there) = people else { return [] }
        return atClient.filter { contact in !there.contains { $0.name.localizedCaseInsensitiveCompare(contact.name) == .orderedSame } }
    }

    private func peopleSection(company: String) -> some View {
        SettingsSection {
            switch people {
            case .loading: ProgressView()
            case let .failed(message): Text(message).foregroundStyle(GS.mutedForeground)
            case let .loaded(there):
                ForEach(there) { person in WSContactRow(contact: person, company: company) { editingPerson = person } }
                let label = SettingsLabel(title: there.isEmpty ? "Add the people on this deal" : "Add someone", symbol: "person.badge.plus")
                    .frame(maxWidth: .infinity, minHeight: GS.Size.control, alignment: .leading)
                    .contentShape(Rectangle())
                Group {
                    if toAdd.isEmpty {
                        Button { addsPerson = true } label: { label }
                    } else {
                        Menu {
                            Section("From \(company)") {
                                ForEach(toAdd) { contact in Button([contact.name, contact.role].compactMap { $0 }.joined(separator: ", ")) { Task { await add(contact) } } }
                            }
                            Button("Someone new", systemImage: "square.and.pencil") { addsPerson = true }
                        } label: { label }
                    }
                }
                .foregroundStyle(GS.foreground)
                .disabled(isAdding)
            }
        } header: { Text("People") } footer: {
            if let addFailure { Text(addFailure).foregroundStyle(GS.destructive) }
        }
    }

    private func add(_ contact: WSContact) async {
        if await attempt($isAdding, $addFailure, { try await model.session.client.createContact(contact.draft, at: home) }) != nil { await peopleChanged() }
    }

    /// The history says so too.
    private func peopleChanged() async {
        await loadPeople()
        await loadEvents()
    }

    /// The pipeline's own fields as readable rows, in its owner's order and words, then anything else
    /// the deal carries (value and currency show above).
    static func fieldRows(_ fields: [String: JSONValue]?, _ definitions: [WSPipelineField] = []) -> [(String, String)] {
        let skip = Set(WSCase.valueKeys + WSCase.currencyKeys)
        var rows: [(place: Int, label: String, text: String)] = []
        for (key, value) in fields ?? [:] where !skip.contains(key) {
            let place = definitions.firstIndex { $0.key == key }
            if let text = text(value, isDate: place.map { definitions[$0].type } == "date") { rows.append((place ?? definitions.count, place.map { definitions[$0].label } ?? humanize(key), text)) }
        }
        return rows.sorted { ($0.place, $0.label) < ($1.place, $1.label) }.map { ($0.label, $0.text) }
    }

    static func text(_ value: JSONValue, isDate: Bool = false) -> String? {
        switch value {
        case let .string(s): s.isEmpty ? nil : isDate ? WSDay.label(s) ?? s : s
        case let .number(n): n.formatted()
        case let .bool(b): b ? "Yes" : "No"
        case let .array(items): items.isEmpty ? nil : choices(items) ?? "\(items.count) items"
        case .object, .null: nil
        }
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

    private func loadEvents() async { await load($events) { try await $0.wsDealEvents(id: dealId) } }
    private func loadPeople() async { await load($people) { try await $0.dealContacts(dealId) } }

    /// The work is an extra: a server that cannot say leaves it out.
    private func loadStory() async {
        async let linked = try? model.session.client.wsDealWork(id: dealId)
        await load($history) { try await $0.wsDealHistory(id: dealId) }
        if let linked = await linked { work = linked }
    }

    private func find() async {
        missing = nil
        do {
            try await model.find(dealId)
        } catch is CancellationError {
        } catch GSAMError.signedOut {
            model.onSessionEnded()
        } catch {
            missing = error.localizedDescription
        }
    }

    private func load<Value>(_ state: Binding<LoadState<Value>>, _ read: (GSAMClient) async throws -> Value) async {
        do {
            state.wrappedValue = .loaded(try await read(model.session.client))
        } catch GSAMError.signedOut {
            model.onSessionEnded()
        } catch {
            state.wrappedValue = .failed(message: error.localizedDescription)
        }
    }

    /// Without them, Add someone goes straight to the form.
    private func loadClientPeople() async {
        guard let client else { atClient = []; return }
        atClient = (try? await model.session.client.wsOrganisation(companyId: client.company.id, id: client.item.id).contacts) ?? []
    }
}

extension Array {
    subscript(safe index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}
