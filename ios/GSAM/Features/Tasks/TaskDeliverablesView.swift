import QuickLook
import SwiftUI

/// The task's deliverables under its card: work products, documents and
/// files, newest kinds first. A tap opens each where it reads best.
struct TaskDeliverablesSection: View {
    let model: TaskDeliverablesModel
    let company: Company
    /// Ids to names, for who made each one.
    let names: [String: String]

    static let anchor = "task-deliverables"

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(model.isLoading ? "Deliverables" : "Deliverables · \(model.items.count)")
                .font(GS.font(.headline, .bold))
                .foregroundStyle(GS.foreground)
                .accessibilityAddTraits(.isHeader)
            content
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(GS.card))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(GS.border))
        .id(Self.anchor)
    }

    @ViewBuilder
    private var content: some View {
        if model.isLoading {
            ForEach(0 ..< 2, id: \.self) { _ in TaskDeliverableButton.skeleton }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("Loading deliverables")
        } else {
            if model.items.isEmpty, model.problem == nil {
                Label("No deliverables yet", systemImage: "shippingbox")
                    .font(GS.font(.subheadline))
                    .foregroundStyle(GS.mutedForeground)
            }
            ForEach(model.items) { item in
                TaskDeliverableButton(item: item, issueId: model.issueId, company: company, names: names,
                                      session: model.session, onSessionEnded: model.onSessionEnded)
            }
            if let problem = model.problem {
                VStack(alignment: .leading, spacing: 6) {
                    Label(problem, systemImage: "exclamationmark.triangle.fill")
                        .font(GS.font(.footnote, .medium))
                        .foregroundStyle(GS.destructive)
                    TryAgainButton { await model.load() }
                        .font(GS.font(.subheadline, .semibold))
                        .foregroundStyle(GS.primary)
                        .buttonStyle(.gsTap)
                }
            }
        }
    }
}

/// One deliverable as a row that opens it where it reads best: a deliverable
/// on the review screen, a file in Quick Look, a document as Markdown, a
/// link in the browser. Used by the task and by its project.
struct TaskDeliverableButton: View {
    let item: TaskDeliverable
    let issueId: String
    let company: Company
    let names: [String: String]
    let session: Session
    let onSessionEnded: @MainActor () -> Void
    /// Goes before the kind in the caption (the task's key, on a project).
    var context: String?
    @Environment(\.gsamClient) private var client
    @Environment(\.openURL) private var openURL
    @State private var quickLook: URL?
    /// HTML deliverables open in the safe HTML viewer (no scripts, own folder only).
    @State private var htmlFile: ChatAttachment?
    @State private var document: TaskDocument?
    @State private var reviewing: WSDeliverable?
    @State private var opening = false
    @State private var failure: String?

    var body: some View {
        Button { open() } label: { row }
            .buttonStyle(.plain)
            .disabled(!canOpen)
            .accessibilityElement(children: .combine)
            .accessibilityLabel("\(item.title), \(subtitle)")
            .accessibilityHint(canOpen ? "Opens it" : "Nothing to open")
            .quickLookPreview($quickLook)
            .filePreview(item: $htmlFile)
            .sheet(item: $document) { TaskDocumentSheet(document: $0, issueId: issueId, client: session.client) }
            .fullScreenCover(item: $reviewing) { deliverable in
                ReviewView(model: ReviewModel(company: company, deliverable: deliverable, session: session, onSessionEnded: onSessionEnded))
            }
            .sensoryFeedback(.warning, trigger: failure) { _, new in new != nil }
            .alert("Could not open it", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(failure ?? "")
            }
    }

