import Foundation
import Observation
import UserNotifications

// Setting up a brand-new company: the "Get started" card on Today and the
// actions the empty screens offer. The tour explains the app; this gets a
// company working. Every step reads the server (and the phone's alert
// permission), never a guess kept on the device.

/// The four set-up steps, in order.
enum FirstRunStep: String, CaseIterable, Identifiable, Sendable {
    case lead, connector, project, alerts

    var id: String { rawValue }

    func title(liveAgents: Int) -> String {
        switch self {
        case .lead: liveAgents == 0 ? "Hire your first agent" : "Choose your lead agent"
        case .connector: "Connect an app"
        case .project: "Start a project"
        case .alerts: "Turn on decision alerts"
        }
    }

    /// One line under the title. With no agents, the lead step hires one;
    /// with a lead, that agent helps to plan the first project.
    func detail(liveAgents: Int, lead: String? = nil) -> String {
        switch self {
        case .lead: liveAgents == 0 ? "It leads the team, plans the work and answers first." : "The agent that plans the work and answers first."
        case .connector: "Email, calendar or files, so agents can do real work."
        case .project: lead.map { "\($0) asks what you need, then suggests a plan and a team." } ?? "Give your agents a goal to work towards."
        case .alerts: "Hear when an agent needs a yes or an answer."
        }
    }

    var symbol: String {
        switch self {
        case .lead: "star.circle"
        case .connector: "square.grid.2x2"
        case .project: "folder.badge.plus"
        case .alerts: "bell.badge"
        }
    }

    /// What tapping the step does.
    func action(liveAgents: Int, hasLead: Bool = false) -> FirstRunAction {
        switch self {
        case .lead: liveAgents == 0 ? .hireAgent : .chooseLead
        case .connector: .addConnector
        case .project: hasLead ? .firstConversation : .newProject
        case .alerts: .turnOnAlerts
        }
    }
}

/// Where a set-up step or an empty screen's button goes.
enum FirstRunAction: Equatable, Sendable {
    case chooseLead, hireAgent, addConnector, newProject, firstConversation, turnOnAlerts, quickStarts, invite

    /// The app link it opens; nil for the ones a screen handles itself
    /// (the New project sheet, the first conversation, the alerts permission, Quick starts).
    func link(prefix: String?) -> AppLink? {
        switch self {
        case .chooseLead: .settings("lead")
        case .hireAgent: .settings("hire")
        case .addConnector: .settings(FirstRun.addConnectorSection)
        case .invite: .settings("invites")
        case .newProject, .firstConversation, .turnOnAlerts, .quickStarts: nil
        }
    }
}

/// What the server says about one company.
struct FirstRunFacts: Equatable, Sendable {
    /// Agents that are not terminated.
    var liveAgents: Int
    /// A default lead (`defaultChatAgentId`, still able to chat) or a CEO.
    var hasLead: Bool
    /// Any active connector.
    var hasConnector: Bool
    var projects: Int
    /// Approvals of any status, plus cards on the decisions feed now that are not questions.
    var decisionsEver: Int
    /// The phone lets GSAM send alerts.
    var alertsOn: Bool
    /// The lead, while it can take work.
    var lead: Agent? = nil

    var done: Set<FirstRunStep> {
        var steps: Set<FirstRunStep> = []
        if hasLead { steps.insert(.lead) }
        if hasConnector { steps.insert(.connector) }
        if projects > 0 { steps.insert(.project) }
        if alertsOn { steps.insert(.alerts) }
        return steps
    }

    var allDone: Bool { done.count == FirstRunStep.allCases.count }
}

enum FirstRun {
    /// `gsam://settings/add-connector`: Settings › Connectors › Add.
    static let addConnectorSection = "add-connector"

    /// The rule for "a brand-new company": never Greatstone's own; zero or
    /// one agents, or no lead set; no projects; and no decision ever.
    static func isNewCompany(_ facts: FirstRunFacts, isOwnCompany: Bool) -> Bool {
        guard !isOwnCompany else { return false }
        return (facts.liveAgents <= 1 || !facts.hasLead) && facts.projects == 0 && facts.decisionsEver == 0
    }

    /// A default lead that can still chat, or an agent with the CEO role.
    static func hasLead(agents: [Agent], defaultChatAgentId: String?) -> Bool {
        lead(agents: agents, defaultChatAgentId: defaultChatAgentId) != nil
    }

