#if DEBUG
import Foundation

/// Inbox, Today's morning summary and the dashboard, with no server.
enum DemoInbox {
    static func body(path: String, query: String, method: String, empty: Bool) -> String? {
        if path.hasSuffix("/issues"), method == "GET", query.contains("touchedByUserId") {
            if empty { return "[]" }
            return query.contains("unreadForUserId") ? "[\(rows.filter { $0.contains("\"isUnreadForMe\":true") }.joined(separator: ","))]" : "[\(rows.joined(separator: ","))]"
        }
        if path.hasSuffix("/inbox-archive") || path.hasSuffix("/read") { return "{}" }
        return nil
    }

    private static func ago(_ s: TimeInterval) -> String { DemoExtra.ago(s) }

    private static var rows: [String] {
        [
            #"{"id":"t1","companyId":"c1","identifier":"GRE-4210","title":"Release v2026.12.2 to live","description":null,"status":"in_review","priority":"high","assigneeAgentId":"ag1","assigneeUserId":null,"executionRunId":null,"updatedAt":"\#(ago(900))","lastActivityAt":"\#(ago(900))","isUnreadForMe":false}"#,
            // Sub-tasks agents made for the release: their news shows on GRE-4210.
            #"{"id":"t7","companyId":"c1","identifier":"GRE-4212","title":"Write the release notes","description":null,"status":"in_progress","priority":"medium","assigneeAgentId":"ag2","assigneeUserId":null,"executionRunId":"run3","updatedAt":"\#(ago(240))","lastActivityAt":"\#(ago(240))","isUnreadForMe":true,"parentId":"t1"}"#,
            #"{"id":"t8","companyId":"c1","identifier":"GRE-4213","title":"Check the rollback steps","description":null,"status":"todo","priority":"medium","assigneeAgentId":"ag3","assigneeUserId":null,"executionRunId":null,"updatedAt":"\#(ago(1_500))","lastActivityAt":"\#(ago(1_500))","isUnreadForMe":false,"parentId":"t7"}"#,
            #"{"id":"t5","companyId":"c1","identifier":"GRE-4231","title":"Draft the Harbour proposal for January","description":null,"status":"in_progress","priority":"high","assigneeAgentId":"ag2","assigneeUserId":null,"executionRunId":"run2","updatedAt":"\#(ago(2_400))","lastActivityAt":"\#(ago(2_400))","isUnreadForMe":true}"#,
            #"{"id":"t2","companyId":"c1","identifier":"GRE-4101","title":"Pick the new board header and build it in the design system","description":null,"status":"in_progress","priority":"medium","assigneeAgentId":"ag2","assigneeUserId":null,"executionRunId":"run1","updatedAt":"\#(ago(7_000))","lastActivityAt":"\#(ago(7_000))","isUnreadForMe":false}"#,
            #"{"id":"t6","companyId":"c1","identifier":"GRE-4188","title":"Reconcile November spend with Stripe","description":null,"status":"done","priority":"medium","assigneeAgentId":"ag3","assigneeUserId":null,"executionRunId":null,"updatedAt":"\#(ago(95_000))","lastActivityAt":"\#(ago(95_000))","isUnreadForMe":true}"#,
            #"{"id":"t3","companyId":"c1","identifier":"GRE-4150","title":"Move the backups to the new disk","description":null,"status":"blocked","priority":"medium","assigneeAgentId":"ag3","assigneeUserId":null,"executionRunId":null,"updatedAt":"\#(ago(260_000))","lastActivityAt":null,"isUnreadForMe":false}"#,
        ]
    }
}
#endif
