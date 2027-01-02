import Foundation

/// What Siri says when a command cannot run. Siri speaks
/// `localizedStringResource`, so each message says what to do next.
struct SiriError: Error, Equatable, CustomLocalizedStringResourceConvertible {
    let message: String

    var localizedStringResource: LocalizedStringResource {
        "\(message)"
    }

    static let notSignedIn = SiriError(message: "Open GSAM and sign in first.")
    static let emptyTitle = SiriError(message: "The task needs a title.")
}

/// The three Siri commands, without the App Intents glue: each one calls the
/// GSAM API with the saved sign-in and returns the sentence Siri says back.
/// Reads only the companies the signed-in login can see.
struct SiriCommands: Sendable {
    let client: GSAMClient
    var now: @Sendable () -> Date = { Date() }
    var sleep: @Sendable (Duration) async throws -> Void = { try await Task.sleep(for: $0) }

    /// How many approval items Siri reads out.
    static let itemsToRead = 3

    /// The sign-in the app saved: the server address from settings and the
    /// token from the Keychain.
    static func live(
        tokenStore: TokenStore = KeychainTokenStore(),
        defaults: UserDefaults = .standard,
        transport: HTTPTransport = URLSession.shared
    ) throws -> SiriCommands {
        #if DEBUG
        // The test server of WidgetBridge, so an alert's button can be pressed in a demo.
        if let test = defaults.string(forKey: "GSAMWidgetServer").flatMap(URL.init(string:)) {
            return SiriCommands(client: GSAMClient(baseURL: test, token: "widget-test", transport: transport))
        }
        #endif
        let address = defaults.string(forKey: SessionStore.serverAddressKey) ?? ""
        guard case let .success(url) = SessionStore.serverURL(from: address),
              let token = try? tokenStore.read()
        else { throw SiriError.notSignedIn }
        return SiriCommands(client: GSAMClient(baseURL: url, token: token, transport: transport))
    }

    /// Runs a command and turns any failure into a sentence Siri can say.
    static func spoken<T>(_ body: () async throws -> T) async throws -> T {
        do {
            return try await body()
        } catch let error as SiriError {
            throw error
        } catch is CancellationError {
            throw CancellationError()
        } catch GSAMError.signedOut {
            throw SiriError(message: "Your GSAM sign-in has ended. Open GSAM and sign in again.")
        } catch {
            throw SiriError(message: error.localizedDescription)
        }
    }

    func companies() async throws -> [Company] {
        try await client.companies()
    }

    // MARK: "GSAM status"

    /// How many items need John, how many tasks are blocked, who stopped on
    /// a problem, and the task that has waited longest.
    func status() async throws -> String {
        let client = client
        let perCompany = try await forEachCompany { company in
            async let attention = client.attention(companyId: company.id)
            async let blocked = client.blockedWork(companyId: company.id)
            async let agents = try? client.agents(companyId: company.id)
            return try await (attention.totalCount, blocked, agents ?? [])
        }
        let needsYou = perCompany.reduce(0) { $0 + $1.result.0 }
        let blocked = perCompany.reduce(0) { $0 + $1.result.1.totalBlocked }
        let oldest = perCompany
            .flatMap { $0.result.1.items }
            .filter { $0.waitingSince != nil }
            .min { $0.waitingSince! < $1.waitingSince! }

        var answer = "\(Self.needsYouPhrase(needsYou)) and \(Self.blockedPhrase(blocked))." + Self.stuck(perCompany.flatMap(\.result.2))
        if let oldest, let since = oldest.waitingSince {
            let name = [oldest.issue.identifier, oldest.issue.title].compactMap { $0 }.joined(separator: ", ")
            answer += " The longest wait is \(name), blocked for \(Self.waitText(since: since, now: now()))."
        }
        return answer
    }

    /// " Ridge stopped on a problem and needs your help.", or nothing.
    private static func stuck(_ agents: [Agent]) -> String {
        BriefingScript.stuck(agents.filter { $0.status == "error" }.map(\.name)).map { " " + $0 } ?? ""
    }

