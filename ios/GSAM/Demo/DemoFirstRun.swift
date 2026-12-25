#if DEBUG
import Foundation

/// A customer's brand-new company (Northwind Logistics) for the "Get started"
/// card. `newcompany`: no agents, no projects, no decisions, one app
/// connected, alerts not asked: "1 of 4". `newcompanydone`: a CEO, a
/// project and alerts on as well: "You're set up". Anything not answered
/// here falls back to the demo's empty answers.
enum DemoFirstRun {
    /// `-GSAMBlank YES` shows any other screen for the same new company; `-GSAMBlank lead` once it has its first agent.
    static func covers(_ screen: DemoMode.Screen) -> Bool {
        screen == .newcompany || screen == .newcompanydone || UserDefaults.standard.string(forKey: "GSAMBlank") != nil
    }

    static func response(screen: DemoMode.Screen, path: String, method: String) -> Data? {
        body(done: screen == .newcompanydone || UserDefaults.standard.string(forKey: "GSAMBlank") == "lead", path: path, method: method).map { Data($0.utf8) }
    }

    /// A sample hire lasts until the app closes.
    nonisolated(unsafe) private static var hired = false

    private static func body(done: Bool, path: String, method: String) -> String? {
        if method == "POST", path == "/api/companies/c1/agent-hires" {
            hired = true
            return #"{"agent":{"id":"nw1","name":"Atlas","status":"idle"},"approval":null}"#
        }
        guard method == "GET" else { return nil }
        switch path {
        case "/api/companies":
            return #"[{"id":"c1","name":"Northwind Logistics","issuePrefix":"NWL"}]"#
        case "/api/companies/c1":
            return #"{"id":"c1","name":"Northwind Logistics","issuePrefix":"NWL","status":"active"}"#
        case "/api/companies/c1/agents":
            return done || hired ? #"[{"id":"nw1","name":"Atlas","title":"Lead agent","role":"ceo","status":"idle","reportsTo":null}]"# : "[]"
        case "/api/companies/c1/projects":
            return done ? #"[{"id":"np1","name":"Customer onboarding","description":"Welcome pack and first calls.","status":"planned","taskCount":0,"doneTaskCount":0}]"# : "[]"
        case "/api/companies/c1/approvals":
            return "[]"
        case "/api/companies/c1/tools/connections":
            return #"{"connections":[{"id":"cn-gmail","companyId":"c1","name":"Gmail","authKind":"oauth","status":"active","healthStatus":"ok","enabled":true}]}"#
        default:
            let empty = ["issues", "pipelines", "goals", "routines", "skills", "mailboxes", "team-chats", "secrets"]
            return empty.contains { path == "/api/companies/c1/\($0)" } ? "[]" : nil
        }
    }
}
#endif
