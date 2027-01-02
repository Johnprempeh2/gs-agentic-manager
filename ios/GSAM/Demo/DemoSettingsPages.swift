#if DEBUG
import Foundation

/// The editing settings pages with no server. Every name is made up.
enum DemoSettingsPages {
    /// `-GSAMDemoRole viewer` (or `operator`) shows the pages as that person sees them.
    static var role: String { UserDefaults.standard.string(forKey: "GSAMDemoRole") ?? "owner" }
    /// `-GSAMDemoConflict YES`: files change on the server after they are opened.
    nonisolated(unsafe) private static var fileReads = 0

    /// What the server answers 403 for someone who only works here.
    static func refuses(path: String) -> Bool {
        role != "owner" && ["/api/admin/", "/api/plugins", "/api/instance/sign-in", "/api/instance/run", "/api/instance/entitlements"].contains { path.hasPrefix($0) }
            || ["viewer", "operator"].contains(role) && ["members", "secrets", "calendar-feed", "inbound-task-hooks", "outbound-webhooks", "invites"].contains { path.hasSuffix("/c1/\($0)") }
    }

    static func body(path: String, method: String) -> String? {
        if method == "GET", path.hasSuffix("/instructions-bundle/file"), UserDefaults.standard.bool(forKey: "GSAMDemoConflict") {
            fileReads += 1
            if fileReads > 1 { return ##"{"path":"AGENTS.md","content":"# Mica\n\nRewritten by someone else."}"## }
        }
        if method != "GET" {
            // A save on these pages is accepted; the pages that read an answer get one.
            switch path {
            case "/api/companies/c1/invites": return #"{"inviteUrl":"https://gsam.example/invite/demo","expiresAt":"2099-01-01T00:00:00.000Z"}"#
            case "/api/companies/c1/agent-hires": return #"{"agent":{"id":"ag2","name":"Sage","status":"idle"},"approval":null}"#
            case "/api/companies/c1/client-support/tickets": return ticket
            // Codex is the account that does not pass its test.
            case "/api/companies/c1/adapters/codex_local/test-environment":
                return #"{"status":"fail","checks":[{"code":"codex_hello_probe_auth_required","level":"error","message":"Codex is not signed in on this server."}]}"#
            case "/api/companies/c1/adapters/claude_local/test-environment":
                return #"{"status":"pass","checks":[{"code":"demo_hello_probe_passed","level":"info"}]}"#
            // Turning two-step on needs only the password; turning it off also asks for a code.
            case "/api/auth/sign-in/email": return UserDefaults.standard.string(forKey: "GSAMSettingsPage") == "twoStepOff" ? #"{"twoFactorRedirect":true}"# : "{}"
            case "/api/auth/two-factor/enable":
                return #"{"totpURI":"otpauth://totp/GSAM:john%40example.com?secret=MADEUPKEYFORDEMO234567ABCDEFGHIJ&issuer=GSAM","backupCodes":["demo1-aaaaa","demo2-bbbbb","demo3-ccccc","demo4-ddddd","demo5-eeeee","demo6-fffff","demo7-ggggg","demo8-hhhhh","demo9-jjjjj","demo0-kkkkk"]}"#
            case "/api/companies/c1/members/m2/handover": return handover
            case "/api/companies/c1/exports/preview", "/api/companies/c1/exports": return DemoCompanyPackage.export
            case "/api/companies/import/preview": return DemoCompanyPackage.preview
            case "/api/companies/import": return #"{"job":{"id":"demo","status":"running"}}"#
            default: return nil
            }
        }
        return DemoServerPages.pages[path] ?? pages[path]
    }

    private static func ago(_ seconds: TimeInterval) -> String { DemoExtra.ago(seconds) }

    private static let ticket = #"{"id":"tk1","kind":"support","title":"Reports arrive a day late","summary":"The Monday report came on Tuesday twice.","priority":"P2","status":"in_progress","hubOwner":"Robin","firstResponseAt":"\#(ago(7_200))","createdAt":"\#(ago(90_000))","replies":[{"id":"r1","body":"Thanks. We found the cause and are testing a fix.","sentAt":"\#(ago(7_200))"}],"attachments":[]}"#

    private static let planTicket = #"{"id":"tk2","kind":"upgrade","title":"Change our plan","summary":"Add: Booking","priority":"P3","status":"open","createdAt":"\#(ago(90_000))","replies":[],"attachments":[]}"#

    private static let handover = #"{"items":[{"ref":"issue:1","kind":"issue","title":"Book the venue","detail":"Assigned task, moves to John."},{"ref":"issue:2","kind":"issue","title":"Send the sponsor pack","detail":"Assigned task, moves to John."},{"ref":"routine:1","kind":"routine","title":"Weekly numbers","detail":"Runs for Priya, moves to John.","warning":"It uses Priya's own Google account, so John needs to connect theirs."}],"blockers":[],"warnings":["Priya's personal AI account leaves with them."]}"#

    private static let pages: [String: String] = [
        "/api/companies/c1/members": """
        {"members":[
         {"id":"m1","principalId":"u1","status":"active","membershipRole":"owner","user":{"id":"u1","name":"John","email":"john@example.com"},"grants":[],"twoStep":{"enabled":true}},
         {"id":"m2","principalId":"u2","status":"active","membershipRole":"operator","user":{"id":"u2","name":"Priya Shah","email":"priya@example.com"},"grants":[],"handover":{"canHandOver":true},"twoStep":{"enabled":true,"canReset":true}},
         {"id":"m3","principalId":"u3","status":"suspended","membershipRole":"viewer","user":{"id":"u3","name":"Tom Reed","email":"tom@example.com"},"grants":[],"handover":{"canHandOver":true},"twoStep":{"enabled":false}}],
         "access":{"currentUserId":"u1","canManageMembers":true}}
        """,
        "/api/companies/c1/invites": #"{"invites":[{"id":"i1","humanRole":"viewer","state":"active","expiresAt":"2099-01-01T00:00:00.000Z","createdAt":"\#(ago(86_400))","invitedByUser":{"id":"u1","name":"John"}}]}"#,
        "/api/companies/c1/join-requests": #"[{"id":"j1","requestType":"human","requestEmailSnapshot":"lena@example.com","requesterUser":{"id":"u9","name":"Lena Fox","email":"lena@example.com"},"createdAt":"\#(ago(3_600))"}]"#,
        "/api/companies/c1/users/me/inbox-agent-policy": #"{"mode":"allowlist","allowedAgentIds":["ag1"]}"#,
        "/api/auth/sign-in-history": #"{"events":[{"id":"e1","outcome":"signed_in","ipAddress":"81.2.69.160","userAgent":"Mozilla/5.0 (Macintosh; Intel Mac OS X 15_2) Version/18.2 Safari/605.1.15","at":"\#(ago(3_600))"},{"id":"e2","outcome":"wrong_password","ipAddress":"81.2.69.160","userAgent":"Mozilla/5.0 (Macintosh; Intel Mac OS X 15_2) Version/18.2 Safari/605.1.15","at":"\#(ago(3_700))"}]}"#,
        "/api/companies/c1/ai-connections": #"{"currentUserId":"u1","connections":[{"id":"ai1","grantId":"gr1","provider":"anthropic","method":"subscription","name":"My Claude","ownership":"personal","isDefault":true,"status":"connected"},{"id":"ai2","grantId":"gr2","provider":"openai","method":"api_key","name":"Company OpenAI","ownership":"shared","isDefault":false,"status":"connected"}]}"#,
        "/api/companies/c1/adapters/claude_local/models": #"[{"id":"claude-opus-5-5","label":"Claude Opus 5.5"},{"id":"claude-sonnet-5","label":"Claude Sonnet 5"},{"id":"claude-haiku-4-5","label":"Claude Haiku 4.5"}]"#,
        "/api/companies/c1/adapters/codex_local/models": #"[{"id":"gpt-6-astra","label":"GPT-6 Astra"}]"#,
        "/api/agents/ag2/instructions-bundle": #"{"entryFile":"AGENTS.md","editable":true,"warnings":[],"files":[{"path":"AGENTS.md","isEntryFile":true,"editable":true},{"path":"TOOLS.md","isEntryFile":false,"editable":true}]}"#,
        "/api/agents/ag2/instructions-bundle/file": ##"{"path":"AGENTS.md","content":"# Mica\n\nYou are the researcher.\n\n- Start with the question, then find three good sources.\n- Say what you could not check.\n- Keep briefs to one page."}"##,
        "/api/companies/c1/budgets/overview": """
        {"policies":[
         {"policyId":"b1","scopeType":"company","scopeId":"c1","scopeName":"Company","windowKind":"calendar_month_utc","amount":250000,"observedAmount":168400,"warnPercent":80,"hardStopEnabled":true,"notifyEnabled":true},
         {"policyId":"b2","scopeType":"agent","scopeId":"ag2","scopeName":"Mica","windowKind":"calendar_month_utc","amount":40000,"observedAmount":40120,"warnPercent":80,"hardStopEnabled":true,"notifyEnabled":true,"paused":true}],
         "activeIncidents":[{"id":"bi1","scopeType":"agent","scopeName":"Mica","amountLimit":40000,"amountObserved":40120}]}
        """,
        "/api/companies/c1/costs/summary": #"{"spendCents":168400,"budgetCents":250000}"#,
        "/api/companies/c1/costs/by-agent": #"[{"agentName":"Everest","costCents":98200,"tasksDone":41},{"agentName":"Mica","costCents":40120,"tasksDone":17},{"agentName":"Ridge","costCents":30080,"tasksDone":12}]"#,
        "/api/companies/c1/costs/by-provider": #"[{"provider":"anthropic","model":"claude-opus-5-5","costCents":131000},{"provider":"openai","model":"gpt-6-astra","costCents":37400}]"#,
        "/api/companies/c1/costs/by-project": #"[{"projectName":"Innovation Day","costCents":90300},{"projectName":"Website refresh","costCents":44100}]"#,
        "/api/instance/billing-account": #"{"account":{"planName":"Team","termKind":"annual","termStartsOn":"2026-09-01","currency":"GBP","serviceFeeCents":1200000,"modules":[{"key":"crm","feeCents":null},{"key":"website_analytics","feeCents":null},{"key":"marketing","feeCents":25000}]},"status":{"state":"active","renewsOn":"2027-09-01","currentPeriodEnd":"2027-08-31"},"invoices":[{"reference":"DEMO-004","periodStart":"2026-11-01","periodEnd":"2026-11-30","amountCents":120000,"currency":"GBP","status":"paid","url":"https://example.com/invoice"}],"usage":{"usedPercent":62,"forecastPercent":88,"daysElapsed":22,"daysInWindow":31}}"#,
        "/api/companies/c1/client-support/tickets": "[\(ticket),\(planTicket)]",
        "/api/companies/c1/me/user-secrets": #"[{"definition":{"id":"ud1","key":"DESIGN_TOOL_KEY","name":"Design tool key","description":"Lets agents open your drafts","usageGuidance":"In the design tool, open Account, then Access keys.","status":"active"},"secret":null},{"definition":{"id":"ud2","key":"CODE_HOST_KEY","name":"Code host key","description":"Pull requests in your name","status":"active"},"secret":{"id":"us2","status":"active"}}]"#,
        "/api/companies/c1/user-secret-definitions/ud1/coverage": #"{"configuredCount":1,"missingCount":2,"inactiveCount":0}"#,
        "/api/companies/c1/user-secret-definitions/ud2/coverage": #"{"configuredCount":3,"missingCount":0,"inactiveCount":0}"#,
        "/api/companies/c1/secrets": #"[{"id":"se1","key":"WEATHER_API_KEY","name":"Weather API key","status":"active","scope":"company","description":"Used by Mica","latestVersion":2,"referenceCount":1},{"id":"se2","key":"OLD_FEED","name":"Old feed","status":"disabled","scope":"company","referenceCount":0}]"#,
        "/api/companies/c1/skills": "[\(skill),{\"id\":\"sk2\",\"name\":\"Weekly numbers\",\"description\":\"How to build the Friday report.\",\"editable\":false,\"attachedAgentCount\":3}]",
        "/api/companies/c1/skills/sk1": skill,
        "/api/companies/c1/skills/sk1/files": ##"{"content":"# Client brief\n\nOne page: goal, people, dates, risks."}"##,
        "/api/companies/c1/calendar-feed": #"{"enabled":false,"lastFetchedAt":null}"#,
        "/api/companies/c1/inbound-task-hooks": #"[{"id":"ih1","name":"Website enquiry form","path":"/api/inbound/tasks/demo","enabled":true,"useCount":14}]"#,
        "/api/companies/c1/outbound-webhooks": #"[{"id":"oh1","name":"Slack client updates","maskedUrl":"https://hooks.slack.example/…a1b2","events":["task.done"],"enabled":true,"lastDeliveryOk":true}]"#,
    ]

    private static let skill = #"{"id":"sk1","name":"Client brief","description":"How to write a one-page brief.","editable":true,"attachedAgentCount":1}"#
}
#endif
