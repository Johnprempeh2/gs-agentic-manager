import CryptoKit
import Foundation
import Observation

/// The last good answer for each main list (Today, Decisions, Inbox, Messages,
/// Tasks), kept as files in Caches so the app still shows them when the server
/// cannot be reached. Only used for a network error, never for 401/403/404.
/// Cleared on sign-out.
final class ResponseCache: Sendable {
    let directory: URL

    init(directory: URL) {
        self.directory = directory
    }

    static let shared = ResponseCache(
        directory: FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appending(path: "gsam-responses")
    )

    /// The list reads the main screens make. Not sign-in, chats' messages or
    /// anything polled every few seconds.
    static func caches(method: String, path: String) -> Bool {
        guard method == "GET", !path.contains("/cli-auth/") else { return false }
        if path == "/api/companies" { return true }
        guard path.hasPrefix("/api/companies/") else { return false }
        let suffixes = ["/attention", "/blocked-work", "/morning-summary", "/decisions-feed", "/issues", "/agents", "/chats", "/team-chats"]
        return suffixes.contains { path.hasSuffix($0) }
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

    func clear() {
        try? FileManager.default.removeItem(at: directory)
    }

    private func file(for url: URL) -> URL {
        let name = SHA256.hash(data: Data(url.absoluteString.utf8)).map { String(format: "%02x", $0) }.joined()
        return directory.appending(path: name)
    }
}

/// Whether the screens are showing saved answers, for the "Offline" banner.
@MainActor
@Observable
final class OfflineStatus {
    static let shared = OfflineStatus()

    /// When the oldest saved answer on screen was loaded; nil when online.
    private(set) var updatedAt: Date?

    func servedSaved(from date: Date) {
        updatedAt = min(updatedAt ?? date, date)
    }

    func reachedServer() {
        if updatedAt != nil { updatedAt = nil }
    }
}
