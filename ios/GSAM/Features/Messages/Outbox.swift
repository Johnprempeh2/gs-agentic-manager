import Foundation
import Network
import Observation
import SwiftUI

/// Chat messages (and their files) that could not reach GSAM, kept in
/// Application Support until they can. Each keeps its `clientRequestId`, so a
/// retry never posts twice: the server answers a repeat with the first one.
/// Decisions are never queued: approving hours later, unseen, is too risky.
/// Cleared on sign-out.
@MainActor
@Observable
final class Outbox {
    struct File: Codable, Equatable, Sendable {
        /// The copy in the outbox folder.
        let storedName: String
        let filename: String
        let contentType: String
    }

    struct Item: Codable, Equatable, Identifiable, Sendable {
        /// The message's clientRequestId.
        let id: String
        let conversationId: String
        let companyId: String
        /// For an agent chat with no task yet: opened on first send.
        let agentId: String?
        var issueId: String?
        let body: String
        let createdAt: Date
        /// Files still to upload onto the message, in order.
        var files: [File] = []
        /// Set once the words are posted; only files are left.
        var commentId: String?
        /// Why GSAM refused it (a 4xx). It is not retried.
        var failure: String?
    }

    static var shared = Outbox(
        directory: FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appending(path: "gsam-outbox")
    )

    let directory: URL
    private(set) var items: [Item] = []
    /// Posted from here this run, by request id, so an open chat swaps its copy for the real one.
    private(set) var sent: [String: ChatComment] = [:]
    @ObservationIgnored private var isFlushing = false
    /// Goes up on each clear (sign-out), so a flush in flight stops before its next request.
    @ObservationIgnored private var generation = 0

    init(directory: URL) {
        self.directory = directory
        if let data = try? Data(contentsOf: listFile) {
            items = (try? JSONDecoder().decode([Item].self, from: data)) ?? []
        }
    }

    var waitingCount: Int { items.count { $0.failure == nil } }

    /// A message for this chat is still waiting: new ones queue behind it to keep the order.
    func isWaiting(_ conversationId: String) -> Bool {
        items.contains { $0.conversationId == conversationId && $0.failure == nil }
    }

    func add(id: String, conversation: Conversation, body: String, files: [ChatUpload]) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var stored: [File] = []
        for (index, file) in files.enumerated() {
            let name = "\(id)-\(index)"
            try file.data.write(to: directory.appending(path: name), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            stored.append(File(storedName: name, filename: file.filename, contentType: file.contentType))
        }
        items.append(Item(
            id: id, conversationId: conversation.id, companyId: conversation.company.id, agentId: conversation.agentId,
            issueId: conversation.issueId, body: body, createdAt: Date(), files: stored
        ))
        try save()
    }

    func delete(_ id: String) {
        guard let item = items.first(where: { $0.id == id }) else { return }
        item.files.forEach(removeFile)
        items.removeAll { $0.id == id }
        try? save()
    }

    func markFailed(_ id: String, reason: String) {
        guard let index = items.firstIndex(where: { $0.id == id }) else { return }
        items[index].failure = reason
        try? save()
    }

    func clear() {
        generation += 1
        items = []
        sent = [:]
        try? FileManager.default.removeItem(at: directory)
    }

    /// Sends what is waiting, in order per chat. No connection stops the
    /// round; a 5xx holds that chat until the next; a 4xx marks the message
    /// "Couldn't send" and moves on.
    func flush(client: GSAMClient) async {
        guard !isFlushing else { return }
        isFlushing = true
        defer { isFlushing = false }
        var held = Set<String>()
        let start = generation
        for id in items.map(\.id) {
            guard generation == start, !Task.isCancelled else { return }
            guard let item = items.first(where: { $0.id == id }), item.failure == nil, !held.contains(item.conversationId) else { continue }
            do {
                try await deliver(item, client: client, generation: start)
            } catch where Self.isRefusal(error) {
                markFailed(id, reason: error.localizedDescription)
            } catch GSAMError.server {
                held.insert(item.conversationId)
            } catch {
                return
            }
        }
    }

    private func deliver(_ start: Item, client: GSAMClient, generation: Int) async throws {
        var item = start
        // Signed out mid-item: nothing more goes, and nothing is written back.
        func stillSignedIn() throws { if self.generation != generation { throw CancellationError() } }
        if item.issueId == nil {
            guard let agentId = item.agentId else { throw GSAMError.unreadableResponse }
            item.issueId = try await client.openAgentChat(companyId: item.companyId, agentId: agentId).id
            update(item)
        }
        guard let issueId = item.issueId else { return }
        if item.commentId == nil {
            try stillSignedIn()
            let comment = try await client.postComment(issueId: issueId, body: item.body, clientRequestId: item.id)
            try stillSignedIn()
            item.commentId = comment.id
            sent[item.id] = comment
            update(item)
        }
        while let file = item.files.first, let commentId = item.commentId {
            try stillSignedIn()
            let data = try Data(contentsOf: directory.appending(path: file.storedName))
            do {
                _ = try await client.uploadAttachment(
                    companyId: item.companyId, issueId: issueId, commentId: commentId,
                    data: data, filename: file.filename, contentType: file.contentType
                )
            } catch where Self.isRefusal(error) {
                throw FileRefused(filename: file.filename, error: error)
            }
            // ponytail: a reply lost after the upload landed uploads it again; the server has no request id for files.
            item.files.removeFirst()
            removeFile(file)
            update(item)
        }
        try stillSignedIn()
        items.removeAll { $0.id == item.id }
        try? save()
    }

