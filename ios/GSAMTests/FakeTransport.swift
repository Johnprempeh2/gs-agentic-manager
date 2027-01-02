import Foundation
@testable import GSAM

/// Answers requests from a list of routes and records what was sent.
final class FakeTransport: HTTPTransport, @unchecked Sendable {
    struct Reply {
        var status = 200
        var body = "{}"
        var error: Error?
        var headers: [String: String]?
        /// The server takes this long to answer (cancellable).
        var delay: Duration?
        /// Answers only once this stream finishes, however slow the machine.
        var hold: AsyncStream<Void>?
        /// Raw bytes (audio) instead of `body`.
        var data: Data?
    }

    private let lock = NSLock()
    private var routes: [(match: String, replies: [Reply])] = []
    private(set) var requests: [URLRequest] = []

    /// Replies in order for requests whose "METHOD path" contains `match`;
    /// the last reply repeats.
    func on(_ match: String, _ replies: Reply...) { on(match, replies) }

    func on(_ match: String, _ replies: [Reply]) {
        lock.withLock { routes.append((match, replies)) }
    }

    func on(_ match: String, json: String, status: Int = 200) {
        on(match, Reply(status: status, body: json))
    }

    var sent: [URLRequest] {
        lock.withLock { requests }
    }

    func send(_ request: URLRequest) async throws -> (Data, URLResponse) {
        let key = "\(request.httpMethod ?? "GET") \(request.url?.path() ?? "")"
        let reply: Reply = lock.withLock {
            requests.append(request)
            guard let index = routes.firstIndex(where: { key.contains($0.match) }) else {
                return Reply(status: 404, body: #"{"error":"No fake route for \#(key)"}"#)
            }
            let replies = routes[index].replies
            if replies.count > 1 { routes[index].replies.removeFirst() }
            return replies[0]
        }
        if let delay = reply.delay { try await Task.sleep(for: delay) }
        if let hold = reply.hold { for await _ in hold {} }
        if let error = reply.error { throw error }
        let response = HTTPURLResponse(url: request.url!, statusCode: reply.status, httpVersion: nil, headerFields: reply.headers)!
        return (reply.data ?? Data(reply.body.utf8), response)
    }
}

enum Fixtures {
    static let baseURL = URL(string: "https://gsam.example.ts.net:3100")!

    static let account = #"{"user":{"id":"u1","name":"John","email":"john@example.com"},"userId":"u1","companyIds":["c1","c2"],"isInstanceAdmin":true}"#

    static let companies = #"[{"id":"c1","name":"Greatstone International","issuePrefix":"GRE","status":"active"},{"id":"c2","name":"Second Co","issuePrefix":"SEC"}]"#

    static let challenge = """
    {"id":"9f1c2a7e-0000-4000-8000-000000000001","token":"challenge-secret-0123456789","boardApiToken":"board-token-from-challenge",
     "approvalPath":"/cli-auth/9f1c2a7e-0000-4000-8000-000000000001?token=challenge-secret-0123456789",
     "approvalUrl":"http://127.0.0.1:3100/cli-auth/9f1c2a7e?token=x","pollPath":"/cli-auth/challenges/9f1c2a7e-0000-4000-8000-000000000001",
     "expiresAt":"2099-01-01T00:00:00.000Z","suggestedPollIntervalMs":1000}
    """

    static let expiredChallenge = challenge.replacingOccurrences(of: "2099-01-01", with: "2000-01-01")

    static let attention = """
    {"companyId":"c1","generatedAt":"2026-11-06T09:00:00.000Z","totalCount":1,"deskBadgeCount":1,"nextCursor":null,
     "countsBySourceKind":{},"items":[
      {"id":"a1","companyId":"c1","sourceKind":"approval","severity":"high","activityAt":"2026-11-06T08:30:00.000Z",
       "decideBy":null,"whyNow":"Everest asks you to approve the release.","decisionVerbs":[],"rank":1,
       "subject":{"kind":"approval","id":"ap1","companyId":"c1","title":"Release to live","identifier":null,"status":"pending","href":"/GRE/approvals/ap1"}}
     ]}
    """

    static let emptyAttention = #"{"companyId":"c2","totalCount":0,"items":[]}"#

    static let blocked = """
    {"generatedAt":"2026-11-06T09:00:00.000Z","totalBlocked":1,"oldestWaitingSince":"2026-11-03T09:00:00Z","rootCauses":[],"truncated":false,
     "items":[{"issue":{"id":"i1","identifier":"GRE-4196","title":"Buy the Apple Developer account","status":"blocked"},
       "waitingSince":"2026-11-03T09:00:00Z","owner":{"type":"board","agentId":null,"userId":null},"rootIssueIds":["i1"],"tidyReason":null}]}
    """

    static let emptyBlocked = #"{"totalBlocked":0,"oldestWaitingSince":null,"items":[],"truncated":false,"rootCauses":[]}"#
}

extension UserDefaults {
    /// Empty settings for one test, so nothing saved on the simulator (such as
    /// a demo's Tasks board layout) leaks into it.
    static var fresh: UserDefaults { UserDefaults(suiteName: "test-\(UUID().uuidString)")! }
}

extension Outbox {
    /// An empty outbox in its own folder, so one test's waiting messages never
    /// reach another (the app's `.shared` one lives on the simulator).
    static var fresh: Outbox {
        Outbox(directory: FileManager.default.temporaryDirectory.appendingPathComponent("outbox-test-\(UUID().uuidString)"))
    }
}

/// Waits until `condition` holds, checking every 10 ms, for at most `timeout`;
/// returns as soon as it holds. CI runners are slow (GitHub's drew no window for
/// over two minutes while the other tests ran), so tests wait for what they expect
/// rather than a fixed pause. Assert afterwards: this never fails.
func eventually(_ timeout: Duration = .seconds(240), isolation: isolated (any Actor)? = #isolation, _ condition: () -> Bool) async {
    let deadline = ContinuousClock.now + timeout
    while !condition(), ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(10)) }
}

/// Waits until `condition` holds, however long the runner takes: no deadline
/// of its own, so a stall cannot fail the test. Use it only in a suite with
/// a `.timeLimit`, which stops a test whose condition never comes (and
/// cancels it, which ends this wait). GRE-9516: on CI every test stalled for
/// about 40 s, longer than `eventually`'s 15 s.
func waitFor(isolation: isolated (any Actor)? = #isolation, _ condition: () -> Bool) async {
    while !condition(), !Task.isCancelled { try? await Task.sleep(for: .milliseconds(10)) }
}
