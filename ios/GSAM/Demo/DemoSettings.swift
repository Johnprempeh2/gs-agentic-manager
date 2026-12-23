#if DEBUG
import Foundation
import UIKit

/// Settings and Connectors with no server: John is the owner, seven
/// connectors in mixed states, a short catalog, two website sign-ins.
enum DemoSettings {
    static func response(path: String, method: String) -> Data? {
        body(path: path, method: method).map { Data($0.utf8) }
    }

    private static func ago(_ seconds: TimeInterval) -> String { DemoExtra.ago(seconds) }

    private static func body(path: String, method: String) -> String? {
        if let page = DemoSettingsPages.body(path: path, method: method) { return page }
        switch (method, path) {
        case ("GET", "/api/cli-auth/me"):
            return #"{"user":{"id":"u1","name":"John","email":"john@example.com","twoFactorEnabled":true},"userId":"u1","companyIds":["c1"],"isInstanceAdmin":\#(DemoSettingsPages.role == "owner"),"memberships":[{"companyId":"c1","membershipRole":"\#(DemoSettingsPages.role)","status":"active"}],"source":"board_key","keyId":"k1"}"#
        case ("GET", "/api/health"):
            return #"{"status":"ok","hiddenSettings":[]}"#
        case ("GET", "/api/companies/c1"):
            return #"{"id":"c1","name":"Greatstone International","description":"AI-run consultancy for digital transformation.","issuePrefix":"GRE","status":"active","requireBoardApprovalForNewAgents":true,"budgetMonthlyCents":250000,"spentMonthlyCents":168400}"#
        case ("GET", "/api/companies/c1/tools/connections"):
            return #"{"connections":[\#(connectors.joined(separator: ","))]}"#
        case ("GET", "/api/companies/c1/tools/gallery"):
            return gallery
        case ("GET", "/api/auth/profile"):
            return #"{"id":"u1","name":"John","email":"john@example.com","image":null}"#
        case ("GET", "/api/auth/two-step-status"):
            return #"{"enabled":true,"available":false,"required":false}"#
        case ("GET", "/api/auth/sessions"):
            return """
            {"sessions":[{"id":"s1","createdAt":"\(ago(864_000))","lastActiveAt":"\(ago(600))","expiresAt":"2099-01-01T00:00:00.000Z","ipAddress":"81.2.69.160","userAgent":"Mozilla/5.0 (Macintosh; Intel Mac OS X 15_2) AppleWebKit/605.1.15 Version/18.2 Safari/605.1.15","current":false},
             {"id":"s2","createdAt":"\(ago(1_728_000))","lastActiveAt":"\(ago(259_200))","expiresAt":"2099-01-01T00:00:00.000Z","ipAddress":"102.176.65.12","userAgent":"Mozilla/5.0 (Windows NT 10.0) Chrome/131.0","current":false}]}
            """
        case ("GET", "/api/board-api-keys"):
            return """
            [{"id":"k1","name":"GSAM iPhone","createdAt":"\(ago(259_200))","lastUsedAt":"\(ago(30))","expiresAt":null,"revokedAt":null},
             {"id":"k2","name":"gsam CLI on MacBook","createdAt":"\(ago(2_592_000))","lastUsedAt":"\(ago(7_200))","expiresAt":null,"revokedAt":null}]
            """
        default:
            break
        }
        let parts = path.split(separator: "/").map(String.init)
        // /api/tool-connections/<id>[/…]
        guard parts.count >= 3, parts[1] == "tool-connections" else { return nil }
        let id = parts[2]
        let tail = parts.dropFirst(3).joined(separator: "/")
        switch (method, tail) {
        case ("GET", ""), ("POST", "health-check"):
            return connector(id) ?? "{}"
        case ("PATCH", ""), ("POST", "reenable-after-pause"):
            return connector(id) ?? "{}"
        case ("GET", "grants"):
            return """
            {"grants":[{"id":"g1","kind":"organization","subjectUserId":null,"providerTenant":{"name":"ops@greatstone.example"},"capabilities":{"canRevoke":true,"canEditAudience":true}},
                       {"id":"g2","kind":"user","subjectUserId":"u1","providerTenant":{"name":"john@greatstone.example"},"capabilities":{"canRevoke":true,"canEditAudience":false}}],
             "capabilities":{"canConfigure":true,"canManageAgentInstalls":true},"currentUserId":"u1"}
            """
        case ("GET", "installs"):
            return #"{"connectionId":"\#(id)","installs":[{"targetType":"agent","targetId":"ag1"},{"targetType":"agent","targetId":"ag2"}]}"#
        case ("DELETE", _):
            return "{}"
        default:
            return nil
        }
    }

