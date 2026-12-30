import Observation
import SwiftUI

// Work an agent does again and again: what, who and when. The server keeps
// each time a routine runs as a "trigger" with a cron line.
// Shapes follow packages/shared/src/types/routine.ts.

/// When it runs, in the words people use. Anything else stays as its cron line.
struct RoutineSchedule: Equatable, Sendable {
    enum Repeats: String, CaseIterable, Sendable {
        case hourly, daily, weekdays, weekly, monthly, custom
        var label: String {
            switch self {
            case .hourly: "Every hour"
            case .daily: "Every day"
            case .weekdays: "Weekdays"
            case .weekly: "Every week"
            case .monthly: "Every month"
            case .custom: "Custom (cron)"
            }
        }
    }

    var repeats = Repeats.daily
    var hour = 9
    var minute = 0
    /// 0 is Sunday, as in cron.
    var weekday = 1
    var day = 1
    var custom = ""

    init() {}

    init(cron: String) {
        let parts = cron.split(whereSeparator: \.isWhitespace).map(String.init)
        func number(_ text: String, _ range: ClosedRange<Int>) -> Int? { Int(text).flatMap { range.contains($0) ? $0 : nil } }
        custom = cron
        repeats = .custom
        guard parts.count == 5, parts[3] == "*", let minute = number(parts[0], 0...59) else { return }
        self.minute = minute
        guard let hour = number(parts[1], 0...23) else {
            if parts[1] == "*", parts[2] == "*", parts[4] == "*" { repeats = .hourly }
            return
        }
        self.hour = hour
        switch (parts[2], parts[4]) {
        case ("*", "*"): repeats = .daily
        case ("*", "1-5"): repeats = .weekdays
        case let ("*", day): if let day = number(day, 0...6) { weekday = day; repeats = .weekly }
        case let (date, "*"): if let date = number(date, 1...31) { day = date; repeats = .monthly }
        default: break
        }
    }

    var cron: String {
        switch repeats {
        case .hourly: "\(minute) * * * *"
        case .daily: "\(minute) \(hour) * * *"
        case .weekdays: "\(minute) \(hour) * * 1-5"
        case .weekly: "\(minute) \(hour) * * \(weekday)"
        case .monthly: "\(minute) \(hour) \(day) * *"
        case .custom: custom.trimmingCharacters(in: .whitespacesAndNewlines)
        }
    }

    /// Any day will do: only the clock time is used.
    var clock: Date {
        get { Calendar.current.date(bySettingHour: hour, minute: minute, second: 0, of: Date(timeIntervalSince1970: 1_750_000_000)) ?? .now }
        set {
            let time = Calendar.current.dateComponents([.hour, .minute], from: newValue)
            hour = time.hour ?? hour
            minute = time.minute ?? minute
        }
    }

    var words: String {
        let time = clock.formatted(date: .omitted, time: .shortened)
        return switch repeats {
        case .hourly: "Every hour at \(String(format: "%02d", minute)) minutes past"
        case .daily: "Every day at \(time)"
        case .weekdays: "Weekdays at \(time)"
        case .weekly: "Every \(Calendar.current.weekdaySymbols[weekday]) at \(time)"
        case .monthly: "Day \(day) of every month at \(time)"
        case .custom: custom.isEmpty ? "No time set" : "Custom time (\(custom))"
        }
    }
}

struct Routine: Decodable, Identifiable, Sendable {
    struct Variable: Decodable, Identifiable, Sendable {
        let name: String
        var label: String? = nil
        var type = "text"
        var defaultValue: JSONValue? = nil
        var required = true
        var options: [String] = []
        var id: String { name }

