#if DEBUG
import Foundation
import UIKit

/// `-GSAMDemo taskdetail` / `taskedit`: the release task (t1) with every kind
/// of deliverable (a deliverable to review, a pull request, its plan, a PDF,
/// a picture and an HTML page) and the fields the Edit sheet reads.
/// `-GSAMNoEmail YES`: the task is not an email conversation, so a new email starts here.
/// Nil means "not mine".
enum DemoTaskHub {
    static func response(path: String, method: String, body: Data?) -> Data? {
        switch (method, path) {
        case ("GET", "/api/issues/t1"): Data(task.utf8)
        case ("PATCH", "/api/issues/t1"): edited(body)
        case ("GET", "/api/issues/t1/work-products"): Data(workProducts.utf8)
        case ("GET", "/api/issues/t1/documents"): Data(documents.utf8)
        case ("GET", "/api/issues/t1/attachments"): Data(attachments.utf8)
        case ("GET", "/api/companies/c1/email/tasks/t1"): Data((UserDefaults.standard.bool(forKey: "GSAMNoEmail") ? "null" : email).utf8)
        case ("POST", "/api/companies/c1/email/send"): Data(#"{"id":"p2","outcome":"queued","issueId":"t1"}"#.utf8)
        case ("GET", "/api/companies/c1/email/deliveries/p2"): Data(#"{"id":"p2","outcome":"sent","issueId":"t1"}"#.utf8)
        case ("GET", "/api/companies/c1/labels"): Data(labels.utf8)
        case ("GET", "/api/companies/c1/deliverables/wp1"): Data(deliverable.utf8)
        case ("GET", "/api/demo/files/release-notes.md"): Data(notes.utf8)
        case ("GET", "/api/attachments/pdf1/content"): pdf
        case ("GET", "/api/attachments/html2/content"): Data(html.utf8)
        default: nil
        }
    }

    /// The release task's description, or the file named by `-GSAMTaskText`. The list sends only its start, as the server does.
    static func about(inList: Bool = false) -> String {
        guard let own = UserDefaults.standard.string(forKey: "GSAMTaskText").flatMap({ try? String(contentsOfFile: $0, encoding: .utf8) }),
              let data = try? JSONEncoder().encode(inList ? String(own.unicodeScalars.prefix(1_200)) : own)
        else { return #""Ship the December release after GRE-4101.\n\nChecks: **412 passed** on staging.""# }
        return String(decoding: data, as: UTF8.self)
    }

    /// Fixed, so the Edit sheet's "changed meanwhile" check holds still.
    private static let task = """
    {"id":"t1","companyId":"c1","identifier":"GRE-4210","title":"Release v2026.12.2 to live",
     "description":\(about()),
     "status":"in_review","priority":"high","assigneeAgentId":"ag1","assigneeUserId":null,"executionRunId":null,
     "projectId":"pr2","goalId":"g2","parentId":null,"dueDate":null,"labelIds":["l1"],
     "blockedBy":[{"id":"t2","identifier":"GRE-4101","title":"Pick the new board header and build it in the design system"}],
     "ancestors":[],"updatedAt":"2026-12-19T09:00:00.000Z","lastActivityAt":"2026-12-19T09:00:00.000Z","isUnreadForMe":false}
    """

    private static var email: String {
        """
        {"conversationId":"cv1","issueId":"t1","subject":"When does the new version go live?",
         "endpoint":{"id":"in1","companyId":"c1","connectionId":"cn-inbox-1","assignedAgentId":"ag1","address":"everest@agentmail.to","status":"active"},
         "messages":[{"id":"m1","providerMessageId":"pm1","direction":"inbound","from":"Pat Morgan <pat@client.example>","to":["everest@agentmail.to","sam@client.example"],
           "text":"Hello,\\n\\nWhen does the new version go live, and do we need to do anything first?\\n\\nThanks,\\nPat","commentId":null,"timestamp":"\(DemoExtra.ago(4_800))"}],
         "publications":[{"id":"p1","outcome":"failed","error":"The mailbox is full.","request":{"text":"Hello Pat, it goes live on Monday at 9:00."}},
           {"id":"p3","outcome":"uncertain","createdAt":"\(DemoExtra.ago(600))","request":{"text":"Hello Pat, one more thing: nothing changes for you."}}]}
        """
    }

    private static func edited(_ body: Data?) -> Data {
        var row = (try? JSONSerialization.jsonObject(with: Data(task.utf8)) as? [String: Any]) ?? [:]
        let changes = body.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
        row.merge(changes) { _, new in new }
        return (try? JSONSerialization.data(withJSONObject: row)) ?? Data("{}".utf8)
    }

    private static var workProducts: String {
        """
        [{"id":"wp1","type":"deliverable","provider":"paperclip","title":"Release notes for v2026.12.2","url":null,"status":"ready_for_review",
          "summary":"What changed for clients.","metadata":{"kind":"brief"},"createdAt":"\(DemoExtra.ago(5_400))","updatedAt":"\(DemoExtra.ago(2_400))"},
         {"id":"wp2","type":"pull_request","provider":"github","title":"Release v2026.12.2","url":"https://github.com/example/gsam/pull/284",
          "status":"merged","summary":null,"metadata":{"repo":"example/gsam","number":284},"createdAt":"\(DemoExtra.ago(9_000))","updatedAt":"\(DemoExtra.ago(3_000))"}]
        """
    }

    private static var documents: String {
        """
        [{"id":"d1","key":"plan","title":"Plan","format":"markdown","latestRevisionNumber":3,
          "body":"# Release plan\\n\\n1. Freeze main at 18:00\\n2. Run the **412** checks on staging\\n3. Back up the live database\\n4. Release, then watch the errors for an hour\\n\\n> Roll back with `release.sh --previous` if the login page fails.",
          "createdByAgentId":"ag1","createdByUserId":null,"updatedByAgentId":"ag1","updatedByUserId":null,"updatedAt":"\(DemoExtra.ago(7_200))"}]
        """
    }

    private static var attachments: String {
        """
        [{"id":"pdf1","contentType":"application/pdf","byteSize":48210,"originalFilename":"staging-checks.pdf","contentPath":"/api/attachments/pdf1/content",
          "createdByAgentId":"ag3","createdByUserId":null,"createdAt":"\(DemoExtra.ago(4_000))"},
         {"id":"img1","contentType":"image/png","byteSize":120400,"originalFilename":"login-page.png","contentPath":"/api/attachments/img1/content",
          "createdByAgentId":"ag2","createdByUserId":null,"createdAt":"\(DemoExtra.ago(3_600))"},
         {"id":"html2","contentType":"text/html","byteSize":2100,"originalFilename":"changelog.html","contentPath":"/api/attachments/html2/content",
          "createdByAgentId":"ag1","createdByUserId":null,"createdAt":"\(DemoExtra.ago(3_000))"}]
        """
    }

    private static let labels = """
    [{"id":"l1","name":"Release","color":"#10B981"},{"id":"l2","name":"Client facing","color":"#6366F1"},{"id":"l3","name":"Ops","color":"#F59E0B"}]
    """

    private static var deliverable: String {
        """
        {"id":"wp1","title":"Release notes for v2026.12.2","kind":"brief","stage":"in_review","version":1,"versionCount":1,
         "summary":"What changed for clients, in plain words.","openPath":"/api/demo/files/release-notes.md","contentType":"text/markdown",
         "originalFilename":"release-notes.md","issue":{"id":"t1","identifier":"GRE-4210","title":"Release v2026.12.2 to live"},
         "createdByAgent":{"id":"ag1","name":"Everest"},"updatedAt":"\(DemoExtra.ago(2_400))"}
        """
    }

    private static let notes = """
    # What's new in v2026.12.2

    - **Faster tasks**: the list opens in half the time.
    - **Deliverables on every task**, with previews.
    - Fixed: the login loop on the client portal.
    """

    private static let html = """
    <!doctype html><html><head><meta name="viewport" content="width=device-width"><style>body{font:17px -apple-system;padding:24px;color:#0E3B2A}</style></head>
    <body><h1>Changelog</h1><ul><li>Faster tasks</li><li>Deliverables on every task</li><li>Login loop fixed</li></ul></body></html>
    """

    private static var pdf: Data {
        UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 612, height: 792)).pdfData { context in
            context.beginPage()
            let title: [NSAttributedString.Key: Any] = [.font: UIFont.boldSystemFont(ofSize: 28)]
            let line: [NSAttributedString.Key: Any] = [.font: UIFont.systemFont(ofSize: 16)]
            "Staging checks".draw(at: CGPoint(x: 60, y: 70), withAttributes: title)
            "412 passed, 0 failed, 3 skipped".draw(at: CGPoint(x: 60, y: 120), withAttributes: line)
            "Run on 18 December at 17:42".draw(at: CGPoint(x: 60, y: 146), withAttributes: line)
        }
    }
}
#endif
