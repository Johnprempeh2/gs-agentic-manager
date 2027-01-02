import SwiftUI

// Settings for the whole GSAM server (`/api/instance/settings/general`). Only
// its operators may change them; the server refuses everyone else.

enum ServerSection: String, Hashable, CaseIterable {
    case security, runs, ai, voice, backups, teams

    var title: String {
        switch self {
        case .security: "Server security"
        case .runs: "Agents at once"
        case .ai: "AI access route"
        case .voice: "Voice calls"
        case .backups: "Backups and data"
        case .teams: "Board email and teams"
        }
    }
}

typealias JSONFields = [String: JSONValue]

extension JSONValue {
    var object: JSONFields? { if case let .object(fields) = self { fields } else { nil } }
    var int: Int? { if case let .number(value) = self { Int(exactly: value) } else { nil } }
    var items: [JSONValue] { if case let .array(items) = self { items } else { [] } }
}

struct RunStatus: Decodable, Equatable, Sendable {
    var maxConcurrentRuns = 6
    var defaultMaxConcurrentRuns = 6
    var running = 0
    var queued = 0
}

/// The machine's memory and what its own use suggests (`RunAdmissionSettingsSection.tsx`).
struct RunAdvice: Equatable, Sendable {
    let maxRuns: Int
    let memoryMb: Int
    let reason: String

    /// (total memory - what to keep free) / about 500 MB a run.
    static func fromMemory(totalBytes: Double, keepFreeMb: Int) -> RunAdvice {
        let runs = Int((totalBytes / 1_048_576 - Double(keepFreeMb)) / 500)
        return RunAdvice(maxRuns: min(1000, max(1, runs)), memoryMb: keepFreeMb,
                         reason: "This computer has \((totalBytes / 1_073_741_824).formatted(.number.precision(.fractionLength(0...1)))) GB of memory, and a run uses about 500 MB.")
    }
}

struct RunLimits: Equatable {
    var runs: String
    var memoryMb: String
    var diskGb: String

    static func whole(_ text: String, _ range: ClosedRange<Int>) -> Int? {
        let text = text.trimmingCharacters(in: .whitespaces)
        guard !text.isEmpty, text.allSatisfy({ $0.isASCII && $0.isNumber }), let value = Int(text), range.contains(value) else { return nil }
        return value
    }

    var values: (runs: Int, memoryMb: Int, diskGb: Int)? {
        guard let runs = Self.whole(runs, 1...1000), let memory = Self.whole(memoryMb, 0...1_048_576), let disk = Self.whole(diskGb, 0...100_000) else { return nil }
        return (runs, memory, disk)
    }

    /// Fewer at once, or more kept free: work waits that would have started.
    func warning(after saved: RunLimits) -> SettingsWarning? {
        guard let new = values, let old = saved.values, new.runs < old.runs || new.memoryMb > old.memoryMb || new.diskGb > old.diskGb else { return nil }
        return SettingsWarning(title: "Let less run at once?",
                               message: "New work waits when \(new.runs) \(new.runs == 1 ? "agent is" : "agents are") already running, or when less than \(new.memoryMb) MB of memory or \(new.diskGb) GB of disk is free. If the limits are too low, no agent can start. Work already running carries on.",
                               confirm: "Save the limits")
    }
}

struct SignInActivity: Decodable, Equatable, Sendable {
    struct Counts: Decodable, Equatable, Sendable { var signedIn = 0; var wrongPassword = 0; var codeNeeded = 0 }
    struct Event: Decodable, Equatable, Identifiable, Sendable {
        let id: String
        let outcome: String
        var ipAddress: String? = nil
        var userAgent: String? = nil
        var at: Date? = nil
        let user: PersonSummary
    }
    let counts: Counts
    let events: [Event]
}

extension GSAMClient {
    func setGeneral(_ fields: JSONFields) async throws { try await change("PATCH", "/api/instance/settings/general", fields) }

