import Foundation
import Observation
import UIKit

/// The decisions a chat's agent (or its task) is waiting on, decided in the
/// chat with the Decisions tab's own send path: the Undo hold, the request
/// ids, the held-card guard and the Face ID gate.
@MainActor
@Observable
final class ChatActionsModel {
    /// "You approved · 16:20": what was decided and when; `sending` while Undo is up.
    struct Receipt: Equatable {
        let verb: String
        let at: Date
        var sending = false

        var line: String { "You \(verb) · \(at.formatted(date: .omitted, time: .shortened))" }
    }

    var conversation: Conversation
    /// This company's feed only, through the Decisions model (InFlightGETs, Freshness, hold, retry ids).
    let decisions: DecisionsModel
    let gate: DecisionGate
    /// A card action that needs typing, or the Answer sheet.
    var pending: DecisionsView.PendingInput?
    /// A review card open on the full-screen review.
    var reviewing: CompanyDecision?
    /// A link a card opens; the chat's presenter takes it.
    var link: AppLink?
    private(set) var receipts: [CompanyDecision.ID: Receipt] = [:]
    /// Decided here: they stay in the thread as receipts after the feed drops them.
    private var decided: [CompanyDecision] = []
    @ObservationIgnored private var lastReviewed: CompanyDecision?
    /// Nothing sends while the iPhone is locked. Tests replace it.
    @ObservationIgnored var isUnlocked: @MainActor () -> Bool = { UIApplication.shared.isProtectedDataAvailable }
    @ObservationIgnored var refreshInterval: Duration = .seconds(3)

    init(session: Session, conversation: Conversation, authenticator: any DeviceAuthenticator = SystemAuthenticator(),
         onSessionEnded: @escaping @MainActor () -> Void = {}) {
        self.conversation = conversation
        let scoped = Session(client: session.client, account: session.account, companies: [conversation.company])
        decisions = DecisionsModel(session: scoped, onSessionEnded: onSessionEnded)
        gate = DecisionGate(authenticator: authenticator)
    }

    var session: Session { decisions.session }

    /// Pending cards that belong here, and receipts for those decided here.
    var shown: [CompanyDecision] {
        let open = decisions.phoneCards.filter { Self.belongs($0, to: conversation) && receipts[$0.id] == nil }
        return open + decided.filter { receipts[$0.id] != nil }
    }

    /// The cards raised in `[after, before)`, oldest first, to sit between two messages.
    func cards(after: Date, before: Date) -> [CompanyDecision] {
        shown.filter { (after ..< before).contains($0.card.waitingSinceOrActivity) }
            .sorted { $0.card.waitingSinceOrActivity < $1.card.waitingSinceOrActivity }
    }

    func receipt(for decision: CompanyDecision) -> Receipt? { receipts[decision.id] }

    /// The agent's last message is spoken for: its card waits under it, or you
    /// answered one since. Suggested replies would answer the wrong thing.
    func answers(messageAt date: Date) -> Bool {
        // A card is raised a moment before or after the message that explains it.
        shown.contains { receipts[$0.id].map { $0.at >= date } ?? ($0.card.waitingSinceOrActivity >= date.addingTimeInterval(-120)) }
    }
    /// The last one decided here, once it is sent and the agent can go on.
    func isLatestAnswer(_ decision: CompanyDecision) -> Bool {
        guard decided.last?.id == decision.id, let receipt = receipts[decision.id], !receipt.sending else { return false }
        return ["answered", "approved"].contains(receipt.verb)
    }

    func isHeld(_ decision: CompanyDecision) -> Bool { decisions.held?.decision.id == decision.id }

    /// A card is this chat's when this chat's agent raised it or recommends it,
    /// or it is about this chat's task (the card's task, or a question asked on it).
    nonisolated static func belongs(_ decision: CompanyDecision, to conversation: Conversation) -> Bool {
        let card = decision.card
        guard decision.company.id == conversation.company.id, card.atDesk == nil else { return false }
        // A focus session (or a project) keeps to its own tasks, not everything its agent asks.
        if let scope = conversation.scopeTaskIds { return ProjectFocus.touches(decision, scope) }
        if let issue = conversation.issueId {
            if card.task?.id == issue { return true }
            if (card.items ?? []).contains(where: { $0.relatedIssue?.id == issue || $0.subject.metadata?.issueId == issue }) { return true }
        }
        guard conversation.kind == .agent, let agent = conversation.agentId else { return false }
        return card.waiting?.id == agent || card.recommendation?.by?.id == agent
    }

