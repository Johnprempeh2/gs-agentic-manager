import SwiftUI

// A form drawn from the settings a plugin says it has (its JSON Schema), with
// the same checks as the website's (`JsonSchemaForm.tsx`).

struct SchemaField: Identifiable {
    enum Kind: Equatable { case text(long: Bool), choice([String]), toggle, number(whole: Bool), secret, list, group([String: JSONValue]), json }

    let key: String
    let schema: JSONValue
    let required: Bool
    var id: String { key }

    static func all(_ schema: JSONValue) -> [SchemaField] {
        let required = Set((schema["required"]?.items ?? []).compactMap(\.string))
        // ponytail: alphabetical, since the decoder does not keep the plugin's own order.
        return (schema["properties"]?.object ?? [:]).sorted { $0.key < $1.key }.map { SchemaField(key: $0.key, schema: $0.value, required: required.contains($0.key)) }
    }

    var type: String {
        if let kinds = schema["type"]?.items, !kinds.isEmpty { return kinds.compactMap(\.string).first { $0 != "null" } ?? "string" }
        return schema["type"]?.string ?? "string"
    }

    var kind: Kind {
        if let values = schema["enum"]?.items, !values.isEmpty { return values.allSatisfy { $0.string != nil } ? .choice(values.compactMap(\.string)) : .json }
        if schema["format"]?.string == "secret-ref" { return .secret }
        switch type {
        case "boolean": return .toggle
        case "number": return .number(whole: false)
        case "integer": return .number(whole: true)
        case "array": return (schema["items"]?["type"]?.string ?? "string") == "string" && schema["items"]?["enum"] == nil && schema["items"]?["format"] == nil ? .list : .json
        case "object": return schema["properties"]?.object.map { .group($0) } ?? .json
        default: return .text(long: (schema["maxLength"]?.int ?? 0) > 300)
        }
    }

    var title: String {
        if let title = schema["title"]?.string { return title }
        let words = key.replacingOccurrences(of: "([a-z])([A-Z])", with: "$1 $2", options: .regularExpression)
            .replacingOccurrences(of: "[_-]+", with: " ", options: .regularExpression).lowercased()
        return words.prefix(1).uppercased() + words.dropFirst()
    }

    var advanced: Bool { schema["x-paperclip-advanced"]?.bool ?? false }

    /// The plugin's own starting values; nothing for a field it gives none.
    static func defaults(_ schema: JSONValue) -> JSONFields {
        var values: JSONFields = [:]
        for field in all(schema) {
            if let value = field.schema["default"] { values[field.key] = value; continue }
            switch field.kind {
            case .toggle: values[field.key] = .bool(false)
            case .list: values[field.key] = .array([])
            case .group: values[field.key] = .object(defaults(field.schema))
            case .json where field.type == "array": values[field.key] = .array([])
            case .json where field.type == "object": values[field.key] = .object([:])
            default: break
            }
        }
        return values
    }

    /// The first thing wrong, named; nil when it can be sent.
    static func problem(_ schema: JSONValue, _ values: JSONFields) -> String? {
        for field in all(schema) {
            if let wrong = field.problem(values[field.key]) { return "\(field.title): \(wrong)" }
        }
        return nil
    }

    private func problem(_ value: JSONValue?) -> String? {
        guard let value, value != .null, value != .string("") else { return required ? "please fill this in." : nil }
        func limit(_ key: String) -> Double? { schema[key]?.wsNumber }
        switch kind {
        case .number(let whole):
            guard case let .number(number) = value else { return "must be a number." }
            if whole, number.rounded() != number { return "must be a whole number." }
            if let least = limit("minimum"), number < least { return "must be at least \(least.formatted())." }
            if let most = limit("maximum"), number > most { return "must be at most \(most.formatted())." }
            if let least = limit("exclusiveMinimum"), number <= least { return "must be more than \(least.formatted())." }
            if let most = limit("exclusiveMaximum"), number >= most { return "must be less than \(most.formatted())." }
        case .text, .secret:
            guard let text = value.string else { return value["secretId"]?.string == nil ? "is not a secret GSAM knows." : nil }
            if let least = limit("minLength"), Double(text.utf16.count) < least { return "must be at least \(Int(least)) characters." }
            if let most = limit("maxLength"), Double(text.utf16.count) > most { return "must be at most \(Int(most)) characters." }
            if let pattern = schema["pattern"]?.string, pattern.count <= 512, (try? NSRegularExpression(pattern: pattern)) != nil,
               text.range(of: pattern, options: .regularExpression) == nil { return "is not in the right form." }
        case .list, .json where type == "array":
            guard case let .array(items) = value else { return "is not a valid list." }
            if let least = limit("minItems"), Double(items.count) < least { return "needs at least \(Int(least))." }
            if let most = limit("maxItems"), Double(items.count) > most { return "can have at most \(Int(most))." }
        case .json where type == "object":
            guard value.object != nil else { return "is not valid JSON." }
        case .group:
            return Self.problem(schema, value.object ?? [:])
        default: break
        }
        return nil
    }
}

