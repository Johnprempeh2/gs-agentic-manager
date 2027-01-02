#if DEBUG
import Foundation

/// `-GSAMDemo answerlist`: Decisions one at a time on Everest's card for the
/// launch checklist, which holds a confirmation, three suggested tasks, a draft and steps with a secret.
/// Answer opens the native checklist (APP-17). Nothing leaves the phone.
enum DemoAnswerList {
    /// The demo server's answers; nil means "not mine".
    static func response(path: String, method: String) -> Data? {
        switch (method, path) {
        case ("GET", "/api/companies/c1/decisions-feed"): Data(feed.utf8)
        case ("GET", "/api/issues/i520/interactions"): Data(interactions.utf8)
        case ("GET", "/api/issues/i520/documents/exact-change/revisions"): Data(revisions.utf8)
        case ("POST", _) where path.hasPrefix("/api/issues/i520/interactions/"): Data("{}".utf8)
        default: nil
        }
    }

    private static let item = #"{"id":"att%@","companyId":"c1","sourceKind":"issue_thread_interaction","subject":{"kind":"interaction","id":"%@","metadata":{"kind":"%@","issueId":"i520"}},"relatedIssue":{"id":"i520"},"whyNow":"w","severity":"medium","activityAt":"%@"}"#

    private static var feed: String {
        let at = DemoExtra.ago(1_800)
        let items = [("int-proof", "request_confirmation"), ("int-page", "request_confirmation"), ("int-confirm", "request_confirmation"), ("int-tasks", "suggest_tasks"), ("int-verdicts", "request_item_verdicts"), ("int-draft", "request_draft_review"), ("int-steps", "request_steps")]
            .map { String(format: item, $0.0, $0.0, $0.1, at) }.joined(separator: ",")
        return """
        {"count":1,"assignableAgents":[{"id":"ag1","name":"Everest"}],"cards":[
          {"id":"task:i520","kind":"question","task":{"kind":"issue","id":"i520","title":"Launch the client portal","identifier":"GRE-520","status":"in_progress","href":"/GRE/issues/GRE-520"},
           "title":"Launch the client portal","decision":"Everest needs **seven** answers before the portal goes live.",
           "why":{"text":"The launch waits on it.","waitingSince":"\(at)"},"recommendation":null,"questions":[],
           "reason":"Everest asked you.","waiting":{"id":"ag1","name":"Everest"},"nextStep":"Everest launches the portal.","severity":"medium","activityAt":"\(at)",
           "actions":[
             {"id":"open","label":"Answer","description":"Open the question on the task and answer it there.","recommended":false,"disabledReason":null,"type":"link","requests":[],"href":"/GRE/issues/GRE-520#interaction-int-page","input":null},
             {"id":"not_now","label":"Not now","description":"d","recommended":false,"disabledReason":null,"type":"request","requests":[],"href":null,"input":null}],
           "atDesk":null,"items":[\(items)]}
        ]}
        """
    }

    /// An explanation as an agent writes one in Markdown, or the file named by `-GSAMWhyText`.
    private static var page: String {
        let own = UserDefaults.standard.string(forKey: "GSAMWhyText").flatMap { try? String(contentsOfFile: $0, encoding: .utf8) }
        let text = own ?? """
        ## Proposed change

        **Target:** `agent:00000000-1111-2222-3333-444444444444:instructions` (Meter's instructions), the "How you read the data" part.

        ```diff
        --- a/AGENTS.md
        +++ b/AGENTS.md
        @@ How you read the data
         - State how many sites are in the sample.
        +- Before adding up the month, compare the sample with the live site list.
        ```

        One line added.

        ## Evidence

        - **28 December:** two sites were found 6 and 13 days after they went live.
        - **31 December:** five small sites were noted, but not added to `sample.json`.

        ## Why this, not a bigger change

        The present rule only asks Meter to name a new site once it is known. Nothing makes Meter look for one.

        ## If you accept

        1. Meter's instructions change in a follow-up task.
        2. Another agent reviews the change before it goes live.
        """
        return String(decoding: (try? JSONEncoder().encode(text)) ?? Data("null".utf8), as: UTF8.self)
    }

