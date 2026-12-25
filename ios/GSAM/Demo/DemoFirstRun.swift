#if DEBUG
import Foundation

/// A customer's brand-new company (Northwind Logistics) for the "Get started"
/// card. `newcompany`: no agents, no projects, no decisions, one app
/// connected, alerts not asked: "1 of 4". `newcompanydone`: a CEO, a
/// project and alerts on as well: "You're set up". Anything not answered
/// here falls back to the demo's empty answers.
enum DemoFirstRun {
    /// `-GSAMBlank YES` shows any other screen for the same new company; `-GSAMBlank lead` once it has its first agent, `-GSAMBlank people` with a colleague in it.
    static func covers(_ screen: DemoMode.Screen) -> Bool {
        screen == .newcompany || screen == .newcompanydone || UserDefaults.standard.string(forKey: "GSAMBlank") != nil
    }

    static func response(screen: DemoMode.Screen, path: String, method: String) -> Data? {
        body(done: screen == .newcompanydone || UserDefaults.standard.string(forKey: "GSAMBlank") == "lead", path: path, method: method).map { Data($0.utf8) }
    }

    /// A sample hire lasts until the app closes.
    nonisolated(unsafe) private static var hired = false
    /// So does the first conversation: `begun`, then `answered`.
    nonisolated(unsafe) private static var begun = false
    nonisolated(unsafe) private static var answered = false

    private static var now: String { DemoExtra.ago(20) }
    private static var task: String {
        #"{"id":"nwt1","companyId":"c1","identifier":"NWL-1","title":"Getting started","description":null,"status":"\#(answered ? "in_progress" : "todo")","priority":"medium","assigneeAgentId":"nw1","assigneeUserId":null,"executionRunId":null,"updatedAt":"\#(now)","projectId":"np0","parentId":null,"createdByUserId":"u1","originKind":"onboarding_first_task"}"#
    }
    /// The server's own words (server/src/onboarding-assets/first-task).
    private static var greeting: String {
        #"[{"id":"nwm1","issueId":"nwt1","authorType":"agent","body":"Welcome to GS Agentic Manager! I'm Atlas, your first agent teammate. Pick how you'd like to start and I'll take it from there.","authorAgentId":"nw1","authorUserId":null,"createdAt":"\#(now)"}]"#
    }
    private static let question = """
    [{"id":"nwq1","kind":"ask_user_questions","status":"pending","payload":{"questions":[{"id":"start","prompt":"What would you like to do?","selectionMode":"single","required":true,"options":[
      {"id":"interview","label":"Interview me and propose a plan and an agent team to execute it.","description":"A few questions about what you're building, then a short plan and the team to carry it out, for you to approve."},
      {"id":"task","label":"I have a task in mind","description":"Describe it and I'll propose how to get it done.","freeText":true}]}]}}]
    """
    private static var feed: String {
        """
        {"count":1,"assignableAgents":[],"cards":[{"id":"interaction:nwq1","kind":"question","task":{"kind":"issue","id":"nwt1","title":"Getting started","identifier":"NWL-1","status":"todo","href":"/NWL/issues/NWL-1"},
         "title":"Getting started","decision":"What would you like to do?","why":{"text":"Atlas is waiting on your answer.","waitingSince":"\(DemoExtra.ago(10))"},"recommendation":null,"questions":[],
         "reason":"Waiting for your answer.","waiting":{"id":"nw1","name":"Atlas"},"nextStep":"Atlas carries on.","severity":"medium","activityAt":"\(DemoExtra.ago(10))","actions":[],"atDesk":null,
         "items":[{"id":"nwa1","companyId":"c1","sourceKind":"issue_thread_interaction","subject":{"kind":"interaction","id":"nwq1","metadata":{"kind":"ask_user_questions","issueId":"nwt1"}},"relatedIssue":{"id":"nwt1"},"whyNow":"w","severity":"medium","activityAt":"\(DemoExtra.ago(10))"}]}]}
        """
    }

    private static func body(done: Bool, path: String, method: String) -> String? {
        if method == "POST", path == "/api/companies/c1/agent-hires" {
            hired = true
            return #"{"agent":{"id":"nw1","name":"Atlas","status":"idle"},"approval":null}"#
        }
        if method == "POST", path == "/api/companies/c1/projects" { return #"{"id":"np0","name":"Onboarding","status":"in_progress"}"# }
        if method == "POST", path == "/api/companies/c1/issues" { begun = true; return task }
        if method == "POST", path == "/api/issues/nwt1/interactions/nwq1/respond" { answered = true; return "{}" }
        guard method == "GET" else { return nil }
        switch path {
        case "/api/companies/c1/issues" where begun: return "[\(task)]"
        case "/api/companies/c1/decisions-feed" where begun && !answered: return feed
        case "/api/issues/nwt1", "/api/issues/NWL-1": return task
        case "/api/issues/nwt1/comments": return greeting
        case "/api/issues/nwt1/work-products", "/api/issues/nwt1/documents", "/api/issues/nwt1/attachments": return "[]"
        case "/api/issues/nwt1/interactions": return question
        case "/api/companies":
            return #"[{"id":"c1","name":"Northwind Logistics","issuePrefix":"NWL"}]"#
        case "/api/companies/c1":
            return #"{"id":"c1","name":"Northwind Logistics","issuePrefix":"NWL","status":"active"}"#
        case "/api/companies/c1/agents":
            return done || hired ? #"[{"id":"nw1","name":"Atlas","title":"Lead agent","role":"ceo","status":"idle","reportsTo":null}]"# : "[]"
        case "/api/companies/c1/projects":
            return begun ? #"[{"id":"np0","name":"Onboarding","status":"in_progress","taskCount":1,"doneTaskCount":0}]"# : done ? #"[{"id":"np1","name":"Customer onboarding","description":"Welcome pack and first calls.","status":"planned","taskCount":0,"doneTaskCount":0}]"# : "[]"
        case "/api/companies/c1/approvals":
            return "[]"
        case "/api/companies/c1/tools/connections":
            return #"{"connections":[{"id":"cn-gmail","companyId":"c1","name":"Gmail","authKind":"oauth","status":"active","healthStatus":"ok","enabled":true}]}"#
        case "/api/companies/c1/user-directory" where UserDefaults.standard.string(forKey: "GSAMBlank") == "people":
            return #"{"users":[{"principalId":"u9","status":"active","user":{"id":"u9","name":"Sam Reed","email":"sam@northwind.example"}}]}"#
        default:
            let empty = ["issues", "pipelines", "goals", "routines", "skills", "mailboxes", "team-chats", "secrets"]
            return empty.contains { path == "/api/companies/c1/\($0)" } ? "[]" : nil
        }
    }
}
#endif
