import SwiftUI

extension View {
    /// Shows "What's new in GSAM" once after an update. Today calls this.
    func whatsNew() -> some View { modifier(WhatsNewPresenter()) }
}

private struct WhatsNewPresenter: ViewModifier {
    @State private var entries: [WhatsNew.Entry] = []
    /// "Try it" waits for the sheet to close, then opens.
    @State private var chosen: WhatsNew.Try?
    @State private var showsSettings = false

    func body(content: Content) -> some View {
        content
            .task { entries = WhatsNew.toShow(current: WhatsNew.currentBuild) }
            .sheet(isPresented: Binding(get: { !entries.isEmpty }, set: { if !$0 { entries = [] } }), onDismiss: openChosen) {
                WhatsNewSheet(entries: entries) { chosen = $0; entries = [] }
            }
            .sheet(isPresented: $showsSettings) { SettingsView() }
    }

    private func openChosen() {
        switch chosen {
        case let .link(link)?: NotificationRouter.shared.pendingLink = link
        case .settings?: showsSettings = true
        case nil: break
        }
        chosen = nil
    }
}

/// The sheet: up to six new things, newest first, each with Try it.
struct WhatsNewSheet: View {
    let entries: [WhatsNew.Entry]
    /// Closes the sheet, with the feature to open if Try it was tapped.
    let close: (WhatsNew.Try?) -> Void

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                VStack(alignment: .leading, spacing: 8) {
                    GreatstoneMark(height: 26)
                        .accessibilityHidden(true)
                    Text("What's new in GSAM")
                        .font(GS.font(size: 30, .bold, relativeTo: .largeTitle))
                        .foregroundStyle(GS.foreground)
                        .accessibilityAddTraits(.isHeader)
                    Text("The best of what is new since you last looked")
                        .font(GS.font(.subheadline, .medium))
                        .foregroundStyle(GS.mutedForeground)
                }
                .padding(.top, 28)

                VStack(spacing: 0) {
                    ForEach(entries) { entry in
                        WhatsNewRow(entry: entry) { close($0) }
                            .padding(.horizontal, 16)
                            .padding(.vertical, 14)
                        if entry != entries.last { Divider().padding(.leading, 70) }
                    }
                }
                .gsGlass(cornerRadius: 24)
            }
            .padding(.horizontal, 20)
            .padding(.bottom, 24)
        }
        .scrollIndicators(.hidden)
        // iPad: a form sheet, its column capped; a phone is unaffected.
        .gsReadableWidth(560)
        .gsBottomBar {
            Button { close(nil) } label: {
                Text("Continue").frame(maxWidth: .infinity)
            }
            .buttonStyle(GSPrimaryButtonStyle())
            .padding(.horizontal, 20)
            .padding(.bottom, 12)
            .frame(maxWidth: 560)
        }
        .background { AuroraBackground().ignoresSafeArea() }
        .presentationSizing(.form)
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
    }
}

/// One feature: its symbol, a title, one line, and Try it when it has somewhere to go.
struct WhatsNewRow: View {
    let entry: WhatsNew.Entry
    /// Nil hides Try it.
    var onTry: ((WhatsNew.Try) -> Void)?

    var body: some View {
        GSAdaptiveStack(horizontal: .top, spacing: 14) {
            Image(systemName: entry.symbol)
                .font(GS.font(.title3, .semibold))
                .foregroundStyle(GS.primary)
                .frame(width: 40, height: 40)
                .background(Circle().fill(GS.limeWash))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                // Title and line read as one, then Try it.
                VStack(alignment: .leading, spacing: 4) {
                    Text(entry.title)
                        .font(GS.font(.body, .bold))
                        .foregroundStyle(GS.foreground)
                    Text(entry.detail)
                        .font(GS.font(.subheadline))
                        .foregroundStyle(GS.mutedForeground)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
                if let link = entry.link, let onTry {
                    Button("Try it") { onTry(link) }
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.primary)
                        .buttonStyle(.gsTap)
                        // Six rows each say "Try it": name which one.
                        .accessibilityLabel("Try \(entry.title)")
                        .accessibilityInputLabels(["Try it", entry.title])
                        .accessibilityHint("Opens \(entry.title.lowercased())")
                }
            }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .contain)
    }
}

/// Settings' row: every build's new things, newest first.
struct WhatsNewSettingsRow: View {
    /// Closes Settings before a feature opens.
    let closeSettings: () -> Void

    var body: some View {
        NavigationLink {
            WhatsNewList(closeSettings: closeSettings)
        } label: {
            SettingsLabel(title: "What's new", symbol: "wand.and.stars", subtitle: "Highlights. The update log has everything.")
        }
    }
}

/// Every build's highlights, newest first, with Try it.
struct WhatsNewList: View {
    let closeSettings: () -> Void

    var body: some View {
        SettingsScroll {
            ForEach(WhatsNew.byBuild(), id: \.build) { group in
                SettingsSection("Build \(group.build)") {
                    ForEach(group.entries) { entry in
                        // Settings is already open: those have no Try it here.
                        WhatsNewRow(entry: entry, onTry: entry.link == .settings ? nil : { link in
                            guard case let .link(deepLink) = link else { return }
                            closeSettings()
                            NotificationRouter.shared.pendingLink = deepLink
                        })
                    }
                }
            }
        }
        .scrollContentBackground(.hidden)
        .background(GS.background)
        .navigationTitle("What's new")
        .navigationBarTitleDisplayMode(.inline)
    }
}
