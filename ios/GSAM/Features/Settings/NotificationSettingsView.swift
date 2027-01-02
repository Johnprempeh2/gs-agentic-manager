import SwiftUI

/// What the server sends this person, and when: the website's notification
/// preferences, per company. Each change saves at once.
struct NotificationPrefs: Codable, Equatable {
    var decisions: Bool?
    var assignedTasks: Bool?
    var teamChat: Bool?
    var finishedWork: Bool?
    var dealsClosed: Bool?
    /// Left out by a server from before this alert, which refuses it too.
    var agentStuck: Bool?
    var morningSummary: Bool?
    var morningSummaryHour: Int?
    var eveningSummary: Bool?
    var eveningSummaryHour: Int?
    var weeklyReport: Bool?
    var quietHoursStart: Int?
    var quietHoursEnd: Int?
    var quietWeekends: Bool?
    var pausedUntil: Date?

    var isPaused: Bool { (pausedUntil ?? .distantPast) > Date() }
}

extension GSAMClient {
    func notificationPrefs(companyId: String) async throws -> NotificationPrefs {
        try await send("GET", "/api/companies/\(companyId)/notification-preferences")
    }

    /// Saves one change; the server answers with the whole set.
    func updateNotificationPrefs(companyId: String, _ patch: [String: Any]) async throws -> NotificationPrefs {
        let data = try JSONSerialization.data(withJSONObject: patch)
        return try await send("PATCH", "/api/companies/\(companyId)/notification-preferences", rawBody: data)
    }

    struct TestPushResult: Decodable { let targets: Int?; let delivered: Int? }

    /// How many phones and browsers the test reached.
    func sendTestPush(companyId: String) async throws -> Int {
        let result: TestPushResult = try await send("POST", "/api/companies/\(companyId)/push/test")
        return result.delivered ?? 0
    }
}

struct NotificationSettingsView: View {
    @Environment(\.gsamClient) private var client
    @State private var companies: [Company] = []
    @State private var companyId: String?
    @State private var prefs: LoadState<NotificationPrefs> = .loading
    @State private var saveError: String?
    @State private var testNote: String?
    @AppStorage(LiveActivityController.enabledKey) private var liveActivity = true
    @AppStorage(DailyRhythm.Slot.morning.onKey) private var morningOn = false
    @AppStorage(DailyRhythm.Slot.morning.minutesKey) private var morningMinutes = DailyRhythm.Slot.morning.defaultMinutes
    @AppStorage(DailyRhythm.Slot.evening.onKey) private var eveningOn = false
    @AppStorage(DailyRhythm.Slot.evening.minutesKey) private var eveningMinutes = DailyRhythm.Slot.evening.defaultMinutes
    @State private var rhythmNote: String?