    static func lead(agents: [Agent], defaultChatAgentId: String?) -> Agent? {
        let live = agents.filter { $0.status != "terminated" }
        return live.first { $0.id == defaultChatAgentId && canWork($0) } ?? live.first { $0.role == "ceo" }
    }

    static func canWork(_ agent: Agent) -> Bool { !["paused", "pending_approval"].contains(agent.status ?? "") }

    /// An active connector: switched on and set up (not a draft or archived).
    static func hasActiveConnector(_ connectors: [Connector]) -> Bool {
        connectors.contains { ($0.status ?? "active") == "active" && $0.enabled && $0.pauseSuspendedAt == nil }
    }

    static func alertsOn(_ status: UNAuthorizationStatus) -> Bool {
        [.authorized, .provisional, .ephemeral].contains(status)
    }

    /// Where the card's per-company marks live. Demo runs keep theirs apart,
    /// so a demo never leaves a mark on the app's own settings.
    static var defaults: UserDefaults {
        #if DEBUG
        if let demo = DemoMode.firstRunDefaults { return demo }
        #endif
        return .standard
    }

    /// The phone's alert permission; the demo's when a demo sets one.
    static func alertStatus() async -> UNAuthorizationStatus {
        #if DEBUG
        if let demo = DemoMode.firstRunAlerts { return demo }
        #endif
        return await DecisionAlerts.permission()
    }

    /// The empty Messages screen's button: the lead picker when there are
    /// agents to pick from, else hiring one.
    static func messagesAction(hasAgents: Bool) -> FirstRunAction {
        hasAgents ? .chooseLead : .hireAgent
    }

    /// Opens that page from any screen, closing a sheet that is in the way.
    @MainActor static func openLeadStep(hasAgents: Bool) {
        NotificationRouter.shared.openFromOutside(.open(messagesAction(hasAgents: hasAgents) == .hireAgent ? "gsam://settings/hire" : "gsam://settings/lead"))
    }

    /// The empty Decisions screen's button: alerts, while they are off.
    static func decisionsAction(alertsOn: Bool) -> FirstRunAction? {
        alertsOn ? nil : .turnOnAlerts
    }

    /// The existing alerts flow: ask once; when the phone already said no,
    /// Settings › Notifications (which links to iOS Settings).
    @MainActor
    static func turnOnAlerts(open: (AppLink) -> Void) async {
        guard await DecisionAlerts.permission() == .notDetermined else {
            open(.settings("notifications"))
            return
        }
        _ = await DecisionAlerts.requestPermission()
        await RemotePush.start()
        await DecisionAlerts.check()
    }

    /// Reads one company's facts from the server. The team first: when it
    /// already rules "new" out (two or more agents and a lead) and the card
    /// never started, that is the answer (nil), with no more requests.
    static func facts(client: GSAMClient, company: Company, alerts: UNAuthorizationStatus, started: Bool) async throws -> FirstRunFacts? {
        let team = try await client.agents(companyId: company.id)
        let live = team.filter { $0.status != "terminated" }.count
        let lead = lead(agents: team, defaultChatAgentId: company.defaultChatAgentId)
        if !started, live > 1, lead != nil { return nil }
        async let projects = client.wsProjects(companyId: company.id)
        async let approvals: [JSONValue] = client.send("GET", "/api/companies/\(company.id)/approvals")
        async let feed = client.decisionsFeed(companyId: company.id)
        // Members who cannot see connectors still get the card; the step stays open.
        async let connectors = try? client.connectors(companyId: company.id)
        return FirstRunFacts(
            liveAgents: live,
            hasLead: lead != nil,
            hasConnector: hasActiveConnector(await connectors ?? []),
            projects: (try await projects).count,
            // A question is not a decision: the first conversation opens with one.
            decisionsEver: (try await approvals).count + (try await feed).cards.filter { $0.kind != "question" }.count,
            alertsOn: alertsOn(alerts),
            lead: lead.flatMap { canWork($0) ? $0 : nil }
        )
    }
}