    /// One group inside the general settings. The server replaces a group
    /// whole, so it is read again first and only this change is applied.
    func editGeneral(_ group: String, _ edit: (inout JSONFields) -> Void) async throws {
        var fields = try await serverSettings("general")[group]?.object ?? [:]
        edit(&fields)
        try await setGeneral([group: .object(fields)])
    }

    func setRunLimits(_ limits: RunLimits, runsChanged: Bool) async throws {
        guard let new = limits.values else { return }
        try await editGeneral("runAdmission") { fields in
            // Never saved and not changed: it keeps following the server's own starting value.
            if runsChanged || fields["maxConcurrentRuns"] != nil { fields["maxConcurrentRuns"] = .number(Double(new.runs)) }
            fields["minAvailableMemoryMb"] = .number(Double(new.memoryMb))
            fields["minFreeDiskGb"] = .number(Double(new.diskGb))
        }
    }

    func serverHealth() async throws -> ServerHealth { try await send("GET", "/api/health") }
    func runStatus() async throws -> RunStatus { try await send("GET", "/api/instance/run-admission/status") }
    func signInActivity() async throws -> SignInActivity { try await send("GET", "/api/instance/sign-in-activity") }

    /// What the server's own use suggests, else what its memory allows; nil when it says neither.
    func runAdvice(keepFreeMb: Int) async -> RunAdvice? {
        let use: JSONValue? = try? await send("GET", "/api/instance/run-admission/recommendation")
        let usage = use?["usage"], holds = usage?["holds"]
        let busy = (usage?["runsStarted"]?.int ?? 0) + (holds?["globalCap"]?["runs"]?.int ?? 0) + (holds?["lowMemory"]?["runs"]?.int ?? 0)
        if busy > 0, let runs = use?["suggested"]?["maxConcurrentRuns"]?.int, let memory = use?["suggested"]?["minAvailableMemoryMb"]?.int {
            return RunAdvice(maxRuns: runs, memoryMb: memory, reason: "From the last \(use?["windowDays"]?.int ?? 14) days of use.")
        }
        let machine: JSONValue? = try? await send("GET", "/api/instance/system-memory")
        guard let total = machine?["totalBytes"]?.wsNumber, total > 0 else { return nil }
        return .fromMemory(totalBytes: total, keepFreeMb: keepFreeMb)
    }

    /// Whether calls work here now, and why not.
    func voiceStatus(companyId: String) async throws -> (ready: Bool, detail: String?) {
        let status: JSONValue = try await send("GET", "/api/companies/\(companyId)/voice-calls/status")
        return (status["enabled"]?.bool ?? false, status["detail"]?.string)
    }
}

// MARK: - The page

struct ServerSettingsView: View {
    let context: SettingsContext
    let section: ServerSection
    @State private var runner = SettingsRunner()

    struct Loaded { let general: JSONFields; let health: ServerHealth }

    var body: some View {
        SettingsScroll {
            if let client = context.client, context.access.instanceAdmin {
                SettingsLoad(denied: "Only the server's operators can see this.") {
                    async let general = client.serverSettings("general")
                    async let health = client.serverHealth()
                    return try await Loaded(general: general, health: health)
                } content: { loaded, reload in
                    let page = ServerPage(client: client, context: context, general: loaded.general, health: loaded.health, runner: runner, reload: reload)
                    switch section {
                    case .security: ServerSecuritySections(page: page)
                    case .runs: RunLimitsSections(page: page, saved: page.general["runAdmission"]?.object ?? [:])
                    case .ai: AIRouteSection(page: page)
                    case .voice: VoiceSections(page: page)
                    case .backups: BackupSections(page: page)
                    case .teams: TeamSections(page: page)
                    }
                }
            } else {
                SettingsSection { Text("Only the server's operators can change these.").foregroundStyle(GS.mutedForeground) }
            }
        }
        .settingsErrors(runner)
        .settingsPage(section.title)
    }
}

/// What each group of server settings is drawn from.
struct ServerPage {
    let client: GSAMClient
    let context: SettingsContext
    let general: JSONFields
    let health: ServerHealth
    let runner: SettingsRunner
    let reload: () async -> Void

