import SwiftUI

// Writing down a call, a meeting or a note about a client, from their page or
// a deal's. After a call made from there, the page asks how it went.

/// A call started from the app. It counts once the app was left for it: iOS asks "Call …?" first.
struct CallMade: Equatable {
    let contactId: String?
    let name: String?
    private let asked: Date
    private(set) var left: Date?
    private(set) var ended: Date?

    init(to url: URL, people: [WSContact], now: Date = .now) {
        let person = people.first { WSContactLink.phone($0.phone) == url }
        (contactId, name, asked) = (person?.id, person?.name, now)
    }

    /// Nil when it was not a call after all: the app was left much later, for something else.
    func after(_ phase: ScenePhase, now: Date = .now) -> CallMade? {
        var call = self
        switch phase {
        case .background where left == nil:
            guard now.timeIntervalSince(asked) < 60 else { return nil }
            call.left = now
        case .active where left != nil && ended == nil:
            call.ended = now
        default: break
        }
        return call
    }

    var question: String { "How did it go\(name.map { " with \($0)" } ?? "")?" }
}

struct ContactLog: Equatable, Identifiable {
    enum Kind: String, CaseIterable, Identifiable {
        case call, meeting, note
        var id: Self { self }
        var label: String { rawValue.capitalized }
    }

    let id = UUID()
    var kind = Kind.call
    var contactId = ""
    var at = Date.now
    /// 0 is not said.
    var minutes = 0
    var words = ""

    init(kind: Kind = .note) { self.kind = kind }

    /// How long the app was away is how long the call took, near enough.
    init(after call: CallMade) {
        contactId = call.contactId ?? ""
        guard let left = call.left, let ended = call.ended else { return }
        at = left
        minutes = min(1_440, max(1, Int((ended.timeIntervalSince(left) / 60).rounded(.up))))
    }

    var problem: String? { kind == .note ? CreateCheck.problem([("the note", words)]) : nil }

    func body(dealId: String?) -> [String: JSONValue] {
        var body: [String: JSONValue] = ["kind": .string(kind.rawValue)]
        if let words = CreateCheck.optional(words) { body["body"] = .string(words) }
        if !contactId.isEmpty { body["contactId"] = .string(contactId) }
        if let dealId { body["caseId"] = .string(dealId) }
        if kind != .note {
            body["occurredAt"] = .string(at.formatted(.iso8601))
            if minutes > 0 { body["durationMinutes"] = .number(Double(minutes)) }
        }
        return body
    }
}

/// A server from before clients could be written on.
private struct LogContactUnsupported: LocalizedError {
    var errorDescription: String? { "Your GSAM can keep this after its next update. Nothing was saved." }
}

extension GSAMClient {
    func logContact(_ log: ContactLog, companyId: String, clientId: String, dealId: String?) async throws {
        do {
            try await change("POST", "/api/companies/\(companyId)/organisations/\(clientId)/timeline", log.body(dealId: dealId))
        } catch GSAMError.server(status: 404, let message) where message?.localizedCaseInsensitiveContains("route") != false {
            throw LogContactUnsupported()
        }
    }

    /// Only what was written in GSAM; what a CRM brought in stays.
    func removeContactLog(_ id: String, companyId: String, clientId: String) async throws {
        try await change("DELETE", "/api/companies/\(companyId)/organisations/\(clientId)/timeline/\(id)")
    }
}

// MARK: The form

struct LogContactSheet: View {
    let client: WSLink<WSOrganisation>
    let dealId: String?
    let people: [WSContact]
    let session: Session
    let onSaved: () -> Void
    @State private var log: ContactLog
    @State private var saving = false
    @State private var failure: String?
    private let start: ContactLog

    init(log: ContactLog, client: WSLink<WSOrganisation>, dealId: String?, people: [WSContact], session: Session, onSaved: @escaping () -> Void) {
        (self.client, self.dealId, self.people, self.session, self.onSaved, start) = (client, dealId, people, session, onSaved, log)
        _log = State(initialValue: log)
    }

    private var lengths: [Int] { Set([5, 10, 15, 20, 30, 45, 60, 90, 120, log.minutes, start.minutes]).subtracting([0]).sorted() }

