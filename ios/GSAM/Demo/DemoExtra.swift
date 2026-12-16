#if DEBUG
import Foundation

/// Sample answers for the newer screens, kept apart from DemoMode so each
/// feature owns its own sample data. Nil means "not mine".
enum DemoExtra {
    static func body(path: String, query: String, method: String, empty: Bool) -> String? {
        DemoInbox.body(path: path, query: query, method: method, empty: empty)
            ?? DemoWorkspace.body(path: path, method: method, empty: empty)
    }

    static func ago(_ seconds: TimeInterval) -> String {
        Date().addingTimeInterval(-seconds).formatted(.iso8601)
    }
}

enum DemoWorkspace {
    static func body(path: String, method: String, empty: Bool) -> String? { nil }
}

#endif