    /// Hidden by whoever hosts this server.
    func shows(_ key: String) -> Bool { !(health.hiddenSettings ?? []).contains("instance.general.\(key)") }

    func set(_ key: String, _ value: JSONValue) async throws {
        try await client.setGeneral([key: value])
        await reload()
    }

    func edit(_ group: String, _ change: @escaping (inout JSONFields) -> Void) async throws {
        try await client.editGeneral(group, change)
        await reload()
    }
}

// MARK: - Security

private struct ServerSecuritySections: View {
    let page: ServerPage
    @State private var mine: TwoStepStatus?

    static func warning(_ on: Bool, mine: TwoStepStatus?) -> SettingsWarning {
        on ? SettingsWarning(title: "Require two-step sign-in for everyone?",
                             message: "Anyone without it is locked out of GSAM, here and on the website, until they set it up with an authenticator app. Nobody can turn theirs off while this is on."
                                 + (mine?.enabled == false ? " You have not set up your own yet, so turn that on first." : ""),
                             confirm: "Require it")
            : SettingsWarning(title: "Stop requiring two-step sign-in?", message: "People can sign in with only a password again, and can turn their own two-step sign-in off.", confirm: "Stop requiring it")
    }

    var body: some View {
        if page.shows("requireTwoStepSignIn"), page.health.deploymentMode == "authenticated" {
            SettingsSection {
                SettingsSwitch(title: "Two-step sign-in for everyone", isOn: page.general["requireTwoStepSignIn"]?.bool ?? false, runner: page.runner,
                               warn: { Self.warning($0, mine: mine) }) { on in
                    try await page.set("requireTwoStepSignIn", .bool(on))
                }
                if mine?.enabled == false {
                    SettingsLink(value: .password(.turnOnTwoStep)) {
                        SettingsLabel(title: "Turn on your own first", symbol: "qrcode", subtitle: "Or you would lock yourself out")
                    }
                }
            } footer: {
                Text("Everyone who signs in with a password also needs a code from an authenticator app. If someone loses their phone, reset it for them under Members.")
            }
            .task { mine = try? await page.client.twoStepStatus() }
        }
        if page.shows("censorUsernameInLogs") {
            SettingsSection {
                SettingsSwitch(title: "Hide the computer's username in logs", isOn: page.general["censorUsernameInLogs"]?.bool ?? false, runner: page.runner) { on in
                    try await page.set("censorUsernameInLogs", .bool(on))
                }
            } footer: {
                Text("Hides it in the file paths agents print while they work. A username on its own still shows in the live view.")
            }
        }
        if page.shows("deploymentStatus"), let mode = page.health.deploymentMode {
            SettingsSection("Who can open GSAM") {
                Text(mode == "local_trusted" ? "Anyone using the server's computer can open GSAM without signing in."
                    : page.health.deploymentExposure == "public" ? "Everyone must sign in. GSAM can be reached from the internet."
                    : "Everyone must sign in. GSAM can only be reached from your own network, such as the office or a private VPN.")
                    .foregroundStyle(GS.mutedForeground)
            }
        }
        SettingsLoad(denied: "Only the server's operators can see this.") { try await page.client.signInActivity() } content: { activity, _ in
            SettingsSection {
                if activity.events.isEmpty { Text("No failed sign-ins recorded.").foregroundStyle(GS.mutedForeground) }
                ForEach(activity.events) { event in
                    SettingsFact(title: event.user.name ?? event.user.email ?? "Unknown person",
                                 detail: [event.outcome == "wrong_password" ? "Wrong password" : "Right password, no two-step code",
                                          WebSession(id: event.id, userAgent: event.userAgent).deviceName, event.ipAddress].compactMap { $0 }.joined(separator: " · "),
                                 value: event.at?.formatted(.relative(presentation: .named)))
                }
            } header: {
                Text("Sign-ins that did not finish")
            } footer: {
                Text("Last 24 hours: \(activity.counts.signedIn) sign-ins, \(activity.counts.wrongPassword) wrong passwords, \(activity.counts.codeNeeded) stopped at the two-step code.")
            }
        }
    }
}