        private enum CodingKeys: String, CodingKey { case name, label, type, defaultValue, required, options }
        init(from decoder: Decoder) throws {
            let row = try decoder.container(keyedBy: CodingKeys.self)
            name = try row.decode(String.self, forKey: .name)
            label = try row.decodeIfPresent(String.self, forKey: .label)
            type = try row.decodeIfPresent(String.self, forKey: .type) ?? "text"
            defaultValue = try row.decodeIfPresent(JSONValue.self, forKey: .defaultValue)
            required = try row.decodeIfPresent(Bool.self, forKey: .required) ?? true
            options = try row.decodeIfPresent([String].self, forKey: .options) ?? []
        }

        /// The value already set, as text for its field.
        var preset: String {
            switch defaultValue {
            case let .bool(value)?: value ? "true" : "false"
            case let .number(value)?: value.formatted(.number.grouping(.never).locale(Locale(identifier: "en_US_POSIX")))
            case let .string(value)?: value
            default: ""
            }
        }
        var choices: [String] { type == "boolean" ? ["true", "false"] : options }
    }

    struct Trigger: Decodable, Identifiable, Sendable {
        let id: String
        let kind: String
        var enabled: Bool
        var cronExpression: String? = nil
        var timezone: String? = nil
        var nextRunAt: Date? = nil
    }

    struct Run: Decodable, Identifiable, Sendable {
        struct Task: Decodable, Sendable { var identifier: String? = nil; let title: String; let status: String }
        let id: String
        let status: String
        let triggeredAt: Date
        var failureReason: String? = nil
        var linkedIssue: Task? = nil

        var words: String {
            switch status {
            case "coalesced": "Already running, so it joined that work"
            case "skipped": "Skipped"
            case "failed": failureReason ?? "It failed"
            default: linkedIssue.map { TaskItem.statusLabel($0.status) } ?? "Started"
            }
        }
    }

    let id: String
    let title: String
    var description: String? = nil
    var assigneeAgentId: String? = nil
    var projectId: String? = nil
    var status: String
    var concurrencyPolicy: String
    var catchUpPolicy: String
    var latestRevisionId: String? = nil
    var variables: [Variable]
    var triggers: [Trigger]
    /// Only when one is read by itself.
    var recentRuns: [Run]? = nil

    var schedules: [Trigger] { triggers.filter { $0.kind == "schedule" } }

    /// "Everest · Every day at 09:00 · next 24 Dec at 09:00".
    func summary(agent: String?) -> String {
        let on = schedules.filter(\.enabled)
        let when = on.isEmpty ? (triggers.contains { $0.kind == "webhook" && $0.enabled } ? "When a webhook calls it" : "Only when you start it")
            : on.count > 1 ? "\(on.count) times set" : RoutineSchedule(cron: on[0].cronExpression ?? "").words
        let next = status == "active" ? on.compactMap(\.nextRunAt).min() : nil
        // An agent whose name did not load is left out: "No agent" is a routine with nobody on it.
        return [agent ?? (assigneeAgentId == nil ? "No agent" : nil), when, next.map { "next \($0.formatted(date: .abbreviated, time: .shortened))" }].compactMap { $0 }.joined(separator: " · ")
    }
}

struct RoutineDraft: Equatable {
    struct Time: Equatable, Identifiable {
        let id: UUID
        /// The server's id once it has one.
        var trigger: String?
        var schedule = RoutineSchedule()
        var timezone = TimeZone.current.identifier
        var on = true

        init() { id = UUID() }
        init(_ saved: Routine.Trigger) {
            id = UUID()
            trigger = saved.id
            schedule = RoutineSchedule(cron: saved.cronExpression ?? "")
            timezone = saved.timezone ?? "UTC"
            on = saved.enabled
        }
        var fields: [String: JSONValue] { ["cronExpression": .string(schedule.cron), "timezone": .string(timezone), "enabled": .bool(on)] }
    }

    var title = ""
    var details = ""
    var agent = ""
    var project = ""
    var on = true
    var overlap = "coalesce_if_active"
    var missed = "skip_missed"
    var times: [Time] = [Time()]

