import QuickLook
import SwiftUI
import UniformTypeIdentifiers

extension WSDeliverable {
    static let kinds = ["report", "brief", "plan", "deck", "proposal", "email", "mockup", "prototype", "other"]

    static func kindLabel(_ kind: String?) -> String {
        guard let kind, !kind.isEmpty else { return "Other" }
        return kind.prefix(1).uppercased() + kind.dropFirst()
    }

    static func kindSymbol(_ kind: String?) -> String {
        switch kind {
        case "report": "doc.text"
        case "brief": "doc.plaintext"
        case "plan": "list.bullet.clipboard"
        case "deck": "rectangle.on.rectangle.angled"
        case "proposal": "signature"
        case "email": "envelope"
        case "mockup": "paintbrush"
        case "prototype": "iphone"
        default: "doc"
        }
    }

    var stageParts: (label: String, symbol: String, color: Color)? {
        switch stage {
        case "draft": ("Draft", "pencil.circle", GS.status("backlog"))
        case "in_review": ("In review", "eye.circle", GS.status("in_review"))
        case "approved": ("Approved", "checkmark.circle.fill", GS.status("in_progress"))
        case "delivered": ("Delivered", "paperplane.circle.fill", GS.status("done"))
        default: nil
        }
    }

    func matches(_ query: String) -> Bool {
        query.isEmpty
            || title.localizedCaseInsensitiveContains(query)
            || (summary ?? "").localizedCaseInsensitiveContains(query)
            || (project?.name ?? "").localizedCaseInsensitiveContains(query)
            || (issue?.identifier ?? "").localizedCaseInsensitiveContains(query)
    }
}

/// Deliverables: a two-column grid of thumbnails, filtered by kind. A file
/// opens in Quick Look, a live site in Safari, anything else as its task.
struct WSDeliverablesView: View {
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var model: WorkspaceListModel<WSDeliverable>
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var search = ""
    @State private var kind = ""
    @State private var link: AppLink?
    @State private var preview: URL?
    @State private var opening: String?
    @State private var openError: String?
    @FocusState private var searchFocused: Bool

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        _model = State(initialValue: .deliverables(session: session, onSessionEnded: onSessionEnded))
    }

    private var query: String { search.trimmingCharacters(in: .whitespaces) }
    private var visible: [WSLink<WSDeliverable>] { model.all.filter { $0.item.matches(query) } }

    private var chips: [WSChips.Chip] {
        [.init(id: "", label: "All")] + WSDeliverable.kinds.map {
            .init(id: $0, label: WSDeliverable.kindLabel($0), symbol: WSDeliverable.kindSymbol($0))
        }
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 12) {
                SearchField(text: $search, prompt: "Search deliverables", focused: $searchFocused)
                    .padding(.horizontal, 16)
                WSChips(chips: chips, selection: $kind)
                // One column at accessibility sizes, so titles have room to wrap.
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: typeSize.isAccessibilitySize ? 1 : 2), spacing: 12) {
                    ForEach(visible) { link in
                        Button { open(link) } label: {
                            WSDeliverableCard(deliverable: link.item, company: session.companies.count > 1 ? link.company.name : nil)
                        }
                        .buttonStyle(WSPressStyle())
                        .overlay { if opening == link.id { ProgressView() } }
                        .disabled(!link.item.canOpen || opening != nil)
                    }
                }
                .padding(.horizontal, 16)
                .animation(.snappy, value: visible.map(\.id))
            }
            .padding(.bottom, 24)
        }
        .scrollDismissesKeyboard(.immediately)
        .refreshable { await model.load() }
        .overlay {
            WSListOverlay(
                model: model, noun: "deliverables", isEmpty: visible.isEmpty, isFiltered: !query.isEmpty || !kind.isEmpty,
                emptySymbol: "shippingbox", emptyMessage: "Reports, decks and proposals your agents finish show here."
            )
            .padding(.top, 120)
        }
        .task(id: kind) {
            model.filter = kind.isEmpty ? nil : kind
            await model.load()
        }
        // Pushed: Today's stack already opens tasks and chats.
        .appLink($link, session: session, onSessionEnded: onSessionEnded, push: true)
        .quickLookPreview($preview)
        .alert("Could not open it", isPresented: Binding(get: { openError != nil }, set: { if !$0 { openError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(openError ?? "")
        }
    }

    private func open(_ target: WSLink<WSDeliverable>) {
        let item = target.item
        let client = session.client
        Task { try? await client.wsMarkDeliverableOpened(companyId: target.company.id, id: item.id) }
        if let site = item.url {
            link = AppLink(href: site, server: client.baseURL)
        } else if let path = item.openPath, path.hasPrefix("/api/") {
            Task { await download(item, path: path) }
        } else if let issue = item.issue {
            link = .task(prefix: target.company.issuePrefix, id: issue.id)
        }
    }

    /// Fetches the file with the sign-in and shows it in Quick Look.
    private func download(_ item: WSDeliverable, path: String) async {
        opening = item.id
        defer { opening = nil }
        do {
            let data = try await session.client.imageData(path: path)
            let ext = item.contentType.flatMap { UTType(mimeType: $0)?.preferredFilenameExtension }
            let name = item.originalFilename ?? (item.title.replacingOccurrences(of: "/", with: "-") + (ext.map { ".\($0)" } ?? ""))
            let folder = FileManager.default.temporaryDirectory.appending(path: item.id)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let file = folder.appending(path: name)
            try data.write(to: file)
            preview = file
        } catch {
            openError = error.localizedDescription
        }
    }
}

private struct WSPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}

