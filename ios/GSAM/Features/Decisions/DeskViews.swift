import SwiftUI

/// A decision's project: a dot in the project's colour and its name.
struct DeskProjectChip: View {
    let project: DeskProject

    var body: some View {
        HStack(spacing: 5) {
            Circle().fill(Color(projectHex: project.color)).frame(width: 7, height: 7)
            Text(project.name).lineLimit(1)
        }
        .font(GS.font(size: 12, .medium, relativeTo: .caption))
        .foregroundStyle(GS.mutedForeground)
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(Capsule().fill(Color(projectHex: project.color).opacity(0.12)))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Project \(project.name)")
    }
}

/// One deliverable on Desk: its type, title, task, project, when and who made it.
struct DeskDeliverableRow: View {
    let deliverable: WSDeliverable
    let project: DeskProject?
    var company: String?
    @Environment(\.dynamicTypeSize) private var typeSize

    private var tint: Color { project.map { Color(projectHex: $0.color) } ?? GS.primary }

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            Image(systemName: deliverable.fileSymbol)
                .font(.system(size: 18, weight: .medium))
                .foregroundStyle(tint)
                .frame(width: 40, height: 40)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(tint.opacity(0.14)))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                // Large text: the time goes under the title, so the title is not broken mid-word.
                let titleLayout = typeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 2))
                    : AnyLayout(HStackLayout(alignment: .firstTextBaseline, spacing: 6))
                titleLayout {
                    Text(deliverable.title)
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.foreground)
                        .multilineTextAlignment(.leading)
                        .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                    if !typeSize.isAccessibilitySize { Spacer(minLength: 0) }
                    if let updated = deliverable.updatedAt {
                        Text(updated, format: .relative(presentation: .named, unitsStyle: .abbreviated))
                            .font(GS.font(.caption))
                            .foregroundStyle(GS.mutedForeground)
                            .lineLimit(1)
                            .fixedSize()
                    }
                }
                if let task = taskLine {
                    Text(task)
                        .font(GS.font(.caption))
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(typeSize.isAccessibilitySize ? 2 : 1)
                }
                // Large text: one item a line, rather than four cut to "Inno…", "Mi…".
                let metaLayout = typeSize.isAccessibilitySize
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 4))
                    : AnyLayout(HStackLayout(spacing: 6))
                metaLayout {
                    if let project { DeskProjectChip(project: project) }
                    if let company {
                        Text(company).lineLimit(1)
                    }
                    if let who = deliverable.createdByAgent?.name {
                        Label(who, systemImage: "cpu").lineLimit(1)
                    }
                    if let stage = deliverable.stageParts {
                        Label(stage.label, systemImage: stage.symbol).foregroundStyle(stage.color).lineLimit(1)
                    }
                }
                .font(GS.font(.caption))
                .foregroundStyle(GS.mutedForeground)
                .labelStyle(.titleAndIcon)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 14, style: .continuous).fill(GS.card))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(GS.border))
        .contentShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .accessibilityElement(children: .combine)
        .accessibilityLabel(spoken)
        .accessibilityHint(deliverable.canOpen ? "Opens it" : "Nothing to open yet")
    }

    /// "GRE-4101 · Pick the new board header".
    private var taskLine: String? {
        guard let issue = deliverable.issue else { return nil }
        let parts = [issue.identifier, issue.title].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    private var spoken: String {
        var parts = [WSDeliverable.kindLabel(deliverable.kind), deliverable.title]
        if let task = taskLine { parts.append("for \(task)") }
        if let project { parts.append(project.name) }
        if let who = deliverable.createdByAgent?.name { parts.append("by \(who)") }
        if let updated = deliverable.updatedAt { parts.append(updated.formatted(.relative(presentation: .named))) }
        return parts.joined(separator: ", ")
    }
}
