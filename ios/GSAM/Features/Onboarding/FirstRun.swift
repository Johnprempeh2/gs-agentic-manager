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

    var title: String {
        switch self {
        case .lead: "Choose your lead agent"
        case .connector: "Connect an app"
        case .project: "Start a project"
        case .alerts: "Turn on decision alerts"
        }
    }

    /// One line under the title. With no agents, the lead step hires one.
    func detail(liveAgents: Int) -> String {
        switch self {
        case .lead: liveAgents == 0 ? "Hire your first agent. It leads the team." : "The agent that plans the work and answers first."
        case .connector: "Email, calendar or files, so agents can do real work."
        case .project: "Give your agents a goal to work towards."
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
    func action(liveAgents: Int) -> FirstRunAction {
        switch self {
        case .lead: liveAgents == 0 ? .hireAgent : .chooseLead
        case .connector: .addConnector
        case .project: .newProject
        case .alerts: .turnOnAlerts
        }
    }
}

/// Where a set-up step or an empty screen's button goes.
enum FirstRunAction: Equatable, Sendable {
    case chooseLead, hireAgent, addConnector, newProject, turnOnAlerts, quickStarts

    /// The app link it opens; nil for the ones a screen handles itself
    /// (the New project sheet, the alerts permission, Quick starts).
    func link(prefix: String?) -> AppLink? {
        switch self {
        case .chooseLead: .lead
        case .hireAgent: .settings("hire")
        case .addConnector: .settings(FirstRun.addConnectorSection)
        case .newProject, .turnOnAlerts, .quickStarts: nil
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
    /// Approvals of any status, plus cards on the decisions feed now.
    var decisionsEver: Int
    /// The phone lets GSAM send alerts.
    var alertsOn: Bool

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
        let live = agents.filter { $0.status != "terminated" }
        if let id = defaultChatAgentId, let chosen = live.first(where: { $0.id == id }),
           !["paused", "pending_approval"].contains(chosen.status ?? "") {
            return true
        }
        return live.contains { $0.role == "ceo" }
    }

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
        let lead = hasLead(agents: team, defaultChatAgentId: company.defaultChatAgentId)
        if !started, live > 1, lead { return nil }
        async let projects = client.wsProjects(companyId: company.id)
        async let approvals: [JSONValue] = client.send("GET", "/api/companies/\(company.id)/approvals")
        async let feed = client.decisionsFeed(companyId: company.id)
        // Members who cannot see connectors still get the card; the step stays open.
        async let connectors = try? client.connectors(companyId: company.id)
        return FirstRunFacts(
            liveAgents: live,
            hasLead: lead,
            hasConnector: hasActiveConnector(await connectors ?? []),
            projects: (try await projects).count,
            decisionsEver: (try await approvals).count + (try await feed).count,
            alertsOn: alertsOn(alerts)
        )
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