    private var row: some View {
        HStack(spacing: 12) {
            TaskDeliverableIcon(item: item)
            VStack(alignment: .leading, spacing: 2) {
                Text(item.title)
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.foreground)
                    .gsLineLimit(2)
                    .multilineTextAlignment(.leading)
                Text(subtitle)
                    .font(GS.font(.caption))
                    .foregroundStyle(GS.mutedForeground)
                    .gsLineLimit(2)
            }
            Spacer(minLength: 0)
            if opening {
                ProgressView().controlSize(.small)
            } else if canOpen {
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(GS.mutedForeground)
                    .accessibilityHidden(true)
            }
        }
        .frame(minHeight: 44)
        .contentShape(Rectangle())
    }

    static var skeleton: some View {
        HStack(spacing: 12) {
            RoundedRectangle(cornerRadius: 10, style: .continuous).fill(GS.muted).frame(width: 44, height: 44)
            VStack(alignment: .leading, spacing: 6) {
                Capsule().fill(GS.muted).frame(width: 180, height: 12)
                Capsule().fill(GS.muted).frame(width: 110, height: 10)
            }
        }
        .redacted(reason: .placeholder)
    }

    private var author: String? {
        if let id = item.agentId { return names[id] ?? "An agent" }
        if let id = item.userId { return names[id] ?? "A person" }
        if case let .workProduct(product) = item.source, let provider = product.provider, provider != "paperclip" {
            return provider == "github" ? "GitHub" : provider.capitalized
        }
        return nil
    }

    private var subtitle: String {
        var parts = [context, item.kind].compactMap { $0 }
        if let author { parts.append(author) }
        if let date = item.date { parts.append(date.formatted(.relative(presentation: .named, unitsStyle: .abbreviated))) }
        return parts.joined(separator: " · ")
    }

    private var canOpen: Bool {
        switch item.source {
        case .document, .file: true
        case let .workProduct(product): product.type == "deliverable" || item.filePath != nil || link(product) != nil
        }
    }

    /// A work product's own link, on the web only (never a script or file URL).
    private func link(_ product: TaskWorkProduct) -> URL? {
        guard let url = product.url.flatMap({ URL(string: $0, relativeTo: session.client.baseURL)?.absoluteURL }),
              ["http", "https"].contains(url.scheme?.lowercased() ?? "")
        else { return nil }
        return url
    }

    private func open() {
        switch item.source {
        case let .document(doc):
            document = doc
        case .file:
            preview()
        case let .workProduct(product):
            if product.type == "deliverable" {
                load { try await client?.wsDeliverable(companyId: company.id, id: product.id) } done: { reviewing = $0 }
            } else if item.filePath != nil {
                preview()
            } else if let url = link(product) {
                openURL(url)
            }
        }
    }

    /// Downloads the file with the sign-in and opens it in Quick Look;
    /// HTML goes to the safe HTML viewer instead.
    private func preview() {
        guard let path = item.filePath else { return }
        if item.fileType?.conforms(to: .html) == true {
            htmlFile = ChatAttachment(id: item.id, issueCommentId: nil, contentType: "text/html", byteSize: nil, originalFilename: item.title, contentPath: path)
            return
        }
        let item = item
        load { () -> URL? in
            guard let client else { return nil }
            let data = try await client.imageData(path: path)
            func flat(_ part: String) -> String { part.replacingOccurrences(of: "/", with: "-") }
            var name = flat(item.title)
            if (name as NSString).pathExtension.isEmpty, let ext = item.fileType?.preferredFilenameExtension { name += ".\(ext)" }
            let folder = PreviewFiles.folder.appending(path: "task-files").appending(path: flat(item.id))
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let url = folder.appending(path: name)
            try data.write(to: url)
            return url
        } done: { quickLook = $0 }
    }

    private func load<T>(_ work: @escaping () async throws -> T?, done: @escaping (T) -> Void) {
        guard !opening else { return }
        opening = true
        Task {
            defer { opening = false }
            do {
                if let value = try await work() { done(value) } else { failure = GSAMError.cannotReach.localizedDescription }
            } catch GSAMError.signedOut {
                onSessionEnded()
            } catch {
                failure = error.localizedDescription
            }
        }
    }
}

/// A picture's thumbnail, else the type's symbol on a tinted tile.
private struct TaskDeliverableIcon: View {
    let item: TaskDeliverable
    @Environment(\.gsamClient) private var client
    @State private var thumbnail: UIImage?
    @ScaledMetric(relativeTo: .subheadline) private var side: CGFloat = 44

    var body: some View {
        ZStack {
            if let thumbnail {
                Image(uiImage: thumbnail).resizable().scaledToFill()
            } else {
                AvatarTint.fill(for: item.kind).opacity(0.9)
                Image(systemName: item.symbol)
                    .font(.system(size: side * 0.42, weight: .semibold))
                    .foregroundStyle(AvatarTint.ink(for: item.kind))
            }
        }
        .frame(width: side, height: side)
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .accessibilityHidden(true)
        .task(id: item.id) {
            guard item.isImage, let path = item.filePath, let client else { return }
            thumbnail = await AvatarCache.shared.image(path: path, client: client, maxSide: 200)
        }
    }
}

/// A document of the task (its plan, say), set as Markdown.
struct TaskDocumentSheet: View {
    let document: TaskDocument
    let issueId: String
    let client: GSAMClient
    /// The version to show; the newest when nil.
    var revisionId: String? = nil
    @Environment(\.dismiss) private var dismiss
    @State private var body_: String?
    @State private var failure: String?
    /// The server answered, but no longer has the version asked for.
    @State private var isMissing = false

    var body: some View {
        NavigationStack {
            ScrollView {
                Group {
                    if let text = body_ ?? document.body {
                        if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                            Text("This document is empty.").foregroundStyle(GS.mutedForeground)
                        } else {
                            RichTextView(blocks: RichText.blocks(text))
                                .textSelection(.enabled)
                        }
                    } else if isMissing {
                        GSEmptyState(title: "The exact change is missing", symbol: "doc.questionmark",
                                     message: "GSAM no longer has the version this question is about. Before you say yes, ask the agent to send the question again.")
                            .frame(maxWidth: .infinity)
                    } else if let failure {
                        GSEmptyState(title: "Could not load it", symbol: "wifi.exclamationmark", message: failure) {
                            TryAgainButton(load).buttonStyle(.bordered).tint(GS.primary)
                        }
                        .frame(maxWidth: .infinity)
                    } else {
                        ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                    }
                }
                .font(GS.font(.body))
                .foregroundStyle(GS.foreground)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(16)
            }
            .background(GS.background)
            .navigationTitle(document.title.flatMap { $0.isEmpty ? nil : $0 } ?? document.key.capitalized)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .task { await load() }
        }
    }

    private func load() async {
        guard document.body == nil else { return }
        do {
            if let revisionId {
                body_ = try await client.taskDocumentText(issueId: issueId, key: document.key, revisionId: revisionId)
                isMissing = body_ == nil
            } else {
                body_ = try await client.taskDocument(issueId: issueId, key: document.key).body ?? ""
            }
        } catch {
            failure = error.localizedDescription
        }
    }
}