    var body: some View {
        SettingsScroll {
            if companies.count > 1 {
                SettingsSection {
                    SettingsPicker("Company", selection: $companyId) {
                        ForEach(companies) { Text($0.name).tag(Optional($0.id)) }
                    }
                }
            }
            switch prefs {
            case .loading:
                ProgressView().frame(maxWidth: .infinity)
            case let .failed(message):
                SettingsSection {
                    Text(message).foregroundStyle(GS.mutedForeground)
                    Button("Try again") { Task { await load() } }
                }
            case let .loaded(p):
                form(p)
            }
            SettingsSection {
                Toggle(isOn: $morningOn) { SettingsLabel(title: "Morning briefing", symbol: "sunrise") }
                    .tint(GS.primary)
                if morningOn { timePicker($morningMinutes) }
                Toggle(isOn: $eveningOn) { SettingsLabel(title: "Evening wrap", symbol: "sunset") }
                    .tint(GS.primary)
                if eveningOn { timePicker($eveningMinutes) }
            } header: {
                Text("Daily rhythm")
            } footer: {
                Text(rhythmNote ?? "On weekdays. The morning one plays your briefing; the evening one opens Today. On this device only. The server's morning summary and evening wrap-up above are separate: turn one off if you get both.")
            }
            // Each change (and a time picked) rebuilds the alerts; same identifiers, so never twice.
            .task(id: "\(morningOn) \(morningMinutes) \(eveningOn) \(eveningMinutes)") { await updateRhythm() }
            SettingsSection {
                Toggle(isOn: $liveActivity) {
                    SettingsLabel(title: "Show agents on the Lock Screen", symbol: "sparkles")
                }
                .tint(GS.primary)
                .onChange(of: liveActivity) { if !liveActivity { LiveActivityController.endAll() } }
            } header: {
                Text("Lock Screen")
            } footer: {
                Text("Who is working and on what, with a live timer, on the Lock Screen and in the Dynamic Island. On this device only.")
            }
        }
        .settingsPage("Notifications")
        .sensoryFeedback(.warning, trigger: saveError) { _, new in new != nil }
        .alert("Not saved", isPresented: Binding(get: { saveError != nil }, set: { if !$0 { saveError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: { Text(saveError ?? "") }
        .task { await load() }
        .onChange(of: companyId) { Task { await loadPrefs() } }
    }

    @ViewBuilder
    private func form(_ p: NotificationPrefs) -> some View {
        SettingsSection {
            if p.isPaused, let until = p.pausedUntil {
                SettingsLabel(title: "Paused until \(until.formatted(date: .omitted, time: .shortened))", symbol: "pause.circle.fill")
                Button("Resume now") { save(["pausedUntil": NSNull()]) }
            } else {
                Menu {
                    Button("For an hour") { pause(hours: 1) }
                    Button("For 3 hours") { pause(hours: 3) }
                    Button("Until tomorrow morning") { pauseUntilMorning() }
                } label: {
                    SettingsLabel(title: "Pause notifications", symbol: "pause.circle")
                }
            }
            Button {
                Task { await sendTest() }
            } label: {
                HStack {
                    SettingsLabel(title: "Send a test", symbol: "bell.and.waves.left.and.right")
                    if let testNote { Text(testNote).foregroundStyle(GS.mutedForeground) }
                }
            }
        } footer: {
            Text("A test goes to every phone and browser where you turned notifications on.")
        }

        SettingsSection("Tell me when") {
            toggle("A decision needs me", "checklist", p.decisions, key: "decisions")
            toggle("A task is given to me", "tray.and.arrow.down", p.assignedTasks, key: "assignedTasks")
            toggle("Work I asked for is done", "checkmark.seal", p.finishedWork, key: "finishedWork")
            toggle("A deal is won or lost", "briefcase", p.dealsClosed, key: "dealsClosed")
            if p.agentStuck != nil {
                toggle("An agent is stuck", "exclamationmark.triangle", p.agentStuck, key: "agentStuck")
            }
            toggle("Someone writes in a team chat", "bubble.left.and.bubble.right", p.teamChat, key: "teamChat")
        }

        SettingsSection("Summaries") {
            toggle("Morning summary", "sunrise", p.morningSummary, key: "morningSummary")
            if p.morningSummary == true {
                hourPicker("At", p.morningSummaryHour ?? 8, key: "morningSummaryHour")
            }
            toggle("Evening wrap-up", "sunset", p.eveningSummary, key: "eveningSummary")
            if p.eveningSummary == true {
                hourPicker("At", p.eveningSummaryHour ?? 18, key: "eveningSummaryHour")
            }
            toggle("Weekly report on Monday", "calendar", p.weeklyReport, key: "weeklyReport")
        }

        SettingsSection {
            Toggle(isOn: Binding(
                get: { p.quietHoursStart != nil },
                set: { on in save(on ? ["quietHoursStart": 22, "quietHoursEnd": 7] : ["quietHoursStart": NSNull(), "quietHoursEnd": NSNull()]) }
            )) {
                SettingsLabel(title: "Quiet hours", symbol: "moon")
            }
            .tint(GS.primary)
            if let start = p.quietHoursStart, let end = p.quietHoursEnd {
                SettingsPicker("From", selection: Binding(get: { start }, set: { save(["quietHoursStart": $0, "quietHoursEnd": end]) })) {
                    ForEach(0..<24, id: \.self) { Text(Self.hourLabel($0)).tag($0) }
                }
                SettingsPicker("Until", selection: Binding(get: { end }, set: { save(["quietHoursStart": start, "quietHoursEnd": $0]) })) {
                    ForEach(0..<24, id: \.self) { Text(Self.hourLabel($0)).tag($0) }
                }
            }
            toggle("Quiet at weekends", "beach.umbrella", p.quietWeekends, key: "quietWeekends")
        } header: {
            Text("Quiet")
        } footer: {
            Text("Nothing is lost: what arrives during quiet time is sent when it ends.\n\nTo let only some alerts through during a Focus such as Work, open Settings on this \(UIDevice.current.model), then Focus, your Focus, Add Filter and GSAM.")
        }
    }

    private func toggle(_ title: String, _ symbol: String, _ value: Bool?, key: String) -> some View {
        Toggle(isOn: Binding(get: { value ?? false }, set: { save([key: $0]) })) {
            SettingsLabel(title: title, symbol: symbol)
        }
        .tint(GS.primary)
    }

    private func hourPicker(_ title: String, _ value: Int, key: String) -> some View {
        SettingsPicker(title, selection: Binding(get: { value }, set: { save([key: $0]) })) {
            ForEach(0..<24, id: \.self) { Text(Self.hourLabel($0)).tag($0) }
        }
    }

    /// A time of day kept as minutes after midnight.
    private func timePicker(_ minutes: Binding<Int>) -> some View {
        DatePicker("At", selection: Binding(
            get: { Calendar.current.date(bySettingHour: minutes.wrappedValue / 60, minute: minutes.wrappedValue % 60, second: 0, of: Date()) ?? Date() },
            set: {
                let parts = Calendar.current.dateComponents([.hour, .minute], from: $0)
                minutes.wrappedValue = (parts.hour ?? 0) * 60 + (parts.minute ?? 0)
            }
        ), displayedComponents: .hourAndMinute)
    }

    /// Asks for notifications the first time one is turned on; without them both go off.
    private func updateRhythm() async {
        if morningOn || eveningOn {
            var status = await DecisionAlerts.permission()
            if status == .notDetermined {
                _ = await DecisionAlerts.requestPermission()
                status = await DecisionAlerts.permission()
            }
            guard status == .authorized || status == .provisional || status == .ephemeral else {
                morningOn = false
                eveningOn = false
                rhythmNote = "Notifications are off for GSAM. Turn them on in the Settings app to use these."
                return
            }
            rhythmNote = nil
        }
        await DailyRhythm.reschedule()
    }

    static func hourLabel(_ hour: Int) -> String {
        var parts = DateComponents()
        parts.hour = hour
        let date = Calendar.current.date(from: parts) ?? Date()
        return date.formatted(date: .omitted, time: .shortened)
    }

    private func pause(hours: Double) {
        save(["pausedUntil": Date().addingTimeInterval(hours * 3600).formatted(.iso8601)])
    }

    private func pauseUntilMorning() {
        let calendar = Calendar.current
        let tomorrow = calendar.date(byAdding: .day, value: 1, to: calendar.startOfDay(for: Date())) ?? Date()
        let morning = calendar.date(bySettingHour: 8, minute: 0, second: 0, of: tomorrow) ?? tomorrow
        save(["pausedUntil": morning.formatted(.iso8601)])
    }

    private func load() async {
        guard let client else { return }
        do {
            companies = try await client.companies()
            if companyId == nil { companyId = companies.first?.id } else { await loadPrefs() }
        } catch {
            prefs = .failed(message: error.localizedDescription)
        }
    }

    private func loadPrefs() async {
        guard let client, let companyId else { return }
        do {
            prefs = .loaded(try await client.notificationPrefs(companyId: companyId))
        } catch {
            prefs = .failed(message: error.localizedDescription)
        }
    }

    private func save(_ patch: [String: Any]) {
        guard let client, let companyId else { return }
        Task {
            do {
                prefs = .loaded(try await client.updateNotificationPrefs(companyId: companyId, patch))
            } catch {
                saveError = error.localizedDescription
                await loadPrefs()
            }
        }
    }

    private func sendTest() async {
        guard let client, let companyId else { return }
        testNote = "Sending…"
        do {
            let reached = try await client.sendTestPush(companyId: companyId)
            testNote = reached == 0 ? "Reached no device" : reached == 1 ? "Reached 1 device" : "Reached \(reached) devices"
        } catch {
            testNote = "Could not send"
        }
    }
}