    /// The card names version 1; version 2 was saved after. `-GSAMProof missing` leaves version 1 out.
    private static var revisions: String {
        func text(_ change: String) -> String {
            let page = "## Meter's instructions\n\nOne rule is replaced, in \"How you read the data\".\n\n```diff\n--- a/AGENTS.md\n+++ b/AGENTS.md\n@@ -12,4 +12,5 @@ How you read the data\n \(change)\n```\n\nNothing else changes."
            return String(decoding: (try? JSONEncoder().encode(page)) ?? Data("null".utf8), as: UTF8.self)
        }
        let named = text("State how many sites are in the sample.\n-If a site looks new, name it in the report.\n+Before adding up the month, compare the sample with the live site list.\n+Name every site that is on only one of the two lists, and say since when.\n Round costs to whole pounds.")
        let later = text("This is a later version. It must never show here.")
        let first = #"{"id":"00000000-0000-4000-8000-000000000001","key":"exact-change","revisionNumber":1,"body":\#(named)}"#
        let second = #"{"id":"00000000-0000-4000-8000-000000000002","key":"exact-change","revisionNumber":2,"body":\#(later)}"#
        return UserDefaults.standard.string(forKey: "GSAMProof") == "missing" ? "[\(second)]" : "[\(second),\(first)]"
    }

    private static var interactions: String {
        """
        [{"id":"int-proof","kind":"request_confirmation","status":"pending","summary":"Meter missed two new sites in December, so the month looked cheaper than it was.","payload":{"version":1,
          "prompt":"Should Meter check the list of live sites before it adds up the month?","acceptLabel":"Yes, change it","rejectLabel":"Leave it as it is",
          "allowDeclineReason":true,"proofDocument":{"key":"exact-change","revisionId":"00000000-0000-4000-8000-000000000001"}}},
         {"id":"int-page","kind":"request_confirmation","status":"pending","summary":"Check the list of client sites every morning, before the costs are added up.","payload":{"version":1,
          "prompt":"Add one rule to Meter's instructions? Meter would check the **live** site list before it works out the cost so far this month.","acceptLabel":"Add the rule","rejectLabel":"Leave it",
          "allowDeclineReason":true,"detailsMarkdown":\(page)}},
         {"id":"int-confirm","kind":"request_confirmation","status":"pending","payload":{"version":1,
          "prompt":"Send the launch email to all 42 clients on Monday at 9:00?","acceptLabel":"Yes, send Monday","rejectLabel":"Not yet",
          "allowDeclineReason":true,"toolAction":{"rememberActionScope":"This agent may use this action with different arguments on this connection within this project."},"detailsMarkdown":"1. Problem now: clients hear about the portal from their account manager, one by one. 2. Change: one email to every client, with their sign-in link. 3. My recommendation: send Monday, when most clients read email."}},
         {"id":"int-tasks","kind":"suggest_tasks","status":"pending","summary":"These would finish the launch. Untick any you want to leave out.","payload":{"version":1,"tasks":[
          {"clientKey":"faq","title":"Write the portal FAQ","description":"Ten common questions, from sign-in to invoices."},
          {"clientKey":"video","title":"Record a two-minute walkthrough","description":"Screen recording of the first sign-in."},
          {"clientKey":"survey","title":"Send a feedback survey after a week","priority":"low"}]}},
         {"id":"int-verdicts","kind":"request_item_verdicts","status":"pending","payload":{"version":1,"prompt":"Which of these posts may go out this week?","reasonLabel":"What should change?","items":[
          {"id":"p1","label":"Portal launch post","description":"LinkedIn, Monday.","previewMarkdown":"**Your projects in one place**\\n\\nThe new client portal opens on Monday."},
          {"id":"p2","label":"Behind the scenes","description":"Instagram, Wednesday."}]}},
         {"id":"int-draft","kind":"request_draft_review","status":"pending","payload":{"version":1,"purpose":"Launch email to clients","channel":"email",
          "subject":"Your new client portal is ready","recipients":["clients@example.com"],
          "body":"Hello,\\n\\nYour client portal opens on Monday. You can see your projects, invoices and files in one place.\\n\\nYour sign-in link is below. It takes about a minute.\\n\\nKind regards,\\nThe team"}},
         {"id":"int-steps","kind":"request_steps","status":"pending","payload":{"version":1,"title":"Create the email sending key","why":"The launch email goes out through it.","minutes":3,"risk":"money_or_live",
          "steps":[{"text":"Open the API keys page","link":{"label":"API keys","url":"https://example.com"}},{"text":"Create a key named Portal launch","copy":["Portal launch"],"expect":"The key shows once."}],
          "secret":{"secretName":"EMAIL_API_KEY","description":"Lets Everest send the launch email.","expectedPrefix":"em_"},"secretAccess":{"addresseeCanSave":true,"whoCan":[]},"progress":{"tickedSteps":[0]}}},
         {"id":"old","kind":"ask_user_questions","status":"answered","payload":{"questions":[]}}]
        """
    }
}
#endif