    /// Loads, then keeps the cards fresh while the chat is open (at most every `Freshness.window`).
    func run() async {
        await decisions.loadIfStale()
        while !Task.isCancelled {
            do { try await Task.sleep(for: refreshInterval) } catch { break }
            await decisions.loadIfStale()
        }
    }

    /// A new agent message may come with a new card: load now.
    func refresh() async { await decisions.load() }

    private var canSend: Bool { session.client.token != nil && isUnlocked() }

    private func refuseLocked() -> Bool {
        guard !canSend else { return false }
        decisions.actionError = "Unlock your \(UIDevice.current.model) to decide."
        return true
    }

    /// The Decisions tab's handling: links open, reviews open the review,
    /// typing opens its sheet, and a plain yes goes through Face ID (high,
    /// critical) into the Undo hold. Returns the Face ID ask, for tests.
    @discardableResult
    func handle(_ action: DecisionCardAction, on decision: CompanyDecision) -> Task<Void, Never>? {
        if action.type == "link" {
            open(action.href)
            return nil
        }
        guard !refuseLocked() else { return nil }
        if action.type == "review" {
            lastReviewed = decision
            reviewing = decision
        } else if action.input != nil || action.type == "answer" {
            pending = DecisionsView.PendingInput(decision: decision, action: action)
        } else if action.type == "request" {
            return gate.ask(action, on: decision) { [weak self] in self?.hold(action, on: decision) }
        }
        return nil
    }

    /// The card turns into its receipt now; the request goes when Undo runs out.
    private func hold(_ action: DecisionCardAction, on decision: CompanyDecision) {
        guard !refuseLocked(), !isHeld(decision), !decisions.working.contains(decision.id), action.input == nil else { return }
        record(decision, verb: Self.verb(for: action), sending: true)
        decisions.hold(action, on: decision) { [weak self] ok in self?.settle(decision, ok: ok) }
    }

    /// Sends what an input sheet collected (a reason, an agent, a choice).
    func submit(_ value: String, action: DecisionCardAction, on decision: CompanyDecision) async {
        guard !refuseLocked() else { return }
        if await decisions.run(action, on: decision, value: value) {
            record(decision, verb: Self.verb(for: action))
            NotificationRouter.shared.decided += 1
        }
    }

    /// The question sheet sent its answers.
    func answered(_ decision: CompanyDecision) {
        record(decision, verb: "answered")
        NotificationRouter.shared.decided += 1
        Task { await decisions.load() }
    }

    /// The review screen sent a verdict ("Approved: …" or the changes asked for).
    func reviewed(_ message: String) {
        guard let decision = lastReviewed else { return }
        record(decision, verb: message.hasPrefix("Approved") ? "approved" : "asked for changes")
        Task { await decisions.load() }
    }

    func undo() {
        guard let decision = decisions.undo() else { return }
        receipts[decision.id] = nil
        decided.removeAll { $0.id == decision.id }
    }

    func open(_ href: String?) {
        link = href.map { AppLink(href: $0, server: session.client.baseURL) }
    }

    private func record(_ decision: CompanyDecision, verb: String, sending: Bool = false) {
        receipts[decision.id] = Receipt(verb: verb, at: .now, sending: sending)
        if !decided.contains(where: { $0.id == decision.id }) { decided.append(decision) }
    }

    /// The held send finished: keep the receipt, or bring the card back (the error says why).
    private func settle(_ decision: CompanyDecision, ok: Bool) {
        if ok {
            receipts[decision.id]?.sending = false
            NotificationRouter.shared.decided += 1
        } else {
            receipts[decision.id] = nil
            decided.removeAll { $0.id == decision.id }
        }
    }

    nonisolated static func verb(for action: DecisionCardAction) -> String {
        switch action.id {
        case "approve": "approved"
        case "reject", "decline": "declined"
        case "not_now": "said not now"
        case "request_changes": "asked for changes"
        case "answer", "answer_questions": "answered"
        case "cancel_task": "cancelled the task"
        default: "chose \u{201C}\(action.label)\u{201D}"
        }
    }

    #if DEBUG
    /// Demo only: a card already decided, shown as its receipt.
    func demoDecided(_ decision: CompanyDecision, verb: String, at: Date) {
        receipts[decision.id] = Receipt(verb: verb, at: at)
        decided.append(decision)
    }
    #endif
}

