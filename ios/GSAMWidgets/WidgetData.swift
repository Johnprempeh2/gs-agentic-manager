import Foundation
import Security

/// The sign-in the app shares with its widgets through the shared Keychain
/// group: server address and token. The widget only reads it.
struct WidgetCredential: Codable, Sendable {
    let server: URL
    let token: String

    static let service = "com.greatstone.gsam.widget"

    static func read() -> WidgetCredential? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(WidgetCredential.self, from: data)
    }
}

/// Just enough of the Decisions feed for a widget.
struct WCard: Decodable, Sendable {
    struct Action: Decodable, Sendable {
        struct Request: Decodable, Sendable {
            let method: String
            let path: String
            let body: [String: AnyJSON]?
            let clientRequestId: Bool?
        }
        let id: String
        let label: String
        let type: String
        let recommended: Bool?
        let disabledReason: String?
        let requests: [Request]
        let input: AnyJSON?
    }
    struct Recommendation: Decodable, Sendable { let text: String; let actionId: String? }
    struct Ref: Decodable, Sendable { let name: String }

    let id: String
    let title: String
    let severity: String
    let recommendation: Recommendation?
    let waiting: Ref?
    let actions: [Action]
    let atDesk: AnyJSON?

    /// The one-tap yes, as the app chooses it, when it needs no typing.
    var oneTap: Action? {
        let usable = actions.filter { $0.disabledReason == nil && $0.id != "not_now" && $0.type == "request" }
        let pick = usable.first { $0.id == recommendation?.actionId }
            ?? usable.first { $0.recommended == true }
            ?? usable.first { $0.id == "approve" }
        guard let pick, pick.input == nil || pick.input == .null else { return nil }
        return pick
    }
}

/// Any JSON, passed back to the server untouched.
indirect enum AnyJSON: Codable, Equatable, Sendable {
    case string(String), number(Double), bool(Bool), object([String: AnyJSON]), array([AnyJSON]), null

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let v = try? c.decode(Bool.self) { self = .bool(v) }
        else if let v = try? c.decode(Double.self) { self = .number(v) }
        else if let v = try? c.decode(String.self) { self = .string(v) }
        else if let v = try? c.decode([AnyJSON].self) { self = .array(v) }
        else { self = .object(try c.decode([String: AnyJSON].self)) }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case let .string(v): try c.encode(v)
        case let .number(v): try c.encode(v)
        case let .bool(v): try c.encode(v)
        case let .object(v): try c.encode(v)
        case let .array(v): try c.encode(v)
        case .null: try c.encodeNil()
        }
    }
}

struct WCompany: Decodable, Sendable { let id: String; let name: String }
struct WFeed: Decodable, Sendable { let cards: [WCard] }

/// What every widget shows: how many decisions wait, and the first one.
struct NeedsYou: Sendable {
    var count: Int
    var top: WCard?
    var topCompanyId: String?
    var signedIn: Bool
    var failed: Bool

    static let preview = NeedsYou(count: 2, top: nil, topCompanyId: nil, signedIn: true, failed: false)
}

enum WidgetAPI {
    static func get<T: Decodable>(_ path: String, _ credential: WidgetCredential) async throws -> T {
        var request = URLRequest(url: credential.server.appending(path: path), timeoutInterval: 15)
        request.setValue("Bearer \(credential.token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
        return try JSONDecoder().decode(T.self, from: data)
    }

    static func load() async -> NeedsYou {
        guard let credential = WidgetCredential.read() else {
            return NeedsYou(count: 0, top: nil, topCompanyId: nil, signedIn: false, failed: false)
        }
        do {
            var components = URLComponents(url: credential.server.appending(path: "/api/companies"), resolvingAgainstBaseURL: false)!
            components.queryItems = [URLQueryItem(name: "scope", value: "accessible")]
            var request = URLRequest(url: components.url!, timeoutInterval: 15)
            request.setValue("Bearer \(credential.token)", forHTTPHeaderField: "Authorization")
            let (data, _) = try await URLSession.shared.data(for: request)
            let companies = try JSONDecoder().decode([WCompany].self, from: data)
            var cards: [(String, WCard)] = []
            for company in companies {
                let feed: WFeed = try await get("/api/companies/\(company.id)/decisions-feed", credential)
                cards += feed.cards.filter { $0.atDesk == nil || $0.atDesk == .null }.map { (company.id, $0) }
            }
            let rank = ["critical": 0, "high": 1, "medium": 2, "low": 3]
            let ordered = cards.sorted { (rank[$0.1.severity] ?? 4) < (rank[$1.1.severity] ?? 4) }
            return NeedsYou(count: cards.count, top: ordered.first?.1, topCompanyId: ordered.first?.0, signedIn: true, failed: false)
        } catch {
            return NeedsYou(count: 0, top: nil, topCompanyId: nil, signedIn: true, failed: true)
        }
    }

    /// Runs a card's one-tap action, as the app does.
    static func approve(cardId: String, companyId: String) async -> Bool {
        guard let credential = WidgetCredential.read(),
              let feed: WFeed = try? await get("/api/companies/\(companyId)/decisions-feed", credential),
              let action = feed.cards.first(where: { $0.id == cardId })?.oneTap
        else { return false }
        let requestId = UUID().uuidString.lowercased()
        for step in action.requests {
            let path = step.path.hasPrefix("/api/") ? step.path : "/api" + step.path
            var request = URLRequest(url: credential.server.appending(path: path), timeoutInterval: 15)
            request.httpMethod = step.method
            request.setValue("Bearer \(credential.token)", forHTTPHeaderField: "Authorization")
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            var body = step.body ?? [:]
            if step.clientRequestId == true { body["clientRequestId"] = .string(requestId) }
            request.httpBody = try? JSONEncoder().encode(body)
            guard let (_, response) = try? await URLSession.shared.data(for: request),
                  let status = (response as? HTTPURLResponse)?.statusCode, (200 ..< 300).contains(status)
            else { return false }
        }
        return true
    }
}
