import SwiftUI
import WidgetKit

// The Projects widget's views. Also built into the app (see the GSAMWidgets
// folder's membership exceptions), so its tests can render every size.

struct ProjectsEntry: WidgetKit.TimelineEntry {
    let date: Date
    let state: ProjectsWidgetState
}

extension ProjectsSnapshot {
    /// The widget gallery's and the previews' projects.
    static let sample = ProjectsSnapshot(projects: [
        .init(id: "p1", name: "Innovation Day", color: "#6366F1", done: 7, total: 17, health: "at_risk",
              due: Calendar.current.date(byAdding: .day, value: 9, to: Date()),
              blocker: .init(text: "Approve the venue contract", taskId: "t1", waitingOn: "you")),
        .init(id: "p2", name: "Website relaunch", color: "#0EA5E9", done: 12, total: 15, health: "on_track",
              blocker: .init(text: "Final copy for the pricing page", taskId: "t2", waitingOn: "Atlas")),
        .init(id: "p3", name: "Q1 hiring plan", color: "#F59E0B", done: 3, total: 9, health: "late"),
        .init(id: "p4", name: "Client onboarding", color: "#10B981", done: 5, total: 5, health: "done"),
    ])
}

struct ProjectsWidgetView: View {
    let entry: ProjectsEntry
    /// Set by the tests' renders; a widget reads its family from the environment.
    var family: WidgetFamily? = nil
    @Environment(\.widgetFamily) private var environmentFamily
    @Environment(\.colorScheme) private var scheme

    private var size: WidgetFamily { family ?? environmentFamily }
    private var accent: Color { scheme == .dark ? W.lime : W.emerald }
    private var projects: [ProjectsSnapshot.Project] {
        if case let .projects(list) = entry.state { return list }
        return []
    }
    private var top: ProjectsSnapshot.Project? { projects.first }

    private var message: (title: String, detail: String)? {
        switch entry.state {
        case .signedOut: ("Sign in to GSAM", "Open GSAM to sign in.")
        case .empty: ("No projects yet", "Open Projects in GSAM. Pinned projects show here.")
        case .projects: nil
        }
    }

    var body: some View {
        content.widgetURL(top.map { DeepLink.project($0.id).url } ?? DeepLink.projects.url)
    }

    @ViewBuilder private var content: some View {
        switch size {
        case .accessoryCircular: circular
        case .accessoryRectangular: rectangular
        case .systemMedium: medium
        case .systemLarge: large
        default: small
        }
    }

    // MARK: Lock Screen

