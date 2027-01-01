import Observation
import SwiftUI

// The parts every editing settings page shares: the form's state, the save
// row, the loading page, and "are you sure, then Face ID" actions.

/// One form's typed values and how its save went. A failed save keeps what
/// was typed; only a save the server accepted moves `saved` on.
@MainActor
@Observable
final class SettingsEditor<Draft: Equatable> {
    enum Phase: Equatable { case idle, saving, saved, failed(String) }

    var draft: Draft {
        didSet { if draft != oldValue, phase != .saving { phase = .idle } }
    }
    private(set) var saved: Draft
    private(set) var phase: Phase = .idle

    init(_ saved: Draft) {
        self.saved = saved
        draft = saved
    }

    var dirty: Bool { draft != saved }

    @discardableResult
    func save(_ send: (Draft) async throws -> Void) async -> Bool {
        guard phase != .saving else { return false }
        let sending = draft
        phase = .saving
        do {
            try await send(sending)
            saved = sending
            // Typed on while it was sending: still something to save.
            phase = draft == sending ? .saved : .idle
            return true
        } catch {
            phase = .failed(settingsReason(error))
            return false
        }
    }

    /// Something beside the save did not work; what was typed stays.
    func fail(_ error: Error) { phase = .failed(settingsReason(error)) }

    /// Sets both sides, after reading the server again.
    func reset(to value: Draft) {
        saved = value
        draft = value
        phase = .idle
    }
}

/// Why a change did not happen, in plain words.
func settingsReason(_ error: Error) -> String {
    if case GSAMError.forbidden = error { return "Your role can't change this. Ask an owner or admin." }
    return error.localizedDescription
}

/// The form's Save button with saving, saved, or the reason it failed.
struct SettingsSaveRow<Draft: Equatable>: View {
    let editor: SettingsEditor<Draft>
    var title = "Save"
    var valid = true
    /// Forms that start ready to send (a new secret, an invite) need no edit first.
    var needsEdit = true
    /// What to say first when this save could lock people out or stop agents; Face ID follows.
    var warn: (Draft) -> SettingsWarning? = { _ in nil }
    var gate = SensitiveGate()
    let save: (Draft) async throws -> Void
    @State private var warning: SettingsWarning?

