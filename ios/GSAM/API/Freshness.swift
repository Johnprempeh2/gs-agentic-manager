import Foundation

/// When a model last loaded, and for what (a filter). A screen coming back
/// into view skips its reload while the answer is younger than `window`;
/// pull to refresh, the minute's refresh and every change still load at once.
struct Freshness {
    static let window: TimeInterval = 20
    /// The clock: the session client's (`GSAMClient.now`), so a test can
    /// stop it and a slow machine cannot make a screen stale.
    var now: @Sendable () -> Date = { .now }
    var loadedAt: Date?
    var key = ""
    /// The `loadIfStale()` on its way, so a second one waits for it.
    var pending: (key: String, task: Task<Void, Never>)?

    func isFresh(for key: String = "", now date: Date? = nil) -> Bool {
        guard let loadedAt, key == self.key else { return false }
        return (date ?? now()).timeIntervalSince(loadedAt) < Self.window
    }

    mutating func mark(_ key: String = "", now date: Date? = nil) {
        loadedAt = date ?? now()
        self.key = key
    }

    /// Forgets the last load (a failed one is never fresh); keeps the clock.
    mutating func forget() {
        loadedAt = nil
        key = ""
        pending = nil
    }
}

/// A model whose screens load it on appear.
@MainActor
protocol FreshLoading: AnyObject {
    var freshness: Freshness { get set }
    /// What `load()` asks for now; a different one always loads.
    var freshnessKey: String { get }
    /// Whether the first load shows the saved answers while the server is asked.
    /// Its `load()` must leave the screen alone on a `CancellationError`.
    var opensFromSaved: Bool { get }
    func load() async
}

extension FreshLoading {
    var freshnessKey: String { "" }
    var opensFromSaved: Bool { false }

    /// A page was opened from this one that can change the answer: coming back asks again, however soon.
    /// (`appLink(push: true)` clears its link as it opens, so "the link is gone" says nothing about coming back.)
    func expire() { freshness.loadedAt = .distantPast }

    /// `load()`, unless the last one is still fresh or one is on its way
    /// (the Ask bar and Today both load Messages as Today opens).
    func loadIfStale() async {
        let key = freshnessKey
        if let pending = freshness.pending, pending.key == key { return await pending.task.value }
        guard !freshness.isFresh(for: key) else { return }
        let first = freshness.loadedAt == nil || freshness.key != key
        let task = Task {
            if first, opensFromSaved {
                await SavedAnswers.read { await load() }
                freshness.loadedAt = nil
            }
            await load()
        }
        freshness.pending = (key, task)
        await task.value
        if freshness.pending?.task == task { freshness.pending = nil }
    }
}
