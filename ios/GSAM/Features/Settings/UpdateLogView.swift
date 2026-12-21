import SwiftUI

/// Every build, newest first, with a search and a filter by area.
struct UpdateLogView: View {
    /// Closes Settings before Try it opens a screen.
    let closeSettings: () -> Void
    @State private var query = ""
    @State private var tag: UpdateLog.Tag?

    var body: some View {
        let builds = UpdateLog.filtered(query, tag: tag)
        SettingsScroll {
            VStack(alignment: .leading, spacing: GS.Space.s) {
                // The shared filter chips, edge to edge like Desk's projects.
                WSChips(chips: [WSChips.Chip(id: "", label: "All")] + UpdateLog.Tag.allCases.map { item in
                    WSChips.Chip(id: item.rawValue, label: item.rawValue, count: UpdateLog.all.filter { $0.tags.contains(item) }.count)
                }, selection: Binding(get: { tag?.rawValue ?? "" }, set: { tag = UpdateLog.Tag(rawValue: $0) }))
                .padding(.horizontal, -GS.Space.margin)
                Text("\(builds.count) of \(UpdateLog.all.count) updates")
                    .font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                    .padding(.horizontal, GS.Space.l)
            }

            if builds.isEmpty {
                Text("No updates match.").foregroundStyle(GS.mutedForeground)
            }
            ForEach(builds) { build in
                SettingsSection {
                    UpdateLogRow(build: build) { link in
                        closeSettings()
                        NotificationRouter.shared.pendingLink = link
                    }
                }
            }
        }
        .searchable(text: $query, prompt: "Search updates")
        .settingsPage("Update log")
    }
}

struct UpdateLogRow: View {
    let build: UpdateLog.Build
    let onTry: (DeepLink) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: GS.Space.s) {
            HStack(alignment: .firstTextBaseline) {
                Text(build.label)
                    .font(GS.font(.caption, .bold))
                    .padding(.horizontal, 8)
                    .padding(.vertical, 3)
                    .background(GS.limeWash, in: Capsule())
                Spacer()
                if let day = build.day {
                    Text(day.formatted(date: .abbreviated, time: .omitted))
                        .font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                }
            }
            Text(build.headline)
                .font(GS.font(.headline, .bold))
                .foregroundStyle(GS.foreground)
            VStack(alignment: .leading, spacing: 6) {
                ForEach(build.changes, id: \.self) { change in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Circle().fill(GS.primary).frame(width: 5, height: 5).alignmentGuide(.firstTextBaseline) { $0[.bottom] + 1 }
                        Text(change).font(GS.font(.subheadline)).foregroundStyle(GS.foreground)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            HStack {
                Text(build.tags.map(\.rawValue).joined(separator: " · "))
                    .font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                Spacer()
                if let link = build.tryIt {
                    Button("Try it") { onTry(link) }
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.primary)
                        .buttonStyle(.borderless)
                        .frame(minHeight: 44)
                        .accessibilityLabel("Try \(build.headline)")
                }
            }
        }
        .padding(.vertical, GS.Space.xs)
    }
}