struct SchemaForm: View {
    let schema: JSONValue
    @Binding var values: JSONFields
    let secrets: [CompanySecret]
    @State private var showsAdvanced = false

    var body: some View {
        let fields = SchemaField.all(schema)
        ForEach(fields.filter { !$0.advanced }) { row($0) }
        if fields.contains(where: \.advanced) {
            Toggle("Show advanced options", isOn: $showsAdvanced)
            if showsAdvanced { ForEach(fields.filter(\.advanced)) { row($0) } }
        }
    }

    private func row(_ field: SchemaField) -> some View {
        SchemaRow(field: field, value: Binding(get: { values[field.key] }, set: { values[field.key] = $0 }), secrets: secrets)
    }
}

private struct SchemaRow: View {
    let field: SchemaField
    @Binding var value: JSONValue?
    let secrets: [CompanySecret]
    /// Half-typed numbers and JSON are not values yet, so what is on screen is kept here.
    @State private var typed = ""

    private var title: String { field.title + (field.required ? " (needed)" : "") }
    private var text: Binding<String> { Binding(get: { value?.string ?? "" }, set: { value = $0.isEmpty ? nil : .string($0) }) }

    var body: some View {
        VStack(alignment: .leading, spacing: GS.Space.xs) {
            input
            if let about = field.schema["description"]?.string { Text(about).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground) }
        }
        .onAppear {
            switch field.kind {
            case .number: typed = value?.wsNumber.map { $0.formatted(.number.grouping(.never).precision(.fractionLength(0...10)).locale(Locale(identifier: "en_US_POSIX"))) } ?? ""
            case .list: typed = (value?.items ?? []).compactMap(\.string).joined(separator: "\n")
            case .json: typed = value?.compactJSON ?? ""
            default: break
            }
        }
    }

    @ViewBuilder
    private var input: some View {
        switch field.kind {
        case let .text(long):
            SettingsExactField(title: title, text: text, minLines: long ? 4 : 1)
        case let .choice(options):
            SettingsPicker(title, selection: text) {
                if !field.required || value == nil { Text("Not set").tag("") }
                ForEach(options, id: \.self) { Text($0).tag($0) }
            }
        case .toggle:
            Toggle(title, isOn: Binding(get: { value?.bool ?? false }, set: { value = .bool($0) }))
        case .number:
            SettingsField(title: title, text: keep { $0.isEmpty ? nil : Double($0).map(JSONValue.number) ?? .string($0) }).keyboardType(.numbersAndPunctuation)
        case .secret:
            SecretPicker(title: title, secretId: Binding(get: { secretId ?? "" }, set: { id in
                value = id.isEmpty ? nil : .object(["type": .string("secret_ref"), "secretId": .string(id), "version": .string("latest")])
            }), secrets: secrets, none: "Type it below")
            if secretId == nil { SecureField("Or type it here", text: text).textContentType(.password) }
        case .list:
            SettingsExactField(title: "\(title), one a line", text: keep { .array($0.split(whereSeparator: \.isNewline).map { .string($0.trimmingCharacters(in: .whitespaces)) }.filter { $0 != .string("") }) }, minLines: 2)
        case .json:
            SettingsExactField(title: "\(title), as JSON", text: keep { $0.isEmpty ? nil : (try? JSONDecoder().decode(JSONValue.self, from: Data($0.utf8))) ?? .string($0) }, minLines: 3)
        case .group:
            Text(title).font(GS.font(.subheadline, .semibold)).accessibilityAddTraits(.isHeader)
            SchemaForm(schema: field.schema, values: Binding(get: { value?.object ?? [:] }, set: { value = .object($0) }), secrets: secrets)
        }
    }

    /// Older settings hold the secret's id alone.
    private var secretId: String? { value?["secretId"]?.string ?? value?.string.flatMap { UUID(uuidString: $0) == nil ? nil : $0 } }

    private func keep(_ parse: @escaping (String) -> JSONValue?) -> Binding<String> {
        Binding(get: { typed }, set: { typed = $0; value = parse($0) })
    }
}