    init() {}
    init(_ saved: Routine) {
        title = saved.title
        details = saved.description ?? ""
        agent = saved.assigneeAgentId ?? ""
        project = saved.projectId ?? ""
        on = saved.status == "active"
        overlap = saved.concurrencyPolicy
        missed = saved.catchUpPolicy
        times = saved.schedules.map(Time.init)
    }

    var problem: String? {
        let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
        if name.isEmpty { return "Give it a name." }
        if name.count > 200 { return "The name is at most 200 characters." }
        if on, agent.isEmpty { return "Choose who does it, or turn it off." }
        if times.contains(where: { $0.schedule.cron.split(whereSeparator: \.isWhitespace).count != 5 }) { return "A cron line has five parts, such as 0 9 * * 1-5." }
        return nil
    }

    /// The routine itself; `status` only when the switch moved, so an archived one stays archived.
    func fields(from old: RoutineDraft?) -> [String: JSONValue] {
        func id(_ value: String) -> JSONValue { value.isEmpty ? .null : .string(value) }
        var fields: [String: JSONValue] = [
            "title": .string(title.trimmingCharacters(in: .whitespacesAndNewlines)), "description": details.isEmpty ? .null : .string(details),
            "assigneeAgentId": id(agent), "projectId": id(project), "concurrencyPolicy": .string(overlap), "catchUpPolicy": .string(missed),
        ]
        if old?.on != on { fields["status"] = .string(on ? "active" : "paused") }
        return fields
    }
}

extension GSAMClient {
    func routines(companyId: String) async throws -> [Routine] { try await send("GET", "/api/companies/\(companyId)/routines") }
    func routine(id: String) async throws -> Routine { try await send("GET", "/api/routines/\(id)") }
    func runRoutine(id: String, variables: [String: String]) async throws -> Routine.Run {
        try await change("POST", "/api/routines/\(id)/run", variables.isEmpty ? [:] : ["variables": .object(variables.mapValues(JSONValue.string))])
    }
}

/// Saves a routine and its times, one call each. What the server has already
/// taken is remembered, so "Save" after a failure never adds anything twice.
@MainActor
final class RoutineSaver {
    private struct Made: Decodable { let id: String; var latestRevisionId: String? = nil }
    private struct MadeTime: Decodable { struct Trigger: Decodable { let id: String }; let trigger: Trigger }

    private let client: GSAMClient
    private let companyId: String
    private(set) var id: String?
    private var revision: String?
    private var kept: RoutineDraft?
    /// The server's times by the row they show in.
    private var times: [UUID: (trigger: String, fields: [String: JSONValue])] = [:]

    init(client: GSAMClient, companyId: String, saved: Routine?, draft: RoutineDraft) {
        self.client = client
        self.companyId = companyId
        guard let saved else { return }
        id = saved.id
        revision = saved.latestRevisionId
        kept = draft
        for time in draft.times { if let trigger = time.trigger { times[time.id] = (trigger, time.fields) } }
    }

    func save(_ draft: RoutineDraft) async throws {
        var whole = draft
        whole.times = []
        var before = kept
        before?.times = []
        if let id {
            if whole != before {
                var fields = draft.fields(from: kept)
                // Someone else changed it since: the server says so instead of losing theirs.
                if let revision { fields["baseRevisionId"] = .string(revision) }
                let made: Made = try await client.change("PATCH", "/api/routines/\(id)", fields)
                revision = made.latestRevisionId
                kept = draft
            }
        } else {
            let made: Made = try await client.change("POST", "/api/companies/\(companyId)/routines", draft.fields(from: nil))
            (id, revision, kept) = (made.id, made.latestRevisionId, draft)
        }
        guard let id else { return }
        for time in draft.times {
            if let old = times[time.id] {
                guard old.fields != time.fields else { continue }
                revision = nil
                try await client.change("PATCH", "/api/routine-triggers/\(old.trigger)", time.fields)
                times[time.id] = (old.trigger, time.fields)
            } else {
                revision = nil
                let made: MadeTime = try await client.change("POST", "/api/routines/\(id)/triggers", time.fields.merging(["kind": .string("schedule")]) { $1 })
                times[time.id] = (made.trigger.id, time.fields)
            }
        }
        for (row, old) in times where !draft.times.contains(where: { $0.id == row }) {
            revision = nil
            try await client.change("DELETE", "/api/routine-triggers/\(old.trigger)")
            times[row] = nil
        }
    }
}