// MARK: - Run limits

private struct RunLimitsSections: View {
    let page: ServerPage
    @State private var editor: SettingsEditor<RunLimits>
    @State private var status: RunStatus?
    @State private var advice: RunAdvice?
    private let runsSaved: Bool

    init(page: ServerPage, saved: JSONFields) {
        self.page = page
        runsSaved = saved["maxConcurrentRuns"]?.int != nil
        // The website's defaults (DEFAULT_RUN_ADMISSION_*).
        _editor = State(initialValue: SettingsEditor(RunLimits(
            runs: String(saved["maxConcurrentRuns"]?.int ?? 6), memoryMb: String(saved["minAvailableMemoryMb"]?.int ?? 2048), diskGb: String(saved["minFreeDiskGb"]?.int ?? 20)
        )))
    }

    var body: some View {
        SettingsSection {
            if let status { SettingsFact(title: "Running now", detail: status.queued == 0 ? "Nothing is waiting" : "\(status.queued) waiting", value: "\(status.running) of \(status.maxConcurrentRuns)") }
            SettingsField(title: "Most agents running at once", text: $editor.draft.runs).keyboardType(.numberPad)
            SettingsField(title: "Memory to keep free (MB)", text: $editor.draft.memoryMb).keyboardType(.numberPad)
            SettingsField(title: "Disk space to keep free (GB)", text: $editor.draft.diskGb).keyboardType(.numberPad)
            SettingsSaveRow(editor: editor, valid: editor.draft.values != nil, warn: { $0.warning(after: editor.saved) }) { draft in
                try await page.client.setRunLimits(draft, runsChanged: draft.runs != editor.saved.runs)
                status = try? await page.client.runStatus()
            }
        } footer: {
            Text(editor.draft.values == nil ? "Enter whole numbers: 1 to 1000 agents, up to 1048576 MB and 100000 GB."
                 : "Extra work waits its turn; nothing is cancelled. 0 turns the memory or disk check off.")
        }
        .task { await follow() }
        if let advice, String(advice.maxRuns) != editor.draft.runs || String(advice.memoryMb) != editor.draft.memoryMb {
            SettingsSection {
                SettingsFact(title: "\(advice.maxRuns) at once, \(advice.memoryMb) MB free", detail: advice.reason)
                Button("Fill these in") {
                    editor.draft.runs = String(advice.maxRuns)
                    editor.draft.memoryMb = String(advice.memoryMb)
                }
            } header: {
                Text("Suggested")
            } footer: {
                Text("Nothing changes until you save.")
            }
        }
    }

    /// The counts follow the queue while the page is open.
    private func follow() async {
        advice = await page.client.runAdvice(keepFreeMb: RunLimits.whole(editor.saved.memoryMb, 0...1_048_576) ?? 2048)
        while !Task.isCancelled {
            if let now = try? await page.client.runStatus() {
                // A server set up with its own starting limit says so here.
                if !runsSaved, !editor.dirty, status == nil, editor.phase == .idle, String(now.defaultMaxConcurrentRuns) != editor.saved.runs {
                    var limits = editor.saved
                    limits.runs = String(now.defaultMaxConcurrentRuns)
                    editor.reset(to: limits)
                }
                status = now
            }
            try? await Task.sleep(for: .seconds(5))
        }
    }
}

// MARK: - AI route

enum AIRoute {
    static let choices: [(value: String, label: String, note: String)] = [
        ("", "Each agent's own", "Each agent keeps its own AI account."),
        ("claude_subscription", "Claude subscription", "Claude and Codex agents all run on Claude with the Claude subscription connected here."),
        ("claude_api_key", "Claude API key", "Claude and Codex agents all run on Claude with the Anthropic key connected here, billed for what they use."),
        ("codex_subscription", "ChatGPT/Codex subscription", "Claude and Codex agents all run on Codex with the ChatGPT subscription connected here."),
        ("codex_api_key", "OpenAI API key", "Claude and Codex agents all run on Codex with the OpenAI key connected here, billed for what they use."),
    ]
    static func label(_ value: String) -> String { choices.first { $0.value == value }?.label ?? value }