    var body: some View {
        VStack(alignment: .leading, spacing: GS.Space.xs) {
            Button {
                warning = warn(editor.draft)
                if warning == nil { Task { await editor.save(save) } }
            } label: {
                HStack {
                    Text(title).font(GS.font(.body, .semibold)).multilineTextAlignment(.leading)
                    Spacer()
                    switch editor.phase {
                    case .saving: ProgressView()
                    case .saved: Label("Saved", systemImage: "checkmark").foregroundStyle(GS.mutedForeground)
                    default: EmptyView()
                    }
                }
                .contentShape(Rectangle())
            }
            .disabled(editor.phase == .saving || !valid || (needsEdit && !editor.dirty))
            .settingsWarning($warning) { _ in
                Task { if await gate.allow(title) { await editor.save(save) } }
            }
            if case let .failed(reason) = editor.phase {
                Text(reason)
                    .font(GS.font(.footnote))
                    .foregroundStyle(GS.destructive)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .announcesSaves(editor)
    }
}

extension View {
    /// Says and taps how a save went, wherever its button is.
    func announcesSaves<Draft: Equatable>(_ editor: SettingsEditor<Draft>) -> some View {
        onChange(of: editor.phase) { _, phase in
            switch phase {
            case .saved: AccessibilityNotification.Announcement("Saved").post()
            case let .failed(reason): AccessibilityNotification.Announcement("Not saved. \(reason)").post()
            default: break
            }
        }
        .sensoryFeedback(.success, trigger: editor.phase) { _, new in new == .saved }
    }
}

/// Reads something, then shows it; a refusal is explained and can be retried.
struct SettingsLoad<Value, Content: View>: View {
    var denied = "Your role can't see this. Ask an owner or admin."
    let load: () async throws -> Value
    @ViewBuilder let content: (Value, @escaping () async -> Void) -> Content
    @State private var value: Value?
    @State private var failure: String?

    var body: some View {
        Group {
            if let value {
                content(value) { await read() }
            } else if let failure {
                SettingsSection {
                    Text(failure).foregroundStyle(GS.mutedForeground)
                    Button("Try again") { Task { await read() } }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        }
        // Also when a page above it closes, which may have changed what is listed here.
        .task { await read() }
    }

    private func read() async {
        do {
            value = try await load()
            failure = nil
        } catch is CancellationError {
        } catch GSAMError.forbidden {
            value = nil
            failure = denied
        } catch {
            // A failed refresh keeps what is on screen.
            failure = error.localizedDescription
        }
    }
}

/// A form's choices. Nil only when they did not arrive: a list this login may not see, or an older server does not have, is empty.
func choices<Choice>(_ load: () async throws -> [Choice]) async -> [Choice]? {
    do {
        return try await load()
    } catch GSAMError.forbidden, GSAMError.server(status: 404, _), is CancellationError {
        return []
    } catch {
        return nil
    }
}

/// Said on a form when some choices did not arrive, so an empty list does not look like there is nothing to choose.
struct ChoicesMissing: View {
    let retry: () async -> Void

    var body: some View {
        SettingsSection {
            Text("Some choices could not load. What you typed is kept.").font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
            Button("Try again") { Task { await retry() } }
        }
    }
}

/// Runs a page's one-off changes (remove, revoke, approve): one at a time,
/// Face ID first when sensitive, and the reason when the server says no.
@MainActor
@Observable
final class SettingsRunner {
    private(set) var busy = false
    var error: String?
    @ObservationIgnored let gate: SensitiveGate

    init(gate: SensitiveGate = SensitiveGate()) { self.gate = gate }

    @discardableResult
    func run(_ reason: String, sensitive: Bool = false, _ work: () async throws -> Void) async -> Bool {
        guard !busy else { return false }
        busy = true
        defer { busy = false }
        if sensitive, await !gate.allow(reason) { return false }
        do {
            try await work()
            return true
        } catch {
            self.error = settingsReason(error)
            return false
        }
    }
}

/// A button that asks "are you sure" (when `question` is set), then Face ID
/// (when sensitive), then does it.
struct SettingsActionButton: View {
    let title: String
    let runner: SettingsRunner
    var role: ButtonRole?
    var question: String?
    var message: String?
    var sensitive = false
    let work: () async throws -> Void
    @State private var asking = false

    var body: some View {
        Button(role: role) {
            if question == nil { start() } else { asking = true }
        } label: {
            Text(title).multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
        }
        .disabled(runner.busy)
        .confirmationDialog(question ?? "", isPresented: $asking, titleVisibility: .visible) {
            Button(title, role: role) { start() }
        } message: {
            if let message { Text(message) }
        }
    }

    private func start() {
        Task { await runner.run(title, sensitive: sensitive, work) }
    }
}

/// Said before a change that locks people out, stops agents or cannot be undone.
struct SettingsWarning: Equatable {
    let title: String
    let message: String
    var confirm = "Continue"
}

extension View {
    /// Asks, then calls `go`; closing it any other way changes nothing.
    func settingsWarning(_ warning: Binding<SettingsWarning?>, go: @escaping (SettingsWarning) -> Void) -> some View {
        confirmationDialog(warning.wrappedValue?.title ?? "", isPresented: Binding(get: { warning.wrappedValue != nil }, set: { if !$0 { warning.wrappedValue = nil } }),
                           titleVisibility: .visible, presenting: warning.wrappedValue) { shown in
            Button(shown.confirm, role: .destructive) { go(shown) }
        } message: { Text($0.message) }
    }
}

/// A fold-out whose title stays on the left when it wraps.
struct SettingsFold<Content: View>: View {
    let title: String
    @ViewBuilder let content: () -> Content

    init(_ title: String, @ViewBuilder content: @escaping () -> Content) {
        self.title = title
        self.content = content
    }

    var body: some View {
        DisclosureGroup(content: content) { Text(title).multilineTextAlignment(.leading) }
    }
}

/// A switch that saves as it is flipped and goes back when the server refuses.
struct SettingsSwitch: View {
    let title: String
    var detail: String?
    let isOn: Bool
    let runner: SettingsRunner
    var sensitive = false
    /// What to say before this change; Face ID follows.
    var warn: (Bool) -> SettingsWarning? = { _ in nil }
    let set: (Bool) async throws -> Void
    @State private var pending: Bool?
    @State private var warning: SettingsWarning?

    var body: some View {
        Toggle(isOn: Binding(get: { pending ?? isOn }, set: { value in
            warning = warn(value)
            if warning == nil { start(value, sensitive: sensitive) }
        })) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                if let detail { Text(detail).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground) }
            }
        }
        // The switch draws a little past its frame, and a fold-out clips it.
        .padding(.trailing, 2)
        .disabled(runner.busy)
        .settingsWarning($warning) { _ in start(!isOn, sensitive: true) }
    }

    private func start(_ value: Bool, sensitive: Bool) {
        pending = value
        Task {
            await runner.run("Change \(title)", sensitive: sensitive) { try await set(value) }
            pending = nil
        }
    }
}

/// A menu that saves as it is chosen and goes back when the server refuses.
struct SettingsChoice<Value: Hashable>: View {
    let title: String
    let value: Value
    let options: [(value: Value, label: String)]
    let runner: SettingsRunner
    var warn: (Value) -> SettingsWarning? = { _ in nil }
    let set: (Value) async throws -> Void
    @State private var pending: Value?
    @State private var asked: Value?
    @State private var warning: SettingsWarning?

