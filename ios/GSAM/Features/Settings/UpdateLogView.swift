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
            VStack(alignment: .leading, spacing: 8) {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        chip("All", selected: tag == nil) { tag = nil }
                        ForEach(UpdateLog.Tag.allCases) { item in
                            chip(item.rawValue, selected: tag == item) { tag = tag == item ? nil : item }
                        }
                    }
                    .padding(.vertical, 4)
                }
                Text("\(builds.count) of \(UpdateLog.all.count) updates")
                    .font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                    .padding(.horizontal, 8)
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

    private func chip(_ title: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(title)
                .font(GS.font(.subheadline, .semibold))
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .foregroundStyle(selected ? GS.primaryForeground : GS.foreground)
                .background(selected ? AnyShapeStyle(GS.primary) : AnyShapeStyle(GS.card), in: Capsule())
                .overlay(Capsule().strokeBorder(GS.border))
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

struct UpdateLogRow: View {
    let build: UpdateLog.Build
    let onTry: (DeepLink) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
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
        .padding(.vertical, 4)
    }
}
