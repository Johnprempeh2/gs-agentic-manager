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
    var subject: String?

    init(kind: Kind = .note) { self.kind = kind }

    /// How long the app was away is how long the call took, near enough.
    init(after call: CallMade) {
        contactId = call.contactId ?? ""
        guard let left = call.left, let ended = call.ended else { return }
        at = left
        minutes = min(1_440, max(1, Int((ended.timeIntervalSince(left) / 60).rounded(.up))))
    }

    init(after meeting: Meeting, saying words: String, with met: [WSContact]) {
        (kind, subject, at, self.words) = (.meeting, meeting.title, meeting.start, words)
        minutes = min(1_440, max(0, Int((meeting.end.timeIntervalSince(meeting.start) / 60).rounded())))
        if met.count == 1 { contactId = met[0].id }
    }

    var problem: String? { kind == .note ? CreateCheck.problem([("the note", words)]) : nil }

    func body(dealId: String?) -> [String: JSONValue] {
        var body: [String: JSONValue] = ["kind": .string(kind.rawValue)]
        if let subject = subject.flatMap(CreateCheck.optional) { body["subject"] = .string(String(subject.prefix(300))) }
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
    var errorDescription: String? { "Your GSAM can keep calls, meetings and notes after its next update." }
}

extension GSAMClient {
    @discardableResult
    func logContact(_ log: ContactLog, companyId: String, clientId: String, dealId: String?) async throws -> WSContactEntry {
        do {
            return try await change("POST", "/api/companies/\(companyId)/organisations/\(clientId)/timeline", log.body(dealId: dealId))
        } catch GSAMError.server(status: 404, let message) where message?.localizedCaseInsensitiveContains("route") != false {
            throw LogContactUnsupported()
        }
    }

    /// Only what was written in GSAM; what a CRM brought in stays.
    func removeContactLog(_ id: String, companyId: String, clientId: String) async throws {
        try await change("DELETE", "/api/companies/\(companyId)/organisations/\(clientId)/timeline/\(id)")
    }

    /// The deal's page then has it under Work.
    func linkTask(_ id: String, toDeal dealId: String) async throws {
        try await change("POST", "/api/cases/\(dealId)/issue-links", ["issueId": .string(id), "role": .string("work")])
    }
}

/// Whose calls and notes a page shows, and so what can be done with one.
struct WSContactPlace {
    let client: WSLink<WSOrganisation>
    var dealId: String?
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    let reload: @MainActor () async -> Void

    @MainActor
    func remove(_ entry: WSContactEntry) async throws {
        try await session.client.removeContactLog(entry.id, companyId: client.company.id, clientId: client.item.id)
        await reload()
    }
}

// MARK: The form

struct LogContactSheet: View {
    let place: WSContactPlace
    let people: [WSContact]
    let onSaved: (WSContactEntry) -> Void
    @State private var log: ContactLog
    @State private var saving = false
    @State private var failure: String?
    /// State, as a page that draws this again hands over another blank one.
    @State private var start: ContactLog

    init(log: ContactLog, place: WSContactPlace, people: [WSContact], onSaved: @escaping (WSContactEntry) -> Void) {
        (self.place, self.people, self.onSaved) = (place, people, onSaved)
        (_log, _start) = (State(initialValue: log), State(initialValue: log))
    }

    private var lengths: [Int] { Set([5, 10, 15, 20, 30, 45, 60, 90, 120, log.minutes, start.minutes]).subtracting([0]).sorted() }