extension GSAMClient {
    /// The conversation the website opens a new company with. The server greets
    /// as the lead and asks one question; no agent runs until it is answered.
    /// Opens the one already going; nil when the company has other work, which
    /// the server never starts this way.
    func firstConversation(companyId: String, leadId: String) async throws -> TaskItem? {
        let path = "/api/companies/\(companyId)/issues"
        let begun: [TaskItem] = try await send("GET", path, query: ["originKind": "onboarding_first_task", "limit": "1"])
        if let task = begun.first { return task.assigneeAgentId == leadId && !["done", "cancelled"].contains(task.status) ? task : nil }
        let any: [TaskItem] = try await send("GET", path, query: ["limit": "1"])
        guard any.isEmpty else { return nil }

        // The website's name, so either one finds what the other made.
        let name = "Onboarding"
        var project = try await wsProjects(companyId: companyId).first { $0.name == name && $0.status != "cancelled" && $0.archivedAt == nil }
        if project == nil {
            project = try await change("POST", "/api/companies/\(companyId)/projects", ["name": .string(name), "status": .string("in_progress")])
        }
        return try await change("POST", path, [
            "title": .string("Getting started"), "assigneeAgentId": .string(leadId),
            "projectId": project.map { .string($0.id) } ?? .null, "status": .string("todo"), "onboardingFirstTask": .bool(true),
        ])
    }
}

/// The "Get started" card's state: which company it is for, and its steps.
@MainActor
@Observable
final class FirstRunModel {
    enum Phase: Equatable { case hidden, steps, allDone }

    private(set) var phase: Phase = .hidden
    private(set) var company: Company?
    private(set) var facts: FirstRunFacts?
    private(set) var isStarting = false
    var startError: String?

    @ObservationIgnored let session: Session
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private let alertStatus: () async -> UNAuthorizationStatus
    /// Companies already found established this session: not asked again.
    @ObservationIgnored private var settled: Set<String> = []

    init(session: Session, defaults: UserDefaults = FirstRun.defaults,
         alertStatus: @escaping () async -> UNAuthorizationStatus = { await FirstRun.alertStatus() }) {
        self.session = session
        self.defaults = defaults
        self.alertStatus = alertStatus
    }

    static func dismissedKey(_ companyId: String) -> String { "gsam.firstRun.dismissed.\(companyId)" }
    /// Set when the card first shows, so starting a project (which ends
    /// "new") does not take the card away before the rest is done.
    static func startedKey(_ companyId: String) -> String { "gsam.firstRun.started.\(companyId)" }
    /// Set once all four are done: "You're set up" shows for that session only.
    static func finishedKey(_ companyId: String) -> String { "gsam.firstRun.finished.\(companyId)" }

    var doneCount: Int { facts?.done.count ?? 0 }

    func isDone(_ step: FirstRunStep) -> Bool { facts?.done.contains(step) ?? false }

    /// `force` (pull to refresh) asks again about companies settled this session.
    func load(force: Bool = false) async {
        if force { settled = [] }
        let alerts = await alertStatus()
        for company in session.companies where shows(company) {
            let started = defaults.bool(forKey: Self.startedKey(company.id))
            // A company the server cannot answer for is left alone: no guessing.
            let facts = try? await FirstRun.facts(client: session.client, company: company, alerts: alerts, started: started)
            // Once started, it stays until done, unless agents start asking for decisions.
            guard let facts, FirstRun.isNewCompany(facts, isOwnCompany: isOwn(company)) || (started && facts.decisionsEver == 0) else {
                settled.insert(company.id)
                continue
            }
            if !started { defaults.set(true, forKey: Self.startedKey(company.id)) }
            self.company = company
            self.facts = facts
            if facts.allDone {
                if !defaults.bool(forKey: Self.finishedKey(company.id)) { defaults.set(true, forKey: Self.finishedKey(company.id)) }
                phase = .allDone
            } else {
                phase = .steps
            }
            return
        }
        // "You're set up" stays for the rest of the session.
        if phase != .allDone {
            phase = .hidden
            company = nil
            facts = nil
        }
    }

    /// The first conversation's task; nil when it did not start (`startError`
    /// says why, or the company already has work of its own).
    func startConversation() async -> TaskItem? {
        guard !isStarting, let company, let lead = facts?.lead else { return nil }
        isStarting = true
        defer { isStarting = false }
        do {
            return try await session.client.firstConversation(companyId: company.id, leadId: lead.id)
        } catch {
            startError = error.localizedDescription
            return nil
        }
    }

    /// Hides the card for this company on this device.
    func dismiss() {
        if let company { defaults.set(true, forKey: Self.dismissedKey(company.id)) }
        phase = .hidden
    }

    private func isOwn(_ company: Company) -> Bool {
        VendorSupport.isOwnInstance(server: session.client.baseURL, companyName: company.name)
    }

    private func shows(_ company: Company) -> Bool {
        !isOwn(company) && !settled.contains(company.id)
            && !defaults.bool(forKey: Self.dismissedKey(company.id))
            && !defaults.bool(forKey: Self.finishedKey(company.id))
    }
}