    static func warning(_ value: String) -> SettingsWarning {
        SettingsWarning(title: value.isEmpty ? "Let each agent use its own account?" : "Move every agent to \(label(value))?",
                        message: value.isEmpty ? "From their next piece of work, agents go back to the account set on each one. Any agent without a working account stops."
                            : "This moves every Claude and Codex agent on the server from its next piece of work. If that account is not connected, they all stop until it is.",
                        confirm: "Change the route")
    }
}

private struct AIRouteSection: View {
    let page: ServerPage

    var body: some View {
        let current = page.general["aiAccessRoute"]?.string ?? ""
        SettingsSection {
            SettingsChoice(title: "Every agent uses", value: current, options: AIRoute.choices.map { ($0.value, $0.label) }, runner: page.runner, warn: { AIRoute.warning($0) }) { value in
                try await page.set("aiAccessRoute", value.isEmpty ? .null : .string(value))
            }
        } footer: {
            Text((AIRoute.choices.first { $0.value == current }?.note ?? "") + " Agents only ever use an account connected in Connectors, never the computer's own sign-in.")
        }
    }
}

// MARK: - Voice calls

enum VoiceSettings {
    static let speech: [(value: String, label: String)] = [("local", "On this server"), ("openai", "OpenAI"), ("off", "Off")]
    static let speechNotes = [
        "local": "Free. Needs the voice service installed on the server.",
        "openai": "Nothing to install. Billed for what you use, about 1 to 3 pence a minute of talking. Needs the OpenAI voice key on the server.",
        "off": "No Call button anywhere.",
    ]
    static let voices: [String: [(value: String, label: String)]] = [
        "local": [("bf_emma", "Emma (British)"), ("bf_isabella", "Isabella (British)"), ("bm_george", "George (British)"), ("bm_lewis", "Lewis (British)")],
        "openai": [("marin", "Marin"), ("cedar", "Cedar"), ("sage", "Sage"), ("ash", "Ash")],
    ]

    /// One word or name a line (commas also split), once each, within the server's limits.
    static func words(_ text: String) -> [String] {
        var seen = Set<String>()
        return Array(text.split(whereSeparator: { $0.isNewline || $0 == "," }).compactMap { raw in
            // Counted as the server counts, in UTF-16.
            var word = raw.split(whereSeparator: \.isWhitespace).joined(separator: " ")
            while word.utf16.count > 80 { word.removeLast() }
            word = word.trimmingCharacters(in: .whitespaces)
            return !word.isEmpty && seen.insert(word.lowercased()).inserted ? word : nil
        }.prefix(500))
    }
}

private struct VoiceSections: View {
    let page: ServerPage
    @State private var words: SettingsEditor<String>
    @State private var status: (ready: Bool, detail: String?)?

    init(page: ServerPage) {
        self.page = page
        let saved = page.general["voiceCalls"]?["vocabulary"]?.items.compactMap(\.string) ?? []
        _words = State(initialValue: SettingsEditor(saved.joined(separator: "\n")))
    }

    private func choice(_ title: String, _ value: String, _ options: [(value: String, label: String)], set: @escaping (inout JSONFields, String) -> Void) -> some View {
        SettingsChoice(title: title, value: value, options: options, runner: page.runner) { new in
            try await page.edit("voiceCalls") { set(&$0, new) }
            await readStatus()
        }
    }

