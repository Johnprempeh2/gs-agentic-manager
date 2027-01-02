import CryptoKit
import Foundation
import Observation

/// The last good answer for each main list (Today, Decisions, Inbox, Messages,
/// Tasks, the workspace), each page opened from one (a deal, a client, a goal, a task) and each chat's newest messages, kept as files in Caches so the app still shows them when the server
/// cannot be reached, and at once when a screen first opens (`SavedAnswers`).
/// Never used for 401/403/404. Cleared on sign-out.
final class ResponseCache: Sendable {
    let directory: URL

    init(directory: URL) {
        self.directory = directory
    }

    static let shared = ResponseCache(
        directory: FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appending(path: "gsam-responses")
    )

    /// The reads that fill a screen. Not sign-in, a search, a later page or
    /// anything polled every few seconds (a chat asks for what came `after`).
    static func caches(method: String, path: String, query: [String: String] = [:]) -> Bool {
        guard method == "GET", !path.contains("/cli-auth/"),
              ["after", "before", "cursor", "offset", "q", "search"].allSatisfy({ (query[$0] ?? "").isEmpty }) else { return false }
        // The chat order: without it, a saved chat list would jump once the server answers.
        if path == "/api/companies" || path == "/api/sidebar-preferences/me/layout" { return true }
        if path.hasPrefix("/api/issues/") {
            // The task itself, or one of these parts of it.
            return path.split(separator: "/").count == 3 || ["/comments", "/attachments", "/documents", "/work-products", "/tree"].contains { path.hasSuffix($0) }
        }
        if ["/api/pipelines/", "/api/cases/", "/api/goals/", "/api/projects/"].contains(where: { path.hasPrefix($0) }) { return true }
        guard path.hasPrefix("/api/companies/") else { return false }
        let suffixes = ["/attention", "/blocked-work", "/morning-summary", "/decisions-feed", "/approvals", "/issues", "/agents", "/chats", "/team-chats", "/projects",
                        "/resource-memberships/me", "/pipelines", "/goals", "/deliverables", "/organisations", "/calendar", "/tabled-issues", "/activity/mine", "/weekly-report", "/year-report"]
        // "/search/": the sales pages, such as closing deals. A search for words has a `q`.
        return ["/intelligence/", "/organisations/", "/search/", "/email/tasks/"].contains { path.contains($0) } || suffixes.contains { path.hasSuffix($0) }
    }

    func store(_ data: Data, for url: URL) {
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try? data.write(to: file(for: url), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    /// The saved answer and when it was saved.
    func answer(for url: URL) -> (data: Data, savedAt: Date)? {
        let file = file(for: url)
        guard let data = try? Data(contentsOf: file),
              let savedAt = (try? FileManager.default.attributesOfItem(atPath: file.path()))?[.modificationDate] as? Date
        else { return nil }
        return (data, savedAt)
    }

    /// The server no longer gives this answer to this login: the saved copy goes too.
    func forget(_ url: URL) {
        try? FileManager.default.removeItem(at: file(for: url))
    }

    func clear() {
        try? FileManager.default.removeItem(at: directory)
    }

    private func file(for url: URL) -> URL {
        let name = SHA256.hash(data: Data(url.absoluteString.utf8)).map { String(format: "%02x", $0) }.joined()
        return directory.appending(path: name)
    }
}

/// Reads from the saved copies only: nothing is sent, and what was never saved
/// throws `CancellationError`, which leaves a screen as it was.
enum SavedAnswers {
    @TaskLocal static var only = false

    static func read<Value>(_ work: () async throws -> Value) async rethrows -> Value {
        try await $only.withValue(true) { try await work() }
    }

    /// The first line of a screen's `load()`: with nothing on screen yet, the
    /// same load from the saved copies.
    @MainActor
    static func first(if empty: Bool, _ load: () async -> Void) async {
        if empty, !only { await read(load) }
    }
}

/// Whether the screens are showing saved answers, for the "Offline" banner.
@MainActor
@Observable
final class OfflineStatus {
    static let shared = OfflineStatus()

    /// When the oldest saved answer on screen was loaded; nil when online.
    private(set) var updatedAt: Date?
    /// The phone is online: it is the server that is away, such as during an update.
    private(set) var serverIsAway = false

    func servedSaved(from date: Date, serverIsAway: Bool = false) {
        updatedAt = min(updatedAt ?? date, date)
        self.serverIsAway = serverIsAway
    }

    func reachedServer() {
        if updatedAt != nil { updatedAt = nil }
    }

    /// Goes up each time GSAM was away and answers again: the open pages load again (`reloadsWhenBack`).
    private(set) var returns = 0
    @ObservationIgnored private var watch: Task<Void, Never>?

    /// A request got no answer. Asks until GSAM answers. When it answers at the
    /// first ask it was not away (one slow page), and nothing loads again: a
    /// page that always fails would otherwise reload for ever.
    func noAnswer(every pause: Duration = .seconds(5), answers: @escaping @Sendable () async -> Bool) {
        guard watch == nil else { return }
        watch = Task {
            var wasAway = false
            while await !answers() {
                wasAway = true
                try? await Task.sleep(for: pause)
            }
            watch = nil
            if wasAway {
                reachedServer()
                returns += 1
            }
        }
    }
}