struct WSDeliverableCard: View {
    let deliverable: WSDeliverable
    var company: String?
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.gsamClient) private var client
    @State private var thumbnail: UIImage?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if deliverable.screenshotPath != nil {
                ZStack {
                    Rectangle().fill(GS.muted)
                    if let thumbnail {
                        Image(uiImage: thumbnail)
                            .resizable()
                            .scaledToFill()
                    }
                }
                .frame(height: 104)
                .frame(maxWidth: .infinity)
                .clipped()
                .overlay(alignment: .topLeading) {
                    kindLabel
                        .padding(.horizontal, 8)
                        .padding(.vertical, 4)
                        .background(Capsule().fill(GS.card.opacity(0.92)))
                        .padding(8)
                }
                .accessibilityHidden(true)
            } else {
                // No picture: a slim tinted band with the kind, not a big
                // placeholder that crowds out the title.
                kindLabel
                    .padding(.horizontal, 10)
                    .frame(maxWidth: .infinity, minHeight: 56, alignment: .leading)
                    .background(GS.primary.opacity(0.08))
                    .accessibilityHidden(true)
            }

            VStack(alignment: .leading, spacing: 5) {
                Text(deliverable.title)
                    .font(GS.font(size: 14, .bold, relativeTo: .subheadline))
                    .foregroundStyle(GS.foreground)
                    .multilineTextAlignment(.leading)
                    .lineLimit(typeSize.isAccessibilitySize ? nil : 3)
                    .fixedSize(horizontal: false, vertical: true)
                if let context = deliverable.project?.name ?? company {
                    Text(context)
                        .font(GS.font(.caption))
                        .foregroundStyle(GS.mutedForeground)
                        .lineLimit(1)
                }
                Spacer(minLength: 0)
                HStack(spacing: 6) {
                    if let stage = deliverable.stageParts {
                        Image(systemName: stage.symbol).foregroundStyle(stage.color)
                        Text(stage.label)
                    }
                    Spacer(minLength: 0)
                    if let updated = deliverable.updatedAt {
                        Text(updated, format: .relative(presentation: .named, unitsStyle: .abbreviated))
                    }
                }
                .font(GS.font(size: 11, .medium, relativeTo: .caption2))
                .foregroundStyle(GS.mutedForeground)
                .lineLimit(1)
            }
            .padding(10)
            .frame(maxWidth: .infinity, minHeight: 100, alignment: .topLeading)
        }
        .background(GS.card)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(GS.border))
        .accessibilityElement(children: .combine)
        .accessibilityLabel(accessibilityText)
        .accessibilityHint(deliverable.canOpen ? "Opens it" : "Nothing to open yet")
        .task(id: deliverable.screenshotPath) {
            guard let path = deliverable.screenshotPath, let client else { return }
            thumbnail = await AvatarCache.shared.image(path: path, client: client)
        }
    }

    private var kindLabel: some View {
        Label(WSDeliverable.kindLabel(deliverable.kind), systemImage: WSDeliverable.kindSymbol(deliverable.kind))
            .font(GS.font(size: 12, .semibold, relativeTo: .caption))
            .foregroundStyle(GS.foreground)
            .lineLimit(1)
    }

    private var accessibilityText: String {
        var parts = [WSDeliverable.kindLabel(deliverable.kind), deliverable.title]
        if let project = deliverable.project?.name { parts.append(project) }
        if let stage = deliverable.stageParts { parts.append(stage.label) }
        return parts.joined(separator: ", ")
    }
}