struct RoutinesView: View {
    let context: SettingsContext

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId {
                SettingsLoad {
                    async let routines = client.routines(companyId: company)
                    let agents = (try? await client.agents(companyId: company)) ?? []
                    return (try await routines, Dictionary(agents.map { ($0.id, $0.name) }, uniquingKeysWith: { $1 }))
                } content: { loaded, _ in
                    let (routines, names) = loaded
                    SettingsSection {
                        if context.canWrite {
                            SettingsLink(value: .routine(nil)) { SettingsLabel(title: "New routine", symbol: "plus") }
                        }
                    } footer: {
                        Text(routines.isEmpty ? "Nothing repeats yet. A routine gives an agent the same work at set times, such as a report every Monday."
                            : "Work your agents do again and again.")
                    }
                    list("On", routines.filter { $0.status == "active" }, names)
                    list("Off", routines.filter { $0.status == "paused" }, names)
                    list("Archived", routines.filter { $0.status == "archived" }, names)
                }
            }
        }
        .settingsPage("Routines")
    }

    @ViewBuilder
    private func list(_ title: String, _ routines: [Routine], _ names: [String: String]) -> some View {
        if !routines.isEmpty {
            SettingsSection(title) {
                ForEach(routines) { routine in
                    SettingsLink(value: .routine(routine.id)) {
                        SettingsFact(title: routine.title, detail: routine.summary(agent: routine.assigneeAgentId.flatMap { names[$0] }))
                    }
                }
            }
        }
    }
}

struct RoutineView: View {
    let context: SettingsContext
    let routineId: String?

    struct Loaded { let saved: Routine?; let agents: [Agent]; let projects: [WSProject] }

    var body: some View {
        SettingsScroll {
            if let client = context.client, let company = context.companyId {
                SettingsLoad {
                    async let agents = client.agents(companyId: company)
                    async let projects = try? client.wsProjects(companyId: company)
                    let saved: Routine? = if let routineId { try await client.routine(id: routineId) } else { nil }
                    return try await Loaded(saved: saved, agents: agents.filter { $0.status != "terminated" }, projects: (projects ?? []).filter { $0.archivedAt == nil })
                } content: { loaded, reload in
                    RoutineForm(client: client, companyId: company, loaded: loaded, canWrite: context.canWrite, reload: reload)
                }
            }
        }
        .settingsPage(routineId == nil ? "New routine" : "Routine")
    }
}

private struct RoutineForm: View {
    let client: GSAMClient
    let loaded: RoutineView.Loaded
    let canWrite: Bool
    let reload: () async -> Void
    @State private var editor: SettingsEditor<RoutineDraft>
    @State private var saver: RoutineSaver
    @State private var runner = SettingsRunner()
    @State private var values: [String: String]
    @State private var started: String?
    @Environment(\.dismiss) private var dismiss

    init(client: GSAMClient, companyId: String, loaded: RoutineView.Loaded, canWrite: Bool, reload: @escaping () async -> Void) {
        self.client = client
        self.loaded = loaded
        self.canWrite = canWrite
        self.reload = reload
        let draft = loaded.saved.map(RoutineDraft.init) ?? RoutineDraft()
        _editor = State(initialValue: SettingsEditor(draft))
        _saver = State(initialValue: RoutineSaver(client: client, companyId: companyId, saved: loaded.saved, draft: draft))
        _values = State(initialValue: Dictionary((loaded.saved?.variables ?? []).map { ($0.name, $0.preset) }, uniquingKeysWith: { $1 }))
    }