    var body: some View {
        let voice = page.general["voiceCalls"]?.object ?? [:]
        let speech = voice["speech"]?.string ?? "local"
        SettingsSection {
            // A voice belongs to one kind of speech.
            choice("Speech", speech, VoiceSettings.speech) { $0["speech"] = .string($1); $0["voice"] = nil }
            if speech != "off" {
                let voices = VoiceSettings.voices[speech] ?? []
                choice("Voice", voice["voice"]?.string ?? voices.first?.value ?? "", voices) { $0["voice"] = .string($1) }
                choice("Thinking", voice["brainModel"]?.string ?? "haiku", [("haiku", "Quickest replies"), ("sonnet", "Deeper answers")]) { $0["brainModel"] = .string($1) }
                choice("Longest call", String(voice["maxMinutes"]?.int ?? 30), [15, 30, 60].map { (String($0), "\($0) minutes") }) { $0["maxMinutes"] = Double($1).map(JSONValue.number) }
                SettingsSwitch(title: "Send a follow-up after a call", detail: "What the agent does next and what it needs from you. Off: only the transcript is saved.",
                               isOn: voice["followUp"]?.bool != false, runner: page.runner) { on in
                    try await page.edit("voiceCalls") { $0["followUp"] = on ? nil : .bool(false) }
                }
            }
        } footer: {
            VStack(alignment: .leading, spacing: GS.Space.xs) {
                Text(VoiceSettings.speechNotes[speech] ?? "")
                if let status { Text(status.ready ? "Ready: the Call button shows in agent chats." : "Not available: \(status.detail ?? "the server did not say why.")") }
            }
        }
        .task { await readStatus() }
        if speech != "off" {
            SettingsSection {
                SettingsField(title: "One a line", text: $words.draft, prompt: "Strata Freight", lines: 3...10)
                SettingsSaveRow(editor: words, title: "Save the words") { text in
                    try await page.edit("voiceCalls") { $0["vocabulary"] = .strings(VoiceSettings.words(text)) }
                }
            } header: {
                Text("Words to listen for")
            } footer: {
                Text("Calls already know your agents, projects and contacts. Add other names, products or jargon.")
            }
            let learned = voice["corrections"]?.items ?? []
            SettingsSection {
                ForEach(learned, id: \.compactJSON) { item in
                    let heard = item["heard"]?.string ?? ""
                    SettingsFact(title: item["meant"]?.string ?? "", detail: "Heard as \u{201C}\(heard)\u{201D}")
                    SettingsActionButton(title: "Forget \u{201C}\(heard)\u{201D}", runner: page.runner, role: .destructive) {
                        try await page.edit("voiceCalls") { $0["corrections"] = .array(($0["corrections"]?.items ?? []).filter { $0["heard"]?.string != heard }) }
                    }
                }
            } header: {
                Text("Learned from calls")
            }
        }
    }

    private func readStatus() async {
        guard let company = page.context.companyId else { return }
        status = try? await page.client.voiceStatus(companyId: company)
    }
}

// MARK: - Backups and data

enum BackupKeep {
    static let choices: [(key: String, title: String, values: [Int], usual: Int, unit: String)] = [
        ("hourlyDays", "Every backup for", [2, 3, 7, 14, 30], 2, "day"),
        ("dailyDays", "Then one a day for", [3, 7, 14, 30], 7, "day"),
        ("weeklyWeeks", "Then one a week for", [1, 2, 4], 4, "week"),
        ("monthlyMonths", "Then one a month for", [1, 3, 6], 1, "month"),
    ]

    static func warning(_ new: Int, was old: Int, unit: String) -> SettingsWarning? {
        new < old ? SettingsWarning(title: "Keep backups for less time?", message: "Backups older than \(new) \(unit)\(new == 1 ? "" : "s") in this group are deleted for good at the next backup.", confirm: "Keep them for less") : nil
    }
}

private struct BackupSections: View {
    let page: ServerPage

