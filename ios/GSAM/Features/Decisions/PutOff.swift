import SwiftUI

// Not now pauses the whole task: no agent works on it until its day comes or
// a person brings it back. These ask until when, and bring it back.

/// Until when a task is put off.
enum PutOff: CaseIterable, Identifiable {
    case tomorrow, inAWeek, untilBack
    var id: Self { self }

    var title: String {
        switch self {
        case .tomorrow: "Until tomorrow"
        case .inAWeek: "For a week"
        case .untilBack: "Until I bring it back"
        }
    }

    /// Nine in the morning on that day, as on the website. Nil waits for a person.
    func day(from now: Date = .now, calendar: Calendar = .current) -> Date? {
        let days = self == .tomorrow ? 1 : 7
        guard self != .untilBack, let day = calendar.date(byAdding: .day, value: days, to: now) else { return nil }
        return Self.nine(on: day, calendar: calendar)
    }

    static func nine(on day: Date, calendar: Calendar = .current) -> Date? { calendar.date(bySettingHour: 9, minute: 0, second: 0, of: day) }

    /// From tomorrow; the server takes up to five years.
    static func days(from now: Date = .now, calendar: Calendar = .current) -> ClosedRange<Date> {
        let first = calendar.date(byAdding: .day, value: 1, to: now) ?? now
        return first ... (calendar.date(byAdding: .year, value: 4, to: first) ?? first)
    }

    private static func short(_ day: Date) -> String { day.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated)) }

    /// "Paused until Thu 31 Dec", for the Undo bar.
    static func done(until day: Date?) -> String { day.map { "Paused until \(short($0))" } ?? "Paused" }

    /// "Until you bring it back", "Comes back Thu 31 Dec".
    static func label(until day: Date?) -> String {
        guard let day else { return "Until you bring it back" }
        return "Comes back \(short(day))"
    }
}

extension DecisionCardAction {
    /// Older servers hid the card for a day instead, and take no day.
    var asksUntilWhen: Bool { id == "not_now" && requests.contains { $0.path.hasSuffix("/table") } }

    func until(_ day: Date?) -> DecisionCardAction {
        let dated = requests.map { request in
            guard request.path.hasSuffix("/table") else { return request }
            let value: JSONValue = day.map { .string($0.formatted(.iso8601)) } ?? .null
            return DecisionCardRequest(method: request.method, path: request.path,
                                       body: request.body.merging(["returnAt": value]) { $1 }, clientRequestId: request.clientRequestId)
        }
        return DecisionCardAction(id: id, label: label, description: description, recommended: recommended,
                                  disabledReason: disabledReason, type: type, requests: dated, href: href, input: input)
    }
}

/// A menu that asks until when: three choices, or any day from tomorrow.
struct PutOffMenu<Face: View>: View {
    /// Moves on without sending anything, where there is a next card.
    var skip: (() -> Void)?
    let choose: (Date?) -> Void
    @ViewBuilder let face: Face
    @State private var picking = false
    @State private var day = Date.now
    @State private var picked: Date?

    var body: some View {
        Menu {
            if let skip { Button("Skip, decide later", action: skip) }
            Section("Pauses the task. No agent works on it.") {
                ForEach(PutOff.allCases) { choice in
                    Button(choice.title) { choose(choice.day()) }
                }
                Button("Until another day") { (day, picking) = (PutOff.inAWeek.day() ?? .now, true) }
            }
        } label: {
            face
        }
        // Sent once it has closed: a refusal could not show over it.
        .sheet(isPresented: $picking, onDismiss: {
            if let picked { choose(picked) }
            picked = nil
        }) {
            CreateSheet(title: "Pause until", problem: nil, failure: nil, saving: false, unsaved: false, action: "Pause") {
                (picked, picking) = (PutOff.nine(on: day), false)
            } fields: {
                SettingsSection {
                    DatePicker("Comes back on", selection: $day, in: PutOff.days(), displayedComponents: .date).datePickerStyle(.graphical)
                } footer: { Text("It comes back at 9 in the morning, and its agent carries on.") }
            }
        }
    }
}

/// Not now: a menu that asks until when, or one tap on a server that cannot.
struct NotNowButton<Face: View>: View {
    let action: DecisionCardAction
    /// Moves on without sending anything, where there is a next card.
    var skip: (() -> Void)?
    let run: (DecisionCardAction) -> Void
    @ViewBuilder let face: Face

    var body: some View {
        if action.asksUntilWhen {
            PutOffMenu(skip: skip) { run(action.until($0)) } face: { face }.buttonStyle(.plain)
        } else {
            Button { run(action) } label: { face }.buttonStyle(.plain)
        }
    }
}

/// One task that was put off, with the way back.
struct PutOffRow: View {
    let row: TaskRow
    var company: String?
    let isWorking: Bool
    let onOpen: () -> Void
    let onBringBack: () -> Void

    var body: some View {
        GSAdaptiveStack(spacing: GS.Space.m) {
            Button(action: onOpen) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.task.listTitle)
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.foreground)
                        .gsLineLimit(2)
                    Text([company, PutOff.label(until: row.task.tabledUntil)].compactMap { $0 }.joined(separator: " \u{00B7} "))
                        .font(GS.font(.footnote))
                        .foregroundStyle(GS.mutedForeground)
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, minHeight: GS.Size.control, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint("Opens the task")
            BringBackButton(title: row.task.listTitle, isWorking: isWorking, action: onBringBack)
        }
    }
}

struct BringBackButton: View {
    let title: String
    let isWorking: Bool
    var hint = "The agents can work on it again"
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text("Bring back")
                .font(GS.font(.subheadline, .semibold))
                .foregroundStyle(GS.primary)
                .fixedSize()
                .opacity(isWorking ? 0 : 1)
                .overlay { if isWorking { ProgressView() } }
        }
        .buttonStyle(.gsTap(minWidth: GS.Size.control))
        .disabled(isWorking)
        .accessibilityLabel("Bring back \(title)")
        .accessibilityInputLabels(["Bring back"])
        .accessibilityHint(hint)
    }
}

/// On the page of a task that was put off.
struct PausedTaskCard: View {
    static let anchor = "paused"
    let task: TaskItem
    let isWorking: Bool
    let onDay: (Date?) -> Void
    let onBringBack: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: GS.Space.s) {
            VStack(alignment: .leading, spacing: 2) {
                Label("Paused", systemImage: "pause.circle.fill")
                    .labelStyle(CompactLabelStyle())
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.foreground)
                Text(task.tabledUntil == nil ? "No agent works on it until you bring it back."
                     : "No agent works on it. \(PutOff.label(until: task.tabledUntil)).")
                    .font(GS.font(.footnote))
                    .foregroundStyle(GS.mutedForeground)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)
            PausedTaskActions(title: task.title, isWorking: isWorking, onDay: onDay, onBringBack: onBringBack)
        }
        .padding(GS.Space.l)
        .gsClearCard()
    }
}

/// What a person can do with a paused task: on its page, and on its card in Calendar.
struct PausedTaskActions: View {
    let title: String
    let isWorking: Bool
    let onDay: (Date?) -> Void
    let onBringBack: () -> Void

    var body: some View {
        GSAdaptiveStack(spacing: GS.Space.l) {
            BringBackButton(title: title, isWorking: isWorking, action: onBringBack)
            PutOffMenu(choose: onDay) {
                Text("Change the day")
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.primary)
                    .fixedSize()
                    .frame(minHeight: GS.Size.control)
                    .contentShape(Rectangle())
            }
            .disabled(isWorking)
        }
    }
}
