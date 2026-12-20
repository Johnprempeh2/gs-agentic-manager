import Foundation
import Observation
import UniformTypeIdentifiers

/// How a deliverable is shown on the review screen.
enum ReviewPreviewKind: Equatable, Sendable {
    case pdf, image, markdown, text
    /// A live site: opened in Safari inside the app.
    case link
    /// Anything else: Quick Look.
    case other

    /// From the file's content type, else its name; a URL with no file is a link.
    static func detect(contentType: String?, filename: String?, isLink: Bool = false) -> ReviewPreviewKind {
        if isLink { return .link }
        let ext = filename.map { ($0 as NSString).pathExtension.lowercased() } ?? ""
        let mime = contentType?.split(separator: ";").first.map { $0.trimmingCharacters(in: .whitespaces).lowercased() } ?? ""
        if ["md", "markdown"].contains(ext) || mime == "text/markdown" || mime == "text/x-markdown" { return .markdown }
        let type = (mime.isEmpty ? nil : UTType(mimeType: mime)) ?? (ext.isEmpty ? nil : UTType(filenameExtension: ext))
        guard let type else { return .other }
        if type.conforms(to: .pdf) { return .pdf }
        if type.conforms(to: .image) { return .image }
        // HTML and other rich text go to Quick Look, which renders them.
        if type.conforms(to: .html) { return .other }
        if type.conforms(to: .plainText) || type.conforms(to: .json) || type == .commaSeparatedText { return .text }
        return .other
    }
}

extension WSDeliverable {
    var previewKind: ReviewPreviewKind {
        ReviewPreviewKind.detect(contentType: contentType, filename: originalFilename, isLink: url != nil)
    }
}

extension DecisionCard {
    /// The review row that carries what the agent handed over, as the
    /// website's `decisionCardReviewItem`, else any review row.
    var reviewItem: Item? {
        let rows = (items ?? []).filter { $0.sourceKind == "review" }
        return rows.first { $0.detail?.kind == "review" } ?? rows.first
    }

    /// The card's own verdicts; the server only adds them for the reviewer it waits on.
    var approveAction: DecisionCardAction? { actions.first { $0.id == "approve" && $0.type == "request" && $0.disabledReason == nil } }
    var requestChangesAction: DecisionCardAction? {
        actions.first { $0.id == "request_changes" && $0.type == "request" && $0.disabledReason == nil }
    }

    /// A review card opens the review screen instead of a bare Approve,
    /// everywhere: Decisions, Today, Triage, alerts, widgets and Siri (ReviewCard, the one rule).
    var opensReview: Bool {
        ReviewCard.opensReview(
            kind: kind, hasReviewItem: reviewItem != nil, hasTask: task != nil,
            verdictIds: [approveAction, requestChangesAction].compactMap { $0?.id }
        )
    }

    /// The app's own Review button for a review card: opens the review screen, sends nothing.
    static let reviewActionId = "review_deliverable"
}

extension DecisionCardAction {
    static let review = DecisionCardAction(
        id: DecisionCard.reviewActionId, label: "Review", description: "Look at the work, then approve it or ask for changes",
        recommended: true, disabledReason: nil, type: "review", requests: [], href: nil, input: nil
    )
}

/// The full-screen review: a deliverable, the review card that decides it,
/// or both. Approve and Request changes are the card's own requests, as the
/// website sends them (PATCH the task, or the stalled-review decision).
@MainActor
@Observable
final class ReviewModel {
    let company: Company
    private(set) var deliverable: WSDeliverable?
    private(set) var decision: CompanyDecision?
    /// The file, saved for PDFKit or Quick Look.
    private(set) var file: URL?
    private(set) var fileText: String?
    /// The task's screenshots: its pictures, as attachments, artifacts and
    /// the card's own, once each. Shown under the work, or as it.
    private(set) var screenshots: [ChatAttachment] = []
    private(set) var isLoading = true
    private(set) var previewError: String?
    private(set) var working = false
    var actionError: String?

    @ObservationIgnored let session: Session
    @ObservationIgnored let onSessionEnded: @MainActor () -> Void

    init(company: Company, deliverable: WSDeliverable? = nil, decision: CompanyDecision? = nil,
         session: Session, onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.company = company
        self.deliverable = deliverable
        self.decision = decision
        self.session = session
        self.onSessionEnded = onSessionEnded
    }