    var body: some View {
        Group {
            about
            ForEach($editor.draft.times) { time($0) }
            SettingsSection {
                Button("Add a time", systemImage: "plus") { editor.draft.times.append(RoutineDraft.Time()) }
            } footer: {
                Text(editor.draft.times.isEmpty ? "With no time, it runs only when you start it." : "It runs at each of these times.")
            }
            SettingsSection("If things overlap") {
                SettingsPicker("Still working at the next time", selection: $editor.draft.overlap) {
                    Text("Join the work already going").tag("coalesce_if_active")
                    Text("Skip that time").tag("skip_if_active")
                    Text("Start another").tag("always_enqueue")
                    Text("Use one standing task").tag("reuse_standing_task")
                }
                SettingsPicker("Missed while GSAM was off", selection: $editor.draft.missed) {
                    Text("Skip it").tag("skip_missed")
                    Text("Catch up").tag("enqueue_missed_with_cap")
                }
            }
        }
        .disabled(!canWrite)
        if canWrite {
            SettingsSection {
                SettingsSaveRow(editor: editor, title: loaded.saved == nil ? "Add routine" : "Save", valid: editor.draft.problem == nil) { draft in
                    try await saver.save(draft)
                    dismiss()
                }
            } footer: {
                if let problem = editor.draft.problem { Text(problem) }
            }
        }
        if let saved = loaded.saved {
            if canWrite, saved.status != "archived" { start(saved) }
            history(saved)
            if canWrite, saved.status != "archived" {
                SettingsSection {
                    SettingsActionButton(title: "Archive this routine", runner: runner, role: .destructive, question: "Archive \(saved.title)?",
                                         message: "It stops running. Nothing is deleted: turn it on again to bring it back.") {
                        try await client.change("PATCH", "/api/routines/\(saved.id)", ["status": .string("archived")])
                        dismiss()
                    }
                }
                .settingsErrors(runner)
            }
        }
    }

    private var about: some View {
        SettingsSection {
            SettingsField(title: "Name", text: $editor.draft.title, prompt: "Monday report")
            SettingsField(title: "What to do each time", text: $editor.draft.details, prompt: "Say it as you would to a person", lines: 3...12)
            SettingsPicker("Who does it", selection: $editor.draft.agent) {
                Text("Choose an agent").tag("")
                if !editor.draft.agent.isEmpty, !loaded.agents.contains(where: { $0.id == editor.draft.agent }) {
                    Text("An agent no longer here").tag(editor.draft.agent)
                }
                ForEach(loaded.agents) { Text($0.name).tag($0.id) }
            }
            SettingsPicker("Project", selection: $editor.draft.project) {
                Text("None").tag("")
                if !editor.draft.project.isEmpty, !loaded.projects.contains(where: { $0.id == editor.draft.project }) {
                    Text("A project no longer listed").tag(editor.draft.project)
                }
                ForEach(loaded.projects) { Text($0.name).tag($0.id) }
            }
            Toggle("On", isOn: $editor.draft.on)
        } footer: {
            if loaded.saved?.triggers.contains(where: { $0.kind == "webhook" }) == true { Text("Another app can also start this one with a webhook.") }
        }
    }

