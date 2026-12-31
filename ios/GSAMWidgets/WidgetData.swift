import Foundation
import Security
import UIKit

struct WCompany: Decodable, Sendable { let id: String; let name: String; let defaultChatAgentId: String? }
struct WBlocked: Decodable, Sendable { let totalBlocked: Int }
struct WChat: Decodable, Sendable { let agentId: String; let lastMessagePreview: String?; let lastMessageFromMe: Bool }

/// What every widget shows: how many decisions wait, and the first one.
struct NeedsYou: Sendable {
    var count: Int
    var top: WCard?
    var topCompanyId: String?
    var signedIn: Bool
    var failed: Bool

    /// A dash when GSAM did not answer or nobody is signed in: never a made-up zero.
    var known: Bool { signedIn && !failed }
    var number: String { known ? "\(count)" : "–" }

    static let preview = NeedsYou(count: 2, top: .sample, topCompanyId: nil, signedIn: true, failed: false)
}

/// One agent, what it is on, and its gem (downscaled PNG bytes).
struct WMember: Sendable {
    let companyId: String
    let agent: WAgent
    let task: WTask?
    let isLead: Bool
    var face: Data? = nil
    var lastMessage: String? = nil
}

/// Every live agent across companies, leads first.
struct WTeam: Sendable {
    var members: [WMember] = []
    var signedIn = true
    var failed = false

    var working: [WMember] { members.filter(\.agent.isWorking) }
}

