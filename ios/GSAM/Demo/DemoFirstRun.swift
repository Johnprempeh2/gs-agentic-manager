#if DEBUG
import Foundation

/// A customer's brand-new company (Northwind Logistics) for the "Get started"
/// card. `newcompany`: no agents, no projects, no decisions, one app
/// connected, alerts not asked: "1 of 4". `newcompanydone`: a CEO, a
/// project and alerts on as well: "You're set up". Anything not answered
/// here falls back to the demo's empty answers.
enum DemoFirstRun {
    static func covers(_ screen: DemoMode.Screen) -> Bool { screen == .newcompany || screen == .newcompanydone }

    static func response(screen: DemoMode.Screen, path: String, method: String) -> Data? {
        body(done: screen == .newcompanydone, path: path, method: method).map { Data($0.utf8) }
    }

    private static func body(done: Bool, path: String, method: String) -> String? {
        guard method == "GET" else { return nil }
        switch path {
        case "/api/companies":
            return #"[{"id":"c1","name":"Northwind Logistics","issuePrefix":"NWL"}]"#
        case "/api/companies/c1":
            return #"{"id":"c1","name":"Northwind Logistics","issuePrefix":"NWL","status":"active"}"#
        case "/api/companies/c1/agents":
            return done ? #"[{"id":"nw1","name":"Atlas","title":"Lead agent","role":"ceo","status":"idle","reportsTo":null}]"# : "[]"
        case "/api/companies/c1/projects":
            return done ? #"[{"id":"np1","name":"Customer onboarding","description":"Welcome pack and first calls.","status":"planned","taskCount":0,"doneTaskCount":0}]"# : "[]"
        case "/api/companies/c1/approvals":
            return "[]"
        case "/api/companies/c1/tools/connections":
            return #"{"connections":[{"id":"cn-gmail","companyId":"c1","name":"Gmail","authKind":"oauth","status":"active","healthStatus":"ok","enabled":true}]}"#
        default:
            return nil
        }
    }
}
#endif