    private func time(_ time: Binding<RoutineDraft.Time>) -> some View {
        SettingsSection {
            SettingsPicker("Repeats", selection: Binding(get: { time.wrappedValue.schedule.repeats }, set: { new in
                // Custom starts from the time already chosen.
                if new == .custom { time.wrappedValue.schedule.custom = time.wrappedValue.schedule.cron }
                time.wrappedValue.schedule.repeats = new
            })) {
                ForEach(RoutineSchedule.Repeats.allCases, id: \.self) { Text($0.label).tag($0) }
            }
            switch time.wrappedValue.schedule.repeats {
            case .hourly:
                SettingsPicker("Minutes past", selection: time.schedule.minute) { ForEach(0..<60, id: \.self) { Text("\($0)").tag($0) } }
            case .custom:
                SettingsField(title: "Cron line", text: time.schedule.custom, prompt: "0 9 * * 1-5")
                    .autocorrectionDisabled().textInputAutocapitalization(.never)
            case .weekly:
                SettingsPicker("Day", selection: time.schedule.weekday) {
                    ForEach([1, 2, 3, 4, 5, 6, 0], id: \.self) { Text(Calendar.current.weekdaySymbols[$0]).tag($0) }
                }
                clock(time)
            case .monthly:
                SettingsPicker("Day of the month", selection: time.schedule.day) { ForEach(1...31, id: \.self) { Text("\($0)").tag($0) } }
                clock(time)
            case .daily, .weekdays: clock(time)
            }
            Toggle("Use this time", isOn: time.on)
            if time.wrappedValue.timezone != TimeZone.current.identifier {
                Button("Use my time zone") { time.wrappedValue.timezone = TimeZone.current.identifier }
            }
            Button("Remove this time", role: .destructive) { editor.draft.times.removeAll { $0.id == time.wrappedValue.id } }
        } header: {
            Text(time.wrappedValue.schedule.words)
        } footer: {
            Text("Times are in \(time.wrappedValue.timezone.replacingOccurrences(of: "_", with: " "))."
                + (time.wrappedValue.schedule.repeats == .monthly && time.wrappedValue.schedule.day > 28 ? " Months without day \(time.wrappedValue.schedule.day) are skipped." : ""))
        }
    }

    private func clock(_ time: Binding<RoutineDraft.Time>) -> some View {
        DatePicker("Time", selection: time.schedule.clock, displayedComponents: .hourAndMinute)
    }

    private func start(_ saved: Routine) -> some View {
        let missing = saved.variables.first { $0.required && (values[$0.name] ?? "").isEmpty }
        return SettingsSection {
            ForEach(saved.variables) { variable in
                let text = Binding(get: { values[variable.name] ?? "" }, set: { values[variable.name] = $0 })
                if variable.choices.isEmpty {
                    SettingsField(title: variable.label ?? variable.name, text: text, prompt: variable.type == "date" ? "2026-01-31" : "")
                } else {
                    SettingsPicker(variable.label ?? variable.name, selection: text) {
                        Text("Choose").tag("")
                        ForEach(variable.choices, id: \.self) { Text(variable.type == "boolean" ? ($0 == "true" ? "Yes" : "No") : $0).tag($0) }
                    }
                }
            }
            SettingsActionButton(title: "Run it now", runner: runner) {
                started = nil
                let run = try await client.runRoutine(id: saved.id, variables: values.filter { !$0.value.isEmpty })
                started = run.status == "failed" || run.status == "skipped" || run.status == "coalesced" ? run.words : "Started"
                await reload()
            }
            .disabled(saved.assigneeAgentId == nil || missing != nil)
            if let started { Label(started, systemImage: "checkmark.circle.fill").foregroundStyle(GS.mutedForeground) }
        } footer: {
            Text(saved.assigneeAgentId == nil ? "Choose who does it first, then save." : missing.map { "Fill in \($0.label ?? $0.name) first." } ?? (editor.dirty ? "This runs it as last saved." : "Starts once, as well as its set times."))
        }
    }

    @ViewBuilder
    private func history(_ saved: Routine) -> some View {
        if let runs = saved.recentRuns, !runs.isEmpty {
            SettingsSection("Last runs") {
                ForEach(runs.prefix(5)) { run in
                    SettingsFact(title: run.triggeredAt.formatted(date: .abbreviated, time: .shortened),
                                 detail: [run.linkedIssue?.identifier, run.words].compactMap { $0 }.joined(separator: " · "))
                }
            }
        }
    }
}