    private static let rows: [(id: String, json: String)] = [
        ("cn-gmail", #""name":"Gmail","authKind":"oauth","status":"active","healthStatus":"ok","enabled":true,"lastUsedAt":"\#(ago(1_200))","healthCheckedAt":"\#(ago(3_600))""#),
        ("cn-m365", #""name":"Microsoft 365","authKind":"oauth","status":"active","healthStatus":"failed","requiresReauthorization":true,"enabled":true,"healthMessage":"The sign-in expired.""#),
        ("cn-notion", #""name":"Notion","authKind":"oauth","status":"active","healthStatus":"healthy","enabled":true,"lastUsedAt":"\#(ago(5_400))""#),
        ("cn-slack", #""name":"Slack","authKind":"oauth","status":"active","healthStatus":"ok","enabled":true,"lastUsedAt":"\#(ago(240))""#),
        ("cn-github", #""name":"GitHub","authKind":"oauth","status":"active","healthStatus":"ok","enabled":true,"lastUsedAt":"\#(ago(86_400))""#),
        ("cn-agentmail", #""name":"AgentMail","authKind":"api_key","status":"active","healthStatus":"missing_secret","enabled":true,"lastError":"The API key was removed.""#),
        // Made up and not bundled: its logo comes from the gallery below.
        ("cn-fernway", #""name":"Fernway","authKind":"api_key","status":"active","healthStatus":"ok","enabled":true,"lastUsedAt":"\#(ago(10_800))""#),
        ("cn-netlify", #""name":"Netlify","authKind":"api_key","status":"disabled","healthStatus":"ok","enabled":false,"healthCheckedAt":"\#(ago(604_800))""#),
    ]

    private static var connectors: [String] {
        // The gallery slug is how each finds its logo; Microsoft 365 has none bundled, so it shows initials.
        rows.map { #"{"id":"\#($0.id)","companyId":"c1","applicationId":"app-\#($0.id)","transport":"remote_mcp","credentialPolicy":"shared","config":{"sourceTemplateKey":"\#($0.id.dropFirst(3))"},\#($0.json)}"# }
    }

    private static func connector(_ id: String) -> String? {
        connectors.first { $0.contains(#""id":"\#(id)""#) }
    }

    /// Served by `DemoTransport`: a made-up brand mark, a lime leaf on green.
    static let fernwayLogoPath = "/api/demo/brand/fernway.png"

    static var fernwayLogo: Data {
        UIGraphicsImageRenderer(size: CGSize(width: 96, height: 96)).pngData { _ in
            UIColor(rgb: 0x1B5039).setFill()
            UIBezierPath(roundedRect: CGRect(x: 0, y: 0, width: 96, height: 96), cornerRadius: 22).fill()
            let leaf = UIBezierPath()
            leaf.move(to: CGPoint(x: 26, y: 72))
            leaf.addQuadCurve(to: CGPoint(x: 72, y: 24), controlPoint: CGPoint(x: 22, y: 26))
            leaf.addQuadCurve(to: CGPoint(x: 26, y: 72), controlPoint: CGPoint(x: 70, y: 70))
            UIColor(rgb: 0xC8FF00).setFill()
            leaf.fill()
        }
    }

    private static let gallery = """
    {"capabilities":{"canCreateOrganizationGrant":true},"apps":[
      {"slug":"gmail","name":"Gmail","description":"Read, draft and send email from a Google account.","categories":["communication","productivity"],"featured":true,
       "methods":[{"key":"oauth","label":"Sign in with Google","auth":"oauth","transport":"remote_mcp","whenToUse":"Best for most teams."}]},
      {"slug":"notion","name":"Notion","description":"Search and edit pages and databases.","categories":["productivity","content"],"featured":true,
       "methods":[{"key":"oauth","auth":"oauth","transport":"remote_mcp","whenToUse":"Sign in with your Notion workspace."}]},
      {"slug":"agentmail","name":"AgentMail","description":"Inboxes your agents own.","categories":["communication"],
       "methods":[{"key":"api_key","label":"API key","auth":"api_key","transport":"remote_mcp","whenToUse":"Paste a key from the AgentMail console.",
         "credentialFields":[{"key":"apiKey","label":"API key","type":"password","required":true,"secret":true,"placeholder":"am_live_…"}]}]},
      {"slug":"netlify","name":"Netlify","description":"Deploy and manage sites.","categories":["developer"],
       "methods":[{"key":"pat","label":"Personal access token","auth":"api_key","transport":"remote_mcp","whenToUse":"A token from Netlify's user settings.",
         "credentialFields":[{"key":"token","label":"Access token","type":"password","required":true,"secret":true}]}]},
      {"slug":"slack","name":"Slack","description":"Read and post in channels.","categories":["communication"],"featured":true,
       "methods":[{"key":"oauth","auth":"oauth","transport":"remote_mcp","whenToUse":"Sign in with your Slack workspace."}]},
      {"slug":"github","name":"GitHub","description":"Repositories, issues and pull requests.","categories":["developer"],
       "methods":[{"key":"oauth","auth":"oauth","transport":"remote_mcp","whenToUse":"Sign in with GitHub."}]},
      {"slug":"google-drive","name":"Google Drive","description":"Find, read and share files.","categories":["productivity","content"],
       "methods":[{"key":"oauth","label":"Sign in with Google","auth":"oauth","transport":"remote_mcp","whenToUse":"Best for most teams."}]},
      {"slug":"hubspot","name":"HubSpot","description":"Contacts, deals and campaigns.","categories":["crm"],
       "methods":[{"key":"oauth","auth":"oauth","transport":"remote_mcp","whenToUse":"Sign in with HubSpot."}]},
      {"slug":"linear","name":"Linear","description":"Issues and projects.","categories":["developer","productivity"],
       "methods":[{"key":"oauth","auth":"oauth","transport":"remote_mcp","whenToUse":"Sign in with Linear."}]},
      {"slug":"fernway","name":"Fernway","description":"Field notes and site visits.","categories":["productivity"],
       "branding":{"logoUrl":"\(fernwayLogoPath)"},
       "methods":[{"key":"api_key","label":"API key","auth":"api_key","transport":"remote_mcp","whenToUse":"Paste a key from Fernway.",
         "credentialFields":[{"key":"apiKey","label":"API key","type":"password","required":true,"secret":true}]}]},
      {"slug":"stripe","name":"Stripe","description":"Payments, customers and invoices.","categories":["commerce"],
       "methods":[{"key":"api_key","label":"Restricted key","auth":"api_key","transport":"remote_mcp","whenToUse":"Use a restricted key.",
         "credentialFields":[{"key":"apiKey","label":"Restricted key","type":"password","required":true,"secret":true}]}]}
    ]}
    """
}
#endif