    var card: DecisionCard? { decision?.card }
    var taskTitle: String? { card?.task?.title ?? deliverable?.issue?.title }
    var taskIdentifier: String? { card?.task?.identifier ?? deliverable?.issue?.identifier }
    var taskHref: String? {
        if let href = card?.task?.href { return href }
        guard let id = deliverable?.issue?.identifier ?? deliverable?.issue?.id else { return nil }
        return "/\(company.issuePrefix ?? "")/issues/\(id)"
    }
    var title: String { deliverable?.title ?? card?.title ?? "Review" }
    var agentName: String? { deliverable?.createdByAgent?.name ?? card?.waiting?.name }
    var versionLabel: String? {
        guard let version = deliverable?.version, (deliverable?.versionCount ?? version) > 1 || version > 1 else { return nil }
        return "Version \(version)"
    }
    /// What the agent says about it: its hand-off, else the deliverable's summary.
    var agentNote: String? {
        let detail = card?.reviewItem?.detail
        let note = detail?.lastUpdate?.excerpt ?? deliverable?.summary ?? detail?.summaryExcerpt
        return note.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }
    }
    var workProduct: DecisionCard.Item.Detail.WorkProduct? { card?.reviewItem?.detail?.workProduct }
    var previewKind: ReviewPreviewKind? { deliverable?.previewKind }
    var canDecide: Bool { card?.approveAction != nil || card?.requestChangesAction != nil }

    /// Finds what the screen was opened without: the deliverable for a card,
    /// the waiting review card for a deliverable. Then fetches the file.
    func load() async {
        isLoading = true
        defer { isLoading = false }
        let client = session.client
        do {
            if decision == nil, let issueId = deliverable?.issue?.id {
                let feed = try await client.decisionsFeed(companyId: company.id)
                decision = Self.reviewCard(in: feed.cards, issueId: issueId)
                    .map { CompanyDecision(company: company, card: $0, agents: feed.assignableAgents) }
            }
            if deliverable == nil, let issueId = card?.task?.id {
                let page = try await client.wsDeliverables(companyId: company.id)
                deliverable = Self.newest(page.deliverables, issueId: issueId)
            }
        } catch GSAMError.signedOut {
            onSessionEnded()
            return
        } catch is CancellationError {
            return
        } catch {
            // The preview still shows; only the missing half is lost.
        }
        if let item = deliverable {
            let companyId = company.id
            Task { try? await client.wsMarkDeliverableOpened(companyId: companyId, id: item.id) }
        }
        async let shots: Void = fetchScreenshots()
        await fetchFile()
        await shots
    }

    private func fetchScreenshots() async {
        let cardImages = card?.previewAttachments ?? []
        screenshots = Self.screenshots(attachments: [], products: [], cardImages: cardImages, excluding: deliverable?.openPath)
        guard let issueId = card?.task?.id ?? deliverable?.issue?.id else { return }
        let client = session.client
        // Either list may fail on its own; the pictures from the other still show.
        async let attachments = try? client.attachments(issueId: issueId)
        async let products = try? client.taskWorkProducts(issueId: issueId)
        let (files, artifacts) = await (attachments ?? [], products ?? [])
        screenshots = Self.screenshots(attachments: files, products: artifacts, cardImages: cardImages, excluding: deliverable?.openPath)
    }

    /// Every picture once: an artifact names its attachment, a card picture
    /// its asset, and the handed-over file is already shown above.
    nonisolated static func screenshots(attachments: [ChatAttachment], products: [TaskWorkProduct],
                                        cardImages: [ChatAttachment], excluding shown: String?) -> [ChatAttachment] {
        var seen = Set(shown.map { [$0] } ?? [])
        var result: [ChatAttachment] = []
        func add(_ file: ChatAttachment, keys: [String?]) {
            let keys = keys.compactMap { $0 } + [file.contentPath]
            guard file.isImage, !keys.contains(where: seen.contains) else { return }
            seen.formUnion(keys)
            result.append(file)
        }
        for file in attachments {
            add(file, keys: ["attachment:\(file.id)", file.assetId.map { "asset:\($0)" }])
        }
        for product in products {
            guard let path = product.meta("contentPath") ?? product.meta("openPath") else { continue }
            let attachmentId = product.meta("attachmentId")
            let file = ChatAttachment(id: attachmentId ?? "product-\(product.id)", issueCommentId: nil,
                                      contentType: product.meta("contentType") ?? "", byteSize: nil,
                                      originalFilename: product.meta("originalFilename") ?? product.title, contentPath: path)
            add(file, keys: [attachmentId.map { "attachment:\($0)" }])
        }
        for file in cardImages {
            let assetId = file.id.hasPrefix("asset-") ? String(file.id.dropFirst(6)) : nil
            add(file, keys: [assetId.map { "asset:\($0)" }])
        }
        return result
    }

    nonisolated static func reviewCard(in cards: [DecisionCard], issueId: String) -> DecisionCard? {
        cards.first { $0.task?.id == issueId && $0.opensReview && $0.atDesk == nil }
    }

    nonisolated static func newest(_ deliverables: [WSDeliverable], issueId: String) -> WSDeliverable? {
        deliverables.filter { $0.issue?.id == issueId }
            .max { ($0.updatedAt ?? .distantPast) < ($1.updatedAt ?? .distantPast) }
    }

    private func fetchFile() async {
        guard let item = deliverable, item.url == nil, let path = item.openPath, path.hasPrefix("/api/") else { return }
        do {
            let data = try await session.client.imageData(path: path)
            let local = item.localFile
            try FileManager.default.createDirectory(at: local.deletingLastPathComponent(), withIntermediateDirectories: true)
            try data.write(to: local)
            if item.previewKind == .markdown || item.previewKind == .text {
                fileText = String(decoding: data, as: UTF8.self)
            }
            file = local
        } catch {
            previewError = error.localizedDescription
        }
    }

    /// Approves with the card's own request. The caller asks Face ID first.
    func approve() async -> Bool {
        guard let action = card?.approveAction else { return false }
        return await run(action, value: nil)
    }

    /// Sends the task back with `note`, in the field the card names.
    func requestChanges(note: String) async -> Bool {
        let note = note.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let action = card?.requestChangesAction, !note.isEmpty else { return false }
        return await run(action, value: note)
    }

    private func run(_ action: DecisionCardAction, value: String?) async -> Bool {
        guard !working else { return false }
        working = true
        defer { working = false }
        do {
            try await session.client.run(action, value: value)
            NotificationRouter.shared.decided += 1
            return true
        } catch GSAMError.signedOut {
            onSessionEnded()
            return false
        } catch {
            actionError = "\(action.label) did not go through. \(error.localizedDescription)"
            return false
        }
    }
}
