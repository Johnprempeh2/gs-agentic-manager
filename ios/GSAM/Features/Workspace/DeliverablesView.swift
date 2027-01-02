import QuickLook
import QuickLookThumbnailing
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

    /// What the file is, from its content type, else its name.
    var fileType: UTType? {
        contentType.flatMap { UTType(mimeType: $0) }
            ?? originalFilename.flatMap { UTType(filenameExtension: ($0 as NSString).pathExtension) }
    }

    /// Pictures get a real thumbnail.
    var isImage: Bool { openPath != nil && url == nil && fileType?.conforms(to: .image) == true }

    /// The big symbol on a card with no picture: by file type, else by kind.
    var fileSymbol: String {
        if url != nil { return "link" }
        guard let type = fileType else { return Self.kindSymbol(kind) }
        if type.conforms(to: .pdf) { return "doc.richtext" }
        if type.conforms(to: .spreadsheet) || type.conforms(to: .commaSeparatedText) { return "tablecells" }
        if type.conforms(to: .presentation) { return "rectangle.on.rectangle" }
        if type.conforms(to: .movie) { return "film" }
        if type.conforms(to: .image) { return "photo" }
        return Self.kindSymbol(kind)
    }

    /// Where a download is kept, so Quick Look and the thumbnail share it.
    var localFile: URL {
        let ext = fileType?.preferredFilenameExtension
        // Names from the server never leave the folder: no "/" means no "../../".
        func flat(_ part: String) -> String { part.replacingOccurrences(of: "/", with: "-") }
        let name = originalFilename ?? (title + (ext.map { ".\($0)" } ?? ""))
        return PreviewFiles.folder.appending(path: flat(id)).appending(path: flat(name))
    }

    /// A file or a live site opens on the review screen; anything else as its task.
    var opensOnReview: Bool { url != nil || openPath?.hasPrefix("/api/") == true }

    func matches(_ query: String) -> Bool {
        query.isEmpty
            || title.localizedCaseInsensitiveContains(query)
            || (summary ?? "").localizedCaseInsensitiveContains(query)
            || (project?.name ?? "").localizedCaseInsensitiveContains(query)
            || (issue?.identifier ?? "").localizedCaseInsensitiveContains(query)
    }
}

/// Deliverables: a two-column grid of thumbnails, filtered by kind. A file
/// or a live site opens on the review screen, anything else as its task.
struct WSDeliverablesView: View {
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    @State private var model: WorkspaceListModel<WSDeliverable>
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var search = ""
    @State private var kind = ""
    @State private var link: AppLink?
    /// A file or site open on the full-screen review.
    @State private var reviewing: WSLink<WSDeliverable>?
    @State private var toast: String?
    @FocusState private var searchFocused: Bool

    init(session: Session, onSessionEnded: @escaping @MainActor () -> Void) {
        self.session = session
        self.onSessionEnded = onSessionEnded
        _model = State(initialValue: .deliverables(session: session, onSessionEnded: onSessionEnded))
    }

    private var query: String { search.trimmingCharacters(in: .whitespaces) }
    private var visible: [WSLink<WSDeliverable>] { model.all.filter { $0.item.matches(query) } }