    var body: some View {
        if page.shows("backupRetention") {
            SettingsSection {
                ForEach(BackupKeep.choices, id: \.key) { choice in
                    let kept = page.general["backupRetention"]
                    // A server from before `hourlyDays` keeps every backup for all of `dailyDays`.
                    let fallback = choice.key == "hourlyDays" ? kept?["dailyDays"]?.int : nil
                    let current = kept?[choice.key]?.int ?? fallback ?? choice.usual
                    SettingsChoice(title: choice.title, value: current, options: choice.values.map { ($0, "\($0) \(choice.unit)\($0 == 1 ? "" : "s")") }, runner: page.runner,
                                   warn: { BackupKeep.warning($0, was: current, unit: choice.unit) }) { value in
                        try await page.edit("backupRetention") { $0[choice.key] = .number(Double(value)) }
                    }
                }
            } header: {
                Text("How long backups are kept")
            } footer: {
                Text("GSAM backs up its data about once an hour.")
            }
        }
        if page.shows("feedbackDataSharingPreference") {
            let current = page.general["feedbackDataSharingPreference"]?.string ?? "prompt"
            SettingsSection {
                SettingsChoice(title: "Share rated answers", value: current,
                               options: (current == "prompt" ? [("prompt", "Ask next time")] : []) + [("allowed", "Always allow"), ("not_allowed", "Don't allow")], runner: page.runner,
                               warn: { $0 == "allowed" ? SettingsWarning(title: "Share rated answers outside this server?", message: "When anyone gives an answer a thumbs up or down, that AI output is also sent outside your server.", confirm: "Always allow") : nil }) { value in
                    try await page.set("feedbackDataSharingPreference", .string(value))
                }
            } header: {
                Text("Feedback")
            } footer: {
                Text("Whether a thumbs up or down may also share the AI's answer outside this server. Votes are always saved here.")
            }
        }
        if !page.shows("backupRetention"), !page.shows("feedbackDataSharingPreference") { HostManaged() }
    }
}

struct HostManaged: View {
    var body: some View {
        SettingsSection { Text("Whoever hosts this server manages these.").foregroundStyle(GS.mutedForeground) }
    }
}

// MARK: - Board email and teams

private struct TeamSections: View {
    let page: ServerPage
    private static let emails = [
        ("meetingReminders", "Meeting reminders", "To each KPI owner before the board meeting: readings and actions due."),
        ("slippageAlerts", "Slippage alerts", "To the chair, once each time a KPI turns red."),
        ("whyRequests", "\u{201C}Why?\u{201D} requests", "To the KPI owner when the board asks why a KPI slipped."),
    ]

    var body: some View {
        if page.shows("strategyBoardEmail") {
            SettingsSection {
                ForEach(Self.emails, id: \.0) { key, title, detail in
                    SettingsSwitch(title: title, detail: detail, isOn: page.general["strategyBoardEmail"]?[key]?.bool ?? true, runner: page.runner) { on in
                        try await page.edit("strategyBoardEmail") { $0[key] = .bool(on) }
                    }
                }
            } header: {
                Text("Board email")
            } footer: {
                Text("Off keeps that alert in the app only. Emails need a secretary inbox on the Board page.")
            }
        }
        if page.shows("teamCatalogFilter") || page.shows("teamCatalogAddMode") {
            SettingsSection("Team catalogue") {
                if page.shows("teamCatalogFilter") {
                    SettingsSwitch(title: "Show only Greatstone teams", detail: "Other teams are hidden and cannot be installed.",
                                   isOn: page.general["teamCatalogFilter"]?.string != "all", runner: page.runner) { on in
                        try await page.set("teamCatalogFilter", .string(on ? "greatstone" : "all"))
                    }
                }
                if page.shows("teamCatalogAddMode") {
                    SettingsSwitch(title: "Ask Greatstone to add teams", detail: "Adding a team makes an approval card and installs nothing.",
                                   isOn: page.general["teamCatalogAddMode"]?.string != "install", runner: page.runner) { on in
                        try await page.set("teamCatalogAddMode", .string(on ? "request" : "install"))
                    }
                }
            }
        }
        if !["strategyBoardEmail", "teamCatalogFilter", "teamCatalogAddMode"].contains(where: page.shows) { HostManaged() }
    }
}
