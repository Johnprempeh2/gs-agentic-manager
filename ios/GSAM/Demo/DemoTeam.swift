#if DEBUG
import Foundation

/// Team live's sample data: the Greatstone team as it is, about thirty
/// agents, most reporting straight to Everest, a few working, and the
/// small team chats that link who works with whom.
enum DemoTeam {
    static func body(path: String) -> String? {
        if path.hasSuffix("/agents") { return agents }
        if path.hasSuffix("/issues") { return tasks }
        if path.hasSuffix("/team-chats") { return chats }
        return nil
    }

    /// Id, name, title, role, manager. Everest, Mica and Ridge keep the ids
    /// the decisions feed uses, so their "needs you" badges show.
    private static let team: [(String, String, String, String, String?)] = [
        ("ag1", "Everest", "Lead agent", "ceo", nil),
        ("ag2", "Mica", "UI Engineer", "engineer", "ag1"),
        ("ag3", "Ridge", "Reliability Engineer", "engineer", "ag1"),
        ("ag4", "Summit", "QA / Verification Engineer", "qa", "ag1"),
        ("ag5", "Keystone", "Release Manager", "engineer", "ag1"),
        ("ag6", "Flint", "Release Verifier", "qa", "ag5"),
        ("ag7", "Mason", "Product Engineer", "engineer", "ag1"),
        ("ag8", "Quartz", "iOS Engineer", "engineer", "ag1"),
        ("ag9", "Lintel", "Website Engineer", "engineer", "ag1"),
        ("ag10", "Facet", "UI Engineer (Codex)", "engineer", "ag1"),
        ("ag11", "Bedrock", "Instance Engineer", "engineer", "ag1"),
        ("ag12", "Trestle", "Mobility Platform Architect", "engineer", "ag1"),
        ("ag13", "Beacon", "Lead: Beta and Upstream", "pm", "ag1"),
        ("ag14", "Delta", "Upstream Integrator", "engineer", "ag13"),
        ("ag15", "Touchstone", "Method Assurance Reviewer", "qa", "ag1"),
        ("ag16", "Cornerstone", "Engagement Lead", "pm", "ag1"),
        ("ag17", "Assay", "Evidence Analyst", "researcher", "ag16"),
        ("ag18", "Quarry", "Discovery Analyst", "researcher", "ag16"),
        ("ag19", "Chisel", "Demo Builder", "designer", "ag16"),
        ("ag20", "Whetstone", "Deal Challenger", "general", "ag1"),
        ("ag21", "Tally", "Concession and Commercial Analyst", "researcher", "ag1"),
        ("ag22", "Mikey", "Marketing Lead and Design Reviewer", "general", "ag1"),
        ("ag23", "Slate", "Content Producer", "general", "ag22"),
        ("ag24", "Prism", "Visual Storyteller", "designer", "ag22"),
        ("ag25", "Lodestone", "Intelligence Analyst", "researcher", "ag1"),
        ("ag26", "Bastion", "Ghana Regulation and Risk Analyst", "researcher", "ag1"),
        ("ag27", "Harbor", "Lead: Productization", "pm", "ag1"),
        ("ag28", "Scout", "Market Intelligence Analyst", "researcher", "ag27"),
        ("ag29", "Meter", "Cost Controller", "general", "ag1"),
        ("ag30", "Cairn", "Inbox Organiser", "pm", "ag1"),
        ("ag31", "Summarizer", "Summarizer", "general", "ag1"),
        ("ag32", "Hermes", "On-demand agent", "general", nil),
        ("ag33", "Reflection Coach", "Reflection Coach", "general", nil),
    ]

    /// Who is on a task right now, and what.
    private static let working: [(String, String, String)] = [
        ("ag2", "4230", "Build the new board header"),
        ("ag4", "4231", "Verify the December release"),
        ("ag6", "4232", "Preview check for v2026.12.2"),
        ("ag8", "4233", "Spread out the Team view map"),
        ("ag16", "4234", "Northwind proposal"),
        ("ag24", "4235", "Launch visuals for the dashboard"),
        ("ag28", "4236", "Ghana fintech market scan"),
    ]

    private static var agents: String {
        let busy = Set(working.map(\.0))
        let rows = team.map { id, name, title, role, manager in
            let status = id == "ag7" ? "paused" : busy.contains(id) ? "running" : "idle"
            let boss = manager.map { "\"\($0)\"" } ?? "null"
            return #"{"id":"\#(id)","name":"\#(name)","title":"\#(title)","role":"\#(role)","status":"\#(status)","reportsTo":\#(boss)}"#
        }
        return "[" + rows.joined(separator: ",") + "]"
    }

    private static var tasks: String {
        let rows = working.enumerated().map { index, item in
            let (agent, key, title) = item
            let when = Date().addingTimeInterval(-Double(index + 1) * 240).formatted(.iso8601)
            return #"{"id":"tl\#(key)","companyId":"c1","identifier":"GRE-\#(key)","title":"\#(title)","description":null,"status":"in_progress","priority":"medium","assigneeAgentId":"\#(agent)","assigneeUserId":null,"executionRunId":"run-\#(key)","updatedAt":"\#(when)","lastActivityAt":"\#(when)","isUnreadForMe":false}"#
        }
        return "[" + rows.joined(separator: ",") + "]"
    }

    /// Small rooms link their agents on the map; "Everyone" is too big to.
    private static var chats: String {
        let rooms: [(String, String, [String])] = [
            ("tc1", "Release room", ["ag5", "ag6", "ag4", "ag7", "ag8"]),
            ("tc2", "Northwind pitch", ["ag16", "ag20", "ag19", "ag21"]),
            ("tc3", "Dashboard launch", ["ag22", "ag24", "ag23", "ag2"]),
            ("tc4", "Ghana market", ["ag26", "ag25", "ag28", "ag17"]),
            ("tc5", "Upstream sync", ["ag13", "ag14", "ag3", "ag11"]),
            ("tc6", "Everyone", team.map(\.0)),
        ]
        let names = Dictionary(uniqueKeysWithValues: team.map { ($0.0, $0.1) })
        let when = Date().addingTimeInterval(-3_600).formatted(.iso8601)
        let rows = rooms.map { id, title, agents in
            let members = [#"{"type":"user","id":"u1","name":"John"}"#] + agents.map { #"{"type":"agent","id":"\#($0)","name":"\#(names[$0] ?? $0)"}"# }
            return #"{"id":"\#(id)","identifier":"GRE-90\#(id.dropFirst(2))","kind":"group","title":"\#(title)","members":[\#(members.joined(separator: ","))],"lastMessageAt":"\#(when)","lastMessagePreview":"On it.","lastMessageFromMe":false,"unreadCount":0,"muted":false}"#
        }
        return "[" + rows.joined(separator: ",") + "]"
    }
}
#endif
