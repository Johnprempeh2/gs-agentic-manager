import Foundation
import Observation

/// One open chat: loads its messages, keeps them fresh while open, and sends.
@MainActor
@Observable
final class ChatModel {
    struct Message: Equatable, Identifiable, Sendable {
        enum Status: Equatable, Sendable {
            case sent
            case sending
            case failed(String)
        }

        let id: String
        let body: String
        let createdAt: Date
        let fromMe: Bool
        /// Who wrote it, for messages from others.
        let author: String?
        var status: Status = .sent
    }

    private(set) var conversation: Conversation
    private(set) var messages: [Message] = []
    private(set) var isLoading = true
    private(set) var loadError: String?
    var draft = ""

    @ObservationIgnored let session: Session
    @ObservationIgnored let onSessionEnded: @MainActor () -> Void
    @ObservationIgnored private let pollInterval: Duration

    init(
        conversation: Conversation,
        session: Session,
        pollInterval: Duration = .seconds(3),
        onSessionEnded: @escaping @MainActor () -> Void = {}
    ) {
        self.conversation = conversation
        self.session = session
        self.pollInterval = pollInterval
        self.onSessionEnded = onSessionEnded
    }

    var canSend: Bool {
        !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    /// Loads the newest messages, then checks for new ones until cancelled.
    func run() async {
        await loadLatest()
        while !Task.isCancelled {
            do { try await Task.sleep(for: pollInterval) } catch { return }
            await loadNewer()
        }
    }

    func loadLatest() async {
        guard let issueId = conversation.issueId else {
            isLoading = false
            return
        }
        do {
            let comments = try await session.client.comments(issueId: issueId, limit: 50)
            messages = comments.reversed().compactMap(message(from:))
            loadError = nil
            isLoading = false
            try? await session.client.markRead(issueId: issueId)
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            isLoading = false
            loadError = error.localizedDescription
        }
    }

    func loadNewer() async {
        guard let issueId = conversation.issueId else { return }
        guard let lastSent = messages.last(where: { $0.status == .sent }) else {
            await loadLatest()
            return
        }
        guard let comments = try? await session.client.comments(issueId: issueId, after: lastSent.id) else { return }
        let known = Set(messages.map(\.id))
        let fresh = comments.compactMap(message(from:)).filter { !known.contains($0.id) }
        guard !fresh.isEmpty else { return }
        // A reply can land before our own send returns: keep pending ones last.
        let pending = messages.filter { $0.status != .sent }
        messages = messages.filter { $0.status == .sent } + fresh + pending
        try? await session.client.markRead(issueId: issueId)
    }

    func send() async {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        draft = ""
        await post(text)
    }

    /// Sends `text` without touching the draft (a task's Nudge). True once it is sent.
    @discardableResult
    func post(_ text: String) async -> Bool {
        let requestId = UUID().uuidString
        messages.append(Message(id: requestId, body: text, createdAt: Date(), fromMe: true, author: nil, status: .sending))
        return await deliver(text, requestId: requestId)
    }

    /// Company issue prefixes ("GRE"), so task ids in messages become links.
    var issuePrefixes: Set<String> { Set(session.companies.compactMap(\.issuePrefix)) }

    func retry(_ message: Message) async {
        guard case .failed = message.status, let index = messages.firstIndex(where: { $0.id == message.id }) else { return }
        messages[index].status = .sending
        await deliver(message.body, requestId: message.id)
    }

    @discardableResult
    private func deliver(_ text: String, requestId: String) async -> Bool {
        do {
            let issueId = try await chatIssueId()
            let comment = try await session.client.postComment(issueId: issueId, body: text, clientRequestId: requestId)
            messages.removeAll { $0.id == requestId || $0.id == comment.id }
            if let sent = message(from: comment) {
                let insertAt = messages.firstIndex(where: { $0.status != .sent }) ?? messages.endIndex
                messages.insert(sent, at: insertAt)
            }
            return true
        } catch GSAMError.signedOut {
            onSessionEnded()
            return false
        } catch {
            if let index = messages.firstIndex(where: { $0.id == requestId }) {
                messages[index].status = .failed(error.localizedDescription)
            }
            return false
        }
    }

    /// An agent chat has no task until its first message: make it now.
    private func chatIssueId() async throws -> String {
        if let issueId = conversation.issueId { return issueId }
        guard let agentId = conversation.agentId else { throw GSAMError.unreadableResponse }
        let issue = try await session.client.openAgentChat(companyId: conversation.company.id, agentId: agentId)
        conversation.issueId = issue.id
        return issue.id
    }

    private func message(from comment: ChatComment) -> Message? {
        guard comment.deletedAt == nil else { return nil }
        let fromMe = comment.authorType == "user" && comment.authorUserId == session.account.userId
        let authorId = comment.authorAgentId ?? comment.authorUserId
        return Message(
            id: comment.id,
            body: comment.body,
            createdAt: comment.createdAt,
            fromMe: fromMe,
            author: fromMe ? nil : authorId.flatMap { conversation.names[$0] } ?? (comment.authorType == "agent" ? "Agent" : nil)
        )
    }
}