    /// A 4xx, or an answer the app cannot read: trying again will not help.
    nonisolated static func isRefusal(_ error: Error) -> Bool {
        switch error {
        case GSAMError.cannotReach, GSAMError.signedOut, is CancellationError: false
        case let GSAMError.server(status, _): status < 500
        default: true
        }
    }

    /// The words are posted; a file was refused.
    private struct FileRefused: LocalizedError {
        let filename: String
        let error: Error
        var errorDescription: String? { "\(filename) did not upload: \(error.localizedDescription)" }
    }

    private func update(_ item: Item) {
        guard let index = items.firstIndex(where: { $0.id == item.id }) else { return }
        items[index] = item
        try? save()
    }

    private var listFile: URL { directory.appending(path: "outbox.json") }

    private func save() throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try JSONEncoder().encode(items).write(to: listFile, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    private func removeFile(_ file: File) {
        try? FileManager.default.removeItem(at: directory.appending(path: file.storedName))
    }
}

// MARK: Flushing

extension View {
    /// Sends the outbox when the app becomes active, the Offline banner clears,
    /// the network comes back, and every 30 s while anything waits.
    func flushesOutbox(client: GSAMClient) -> some View {
        modifier(OutboxFlusher(client: client))
    }
}

private struct OutboxFlusher: ViewModifier {
    let client: GSAMClient
    @Environment(\.scenePhase) private var phase

    func body(content: Content) -> some View {
        content
            .task {
                await withTaskGroup(of: Void.self) { group in
                    group.addTask { @MainActor in
                        for await _ in Self.networkReturns() { await flush() }
                    }
                    group.addTask { @MainActor in
                        while !Task.isCancelled {
                            if Outbox.shared.waitingCount > 0 { await flush() }
                            try? await Task.sleep(for: .seconds(30))
                        }
                    }
                }
            }
            .onChange(of: phase) { _, new in
                if new == .active { Task { await flush() } }
            }
            .onChange(of: OfflineStatus.shared.updatedAt == nil) { _, online in
                if online { Task { await flush() } }
            }
    }

    private func flush() async {
        await Outbox.shared.flush(client: client)
    }

    /// A tick each time the phone has a working network path.
    nonisolated private static func networkReturns() -> AsyncStream<Void> {
        AsyncStream { continuation in
            let monitor = NWPathMonitor()
            monitor.pathUpdateHandler = { path in
                if path.status == .satisfied { continuation.yield() }
            }
            continuation.onTermination = { _ in monitor.cancel() }
            monitor.start(queue: DispatchQueue(label: "gsam.outbox.network"))
        }
    }
}

// MARK: Views

/// Under a queued message: "Waiting to send", or "Couldn't send" with the reason and Delete.
struct OutboxStatusLabel: View {
    let status: ChatModel.Message.Status
    let onDelete: () -> Void
    @State private var showingReason = false

    var body: some View {
        switch status {
        case .queued:
            Label("Waiting to send", systemImage: "clock")
                .font(GS.font(.caption, .semibold))
                .foregroundStyle(GS.mutedForeground)
                .padding(.horizontal, 4)
                .padding(.bottom, 6)
                .accessibilityHint("Touch and hold to send now or delete")
        case let .unsendable(reason):
            Button { showingReason = true } label: {
                Label("Couldn't send · Details", systemImage: "exclamationmark.circle.fill")
                    .font(GS.font(.caption, .semibold))
                    .foregroundStyle(GS.destructive)
                    .frame(minHeight: 44)
            }
            .accessibilityHint("Shows why")
            .sensoryFeedback(.warning, trigger: showingReason) { _, new in new }
            .alert("Couldn't send", isPresented: $showingReason) {
                Button("Delete", role: .destructive, action: onDelete)
                Button("OK", role: .cancel) {}
            } message: {
                Text(reason)
            }
        default:
            EmptyView()
        }
    }
}

/// The clock on a Messages row whose chat has messages waiting to send.
struct OutboxClock: View {
    let conversationId: String

    var body: some View {
        if Outbox.shared.isWaiting(conversationId) {
            Image(systemName: "clock")
                .font(.footnote)
                .foregroundStyle(GS.mutedForeground)
                .accessibilityLabel("Waiting to send")
        }
    }
}

/// "2 waiting to send", on the Offline banner.
struct OutboxBadge: View {
    let count: Int

    var body: some View {
        Text("\(count) waiting to send")
            .font(GS.font(.caption2, .semibold))
            .foregroundStyle(GS.primaryForeground)
            .padding(.horizontal, 8)
            .padding(.vertical, 2)
            .background(Capsule().fill(GS.primary))
    }
}