    // MARK: "What needs my approval"

    /// Reads the top items of the attention feed (the same list as John's
    /// GSAM inbox), most severe first.
    func needsApproval() async throws -> String {
        let client = client
        let perCompany = try await forEachCompany { company in
            try await client.attention(companyId: company.id)
        }
        let total = perCompany.reduce(0) { $0 + $1.result.totalCount }
        guard total > 0 else { return "Nothing needs your approval in GSAM." }

        let companiesWithItems = perCompany.filter { !$0.result.items.isEmpty }
        let nameCompanies = companiesWithItems.count > 1
        // A stable sort: severity first, then each company's own order.
        let items = companiesWithItems
            .flatMap { entry in entry.result.items.map { (company: entry.company, item: $0) } }
            .enumerated()
            .sorted { lhs, rhs in
                let left = Self.severityRank(lhs.element.item.severity)
                let right = Self.severityRank(rhs.element.item.severity)
                return left == right ? lhs.offset < rhs.offset : left < right
            }
            .map(\.element)
            .prefix(Self.itemsToRead)

        var answer = Self.needsYouPhrase(total) + "."
        for (index, entry) in items.enumerated() {
            let title = entry.item.subject.title ?? entry.item.subject.identifier ?? "An item"
            let place = nameCompanies ? ", in \(entry.company.name)" : ""
            answer += " \(index + 1). \(title)\(place): \(Self.sentence(entry.item.whyNow))"
        }
        let unread = total - items.count
        if unread > 0 {
            answer += " And \(unread) more in the app."
        }
        return answer
    }

    // MARK: "Brief me in GSAM"

    /// Today's one-line brief, then the decision that waits longest on you.
    func brief() async throws -> String {
        let client = client
        let perCompany = try await forEachCompany { company in
            async let feed = client.decisionsFeed(companyId: company.id)
            async let agents = client.agents(companyId: company.id)
            async let blocked = client.blockedWork(companyId: company.id)
            return try await (feed.cards.filter { $0.atDesk == nil }, agents, blocked.totalBlocked)
        }
        let cards = perCompany.flatMap(\.result.0)
        let agents = perCompany.flatMap(\.result.1)
        let working = agents.filter(\.isWorking).count
        let blocked = perCompany.reduce(0) { $0 + $1.result.2 }
        var answer = TodayBrief.sentence(decisions: cards.count, working: working, blocked: blocked, unread: 0) + Self.stuck(agents)
        if let top = DecisionsModel.ordered(perCompany.flatMap { entry in entry.result.0.map { CompanyDecision(company: entry.company, card: $0, agents: []) } }).first {
            answer += " First up: \(Self.sentence(top.card.title))"
            if let ask = top.card.ask { answer += " \(Self.sentence(ask))" }
            if let recommendation = top.card.recommendation?.text, !recommendation.isEmpty {
                answer += " \(top.card.recommendation?.by?.name ?? "The agent") says: \(Self.sentence(recommendation))"
            }
        }
        return answer
    }

    // MARK: "What's the news in GSAM"

    /// The day's headline from each company that has Intelligence.
    func news() async throws -> String {
        let client = client
        let headlines = try await forEachCompany { await client.latestHeadline(companyId: $0.id) }.compactMap(\.result).compactMap(IntelligenceModel.say)
        return headlines.isEmpty ? "There is no news from your agents today." : "In the news: \(headlines.joined(separator: " "))"
    }

    // MARK: "Approve the top decision in GSAM"

    /// What Siri says instead of approving a review card: it needs looking at.
    static let reviewRefusal = "Open GSAM to review it."

    /// The decision one tap can settle (or a review, which Siri refuses), most severe first, or nil.
    func topApprovable() async throws -> CompanyDecision? {
        let client = client
        let perCompany = try await forEachCompany { company in
            try await client.decisionsFeed(companyId: company.id).cards
        }
        let all = perCompany.flatMap { entry in entry.result.map { CompanyDecision(company: entry.company, card: $0, agents: []) } }
        return DecisionsModel.ordered(all).first {
            $0.card.atDesk == nil && ($0.card.opensReview || $0.card.primaryAction?.input == nil && $0.card.primaryAction?.type == "request")
        }
    }