    var body: some View {
        CreateSheet(title: "Write it down", problem: log.problem, failure: failure, saving: saving, unsaved: log != start, action: "Save") {
            let client = place.client
            if let saved = await attempt($saving, $failure, {
                try await place.session.client.logContact(log, companyId: client.company.id, clientId: client.item.id, dealId: place.dealId)
            }) { onSaved(saved) }
        } fields: {
            SettingsSection {
                Picker("Kind", selection: $log.kind) { ForEach(ContactLog.Kind.allCases) { Text($0.label).tag($0) } }
                    .pickerStyle(.segmented)
                    .sensoryFeedback(.selection, trigger: log.kind)
                SettingsField(title: log.kind == .note ? "Note" : "What was said", text: $log.words, prompt: "Type or dictate", lines: 4...12)
            } footer: {
                VStack(alignment: .leading, spacing: 4) {
                    MissingHint(problem: log.problem)
                    Text("It goes on \(place.client.item.name)\u{2019}s page, for everyone who can see your clients.")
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

/// The same form for a client chosen from a list, which names only their main contacts.
struct LogContactForClient: View {
    let place: WSContactPlace
    let onSaved: () -> Void
    @State private var people: [WSContact]?

    var body: some View {
        LogContactSheet(log: ContactLog(), place: place, people: people ?? place.client.item.keyContacts ?? []) { _ in
            onSaved()
            Task { await place.reload() }
        }
        .task { people = try? await place.session.client.wsOrganisation(companyId: place.client.company.id, id: place.client.item.id).contacts }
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
    let place: WSContactPlace?
    let people: [WSContact]
    @Binding var taskFrom: WSContactEntry?
    @State private var call: CallMade?
    /// Just written down: often there is something to do about it.
    @State private var saved: WSContactEntry?
    @Environment(\.scenePhase) private var phase

    func body(content: Content) -> some View {
        content
            .environment(\.openURL, OpenURLAction { url in
                if url.scheme == "tel", place != nil { call = CallMade(to: url, people: people) }
                return .systemAction
            })
            .onChange(of: phase) { _, new in withAnimation(.snappy) { call = call?.after(new) } }
            .safeAreaInset(edge: .bottom) {
                if let call, call.ended != nil {
                    offer(call.question, "Write it down") { log = ContactLog(after: call) }
                } else if let saved {
                    offer("Saved. Anything to do next?", "Make a task") {
                        taskFrom = saved
                        self.saved = nil
                    }
                    // Its row has the same in its menu, so this need not stay.
                    .task(id: saved.id) {
                        try? await Task.sleep(for: .seconds(12))
                        if !Task.isCancelled { withAnimation(.snappy) { self.saved = nil } }
                    }
                }
            }
            .sheet(item: $log) { log in
                if let place {
                    LogContactSheet(log: log, place: place, people: people) { entry in
                        self.log = nil
                        withAnimation(.snappy) { (call, saved) = (nil, entry) }
                        Task { await place.reload() }
                    }
                }
            }
    }

    private func offer(_ question: String, _ answer: String, action: @escaping () -> Void) -> some View {
        HStack(spacing: GS.Space.s) {
            Button(action: action) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(question).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                    Text(answer).font(GS.font(.footnote, .semibold)).foregroundStyle(GS.primary)
                }
                .multilineTextAlignment(.leading)
                .padding(.vertical, 10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
                .accessibilityElement(children: .combine)
            }
            .buttonStyle(.plain)
            Button("Not now", systemImage: "xmark") { withAnimation(.snappy) { (call, saved) = (nil, nil) } }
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

/// New task, from what was said: the lead is chosen, the words are in, and the deal gets it.
private struct MakeTaskSheet: View {
    let entry: WSContactEntry
    let place: WSContactPlace
    let onMade: (TaskRow) -> Void
    @State private var tasks: TasksModel
    /// Made, but the deal does not have it.
    @State private var unlinked: TaskRow?
    @Environment(AskAboutPresenter.self) private var askAbout: AskAboutPresenter?

    init(entry: WSContactEntry, place: WSContactPlace, onMade: @escaping (TaskRow) -> Void) {
        (self.entry, self.place, self.onMade) = (entry, place, onMade)
        _tasks = State(initialValue: TasksModel(session: place.session, onSessionEnded: place.onSessionEnded))
    }

    var body: some View {
        let company = place.client.company
        let lead = askAbout?.lead(companyId: company.id).flatMap { $0.1.id == company.id ? $0.0 : nil }
        NewTaskSheet(model: tasks, session: place.session, from: TaskStart(company: company, agent: lead, details: entry.brief(client: place.client.item.name))) { row in
            if let deal = entry.caseId ?? place.dealId {
                do { try await place.session.client.linkTask(row.task.id, toDeal: deal) } catch { return unlinked = row }
            }
            onMade(row)
        }
        .alert("The task is made", isPresented: .constant(unlinked != nil), presenting: unlinked) { row in
            Button("Open it") { onMade(row) }
        } message: { _ in
            Text("It could not be added to the deal, so the deal\u{2019}s page does not list it.")
        }
    }
}

extension View {
    /// A new task from a call or a note, opened once it is made.
    func makesTask(from entry: Binding<WSContactEntry?>, place: WSContactPlace?, openLink: Binding<AppLink?>) -> some View {
        sheet(item: entry) { from in
            if let place {
                MakeTaskSheet(entry: from, place: place) { row in
                    entry.wrappedValue = nil
                    openLink.wrappedValue = .task(prefix: row.company.issuePrefix, id: row.task.identifier ?? row.id)
                    Task { await place.reload() }
                }
            }
        }
    }

    /// The form for a call or a note, and the question after a call made from this page.
    func logsContact(_ log: Binding<ContactLog?>, place: WSContactPlace?, people: [WSContact], taskFrom: Binding<WSContactEntry?>) -> some View {
        modifier(LogsContact(log: log, place: place, people: people, taskFrom: taskFrom))
    }
}
