#if DEBUG
import Foundation

/// Inbox, Today's morning summary and the dashboard, with no server.
enum DemoInbox {
    static func body(path: String, query: String, method: String, empty: Bool) -> String? {
        if path.hasSuffix("/issues"), method == "GET", query.contains("touchedByUserId") {
            if empty { return "[]" }
            return query.contains("unreadForUserId") ? "[\(rows.filter { $0.contains("\"isUnreadForMe\":true") }.joined(separator: ","))]" : "[\(rows.joined(separator: ","))]"
        }
        if path.hasSuffix("/activity/mine") { return empty ? "[]" : "[\(updates.joined(separator: ","))]" }
        if path.hasSuffix("/inbox-archive") || path.hasSuffix("/read") { return "{}" }
        return nil
    }

    private static func ago(_ s: TimeInterval) -> String { DemoExtra.ago(s) }

    /// What others did on those tasks, as the server's `/activity/mine` says it.
    private static var updates: [String] {
        func update(_ id: String, _ task: String, _ action: String, _ agent: String, _ name: String, _ seconds: TimeInterval, _ extra: String = "") -> String {
            #"{"id":"\#(id)","issueId":"\#(task)","action":"issue.\#(action)","actorType":"\#(agent == "kofi" ? "user" : "agent")","actorId":"\#(agent)","actorName":"\#(name)","createdAt":"\#(ago(seconds))"\#(extra)}"#
        }
        return [
            update("u1", "t7", "comment_added", "ag2", "Mica", 240, #","words":"The notes are ready for the release. I kept them to **five lines** and left out the internal fixes. Shall I add the two screenshots from last week?""#),
            update("u2", "t1", "updated", "ag1", "Everest", 900, #","status":"in_review","previousStatus":"in_progress""#),
            update("u3", "t1", "comment_added", "ag1", "Everest", 930, #","words":"Every check passed on the preview (run 8f14e45f-ceea-467f-a1d6-0b9f3c2e7d15, finished 2026-12-30T21:14:06Z).\n\n```diff\n- retries: 1\n+ retries: 3\n```\n\nLive stays as it is until you say so.""#),
            update("u4", "t8", "work_product_created", "ag3", "Vesper", 1_500, #","name":"Rollback steps""#),
            update("u5", "t5", "thread_interaction_created", "ag2", "Mica", 2_400, #","interactionKind":"ask_user_questions","name":"Which price should lead the proposal?","words":"The fixed price is easier to approve; the monthly one is worth more over a year.""#),
            update("u6", "t2", "attachment_added", "ag2", "Mica", 7_000, #","name":"header-option-b.png""#),
            update("u6a", "t2", "document_updated", "ag2", "Mica", 7_300, #","name":"Header notes""#),
            update("u6b", "t2", "document_updated", "ag2", "Mica", 7_700, #","name":"Header notes""#),
            update("u6c", "t2", "document_updated", "ag2", "Mica", 8_000, #","name":"Header notes""#),
            update("u7", "t2", "comment_added", "ag2", "Mica", 8_200, #","words":"Two headers are close. Option B keeps the logo clear of the search field on small screens.""#),
            update("u8", "t6", "updated", "ag3", "Vesper", 95_000, #","status":"done","previousStatus":"in_progress""#),
            update("u9", "t6", "comment_added", "ag3", "Vesper", 95_040, #","words":"November matches Stripe to the penny. One refund of £40 was booked twice; I took the second one out.""#),
            update("u10", "t3", "updated", "ag3", "Vesper", 260_000, #","status":"blocked","previousStatus":"in_progress""#),
            update("u11", "t3", "comment_added", "ag3", "Vesper", 260_020, #","words":"The new disk is not plugged in yet. I carry on as soon as it shows up.""#),
            update("u12", "t3", "updated", "kofi", "Kofi Mensah", 300_000, #","givenToMe":true"#),
        ]
    }

    private static var rows: [String] {
        [
            #"{"id":"t1","companyId":"c1","identifier":"GRE-4210","title":"Release v2026.12.2 to live","description":null,"status":"in_review","priority":"high","assigneeAgentId":"ag1","assigneeUserId":null,"executionRunId":null,"updatedAt":"\#(ago(900))","lastActivityAt":"\#(ago(900))","isUnreadForMe":false}"#,
            // Sub-tasks agents made for the release: their news shows on GRE-4210.
            #"{"id":"t7","companyId":"c1","identifier":"GRE-4212","title":"Write the release notes","description":null,"status":"in_progress","priority":"medium","assigneeAgentId":"ag2","assigneeUserId":null,"executionRunId":"run3","updatedAt":"\#(ago(240))","lastActivityAt":"\#(ago(240))","isUnreadForMe":true,"parentId":"t1"}"#,
            #"{"id":"t8","companyId":"c1","identifier":"GRE-4213","title":"Check the rollback steps","description":null,"status":"todo","priority":"medium","assigneeAgentId":"ag3","assigneeUserId":null,"executionRunId":null,"updatedAt":"\#(ago(1_500))","lastActivityAt":"\#(ago(1_500))","isUnreadForMe":false,"parentId":"t7"}"#,
            #"{"id":"t5","companyId":"c1","identifier":"GRE-4231","title":"Draft the Harbour proposal for January","description":null,"status":"in_progress","priority":"high","assigneeAgentId":"ag2","assigneeUserId":null,"executionRunId":"run2","updatedAt":"\#(ago(2_400))","lastActivityAt":"\#(ago(2_400))","isUnreadForMe":true}"#,
            #"{"id":"t2","companyId":"c1","identifier":"GRE-4101","title":"Pick the new board header and build it in the design system","description":null,"status":"in_progress","priority":"medium","assigneeAgentId":"ag2","assigneeUserId":null,"executionRunId":"run1","updatedAt":"\#(ago(7_000))","lastActivityAt":"\#(ago(7_000))","isUnreadForMe":false}"#,
            #"{"id":"t6","companyId":"c1","identifier":"GRE-4188","title":"Reconcile November spend with Stripe","description":null,"status":"done","priority":"medium","assigneeAgentId":"ag3","assigneeUserId":null,"executionRunId":null,"updatedAt":"\#(ago(95_000))","lastActivityAt":"\#(ago(95_000))","isUnreadForMe":true}"#,
            #"{"id":"t3","companyId":"c1","identifier":"GRE-4150","title":"Move the backups to the new disk (GRE-4102 check)","description":null,"status":"blocked","priority":"medium","assigneeAgentId":"ag3","assigneeUserId":null,"executionRunId":null,"updatedAt":"\#(ago(260_000))","lastActivityAt":null,"isUnreadForMe":false}"#,
        ]
    }
}
#endif