    /// What Siri says instead of a high or critical yes: that needs Face ID in the app.
    static let faceIDRefusal = "It needs Face ID. Open GSAM to decide it."

    /// Approves the card, only with the action a notification's one tap may run
    /// (DecisionAlerts.oneTapAction): never a review, a high or critical yes, or cancel_task.
    func approve(_ decision: CompanyDecision) async throws -> String {
        if decision.card.opensReview { return "\(Self.sentence(decision.card.title)) \(Self.reviewRefusal)" }
        guard decision.card.primaryAction?.type == "request" else { return "There is nothing to approve." }
        guard let action = DecisionAlerts.oneTapAction(decision.card) else {
            return "\(Self.sentence(decision.card.title)) \(Self.faceIDRefusal)"
        }
        let requestId = UUID().uuidString.lowercased()
        for request in action.requests {
            var body = request.body
            if request.clientRequestId == true { body["clientRequestId"] = .string(requestId) }
            try await client.perform(request, body: body)
        }
        return "Done. \(action.label): \(Self.sentence(decision.card.title))"
    }

    // MARK: "Add a GSAM task"

    /// Creates a real task in the company John chose.
    func addTask(title: String, company: Company) async throws -> String {
        let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { throw SiriError.emptyTitle }
        let issue = try await client.createIssue(companyId: company.id, title: title)
        let name = issue.identifier ?? "The task"
        if issue.deduplicated == true {
            return "\(name) already exists: \(issue.title). I did not add it again."
        }
        return "Added \(name) in \(company.name): \(issue.title)."
    }

    // MARK: "Tell Everest in GSAM"

    /// Every agent John can message, the lead of each company first.
    func agents() async throws -> [(company: Company, agent: Agent)] {
        try await forEachCompany { company in try await self.client.agents(companyId: company.id) }
            .flatMap { pair in
                let leadId = pair.result.lead(preferring: pair.company.defaultChatAgentId)?.id
                return pair.result.filter { $0.status != "terminated" }
                    .map { (company: pair.company, agent: $0, rank: $0.id == leadId ? 0 : 1) }
            }
            .sorted { ($0.rank, $0.agent.name) < ($1.rank, $1.agent.name) }
            .map { (company: $0.company, agent: $0.agent) }
    }

    /// Sends `message` into John's chat with the agent (made on first use).
    /// With no agent named, it goes to the lead agent.
    func tell(agentId: String?, message: String) async throws -> String {
        let text = message.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { throw SiriError(message: "What should I tell them?") }
        let target = try await agent(agentId)
        let chat = try await client.openAgentChat(companyId: target.company.id, agentId: target.agent.id)
        _ = try await client.postComment(issueId: chat.id, body: text, clientRequestId: UUID().uuidString)
        return "Sent to \(target.agent.name)."
    }

    /// The agent named, else the lead.
    private func agent(_ agentId: String?) async throws -> (company: Company, agent: Agent) {
        let all = try await agents()
        guard let target = agentId.flatMap({ id in all.first { $0.agent.id == id } }) ?? all.first else {
            throw SiriError(message: "No agent can take messages yet.")
        }
        return target
    }

    // MARK: "Ask Everest in GSAM"

    struct Answer: Equatable, Sendable {
        let agent: Agent
        let companyId: String
        let question: String
        /// The reply as it should sound; nil when it did not come in time.
        let reply: String?
        /// What Siri says.
        let spoken: String
    }

    /// How long Siri waits for a reply, and how often it looks.
    static let askWait: TimeInterval = 25
    static let askEvery: Duration = .seconds(2)
    /// About 40 seconds of speech.
    static let replyLimit = 600

