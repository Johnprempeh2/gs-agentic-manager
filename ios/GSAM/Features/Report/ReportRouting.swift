import Foundation

// Who a report goes to. Owners are found by role and title, never by name,
// so the same app works for every company that runs GSAM.

/// What the report is about: the first thing the sheet asks.
enum ReportKind: String, CaseIterable, Identifiable, Sendable {
    case app, agent, idea, other

    var id: String { rawValue }

    var name: String {
        switch self {
        case .app: "App problem"
        case .agent: "Agent behaviour"
        case .idea: "Idea"
        case .other: "Something else"
        }
    }

    var line: String {
        switch self {
        case .app: "Something in the app is broken or looks wrong"
        case .agent: "An agent misunderstood, ignored an instruction or answered badly"
        case .idea: "Something the app or the agents should do"
        case .other: "Anything that fits nowhere else"
        }
    }

    var symbol: String {
        switch self {
        case .app: "iphone.gen3"
        case .agent: "person.crop.circle.badge.exclamationmark"
        case .idea: "lightbulb"
        case .other: "ellipsis.bubble"
        }
    }

    /// Starts the task's title, before the first line typed.
    var titlePrefix: String {
        switch self {
        case .app: "App problem"
        case .agent: "Agent behaviour"
        case .idea: "Idea"
        case .other: "Report"
        }
    }

    /// The placeholder of the main text field.
    var prompt: String {
        switch self {
        case .app: "What went wrong?"
        case .agent: "What happened?"
        case .idea: "What should GSAM do?"
        case .other: "What's on your mind?"
        }
    }
}

/// Where customers' app problems go: Greatstone, the app's maker.
enum VendorSupport {
    // TODO(John): choose the support address
    static let address = "support@greatstone.example"
    /// Greatstone's own GSAM servers. Any other server is a customer's.
    static let ownInstanceHosts: Set<String> = ["gsam.tail83d26c.ts.net"]
    /// Greatstone's own company, for when it is reached by another address.
    static let ownCompanyName = "Greatstone International"
    /// The way customers' app problems reach Greatstone today.
    static let destination: VendorReportDestination = .email(address)

    /// Greatstone's own instance: its server, or its company on any server.
    static func isOwnInstance(server: URL, companyName: String?) -> Bool {
        if let host = server.host()?.lowercased(), ownInstanceHosts.contains(host) { return true }
        return isOwnCompany(companyName)
    }

    /// Greatstone itself, not another company on its server.
    static func isOwnCompany(_ name: String?) -> Bool {
        name?.trimmingCharacters(in: .whitespaces).caseInsensitiveCompare(ownCompanyName) == .orderedSame
    }
}

/// How a report leaves for Greatstone.
enum VendorReportDestination: Equatable, Sendable {
    /// Mail, pre-filled, sent by the person from their own Mail app.
    case email(String)
    /// A future Greatstone intake service. Not built, and nothing routes here yet.
    case intake(URL)
}

enum ReportRouting {
    enum Owner: Equatable {
        /// A task in the company, for this agent; nil when the company has no agents.
        case task(Agent?)
        /// Out of the customer's workspace, to Greatstone.
        case vendor(VendorReportDestination)
    }

    /// The rules, in one place:
    /// - Agent behaviour: a reflection coach, else the agent's manager, else the lead.
    /// - Idea and Something else: the lead.
    /// - App problem: on Greatstone's own instance its iOS engineer, else the lead;
    ///   on a customer's server, Greatstone (never a task in their workspace).
    static func owner(
        for kind: ReportKind, agents: [Agent], about: Agent? = nil,
        ownInstance: Bool, preferredLead: String? = nil
    ) -> Owner {
        if kind == .app, !ownInstance { return .vendor(VendorSupport.destination) }
        let live = agents.filter { $0.status != "terminated" }
        let lead = live.lead(preferring: preferredLead)
        switch kind {
        case .idea, .other:
            return .task(lead)
        case .agent:
            // Not the coach itself when the report is about the coach.
            let coach = live.first { $0.id != about?.id && words($0).contains { $0 == "coach" || $0 == "reflection" } }
            let manager = about?.reportsTo.flatMap { id in live.first { $0.id == id } }
            return .task(coach ?? manager ?? lead)
        case .app:
            let ios = live.first { agent in
                let words = words(agent)
                return words.contains("ios") && words.contains { $0.hasPrefix("engineer") }
            }
            return .task(ios ?? lead)
        }
    }

    /// The screenshot goes along unless the report leaves for Greatstone,
    /// where it may show the customer's data.
    static func screenshotOnByDefault(_ owner: Owner) -> Bool {
        if case .vendor = owner { return false }
        return true
    }

    /// The words of an agent's title and role, so "iOS" never matches "curious".
    private static func words(_ agent: Agent) -> [String] {
        "\(agent.title ?? "") \(agent.role ?? "")".lowercased()
            .split { !$0.isLetter && !$0.isNumber }.map(String.init)
    }
}
