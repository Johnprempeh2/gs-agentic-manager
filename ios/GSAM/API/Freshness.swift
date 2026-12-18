import Foundation

/// When a model last loaded, and for what (a filter). A screen coming back
/// into view skips its reload while the answer is younger than `window`;
/// pull to refresh, the minute's refresh and every change still load at once.
struct Freshness {
    static let window: TimeInterval = 20
    var loadedAt: Date?
    var key = ""
    /// The `loadIfStale()` on its way, so a second one waits for it.
    var pending: (key: String, task: Task<Void, Never>)?

    func isFresh(for key: String = "", now: Date = .now) -> Bool {
        guard let loadedAt, key == self.key else { return false }
        return now.timeIntervalSince(loadedAt) < Self.window
    }

    mutating func mark(_ key: String = "", now: Date = .now) {
        loadedAt = now
        self.key = key
    }
}

/// A model whose screens load it on appear.
@MainActor
protocol FreshLoading: AnyObject {
    var freshness: Freshness { get set }
    /// What `load()` asks for now; a different one always loads.
    var freshnessKey: String { get }
    func load() async
}

extension FreshLoading {
    var freshnessKey: String { "" }

    /// `load()`, unless the last one is still fresh or one is on its way
    /// (the Ask bar and Today both load Messages as Today opens).
    func loadIfStale() async {
        let key = freshnessKey
        if let pending = freshness.pending, pending.key == key { return await pending.task.value }
        guard !freshness.isFresh(for: key) else { return }
        let task = Task { await load() }
        freshness.pending = (key, task)
        await task.value
        if freshness.pending?.task == task { freshness.pending = nil }
    }
}