    var body: some View {
        SettingsPicker(title, selection: Binding(get: { pending ?? value }, set: { new in
            guard new != value else { return }
            asked = new
            warning = warn(new)
            if warning == nil { start(new, sensitive: false) }
        })) {
            // A value this app does not know yet still shows.
            if !options.contains(where: { $0.value == value }) { Text(String(describing: value)).tag(value) }
            ForEach(options, id: \.value) { Text($0.label).tag($0.value) }
        }
        .disabled(runner.busy)
        .settingsWarning($warning) { _ in if let asked { start(asked, sensitive: true) } }
    }

    private func start(_ value: Value, sensitive: Bool) {
        pending = value
        Task {
            await runner.run("Change \(title)", sensitive: sensitive) { try await set(value) }
            pending = nil
        }
    }
}

extension View {
    /// Shows why a runner's last change did not happen.
    func settingsErrors(_ runner: SettingsRunner) -> some View {
        alert("Not done", isPresented: Binding(get: { runner.error != nil }, set: { if !$0 { runner.error = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(runner.error ?? "") }
    }
}

/// A two-line row: a name and what is true about it.
struct SettingsFact: View {
    let title: String
    var detail: String?
    var value: String?

    var body: some View {
        GSAdaptiveStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(GS.font(.body, .semibold)).foregroundStyle(GS.foreground)
                if let detail, !detail.isEmpty {
                    Text(detail).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                }
            }
            Spacer(minLength: GS.Space.s)
            if let value { Text(value).font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground) }
        }
        .accessibilityElement(children: .combine)
    }
}

/// A switch, and with it on a date: kept as "2026-12-30", or "" for none.
struct DayRows: View {
    let toggle: String
    let label: String
    @Binding var day: String

    var body: some View {
        Toggle(toggle, isOn: Binding(get: { !day.isEmpty }, set: { day = $0 ? (day.isEmpty ? TaskEditSheet.day(.now) : day) : "" }))
        if !day.isEmpty {
            // Its own label breaks mid-word beside the date at the largest text.
            GSAdaptiveStack {
                Text(label).accessibilityHidden(true)
                Spacer(minLength: 0)
                DatePicker(label, selection: Binding(get: { TaskEditSheet.date(day) ?? .now }, set: { day = TaskEditSheet.day($0) }), displayedComponents: .date)
                    .labelsHidden()
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// A labelled text field: the label stays readable once something is typed.
struct SettingsField: View {
    let title: String
    @Binding var text: String
    var prompt = ""
    var lines: ClosedRange<Int>?

    var body: some View {
        VStack(alignment: .leading, spacing: GS.Space.xs) {
            Text(title).font(GS.font(.caption, .medium)).foregroundStyle(GS.mutedForeground)
                .accessibilityHidden(true)
            Group {
                if let lines {
                    TextField(title, text: $text, prompt: Text(prompt), axis: .vertical).lineLimit(lines)
                } else {
                    TextField(title, text: $text, prompt: Text(prompt))
                }
            }
            .accessibilityLabel(title)
        }
    }
}

// MARK: - Sending

extension GSAMClient {
    /// A settings change with a JSON body.
    func change<Response: Decodable>(_ method: String, _ path: String, _ fields: [String: JSONValue] = [:], query: [String: String] = [:], timeout: TimeInterval = 20) async throws -> Response {
        try await send(method, path, query: query, rawBody: try JSONEncoder().encode(fields), timeout: timeout)
    }

    /// The same when the answer does not matter.
    func change(_ method: String, _ path: String, _ fields: [String: JSONValue] = [:], query: [String: String] = [:], timeout: TimeInterval = 20) async throws {
        let _: Ignored = try await change(method, path, fields, query: query, timeout: timeout)
    }

    /// One file and its text fields as a form upload.
    func upload<Response: Decodable>(_ path: String, query: [String: String] = [:], file: ChatUpload, fileField: String = "file", fields: [String: String] = [:], timeout: TimeInterval = 20) async throws -> Response {
        let form = MultipartForm(file: file, fileField: fileField, fields: fields)
        return try await send("POST", path, query: query, rawBody: form.body, contentType: form.contentType, timeout: timeout)
    }
}

/// `multipart/form-data` for one file.
struct MultipartForm {
    let boundary = "gsam-\(UUID().uuidString)"
    private(set) var body = Data()
    var contentType: String { "multipart/form-data; boundary=\(boundary)" }

    init(file: ChatUpload, fileField: String = "file", fields: [String: String] = [:]) {
        func part(_ header: String, _ value: Data) {
            body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; \(header)\r\n\r\n".utf8))
            body.append(value)
            body.append(Data("\r\n".utf8))
        }
        for (name, value) in fields.sorted(by: { $0.key < $1.key }) { part("name=\"\(name)\"", Data(value.utf8)) }
        // A quote or line break in a file name would end the header early.
        let name = file.filename.replacingOccurrences(of: "[\"\\r\\n]", with: "_", options: .regularExpression)
        part("name=\"\(fileField)\"; filename=\"\(name)\"\r\nContent-Type: \(file.contentType)", file.data)
        body.append(Data("--\(boundary)--\r\n".utf8))
    }
}