    private var noMatch: Bool {
        guard case .loaded = model.state else { return false }
        return !model.isOff && visible.isEmpty && !(query.isEmpty && kind.isEmpty)
    }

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
                if noMatch { GSNoMatch(title: "No deliverables match") }
                // One column at accessibility sizes, so titles have room to wrap.
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: typeSize.isAccessibilitySize ? 1 : 2), spacing: 12) {
                    ForEach(visible) { link in
                        Button { open(link) } label: {
                            WSDeliverableCard(deliverable: link.item, company: session.companies.count > 1 ? link.company.name : nil)
                        }
                        .buttonStyle(WSPressStyle())
                        .disabled(!link.item.canOpen)
                        .contextMenu { AskAboutButton(AskAbout.deliverable(link)) }
                    }
                }
                .padding(.horizontal, 16)
                .animation(.snappy, value: visible.map(\.id))
            }
            .padding(.bottom, 24)
        }
        .gsScrollEdgeFade()
        .scrollDismissesKeyboard(.immediately)
        .gsRefreshable { await model.load() }
        .overlay {
            WSListOverlay(
                model: model, noun: "deliverables", isEmpty: visible.isEmpty && !noMatch, isFiltered: false,
                emptySymbol: "shippingbox", emptyMessage: "Reports, decks and proposals your agents finish show here.",
                ask: .deliverable(session)
            )
            .padding(.top, 120)
        }
        .task(id: kind) {
            model.filter = kind.isEmpty ? nil : kind
            await model.load()
        }
        // Pushed: Today's stack already opens tasks and chats.
        .appLink($link, session: session, onSessionEnded: onSessionEnded, push: true)
        .fullScreenCover(item: $reviewing) { target in
            ReviewView(model: ReviewModel(company: target.company, deliverable: target.item, session: session, onSessionEnded: onSessionEnded)) { message in
                toast = message
                Task { await model.load() }
            }
        }
        .reviewToast($toast)
    }

    /// A file or site opens on the review screen; anything else as its task.
    private func open(_ target: WSLink<WSDeliverable>) {
        let item = target.item
        if item.opensOnReview {
            reviewing = target
        } else if let issue = item.issue {
            Task { try? await session.client.wsMarkDeliverableOpened(companyId: target.company.id, id: item.id) }
            link = .task(prefix: target.company.issuePrefix, id: issue.id)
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
    @Environment(\.displayScale) private var displayScale
    @State private var thumbnail: UIImage?

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ZStack {
                if let thumbnail {
                    Rectangle().fill(GS.muted)
                    Image(uiImage: thumbnail)
                        .resizable()
                        .scaledToFill()
                } else {
                    // No picture: the file type's symbol on a glass tile over a
                    // wash in the kind's own tint.
                    LinearGradient(colors: [tint.opacity(0.95), tint.opacity(0.55)], startPoint: .topLeading, endPoint: .bottomTrailing)
                    Image(systemName: deliverable.fileSymbol)
                        .font(.system(size: 26, weight: .medium))
                        .foregroundStyle(ink)
                        .dynamicTypeSize(.large)
                        .frame(width: 56, height: 56)
                        .gsGlass(cornerRadius: 16)
                        .padding(.top, 18)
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
                    // Read out with the card; capped so it never covers the picture.
                    .dynamicTypeSize(...DynamicTypeSize.xLarge)
            }
            .accessibilityHidden(true)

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
                        .gsLineLimit(1)
                }
                Spacer(minLength: 0)
                GSAdaptiveStack(spacing: 6) {
                    if let stage = deliverable.stageParts {
                        HStack(spacing: 6) {
                            Image(systemName: stage.symbol).foregroundStyle(stage.color)
                            Text(stage.label)
                        }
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
        // Runs as the card scrolls into view: the grid is lazy.
        .task(id: deliverable.id) { await loadThumbnail() }
    }

    private var tint: Color { AvatarTint.fill(for: deliverable.kind ?? "other") }
    private var ink: Color { AvatarTint.ink(for: deliverable.kind ?? "other") }

    /// The site's screenshot, else the picture itself, else a Quick Look
    /// thumbnail of a file already downloaded. Never downloads other files.
    private func loadThumbnail() async {
        if let client, let path = deliverable.screenshotPath ?? (deliverable.isImage ? deliverable.openPath : nil) {
            thumbnail = await AvatarCache.shared.image(path: path, client: client, maxSide: 600)
            return
        }
        let file = deliverable.localFile
        guard FileManager.default.fileExists(atPath: file.path()) else { return }
        let request = QLThumbnailGenerator.Request(fileAt: file, size: CGSize(width: 300, height: 208), scale: displayScale, representationTypes: .thumbnail)
        thumbnail = try? await QLThumbnailGenerator.shared.generateBestRepresentation(for: request).uiImage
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