extension DecisionCard {
    /// The pictures and deliverables the card carries, as chat attachments, so the
    /// chat's thumbnails and Quick Look (in `gsam-previews`) show them.
    var previewAttachments: [ChatAttachment] {
        var seen = Set<String>()
        let details = (items ?? []).compactMap(\.detail)
        let images = details.flatMap { $0.images ?? [] }.map { image in
            let name = image.alt.flatMap { $0.isEmpty ? nil : $0 } ?? "Image"
            return ChatAttachment(
                id: "asset-\(image.assetId)", issueCommentId: nil, contentType: "image/png", byteSize: nil,
                originalFilename: (name as NSString).pathExtension.isEmpty ? "\(name).png" : name,
                contentPath: "/api/assets/\(image.assetId)/content"
            )
        }
        let files = details.flatMap { $0.deliverables ?? [] }.map {
            ChatAttachment(id: "deliverable-\($0.id)", issueCommentId: nil, contentType: $0.contentType, byteSize: nil,
                           originalFilename: $0.originalFilename ?? $0.title, contentPath: $0.contentPath)
        }
        return (images + files).filter { seen.insert($0.id).inserted }
    }
}

// MARK: Links

/// A GSAM thing an agent linked to, shown as a card under its message.
struct ChatLink: Equatable, Identifiable {
    enum Kind: Equatable { case deliverable, approval, settings }

    let kind: Kind
    let title: String
    let subtitle: String
    let target: AppLink
    var id: String { target.id }

    var symbol: String {
        switch kind {
        case .deliverable: "doc.richtext"
        case .approval: "checkmark.seal"
        case .settings: target == .lead ? "star.circle" : target == .settings("notifications") ? "bell.badge" : "gearshape"
        }
    }
}

/// Reads the GSAM links in a message: links on the signed-in server
/// (`SameServer`), `gsam://settings/…` and bare approval paths (`/GRE/approvals/<id>`).
/// Anything else stays an ordinary link. So do tasks, projects and goals: they
/// open from the message's own words, and a card under it said the same twice.
enum ChatLinkCards {
    /// At most this many cards under one message.
    static let limit = 3

    static func cards(for message: ChatModel.Message, server: URL?) -> [ChatLink] {
        message.fromMe ? [] : cards(in: message.body, server: server)
    }

    static func cards(in text: String, server: URL?) -> [ChatLink] {
        let whole = text as NSString
        // Groups: 1-2 a Markdown link, 3 a URL, 4 a bare approval path (not inside a URL or another path).
        let regex = try! NSRegularExpression(pattern: #"\[([^\]]*)\]\(([^)\s]+)\)|((?:https?|gsam)://[^\s<>()\[\]]+)|(?<![\w/:.-])(/[A-Za-z0-9]{1,12}/approvals/[\w-]+)"#)
        var links: [ChatLink] = []
        for match in regex.matches(in: text, range: NSRange(location: 0, length: whole.length)) {
            let label = match.range(at: 1).location == NSNotFound ? nil : whole.substring(with: match.range(at: 1))
            let group = label != nil ? 2 : match.range(at: 3).location != NSNotFound ? 3 : 4
            let raw = whole.substring(with: match.range(at: group))
            let href = raw.trimmingCharacters(in: CharacterSet(charactersIn: ".,;:!?'\""))
            guard let link = link(href: href, label: label, server: server), !links.contains(where: { $0.id == link.id }) else { continue }
            links.append(link)
            if links.count == limit { break }
        }
        return links
    }

    static func link(href: String, label: String?, server: URL?) -> ChatLink? {
        guard let components = URLComponents(string: href) else { return nil }
        switch components.scheme?.lowercased() {
        case "gsam":
            guard components.host == "settings" else { return nil }
        case "http", "https":
            guard let server, SameServer.url(href, server: server) != nil else { return nil }
        case nil:
            guard href.hasPrefix("/"), !href.hasPrefix("//") else { return nil }
        default: return nil
        }
        let label = label.flatMap { $0.isEmpty || $0 == href ? nil : $0 }
        let target = AppLink(href: href, server: server)
        switch target {
        case .deliverable:
            return ChatLink(kind: .deliverable, title: label ?? "Deliverable", subtitle: "Deliverable · review it here", target: target)
        case .approval:
            return ChatLink(kind: .approval, title: label ?? "Approval", subtitle: "Approval · decide it here", target: target)
        case .lead:
            return ChatLink(kind: .settings, title: label ?? "Default lead", subtitle: "Settings · lead agent", target: target)
        case let .settings(section):
            return ChatLink(kind: .settings, title: label ?? settingsTitle(section), subtitle: "Settings", target: target)
        default:
            return nil
        }
    }

    static func settingsTitle(_ section: String?) -> String {
        switch section {
        case "notifications": "Notification settings"
        case "appearance": "Theme and background"
        case "shake", "shake-to-report", "problems": "Shake to report"
        default: "Settings"
        }
    }
}