    /// Sends `question` into John's chat with the agent (the lead when none is
    /// named), then checks the chat every 2 s for up to 25 s for the agent's reply.
    func ask(agentId: String?, question: String) async throws -> Answer {
        let text = question.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { throw SiriError(message: "What do you want to ask?") }
        let target = try await agent(agentId)
        let chat = try await client.openAgentChat(companyId: target.company.id, agentId: target.agent.id)
        let asked = try await client.postComment(issueId: chat.id, body: text, clientRequestId: UUID().uuidString)

        let deadline = now().addingTimeInterval(Self.askWait)
        while now() < deadline {
            try await sleep(Self.askEvery)
            let newer: [ChatComment]
            do {
                newer = try await client.comments(issueId: chat.id, after: asked.id)
            } catch GSAMError.signedOut {
                throw GSAMError.signedOut
            } catch {
                continue // A dropped check: try again on the next one.
            }
            if let reply = newer.first(where: {
                $0.authorType == "agent" && $0.deletedAt == nil && $0.id != asked.id && $0.createdAt >= asked.createdAt
            }) {
                var spoken = Self.spokenReply(reply.body)
                if spoken.isEmpty { spoken = "\(target.agent.name) replied. It's in your chat." }
                return Answer(agent: target.agent, companyId: target.company.id, question: text, reply: spoken, spoken: spoken)
            }
        }
        let waiting = "\(target.agent.name) is working on it. I'll let you know when they reply."
        return Answer(agent: target.agent, companyId: target.company.id, question: text, reply: nil, spoken: waiting)
    }

    /// A chat message as Siri should read it: no markdown, links or IDs, and
    /// about 600 characters at most, the rest left in the chat.
    static func spokenReply(_ body: String) -> String {
        let full = BriefingScript.clean(body, limit: .max)
        guard full.count > replyLimit else { return sentence(full) }
        return sentence(BriefingScript.clean(body, limit: replyLimit)) + " I put the rest in your chat."
    }

    // MARK: Helpers

    /// Runs `fetch` for every company John can see, in parallel, and keeps
    /// the companies' order. One failure fails the command so nothing is hidden.
    func forEachCompany<Value: Sendable>(
        _ fetch: @escaping @Sendable (Company) async throws -> Value
    ) async throws -> [(company: Company, result: Value)] {
        let companies = try await client.companies()
        return try await withThrowingTaskGroup(of: (Int, Value).self) { group in
            for (index, company) in companies.enumerated() {
                group.addTask { (index, try await fetch(company)) }
            }
            var results: [(Int, Value)] = []
            for try await result in group {
                results.append(result)
            }
            return results.sorted { $0.0 < $1.0 }.map { (company: companies[$0.0], result: $0.1) }
        }
    }

    static func needsYouPhrase(_ count: Int) -> String {
        switch count {
        case 0: "Nothing needs you"
        case 1: "1 item needs you"
        default: "\(count) items need you"
        }
    }

    static func blockedPhrase(_ count: Int) -> String {
        switch count {
        case 0: "no tasks are blocked"
        case 1: "1 task is blocked"
        default: "\(count) tasks are blocked"
        }
    }

    static func waitText(since: Date, now: Date) -> String {
        let seconds = max(0, now.timeIntervalSince(since))
        let days = Int(seconds / 86400)
        if days >= 1 { return days == 1 ? "1 day" : "\(days) days" }
        let hours = Int(seconds / 3600)
        if hours >= 1 { return hours == 1 ? "1 hour" : "\(hours) hours" }
        return "less than an hour"
    }

    private static func severityRank(_ severity: AttentionItem.Severity) -> Int {
        switch severity {
        case .critical: 0
        case .high: 1
        case .medium: 2
        case .low: 3
        }
    }

    /// "Send the newsletter. May Mica send it to all clients? Approve?": what is asked, before the yes.
    static func confirmation(_ label: String, _ card: DecisionCard) -> String {
        guard let ask = card.ask else { return "\(label) \(card.title)?" }
        return "\(sentence(card.title)) \(sentence(ask)) \(label)?"
    }

    /// Ends the text with a full stop so Siri pauses before the next item.
    static func sentence(_ text: String) -> String {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let last = text.last else { return text }
        return ".!?".contains(last) ? text : text + "."
    }
}