    var body: some View {
        CreateSheet(title: "Write it down", problem: log.problem, failure: failure, saving: saving, unsaved: log != start, action: "Save") {
            if await attempt($saving, $failure, {
                try await session.client.logContact(log, companyId: client.company.id, clientId: client.item.id, dealId: dealId)
            }) != nil { onSaved() }
        } fields: {
            SettingsSection {
                Picker("Kind", selection: $log.kind) { ForEach(ContactLog.Kind.allCases) { Text($0.label).tag($0) } }
                    .pickerStyle(.segmented)
                    .sensoryFeedback(.selection, trigger: log.kind)
                SettingsField(title: log.kind == .note ? "Note" : "What was said", text: $log.words, prompt: "Type or dictate", lines: 4...12)
            } footer: {
                VStack(alignment: .leading, spacing: 4) {
                    MissingHint(problem: log.problem)
                    Text("It goes on \(client.item.name)\u{2019}s page, for everyone who can see your clients.")
                }
            }
            SettingsSection {
                if !people.isEmpty {
                    SettingsPicker(log.kind == .note ? "About" : "With", selection: $log.contactId) {
                        Text("Nobody named").tag("")
                        ForEach(people) { Text($0.name).tag($0.id) }
                    }
                }
                if log.kind != .note {
                    // Its own label breaks mid-word beside the date at the largest text.
                    GSAdaptiveStack {
                        Text("When").accessibilityHidden(true)
                        Spacer(minLength: 0)
                        DatePicker("When", selection: $log.at, in: ...Date.now).labelsHidden()
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    SettingsPicker("How long", selection: $log.minutes) {
                        Text("Not said").tag(0)
                        ForEach(lengths, id: \.self) { Text("\($0) min").tag($0) }
                    }
                }
            }
        }
    }
}

// MARK: On a page

/// The way in, at the end of the calls and notes.
struct LogContactRow: View {
    @Binding var log: ContactLog?

    var body: some View {
        Button { log = ContactLog() } label: {
            Label("Write down a call or note", systemImage: "square.and.pencil")
                .font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.primary)
                .frame(maxWidth: .infinity, minHeight: GS.Size.control, alignment: .leading)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

private struct LogsContact: ViewModifier {
    @Binding var log: ContactLog?
    /// Nil on a deal with no client: there is nowhere to write it.
    let client: WSLink<WSOrganisation>?
    let dealId: String?
    let people: [WSContact]
    let session: Session
    let onSaved: () -> Void
    @State private var call: CallMade?
    @Environment(\.scenePhase) private var phase

    func body(content: Content) -> some View {
        content
            .environment(\.openURL, OpenURLAction { url in
                if url.scheme == "tel", client != nil { call = CallMade(to: url, people: people) }
                return .systemAction
            })
            .onChange(of: phase) { _, new in withAnimation(.snappy) { call = call?.after(new) } }
            .safeAreaInset(edge: .bottom) { if let call, call.ended != nil { offer(call) } }
            .sheet(item: $log) { log in
                if let client {
                    LogContactSheet(log: log, client: client, dealId: dealId, people: people, session: session) {
                        self.log = nil
                        call = nil
                        onSaved()
                    }
                }
            }
    }

    private func offer(_ call: CallMade) -> some View {
        HStack(spacing: GS.Space.s) {
            Button { log = ContactLog(after: call) } label: {
                VStack(alignment: .leading, spacing: 2) {
                    Text(call.question).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                    Text("Write it down").font(GS.font(.footnote, .semibold)).foregroundStyle(GS.primary)
                }
                .multilineTextAlignment(.leading)
                .padding(.vertical, 10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
                .accessibilityElement(children: .combine)
            }
            .buttonStyle(.plain)
            Button("Not now", systemImage: "xmark") { withAnimation(.snappy) { self.call = nil } }
                .labelStyle(.iconOnly)
                .foregroundStyle(GS.mutedForeground)
                .buttonStyle(.gsTap(minWidth: GS.Size.control))
        }
        .padding(.leading, 20)
        .padding(.trailing, 8)
        .gsGlass(cornerRadius: 24)
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
        .gsTransition(.move(edge: .bottom).combined(with: .opacity))
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
    }
}

extension View {
    /// The form for a call or a note, and the question after a call made from this page.
    func logsContact(_ log: Binding<ContactLog?>, client: WSLink<WSOrganisation>?, dealId: String? = nil, people: [WSContact],
                     session: Session, onSaved: @escaping () -> Void) -> some View {
        modifier(LogsContact(log: log, client: client, dealId: dealId, people: people, session: session, onSaved: onSaved))
    }
}
