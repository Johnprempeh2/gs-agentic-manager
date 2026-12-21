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

    /// "Deck · GRE-4101 · Pick the new board header": its kind, then its task.
    private var taskLine: String? {
        let kind = deliverable.kind.map { _ in WSDeliverable.kindLabel(deliverable.kind) }
        let parts = [kind, deliverable.issue?.identifier, deliverable.issue?.title].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    /// "GRE-4101 · Pick the new board header", for the spoken label.
    private var spokenTask: String? {
        guard let issue = deliverable.issue else { return nil }
        let parts = [issue.identifier, issue.title].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    private var spoken: String {
        var parts = [WSDeliverable.kindLabel(deliverable.kind), deliverable.title]
        if let task = spokenTask { parts.append("for \(task)") }
        if let project { parts.append(project.name) }
        if let who = deliverable.createdByAgent?.name { parts.append("by \(who)") }
        if let updated = deliverable.updatedAt { parts.append(updated.formatted(.relative(presentation: .named))) }
        return parts.joined(separator: ", ")
    }
}

extension WSLink where Item == WSDeliverable {
    /// Desk and a project open a deliverable the same way: a file or a live
    /// site on the review screen (nil here), anything else as its task,
    /// marked opened for the Recently opened sort.
    @MainActor
    func taskLink(client: GSAMClient) -> AppLink? {
        guard !item.opensOnReview, let issue = item.issue else { return nil }
        let (companyId, id) = (company.id, item.id)
        Task { try? await client.wsMarkDeliverableOpened(companyId: companyId, id: id) }
        return .task(prefix: company.issuePrefix, id: issue.id)
    }
}

/// Under a deliverable in no project: opens the project picker.
struct AddToProjectButton: View {
    let working: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if working { ProgressView().controlSize(.small) } else { Image(systemName: "folder.badge.plus") }
                Text(working ? "Adding…" : "Add to project")
            }
            .font(GS.font(.subheadline, .semibold))
            .foregroundStyle(GS.primary)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(working)
        .padding(.leading, 4)
    }
}

/// The company's projects, pinned first; picking one puts the deliverable's
/// task in it.
struct AddToProjectSheet: View {
    let deliverable: WSLink<WSDeliverable>
    let projects: [DeskProject]
    let onPick: (DeskProject) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    if projects.isEmpty {
                        Text("This company has no projects yet. Make one in Projects first.")
                            .font(GS.font(.subheadline))
                            .foregroundStyle(GS.mutedForeground)
                    }
                    ForEach(projects, id: \.id) { project in
                        Button { onPick(project) } label: {
                            HStack(spacing: 10) {
                                Circle().fill(Color(projectHex: project.color)).frame(width: 10, height: 10)
                                    .accessibilityHidden(true)
                                Text(project.name)
                                    .font(GS.font(.body, .medium))
                                    .foregroundStyle(GS.foreground)
                                Spacer(minLength: 0)
                            }
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint("Puts its task in \(project.name)")
                    }
                } header: {
                    Text("\u{201C}\(deliverable.item.title)\u{201D} and the rest of its task\u{2019}s work move to the project you pick.")
                        .font(GS.font(.footnote))
                        .foregroundStyle(GS.mutedForeground)
                        .textCase(nil)
                }
            }
            .scrollContentBackground(.hidden)
            .background(GS.background)
            .navigationTitle("Add to project")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            }
        }
        .presentationDetents([.medium, .large])
    }
}

/// After a page of deliverables: Load more with how many are left, or why it failed.
struct DeliverablesMoreRow: View {
    let feed: DeliverablesFeed

    var body: some View {
        if let problem = feed.moreProblem {
            Label(problem, systemImage: "exclamationmark.triangle.fill")
                .font(GS.font(.footnote, .medium))
                .foregroundStyle(GS.destructive)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        if feed.hasMore {
            Button { Task { await feed.loadMore() } } label: {
                HStack(spacing: 8) {
                    if feed.loadingMore { ProgressView().controlSize(.small) }
                    Text(feed.loadingMore ? "Loading…" : "Load more · \(feed.remaining) left")
                }
                .font(GS.font(.subheadline, .semibold))
                .foregroundStyle(GS.primary)
                .frame(maxWidth: .infinity, minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(feed.loadingMore)
        }
    }
}
