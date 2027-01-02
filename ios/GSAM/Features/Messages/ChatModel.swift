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
            /// In the outbox: no connection yet.
            case queued
            /// The outbox gave up: GSAM refused it (a 4xx).
            case unsendable(String)

            var isInOutbox: Bool {
                switch self {
                case .queued, .unsendable: true
                default: false
                }
            }
        }

        let id: String
        let body: String
        let createdAt: Date
        let fromMe: Bool
        /// Who wrote it, for messages from others.
        let author: String?
        var authorId: String? = nil
        var status: Status = .sent
        /// A voice note: the audio, with `body` as its transcript.
        var voiceNote: ChatAttachment? = nil
        /// Photos and files sent with it.
        var files: [ChatAttachment] = []
        /// Sent while the agent was on a reply: whether it joined that reply.
        var steer: ChatSteer.Note? = nil
    }

    var conversation: Conversation

    /// Someone joined or the reader muted it. A person who left keeps their name on old messages.
    func membersChanged(_ chat: TeamChatSummary) {
        for member in chat.members { conversation.names[member.id] = member.name }
        conversation.faces = ConversationsModel.faces(in: chat, me: session.account.userId)
        conversation.muted = chat.muted
    }

    /// The session's tasks changed: its chat shows the cards of the new ones too.
    func scopeChanged(_ ids: Set<String>) {
        if conversation.scopeTaskIds != ids { conversation.scopeTaskIds = ids }
    }

    private(set) var messages: [Message] = []
    private(set) var isLoading = true
    /// The last page was full, so there may be older messages (Find in chat loads them).
    private(set) var mayHaveOlder = false
    /// How often the last visit's messages all made way for other ones.
    private(set) var replacements = 0
    private(set) var loadError: String?
    var draft = "" {
        didSet { noteTyping() }
    }
    /// Others typing now: the agent while it works on a reply, or people.
    private(set) var typingNames: [String] = []
    private(set) var receipts: [ChatReadReceipts.Receipt] = []
    /// What the agent is on while it works: Team live's task, from the same team load.
    private(set) var currentTask: TaskRow?
    /// The agent's status and task reload at most once a `Freshness.window`.
    @ObservationIgnored private var agentFreshness = Freshness()
    /// "Seen 10:42" under John's last message once it is read.
    var seenLabel: String? { ChatPresence.seenLabel(messages: messages, receipts: receipts) }
    @ObservationIgnored private var lastTypingPing: Date?
    /// Photos and files waiting to go with the next message.
    var pending: [ChatUpload] = []

    @ObservationIgnored let session: Session
    @ObservationIgnored let onSessionEnded: @MainActor () -> Void
    @ObservationIgnored private let pollInterval: Duration
    @ObservationIgnored let outbox: Outbox

    init(
        conversation: Conversation,
        session: Session,
        pollInterval: Duration = .seconds(3),
        outbox: Outbox = .shared,
        onSessionEnded: @escaping @MainActor () -> Void = {},
        draft: String = ""
    ) {
        self.conversation = conversation
        self.session = session
        self.pollInterval = pollInterval
        self.outbox = outbox
        self.onSessionEnded = onSessionEnded
        // The storage, not the setter: its didSet sends "typing" to the server,
        // and a view's init (which SwiftUI calls on every redraw) builds this.
        _draft = draft
        agentFreshness = Freshness(now: session.client.now)
    }

    var canSend: Bool {
        !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !pending.isEmpty
    }

    /// Loads the newest messages, then checks for new ones until cancelled.
    func run() async {
        await loadLatest()
        await refreshPresence(receipts: true)
        await refreshAgent()
        var tick = 0
        while !Task.isCancelled {
            do { try await Task.sleep(for: pollInterval) } catch { break }
            syncOutbox()
            await loadNewer()
            tick += 1
            // Typing on every check, receipts every third (the website: 3 s and 10 s).
            await refreshPresence(receipts: tick % 3 == 0)
            await refreshAgent()
        }
        stopTyping()
    }

    /// An agent chat's live dot and current task, from the team rows Team live
    /// draws (agents from `AgentsStore`, the same open-tasks GET, shared while in flight).
    func refreshAgent() async {
        guard conversation.kind == .agent, !conversation.id.hasPrefix("task:"), !conversation.isFocus,
              let agentId = conversation.agentId, !agentFreshness.isFresh() else { return }
        agentFreshness.mark()
        guard let rows = try? await AgentsModel.rows(
            client: session.client, companies: [conversation.company],
            me: session.account.userId, myName: session.account.user?.name ?? "You"
        ), let row = rows.first(where: { $0.id == agentId }) else { return }
        conversation.isWorking = row.agent.isWorking
        currentTask = ChatHeader.currentTask(agentId: agentId, in: rows)
    }

    /// Who is typing and who has read; an older server without these answers 404, so it shows neither.
    func refreshPresence(receipts withReceipts: Bool) async {
        guard let issueId = conversation.issueId else { return }
        if let typing = try? await session.client.typing(issueId: issueId) {
            typingNames = typing.typing.map(\.name)
        }
        if withReceipts, let read = try? await session.client.readReceipts(issueId: issueId) {
            receipts = read.receipts
        }
    }

    /// Pings "typing" at most every 4 s while John types (the website's rhythm).
    private func noteTyping() {
        guard let issueId = conversation.issueId else { return }
        guard canSend else { return stopTyping() }
        if let last = lastTypingPing, Date().timeIntervalSince(last) < 4 { return }
        lastTypingPing = Date()
        let client = session.client
        Task { try? await client.setTyping(issueId: issueId, true) }
    }

    /// Failures are ignored: typing dots never get in the way of sending.
    private func stopTyping() {
        guard lastTypingPing != nil, let issueId = conversation.issueId else { return }
        lastTypingPing = nil
        let client = session.client
        Task { try? await client.setTyping(issueId: issueId, false) }
    }

    func loadLatest() async {
        guard let issueId = conversation.issueId else {
            isLoading = false
            return
        }
        // The last visit's messages while the new ones load; `isLoading` still waits for the server.
        if messages.isEmpty, let saved = try? await SavedAnswers.read({ try await session.client.comments(issueId: issueId, limit: Self.pageSize) }) {
            messages = saved.reversed().compactMap(message(from:))
            await SavedAnswers.read { await attachFiles(issueId: issueId) }
            syncOutbox()
        }
        do {
            let comments = try await session.client.comments(issueId: issueId, limit: Self.pageSize)
            // What is written meanwhile stays, below the newest.
            let writing = messages.filter { message in message.status != .sent && !comments.contains { $0.id == message.id } }
            let newest = comments.reversed().compactMap(message(from:)) + writing
            let before = messages.filter { $0.status == .sent }.map(\.id)
            if !before.isEmpty, Set(before).isDisjoint(with: comments.map(\.id)) { replacements += 1 }
            messages = newest
            mayHaveOlder = comments.count >= Self.pageSize
            loadError = nil
            isLoading = false
            syncOutbox()
            await attachFiles(issueId: issueId)
            try? await session.client.markRead(issueId: issueId)
        } catch is CancellationError {
            return
        } catch GSAMError.signedOut {
            onSessionEnded()
        } catch {
            isLoading = false
            loadError = error.localizedDescription
            syncOutbox()
        }
    }

    static let pageSize = 50

    /// One page of messages older than the oldest loaded, put first; answers how many came.
    @discardableResult
    func loadOlder(limit: Int = 100) async throws -> Int {
        guard let issueId = conversation.issueId, let oldest = messages.first(where: { $0.status == .sent }) else {
            mayHaveOlder = false
            return 0
        }
        let comments = try await session.client.comments(issueId: issueId, before: oldest.id, limit: limit)
        mayHaveOlder = comments.count >= limit
        let known = Set(messages.map(\.id))
        let older = comments.reversed().compactMap(message(from:)).filter { !known.contains($0.id) }
        messages = older + messages
        if !older.isEmpty { await attachFiles(issueId: issueId) }
        return older.count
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
        await attachFiles(issueId: issueId)
        try? await session.client.markRead(issueId: issueId)
    }

    /// Sends the draft. `steer`: the agent is on a reply, so this joins it when the run can take it.
    func send(steer: Bool = false) async {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        let files = pending
        guard !text.isEmpty || !files.isEmpty else { return }
        draft = ""
        pending = []
        guard !files.isEmpty else {
            await post(text, steer: steer)
            return
        }
        // The message carries the text agents read; the files go on it.
        let body = text.isEmpty ? Self.filesBody(files) : text
        let requestId = UUID().uuidString
        messages.append(Message(id: requestId, body: body, createdAt: Date(), fromMe: true, author: nil, status: .sending, steer: steerNote(steer)))
        guard let commentId = await deliver(body, requestId: requestId, files: files) else { return }
        await upload(files, to: commentId)
        if steer, !ChatSteer.batches(conversation) { await steerIntoReply(commentId) }
    }

    /// The message text for files sent without words ("📎 photo.jpg").
    static func filesBody(_ files: [ChatUpload]) -> String {
        "📎 " + files.map(\.filename).joined(separator: ", ")
    }

    /// Sends `text` without touching the draft (a task's Nudge). True once it is sent.
    @discardableResult
    func post(_ text: String, steer: Bool = false) async -> Bool {
        let requestId = UUID().uuidString
        messages.append(Message(id: requestId, body: text, createdAt: Date(), fromMe: true, author: nil, status: .sending, steer: steerNote(steer)))
        guard let commentId = await deliver(text, requestId: requestId) else { return false }
        if steer, !ChatSteer.batches(conversation) { await steerIntoReply(commentId) }
        return true
    }

    /// The note a message sent during a reply starts with: an agent chat's
    /// batch, or a steer still on its way.
    private func steerNote(_ steer: Bool) -> ChatSteer.Note? {
        guard steer else { return nil }
        return ChatSteer.batches(conversation) ? .batched : .sending
    }

    /// Hands a posted message to the agent's running turn. It is already
    /// posted and waiting in the queue, so a refusal only means it waits for
    /// the next reply. One more try after a 409: the queue may have moved on.
    func steerIntoReply(_ commentId: String) async {
        guard let issueId = conversation.issueId else { return }
        var note = ChatSteer.Note.queued
        for _ in 0 ..< 2 {
            do {
                guard let body = try await session.client.queuedComments(issueId: issueId).steerBody(for: commentId) else { break }
                try await session.client.steerQueuedComment(issueId: issueId, commentId: commentId, body: body)
                note = .added
                break
            } catch GSAMError.server(status: 409, _) {
                continue
            } catch {
                break
            }
        }
        if let index = messages.firstIndex(where: { $0.id == commentId }) { messages[index].steer = note }
    }

    /// The text agents read with a voice note; the audio goes on the same message.
    static func voiceNoteBody(transcript: String) -> String {
        let text = transcript.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? "🎤 Voice note" : "🎤 \(text)"
    }

    /// Sends a recorded voice note: its transcript as the message, then the
    /// m4a on that message so it is kept and plays here and on the website.
    @discardableResult
    func sendVoiceNote(audio: Data, transcript: String, steer: Bool = false) async -> Bool {
        let text = Self.voiceNoteBody(transcript: transcript)
        let requestId = UUID().uuidString
        messages.append(Message(id: requestId, body: text, createdAt: Date(), fromMe: true, author: nil, status: .sending, steer: steerNote(steer)))
        let note = ChatUpload(data: audio, filename: "voice-note.m4a", contentType: "audio/mp4")
        guard let commentId = await deliver(text, requestId: requestId, files: [note]) else { return false }
        let uploaded = await upload([note], to: commentId)
        if steer, !ChatSteer.batches(conversation) { await steerIntoReply(commentId) }
        return uploaded
    }

    /// Files (and recordings) whose message is sent but which did not upload, for Try again.
    @ObservationIgnored private var unsentUploads: [String: [ChatUpload]] = [:]
    /// Files whose message itself did not send, by the message's request id.
    @ObservationIgnored private var undelivered: [String: [ChatUpload]] = [:]

    /// Uploads files onto a sent message, one by one; what fails waits for Try again.
    @discardableResult
    private func upload(_ files: [ChatUpload], to commentId: String) async -> Bool {
        guard let issueId = conversation.issueId else { return false }
        if let index = messages.firstIndex(where: { $0.id == commentId }) { messages[index].status = .sending }
        var failed: [ChatUpload] = []
        var reason = ""
        for file in files {
            do {
                let attachment = try await session.client.uploadAttachment(
                    companyId: conversation.company.id,
                    issueId: issueId,
                    commentId: commentId,
                    data: file.data,
                    filename: file.filename,
                    contentType: file.contentType
                )
                if let index = messages.firstIndex(where: { $0.id == commentId }) { Self.add(attachment, to: &messages[index]) }
            } catch {
                failed.append(file)
                reason = error.localizedDescription
            }
        }
        unsentUploads[commentId] = failed.isEmpty ? nil : failed
        guard let index = messages.firstIndex(where: { $0.id == commentId }) else { return failed.isEmpty }
        if failed.isEmpty {
            messages[index].status = .sent
            return true
        }
        // The words are sent; only the files are missing.
        let what = failed.allSatisfy(\.isAudio) ? "The recording" : failed.count == 1 ? "\(failed[0].filename)" : "\(failed.count) files"
        messages[index].status = .failed("\(what) did not upload: \(reason)")
        return false
    }

    /// Puts an attachment on its message: audio as the voice note, the rest as files.
    private static func add(_ attachment: ChatAttachment, to message: inout Message) {
        if attachment.isAudio {
            if message.voiceNote == nil { message.voiceNote = attachment }
        } else if !message.files.contains(where: { $0.id == attachment.id }) {
            message.files.append(attachment)
        }
    }

    /// Matches the chat's attachments to their messages.
    private func attachFiles(issueId: String) async {
        // ponytail: reads every attachment on the chat each time; page it if chats grow large.
        guard let all = try? await session.client.attachments(issueId: issueId) else { return }
        let byComment = Dictionary(grouping: all.filter { $0.issueCommentId != nil }, by: { $0.issueCommentId! })
        for index in messages.indices {
            for attachment in byComment[messages[index].id] ?? [] { Self.add(attachment, to: &messages[index]) }
        }
    }

    /// Company issue prefixes ("GRE"), so task ids in messages become links.
    var issuePrefixes: Set<String> { Set(session.companies.compactMap(\.issuePrefix)) }

    func retry(_ message: Message) async {
        guard case .failed = message.status, let index = messages.firstIndex(where: { $0.id == message.id }) else { return }
        messages[index].status = .sending
        if let files = unsentUploads[message.id] {
            // Sent, but its files did not upload: only the files go again.
            await upload(files, to: message.id)
        } else {
            let files = undelivered.removeValue(forKey: message.id) ?? []
            if let commentId = await deliver(message.body, requestId: message.id, files: files) {
                if !files.isEmpty { await upload(files, to: commentId) }
                if message.steer == .sending { await steerIntoReply(commentId) }
            }
        }
    }

    /// Long-press "Send now" on a waiting message: the chat's queue goes in order.
    func sendNow() async {
        await outbox.flush(client: session.client)
        syncOutbox()
    }

    func deleteQueued(_ message: Message) {
        outbox.delete(message.id)
        syncOutbox()
    }

    /// Matches this chat's queued messages to the outbox: sent ones become
    /// the real message, deleted ones go, new ones (from before) show last.
    func syncOutbox() {
        let mine = outbox.items.filter { $0.conversationId == conversation.id }
        messages = messages.compactMap { message in
            guard message.status.isInOutbox else { return message }
            if let item = mine.first(where: { $0.id == message.id }) {
                var message = message
                message.status = item.failure.map { .unsendable($0) } ?? .queued
                return message
            }
            guard let comment = outbox.sent[message.id], !messages.contains(where: { $0.id == comment.id }) else { return nil }
            if conversation.issueId == nil { conversation.issueId = comment.issueId }
            return self.message(from: comment)
        }
        for item in mine where !messages.contains(where: { $0.id == item.id }) {
            messages.append(Message(
                id: item.id, body: item.body, createdAt: item.createdAt, fromMe: true, author: nil,
                status: item.failure.map { .unsendable($0) } ?? .queued
            ))
        }
    }

    /// Keeps a message (and its files) in the outbox for when GSAM answers again.
    private func queue(_ text: String, requestId: String, files: [ChatUpload]) {
        guard let index = messages.firstIndex(where: { $0.id == requestId }) else { return }
        // Sent later, when the reply may be over: an ordinary message then.
        messages[index].steer = nil
        do {
            try outbox.add(id: requestId, conversation: conversation, body: text, files: files)
            messages[index].status = .queued
        } catch {
            messages[index].status = .failed(error.localizedDescription)
            if !files.isEmpty { undelivered[requestId] = files }
        }
    }

    /// Posts one message; answers its id once sent. With no connection, or
    /// behind messages already waiting, it (and `files`) go to the outbox.
    @discardableResult
    private func deliver(_ text: String, requestId: String, files: [ChatUpload] = []) async -> String? {
        if outbox.isWaiting(conversation.id) {
            queue(text, requestId: requestId, files: files)
            await sendNow()
            return nil
        }
        do {
            let issueId = try await chatIssueId()
            let comment = try await session.client.postComment(issueId: issueId, body: text, clientRequestId: requestId)
            let steer = messages.first { $0.id == requestId }?.steer
            messages.removeAll { $0.id == requestId || $0.id == comment.id }
            if var sent = message(from: comment) {
                sent.steer = steer
                let insertAt = messages.firstIndex(where: { $0.status != .sent }) ?? messages.endIndex
                messages.insert(sent, at: insertAt)
            }
            return comment.id
        } catch GSAMError.signedOut {
            onSessionEnded()
            return nil
        } catch let error as GSAMError where error.isNoAnswer {
            queue(text, requestId: requestId, files: files)
            return nil
        } catch {
            if let index = messages.firstIndex(where: { $0.id == requestId }) {
                messages[index].status = .failed(error.localizedDescription)
            }
            if !files.isEmpty { undelivered[requestId] = files }
            return nil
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
            author: fromMe ? nil : authorId.flatMap { conversation.names[$0] ?? Faces.shared.name($0) } ?? (comment.authorType == "agent" ? "Agent" : nil),
            authorId: authorId
        )
    }
}