enum WidgetAPI {
    static func get<T: Decodable>(_ path: String, _ credential: WidgetCredential, query: [String: String] = [:]) async throws -> T {
        var components = URLComponents(url: credential.server.appending(path: path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { components.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) } }
        var request = URLRequest(url: components.url!, timeoutInterval: 15)
        request.setValue("Bearer \(credential.token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await URLSession.shared.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        // Not offered: an older server, or a login that may not see it. Anything else is a failure.
        guard status == 200 else { throw URLError([403, 404].contains(status) ? .resourceUnavailable : .badServerResponse) }
        return try JSONDecoder().decode(T.self, from: data)
    }

    static func companies(_ credential: WidgetCredential) async throws -> [WCompany] {
        try await get("/api/companies", credential, query: ["scope": "accessible"])
    }

    /// Decisions waiting at the phone, every company, most urgent first.
    static func decisions(_ credential: WidgetCredential, _ companies: [WCompany]) async throws -> [(companyId: String, card: WCard)] {
        var cards: [(String, WCard)] = []
        for company in companies {
            let feed: WFeed = try await get("/api/companies/\(company.id)/decisions-feed", credential)
            cards += WCard.ordered(feed.cards).map { (company.id, $0) }
        }
        let rank = WCard.severityRank
        return cards.sorted { (rank[$0.1.severity] ?? 4) < (rank[$1.1.severity] ?? 4) }
    }

    /// Decisions, or only approvals.
    static func load(approvalsOnly: Bool = false) async -> NeedsYou {
        guard let credential = WidgetCredential.read() else {
            return NeedsYou(count: 0, top: nil, topCompanyId: nil, signedIn: false, failed: false)
        }
        do {
            let cards = try await decisions(credential, companies(credential)).filter { !approvalsOnly || $0.card.isApproval }
            return NeedsYou(count: cards.count, top: cards.first?.card, topCompanyId: cards.first?.companyId, signedIn: true, failed: false)
        } catch {
            return NeedsYou(count: 0, top: nil, topCompanyId: nil, signedIn: true, failed: true)
        }
    }

    /// Every live agent and its current task. Faces are not fetched here.
    static func team(_ credential: WidgetCredential) async throws -> [WMember] {
        var members: [WMember] = []
        for company in try await companies(credential) {
            async let agents: [WAgent] = get("/api/companies/\(company.id)/agents", credential)
            async let tasks: [WTask] = get("/api/companies/\(company.id)/issues", credential, query: [
                "view": "compact", "status": "in_progress,in_review,todo,blocked",
                "sortField": "updated", "sortDir": "desc", "limit": "200",
            ])
            let live = try await agents.filter { $0.status != "terminated" }
            let open = try await tasks
            let leadId = WAgent.lead(of: live, preferring: company.defaultChatAgentId)?.id
            members += live
                .map { WMember(companyId: company.id, agent: $0, task: WTask.current(for: $0.id, in: open), isLead: $0.id == leadId) }
                .sorted { $0.isLead && !$1.isLead }
        }
        return members
    }

    /// The working team with faces, for the Team widget.
    static func loadTeam(faces: Int) async -> WTeam {
        guard let credential = WidgetCredential.read() else { return WTeam(signedIn: false) }
        do {
            var members = try await team(credential)
            members = members.filter(\.agent.isWorking) + members.filter { !$0.agent.isWorking }
            for index in members.indices.prefix(faces) {
                members[index].face = await face(members[index].agent, credential)
            }
            return WTeam(members: members)
        } catch {
            return WTeam(failed: true)
        }
    }

    /// One agent (the lead when `agentId` is nil or "lead"), with its face and
    /// the last thing it said in its chat with you.
    static func loadAgent(_ agentId: String?) async -> WTeam {
        guard let credential = WidgetCredential.read() else { return WTeam(signedIn: false) }
        do {
            let members = try await team(credential)
            let wantsLead = agentId == nil || agentId == DeepLink.lead
            guard var member = members.first(where: { wantsLead ? $0.isLead : $0.agent.id == agentId }) else { return WTeam() }
            member.face = await face(member.agent, credential)
            let chats: [WChat]? = try? await get("/api/companies/\(member.companyId)/chats", credential)
            if let chat = chats?.first(where: { $0.agentId == member.agent.id }), !chat.lastMessageFromMe {
                member.lastMessage = chat.lastMessagePreview
            }
            return WTeam(members: [member])
        } catch {
            return WTeam(failed: true)
        }
    }

    /// Today at a glance.
    static func loadPulse() async -> (needsYou: NeedsYou, working: Int, blocked: Int) {
        guard let credential = WidgetCredential.read() else {
            return (NeedsYou(count: 0, top: nil, topCompanyId: nil, signedIn: false, failed: false), 0, 0)
        }
        do {
            let companies = try await companies(credential)
            let cards = try await decisions(credential, companies)
            var working = 0, blocked = 0
            for company in companies {
                let agents: [WAgent] = try await get("/api/companies/\(company.id)/agents", credential)
                working += agents.filter(\.isWorking).count
                let overview: WBlocked = try await get("/api/companies/\(company.id)/blocked-work", credential)
                blocked += overview.totalBlocked
            }
            let needsYou = NeedsYou(count: cards.count, top: cards.first?.card, topCompanyId: cards.first?.companyId, signedIn: true, failed: false)
            return (needsYou, working, blocked)
        } catch {
            return (NeedsYou(count: 0, top: nil, topCompanyId: nil, signedIn: true, failed: true), 0, 0)
        }
    }

    /// Every company's deals, added up. A company that does not offer it is left out.
    static func loadSales() async -> SalesEntry.State {
        guard let credential = WidgetCredential.read() else { return .signedOut }
        do {
            var totals: SalesTotals?
            for company in try await companies(credential) {
                do {
                    async let open: SalesTotals.Open = get("/api/companies/\(company.id)/search/pipeline-summary", credential, query: ["limit": "1"])
                    async let closed: SalesTotals.Closed = get("/api/companies/\(company.id)/search/won-lost", credential,
                                                               query: ["days": "\(SalesTotals.days)", "limit": "1"])
                    let answers = try await (open, closed)
                    totals = totals ?? SalesTotals()
                    totals?.add(open: answers.0, closed: answers.1)
                } catch let error as URLError where error.code == .resourceUnavailable {
                    continue
                }
            }
            return totals.map(SalesEntry.State.totals) ?? .notOffered
        } catch {
            return .failed
        }
    }

    /// An agent's gem, shrunk to a widget's size so the timeline stays light.
    static func face(_ agent: WAgent, _ credential: WidgetCredential) async -> Data? {
        guard let path = agent.avatarPath, let url = SameServer.url(path, server: credential.server) else { return nil }
        var request = URLRequest(url: url, timeoutInterval: 15)
        request.setValue("Bearer \(credential.token)", forHTTPHeaderField: "Authorization")
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let image = UIImage(data: data)?.preparingThumbnail(of: CGSize(width: 120, height: 120))
        else { return nil }
        return image.pngData()
    }

    /// Runs a widget button's action (WidgetActionRunner) and notes it for the "Done" moment.
    static func run(actionId: String, cardId: String, companyId: String) async -> Bool {
        guard let credential = WidgetCredential.read() else { return false }
        let ok = await WidgetActionRunner.run(
            actionId: actionId, cardId: cardId, companyId: companyId,
            server: credential.server, token: credential.token
        ) { try await URLSession.shared.data(for: $0) }
        if ok { WidgetDone.mark() }
        return ok
    }
}

/// When a widget button last went through, so the next timeline shows "Done" briefly.
enum WidgetDone {
    private static let key = "widgetDoneAt"
    static let shows: TimeInterval = 4

    static func mark() { UserDefaults.standard.set(Date(), forKey: key) }

    /// Still inside the Done moment: when it ends.
    static func until(now: Date = Date()) -> Date? {
        guard let at = UserDefaults.standard.object(forKey: key) as? Date else { return nil }
        let end = at.addingTimeInterval(shows)
        return end > now ? end : nil
    }
}
