import SwiftUI

/// What the deal form holds. Every field is kept as typed text, so one that was not touched is never written.
struct DealDraft: Equatable {
    var title, summary, value, clientId: String
    /// The pipeline's own fields by key: "true" or "false" for a switch, one choice on each line for several.
    var fields: [String: String]
    /// Where the deal keeps its value.
    let valueKey: String

    /// With no deal it is an empty form.
    init(_ deal: WSCase?, fields definitions: [WSPipelineField]) {
        title = deal?.title ?? ""
        summary = deal?.summary ?? ""
        clientId = deal?.organisationId ?? ""
        valueKey = deal?.valueKey ?? WSCase.valueKeys.first { key in definitions.contains { $0.key == key } } ?? WSCase.valueKeys[0]
        value = deal?.valueKey.flatMap { deal?.fields?[$0]?.wsNumber }.map(Self.text) ?? ""
        fields = [:]
        for field in definitions {
            // A new deal's switch says No as it stands; an older deal may have no answer yet.
            fields[field.key] = deal == nil && field.type == "boolean" ? "false" : Self.text(deal?.fields?[field.key])
        }
    }

    /// What to send. For an edit, only what this form changed, laid over the deal's newest fields, so nobody else's change is lost.
    func changes(from old: DealDraft, onto latest: WSCase?, fields definitions: [WSPipelineField], currency: String?) -> [String: JSONValue] {
        var changes = CreateCheck.changes([("title", old.title, title), ("summary", old.summary, summary), ("organisationId", old.clientId, clientId)])
        var kept = latest?.fields ?? [:]
        if value != old.value {
            kept[valueKey] = Self.number(value).map(JSONValue.number)
            // Without one the server's totals take it for pounds.
            if let currency, latest?.currency == nil { kept[["dealValue": "dealCurrency", "leadValue": "leadCurrency"][valueKey] ?? "currency"] = .string(currency) }
        }
        for field in definitions where field.key != valueKey {
            let text = fields[field.key] ?? ""
            if latest == nil || text != old.fields[field.key] { kept[field.key] = Self.json(text, field.type) }
        }
        if kept != latest?.fields ?? [:] { changes["fields"] = .object(kept) }
        return changes
    }

    /// What still has to be put right in the first section.
    var problem: String? {
        if let missing = CreateCheck.problem([("a title", title)]) { return missing }
        return valueProblem ?? CreateCheck.problem([("a client", clientId)])
    }

    var valueProblem: String? {
        CreateCheck.optional(value) != nil && Self.number(value) == nil ? "Write the value in figures." : nil
    }

    /// And in the pipeline's own fields.
    func problem(from old: DealDraft, isNew: Bool, fields definitions: [WSPipelineField]) -> String? {
        for field in definitions {
            let text = (field.key == valueKey ? value : fields[field.key]) ?? ""
            let before = (field.key == valueKey ? old.value : old.fields[field.key]) ?? ""
            if CreateCheck.optional(text) == nil {
                // As on the server: on an older deal, one that was already empty may stay so.
                if field.required == true, isNew || CreateCheck.optional(before) != nil { return "\u{201C}\(field.label)\u{201D} is needed." }
            } else if field.type == "number", Self.number(text) == nil {
                return "Write \u{201C}\(field.label)\u{201D} in figures."
            }
        }
        return nil
    }

    /// The number as this device writes it (3.5 or 3,5); nil when it is not one.
    private static func number(_ text: String) -> Double? { CreateCheck.optional(text).flatMap { try? Double($0, format: .number) } }

    private static func json(_ text: String, _ type: String) -> JSONValue? {
        guard let text = CreateCheck.optional(text) else { return nil }
        return switch type {
        case "number": number(text).map(JSONValue.number)
        case "boolean": .bool(text == "true")
        case "multi_select": .array(text.split(separator: "\n").map { .string(String($0)) })
        default: .string(text)
        }
    }

    private static func text(_ number: Double) -> String { number.formatted(.number.precision(.fractionLength(0 ... 6)).grouping(.never)) }

    private static func text(_ value: JSONValue?) -> String {
        switch value {
        case let .string(text): text
        case let .number(number): Self.text(number)
        case let .bool(on): on ? "true" : "false"
        case let .array(items): items.compactMap { if case let .string(item) = $0 { item } else { nil } }.joined(separator: "\n")
        default: ""
        }
    }
}

/// A new deal on one pipeline's board, or a change to one. Its company is the pipeline's, so there is
/// no company picker; every deal needs a client, and whatever else the pipeline's owner asks for.
struct DealSheet: View {
    let model: PipelineBoardModel
    let editing: WSCaseRow?
    let onSaved: (WSCase) -> Void
    private let opened: DealDraft
    private let fields: [WSPipelineField]
    @State private var draft: DealDraft
    @State private var client: WSOrganisation?
    @State private var stageKey: String
    @State private var choosing = false
    @State private var saving = false
    @State private var failure: String?
    @FocusState private var focused: Bool

    init(model: PipelineBoardModel, editing: WSCaseRow? = nil, onSaved: @escaping (WSCase) -> Void) {
        (self.model, self.editing, self.onSaved) = (model, editing, onSaved)
        fields = model.pipeline.dealFields
        opened = DealDraft(editing?.case, fields: fields)
        _draft = State(initialValue: opened)
        _client = State(initialValue: editing.flatMap { model.client(for: $0)?.item })
        _stageKey = State(initialValue: Self.stages(model).first?.key ?? "")
    }