    private var circular: some View {
        ZStack {
            AccessoryWidgetBackground()
            if let top {
                Gauge(value: top.fraction) {
                    Image(systemName: "folder")
                } currentValueLabel: {
                    VStack(spacing: -2) {
                        Text("\(top.done)").font(W.font(16)).minimumScaleFactor(0.6)
                        Text("of \(top.total)").font(W.font(8, "Montserrat-SemiBold")).minimumScaleFactor(0.6)
                    }
                }
                .gaugeStyle(.accessoryCircularCapacity)
                .widgetAccentable()
            } else {
                Image(systemName: "folder").font(.system(size: 20, weight: .semibold))
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(top.map { "\($0.name), \($0.doneText)" } ?? message?.title ?? "Projects")
    }

    private var rectangular: some View {
        VStack(alignment: .leading, spacing: 1) {
            Label {
                Text(top?.name ?? "Projects").font(W.font(13, "Montserrat-SemiBold")).lineLimit(1).privacySensitive()
            } icon: {
                Image(systemName: "folder")
            }
            .widgetAccentable()
            if let top {
                Text(top.doneText).font(W.font(14)).lineLimit(1)
                if let blocker = top.blocker {
                    Text(blocker.line).font(W.font(12, "Montserrat-Medium")).lineLimit(1).privacySensitive()
                }
            } else {
                Text(message?.title ?? "").font(W.font(14)).lineLimit(2)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    // MARK: Home Screen

    private var header: some View {
        HStack(spacing: 6) {
            Image("GreatstoneMark").renderingMode(.template).resizable().scaledToFit()
                .frame(height: 14).foregroundStyle(accent)
            Text("PROJECTS").font(W.font(10, "Montserrat-SemiBold")).kerning(1).foregroundStyle(.secondary)
            Spacer(minLength: 0)
        }
        .accessibilityHidden(true)
    }

    @ViewBuilder private var messageView: some View {
        if let message {
            Spacer(minLength: 0)
            Text(message.title).font(W.font(15))
            Text(message.detail).font(W.font(12, "Montserrat-Medium")).foregroundStyle(.secondary).lineLimit(3)
            Spacer(minLength: 0)
        }
    }

    private var small: some View {
        VStack(alignment: .leading, spacing: 4) {
            header
            if let top {
                Spacer(minLength: 0)
                ProjectRing(project: top, tint: tint(top), size: 54, lineWidth: 6)
                Spacer(minLength: 0)
                Text(top.name).font(W.font(15)).lineLimit(2).privacySensitive()
                HStack(spacing: 5) {
                    HealthDot(health: top.health, accent: accent)
                    Text(top.doneText).font(W.font(12, "Montserrat-Medium")).foregroundStyle(.secondary).lineLimit(1)
                }
            } else {
                messageView
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    /// Two projects side by side, or one with what holds it up.
    private var medium: some View {
        VStack(alignment: .leading, spacing: 8) {
            header
            if projects.count >= 2 {
                HStack(alignment: .top, spacing: 14) {
                    column(projects[0])
                    column(projects[1])
                }
            } else if let top {
                HStack(alignment: .top, spacing: 14) {
                    column(top, blocker: false)
                    VStack(alignment: .leading, spacing: 4) {
                        if let blocker = top.blocker {
                            Text("Holding this up").font(W.font(11, "Montserrat-SemiBold")).foregroundStyle(.secondary)
                            blockerLine(blocker, lines: 3)
                        } else {
                            Text("Nothing is holding this up.").font(W.font(12, "Montserrat-Medium")).foregroundStyle(.secondary)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            } else {
                messageView
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func column(_ project: ProjectsSnapshot.Project, blocker: Bool = true) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Link(destination: DeepLink.project(project.id).url) {
                HStack(spacing: 10) {
                    ProjectRing(project: project, tint: tint(project), size: 44, lineWidth: 5)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(project.name).font(W.font(13)).lineLimit(2).multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true).privacySensitive()
                        HStack(spacing: 4) {
                            HealthDot(health: project.health, accent: accent)
                            Text(project.doneText).font(W.font(11, "Montserrat-Medium")).foregroundStyle(.secondary).lineLimit(1).minimumScaleFactor(0.8)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .foregroundStyle(Color.primary)
                .accessibilityElement(children: .combine)
            }
            if blocker, let line = project.blocker {
                blockerLine(line, lines: 2)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Up to four projects as rows.
    private var large: some View {
        VStack(alignment: .leading, spacing: 10) {
            header
            if projects.isEmpty {
                messageView
            } else {
                ForEach(Array(projects.enumerated()), id: \.element.id) { index, project in
                    if index > 0 { Divider() }
                    row(project)
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func row(_ project: ProjectsSnapshot.Project) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Link(destination: DeepLink.project(project.id).url) {
                HStack(spacing: 12) {
                    ProjectRing(project: project, tint: tint(project), size: 40, lineWidth: 5)
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Text(project.name).font(W.font(14)).lineLimit(1).privacySensitive()
                            Spacer(minLength: 0)
                            HealthDot(health: project.health, accent: accent)
                        }
                        Text(detail(project)).font(W.font(11, "Montserrat-Medium")).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                .foregroundStyle(Color.primary)
                .accessibilityElement(children: .combine)
            }
            if let blocker = project.blocker {
                blockerLine(blocker, lines: 1).padding(.leading, 52)
            }
        }
    }

    /// "7 of 17 done · Due 15 Jan".
    private func detail(_ project: ProjectsSnapshot.Project) -> String {
        guard let due = project.due else { return project.doneText }
        return "\(project.doneText) · Due \(due.formatted(.dateTime.day().month(.abbreviated)))"
    }

    /// What holds a project up: red when it waits on you. Opens the task.
    private func blockerLine(_ blocker: ProjectsSnapshot.Blocker, lines: Int) -> some View {
        Link(destination: blocker.url) {
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Image(systemName: "hand.raised.fill").font(.system(size: 9, weight: .bold)).accessibilityHidden(true)
                Text(blocker.line).font(W.font(11, "Montserrat-SemiBold")).lineLimit(lines).multilineTextAlignment(.leading)
                    .privacySensitive()
            }
            .foregroundStyle(blocker.isYou ? W.blocked : Color.secondary)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func tint(_ project: ProjectsSnapshot.Project) -> Color { ProjectRing.color(project.color) ?? accent }
}

/// A project's done share as a ring in its colour, the percentage inside.
struct ProjectRing: View {
    let project: ProjectsSnapshot.Project
    let tint: Color
    let size: CGFloat
    let lineWidth: CGFloat

    var body: some View {
        ZStack {
            Circle().stroke(tint.opacity(0.2), lineWidth: lineWidth)
            Circle().trim(from: 0, to: project.fraction)
                .stroke(tint, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
                .rotationEffect(.degrees(-90))
            Text("\(Int((project.fraction * 100).rounded()))%")
                .font(W.font(size * 0.24))
                .minimumScaleFactor(0.6)
        }
        .padding(lineWidth / 2)
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }

    /// "#RRGGBB" as a colour; nil for anything else.
    static func color(_ hex: String?) -> Color? {
        guard let hex = hex?.trimmingCharacters(in: CharacterSet(charactersIn: "# ")), hex.count == 6,
              let value = UInt32(hex, radix: 16) else { return nil }
        return Color(red: Double((value >> 16) & 0xFF) / 255, green: Double((value >> 8) & 0xFF) / 255, blue: Double(value & 0xFF) / 255)
    }
}

/// On track, at risk, late or done, as a dot (and its words for VoiceOver).
struct HealthDot: View {
    let health: String?
    let accent: Color
    @Environment(\.widgetRenderingMode) private var mode
    @Environment(\.accessibilityDifferentiateWithoutColor) private var needsShape

    var body: some View {
        if let health {
            if mode != .fullColor || needsShape {
                // Where every dot is one colour, its shape says it.
                Image(systemName: symbol(health))
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(color(health))
                    .accessibilityLabel(label(health))
            } else {
                Circle()
                    .fill(color(health))
                    .frame(width: 8, height: 8)
                    .accessibilityLabel(label(health))
            }
        }
    }

    private func symbol(_ health: String) -> String {
        switch health {
        case "late": "exclamationmark.circle"
        case "at_risk": "exclamationmark.triangle"
        case "done": "checkmark"
        default: "circle"
        }
    }

    private func color(_ health: String) -> Color {
        switch health {
        case "late": W.blocked
        case "at_risk": W.amber
        case "done": .secondary
        default: accent
        }
    }

    private func label(_ health: String) -> String {
        switch health {
        case "late": "Late"
        case "at_risk": "At risk"
        case "done": "Done"
        default: "On track"
        }
    }
}