    /// Deals start in an open stage, never a closed one.
    private static func stages(_ model: PipelineBoardModel) -> [WSStage] {
        model.stages.filter { !["done", "cancelled"].contains($0.kind ?? "") }
    }

    private var fieldProblem: String? { draft.problem(from: opened, isNew: editing == nil, fields: fields) }

    /// Its own, or the one the board's other deals use.
    private var currency: String? {
        editing?.case.currency ?? model.columns.lazy.flatMap(\.deals).compactMap(\.case.currency).first
    }

    /// The value has its own place above.
    private var shown: [WSPipelineField] { fields.filter { $0.key != draft.valueKey } }

    private var clientName: String { client?.name ?? (draft.clientId.isEmpty ? "Choose" : "Change") }

    var body: some View {
        CreateSheet(title: editing == nil ? "New deal" : "Edit deal", problem: draft.problem ?? fieldProblem, failure: failure, saving: saving,
                    unsaved: draft != opened, action: editing == nil ? "Create" : "Save", onCreate: save) {
            SettingsSection {
                SettingsField(title: "Title", text: $draft.title, lines: 1 ... 3).focused($focused)
                SettingsField(title: currency.map { "Value in \($0)" } ?? "Value", text: $draft.value).keyboardType(.decimalPad)
                Button { choosing = true } label: { LabeledContent("Client") { Text(clientName).multilineTextAlignment(.trailing) } }
                    .foregroundStyle(GS.foreground)
                if editing == nil, !Self.stages(model).isEmpty {
                    SettingsPicker("Stage", selection: $stageKey) {
                        ForEach(Self.stages(model)) { Text($0.name).tag($0.key) }
                    }
                }
                SettingsField(title: "Summary", text: $draft.summary, lines: 2 ... 10)
            } footer: { MissingHint(problem: draft.problem ?? (shown.isEmpty ? fieldProblem : nil)) }
            if !shown.isEmpty {
                SettingsSection {
                    ForEach(shown) { field in
                        DealFieldRow(field: field, text: Binding(get: { draft.fields[field.key] ?? "" }, set: { draft.fields[field.key] = $0 }))
                    }
                } header: { Text("Details") } footer: { MissingHint(problem: draft.problem == nil ? fieldProblem : nil) }
            }
        }
        .onAppear { focused = editing == nil }
        .sheet(isPresented: $choosing) {
            if let company = model.company {
                ClientPickerSheet(session: model.session, company: company) { (client, draft.clientId) = ($0, $0.id) }
            }
        }
    }

    private func save() async {
        let saved = await attempt($saving, $failure) {
            if let editing {
                return try await model.edit(editing.id, client: client) {
                    draft.changes(from: opened, onto: $0, fields: fields, currency: currency)
                }
            }
            var item = draft.changes(from: opened, onto: nil, fields: fields, currency: currency)
            if !stageKey.isEmpty { item["stageKey"] = .string(stageKey) }
            return try await model.session.client.createDeal(pipelineId: model.pipeline.id, item)
        }
        if let saved { onSaved(saved) }
    }
}

/// One of the pipeline's own fields, asked for by its kind.
private struct DealFieldRow: View {
    let field: WSPipelineField
    @Binding var text: String

    private var isNeeded: Bool { field.required == true }
    private var needed: String { isNeeded ? "Needed" : "" }
    private var chosen: Set<String> { Set(text.split(separator: "\n").map(String.init)) }

    var body: some View {
        switch field.type {
        case "boolean":
            Toggle(field.label, isOn: Binding(get: { text == "true" }, set: { text = $0 ? "true" : "false" })).tint(GS.switchOn)
        case "date":
            DayRows(toggle: field.label, label: "Day", day: $text)
        case "select":
            SettingsPicker(field.label, selection: $text) {
                Text(isNeeded ? "Choose" : "None").tag("")
                ForEach(options, id: \.self) { Text($0).tag($0) }
            }
        case "multi_select":
            VStack(alignment: .leading, spacing: 0) {
                Text(field.label).font(GS.font(.caption, .medium)).foregroundStyle(GS.mutedForeground).accessibilityAddTraits(.isHeader)
                ForEach(options, id: \.self) { option in
                    Toggle(option, isOn: Binding(get: { chosen.contains(option) }, set: { on in
                        text = options.filter { $0 == option ? on : chosen.contains($0) }.joined(separator: "\n")
                    }))
                    .tint(GS.switchOn)
                    .frame(minHeight: GS.Size.control)
                }
            }
        case "long_text":
            SettingsField(title: field.label, text: $text, prompt: needed, lines: 2 ... 10)
        case "number":
            SettingsField(title: field.label, text: $text, prompt: needed).keyboardType(.numbersAndPunctuation)
        case "email":
            SettingsField(title: field.label, text: $text, prompt: needed).keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
        case "phone":
            SettingsField(title: field.label, text: $text, prompt: needed).keyboardType(.phonePad)
        case "url":
            SettingsField(title: field.label, text: $text, prompt: "https://").keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
        default:
            SettingsField(title: field.label, text: $text, prompt: needed)
        }
    }

    /// Its choices, and one it already has that was since taken off the list.
    private var options: [String] {
        let listed = field.options ?? []
        return listed + text.split(separator: "\n").map(String.init).filter { !listed.contains($0) }
    }
}
