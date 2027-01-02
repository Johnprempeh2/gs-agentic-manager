import Foundation

/// Where a settings row goes inside the app.
enum SettingsRoute: Hashable {
    case profile, personalKeys, notifications, appearance, shareLook, widgets, siri, anotherDevice, problems, whatsNew
    case company, lead, stopCompany, exportCompany, importCompany, deleteCompany, members, member(String), invites, secrets, integrations
    case skills, skill(String), skillText(String, String, editable: Bool)
    case agents, agentSetup(String), agentInstructions(String), agentFile(String, String, editable: Bool), hire
    case budgets, costs, billing
    case security, password(PasswordFlow.Purpose), signInHistory
    case about, updateLog, support
    case server(ServerSection), instanceAccess, instancePerson(String)
    case agentVariables(String), agentTiming(String), agentPermissions(String)
    case pipelineAccess, agentPipelines(String), keysNeeded, skillVersions(String, String, editable: Bool)
    case routines, routine(String?)
    case environments, environment(String?), plugins, plugin(String), adapters, experimental
    case connectors, connectorCatalog, agentAccess, mailboxes
    case connector(Connector)
}


/// Things a row does instead of opening a page.
enum SettingsAction: Hashable {
    case reportProblem, tour, openWebsite
}

/// One setting, searchable. The groups and rows of Settings come from this
/// list, so search finds everything the screen shows and nothing it hides.
struct SettingsItem: Identifiable, Hashable {
    enum Group: String, CaseIterable {
        case you = "You"
        case company = "Company"
        case agents = "Agents"
        case connectors = "Connectors"
        case budgets = "Budgets and usage"
        case security = "Security"
        case server = "Server"
        case about = "About"
    }

    /// Who may see the row: the server refuses the rest anyway.
    enum Needs: Hashable {
        case anyone
        /// Not a viewer.
        case write
        /// Owner, admin or the instance's operator.
        case manager
        /// An owner of the company, or the instance's operator.
        case owner
        case instanceAdmin
    }

    enum Destination: Hashable {
        case page(SettingsRoute)
        /// A website path; `{p}` is the company's prefix.
        case web(String)
        case action(SettingsAction)
    }

    let id: String
    let group: Group
    let title: String
    let symbol: String
    var subtitle: String? = nil
    var keywords: [String] = []
    var needs: Needs = .anyone
    /// The `hiddenSettings` key the hosting operator can hide it with.
    var hiddenKey: String? = nil
    let destination: Destination

    var opensOnWeb: Bool {
        if case .web = destination { true } else { false }
    }

    func webPath(prefix: String?) -> String? {
        guard case let .web(path) = destination else { return nil }
        guard path.contains("{p}") else { return path }
        guard let prefix, !prefix.isEmpty else { return nil }
        return path.replacingOccurrences(of: "{p}", with: prefix)
    }

    /// Every word of `query` in the title, subtitle, keywords or group.
    func matches(_ query: String) -> Bool {
        let haystack = ([title, subtitle ?? "", group.rawValue] + keywords).joined(separator: " ").lowercased()
        return query.lowercased().split(separator: " ").allSatisfy { haystack.contains($0) }
    }
}

enum SettingsCatalog {
    /// The rows this person sees in this company, in screen order.
    static func visible(
        _ items: [SettingsItem] = all, access: SettingsAccess, companyId: String?, hidden: Set<String> = [],
        sample: Bool = SampleCompany.isOpen
    ) -> [SettingsItem] {
        items.filter { item in
            if let key = item.hiddenKey, hidden.contains(key) { return false }
            if sample, !SampleCompany.settings.contains(item.id) { return false }
            switch item.needs {
            case .anyone: return true
            case .write: return companyId.map(access.canWrite) ?? false
            case .manager: return companyId.map(access.canManageCompany) ?? false
            case .owner: return companyId.map(access.owns) ?? false
            case .instanceAdmin: return access.instanceAdmin
            }
        }
    }

    static func search(_ query: String, in items: [SettingsItem]) -> [SettingsItem] {
        let query = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return items }
        return items.filter { $0.matches(query) }
    }

    static let all: [SettingsItem] = [
        // You
        SettingsItem(id: "profile", group: .you, title: "Your profile", symbol: "person.crop.circle",
                     keywords: ["name", "email", "account", "photo", "picture", "avatar", "icon", "gem", "inbox tidy"], hiddenKey: "instance.profile", destination: .page(.profile)),
        SettingsItem(id: "personalKeys", group: .you, title: "Your keys", symbol: "person.badge.key",
                     subtitle: "Keys agents use when they work for you",
                     keywords: ["secrets", "my secrets", "tokens", "api key", "credentials", "personal", "password"], needs: .write, destination: .page(.personalKeys)),
        SettingsItem(id: "notifications", group: .you, title: "Notifications", symbol: "bell.badge",
                     keywords: ["alerts", "push", "quiet hours", "focus", "do not disturb", "filter", "pause", "summary", "morning", "evening", "briefing", "lock screen", "live activity", "badge", "decision alerts"],
                     destination: .page(.notifications)),
        SettingsItem(id: "appearance", group: .you, title: "Theme and background", symbol: "paintpalette",
                     keywords: ["appearance", "colour", "color", "black", "off-white", "dark mode", "light mode", "system", "wallpaper", "waves", "tide", "motion", "app icon", "logo", "brand", "share", "team", "meetings", "today", "calendar"], destination: .page(.appearance)),
        SettingsItem(id: "widgets", group: .you, title: "Widgets", symbol: "square.grid.2x2",
                     subtitle: "For your Home Screen, Lock Screen and Control Centre",
                     keywords: ["home screen", "lock screen", "control center", "control centre", "add", "customise", "customize"], destination: .page(.widgets)),
        SettingsItem(id: "siri", group: .you, title: "Siri", symbol: "waveform.circle",
                     subtitle: "What you can say to GSAM",
                     keywords: ["hey siri", "shortcuts", "hands-free", "action button", "phrases", "speak", "car", "headphones"], destination: .page(.siri)),
        SettingsItem(id: "anotherDevice", group: .you, title: "Another device", symbol: "qrcode",
                     subtitle: "A code that fills in your GSAM address",
                     keywords: ["qr", "scan", "new phone", "second phone", "colleague", "server address", "share", "device"], destination: .page(.anotherDevice)),
        SettingsItem(id: "report", group: .you, title: "Report a problem", symbol: "ladybug",
                     keywords: ["bug", "feedback", "screenshot", "help"], destination: .action(.reportProblem)),
        SettingsItem(id: "shake", group: .you, title: "Shake to report", symbol: "iphone.gen3.radiowaves.left.and.right",
                     keywords: ["bug", "feedback", "shake"], destination: .page(.problems)),
        SettingsItem(id: "whatsnew", group: .you, title: "What's new", symbol: "wand.and.stars",
                     keywords: ["features", "highlights", "update"], destination: .page(.whatsNew)),
        SettingsItem(id: "tour", group: .you, title: "Show the tour", symbol: "sparkles",
                     keywords: ["intro", "welcome", "help"], destination: .action(.tour)),

        // Company
        SettingsItem(id: "company", group: .company, title: "Company", symbol: "building.2",
                     subtitle: "Name, logo, working hours, hiring approval",
                     keywords: ["organisation", "organization", "rename", "approval", "hire", "logo", "working hours", "timezone", "colour"], destination: .page(.company)),
        SettingsItem(id: "lead", group: .company, title: "Default lead", symbol: "star.circle",
                     keywords: ["lead agent", "chat", "ceo", "default chat agent"], needs: .manager, destination: .page(.lead)),
        SettingsItem(id: "members", group: .company, title: "Members and roles", symbol: "person.2",
                     keywords: ["people", "team", "users", "permissions", "access", "owner", "admin", "viewer", "join requests"],
                     needs: .manager, hiddenKey: "company.members", destination: .page(.members)),
        SettingsItem(id: "invites", group: .company, title: "Invite someone", symbol: "person.badge.plus",
                     keywords: ["invite", "add person", "join link"], needs: .manager, hiddenKey: "company.invites",
                     destination: .page(.invites)),
        SettingsItem(id: "secrets", group: .company, title: "Secrets", symbol: "key",
                     keywords: ["vault", "passwords", "tokens", "environment variables"], needs: .manager, hiddenKey: "company.secrets",
                     destination: .page(.secrets)),
        SettingsItem(id: "integrations", group: .company, title: "Integrations", symbol: "point.3.connected.trianglepath.dotted",
                     keywords: ["webhooks", "calendar feed", "inbound", "hooks", "deadlines", "teams"], needs: .write, destination: .page(.integrations)),
        SettingsItem(id: "keysNeeded", group: .company, title: "What needs a key", symbol: "key.horizontal",
                     keywords: ["integrations", "env file", "variables", "missing key", "waiting"], needs: .write, destination: .page(.keysNeeded)),
        SettingsItem(id: "pipelineAccess", group: .agents, title: "Pipelines access", symbol: "checkmark.shield",
                     keywords: ["cases", "crm", "view", "administer", "permissions"], hiddenKey: "feature.pipelines", destination: .page(.pipelineAccess)),
        SettingsItem(id: "skills", group: .company, title: "Skills", symbol: "graduationcap",
                     keywords: ["skill studio", "instructions", "versions", "restore", "sharing"], destination: .page(.skills)),
        SettingsItem(id: "pause", group: .company, title: "Pause or archive the company", symbol: "pause.circle",
                     keywords: ["danger", "stop everything", "archive", "resume"], needs: .manager,
                     destination: .page(.stopCompany)),
        SettingsItem(id: "export", group: .company, title: "Export the company", symbol: "square.and.arrow.up.on.square",
                     keywords: ["backup", "package", "download", "zip", "share"], needs: .manager, hiddenKey: "company.export",
                     destination: .page(.exportCompany)),
        SettingsItem(id: "import", group: .company, title: "Import a company", symbol: "square.and.arrow.down.on.square",
                     keywords: ["package", "upload", "restore", "zip"], needs: .manager, hiddenKey: "company.import",
                     destination: .page(.importCompany)),
        SettingsItem(id: "deleteCompany", group: .company, title: "Delete the company", symbol: "trash",
                     keywords: ["remove", "erase", "danger", "forever"], needs: .owner, hiddenKey: "feature.companyDeletion",
                     destination: .page(.deleteCompany)),

        // Agents
        SettingsItem(id: "agents", group: .agents, title: "Agents", symbol: "person.3.sequence",
                     subtitle: "Each agent's profile and settings",
                     keywords: ["team", "pause", "resume", "instructions", "runtime", "model", "permissions", "effort"], destination: .page(.agents)),
        SettingsItem(id: "routines", group: .agents, title: "Routines", symbol: "arrow.triangle.2.circlepath",
                     subtitle: "Work agents repeat at set times",
                     keywords: ["schedule", "repeat", "recurring", "cron", "every day", "weekly", "daily", "timer", "automation"], destination: .page(.routines)),
        SettingsItem(id: "hire", group: .agents, title: "Hire an agent", symbol: "person.crop.circle.badge.plus",
                     keywords: ["new agent", "create", "add agent"], needs: .manager, destination: .page(.hire)),

        // Connectors
        SettingsItem(id: "connectors", group: .connectors, title: "Connectors", symbol: "app.connected.to.app.below.fill",
                     subtitle: "Apps your agents use",
                     keywords: ["apps", "connections", "integrations", "oauth", "api key", "gmail", "slack", "notion", "github", "microsoft", "outlook", "google", "reconnect", "tools"],
                     destination: .page(.connectors)),
        SettingsItem(id: "addConnector", group: .connectors, title: "Add a connector", symbol: "plus.app",
                     keywords: ["connect", "new app", "catalog", "install"], needs: .write, destination: .page(.connectorCatalog)),
        SettingsItem(id: "mailboxes", group: .connectors, title: "Mailboxes", symbol: "envelope.badge",
                     keywords: ["email", "inbox", "drafts"], needs: .manager, destination: .page(.mailboxes)),
        SettingsItem(id: "agentAccess", group: .connectors, title: "Agent access to apps", symbol: "lock.square.stack",
                     keywords: ["permissions", "tools", "profiles", "policies", "ask first"], destination: .page(.agentAccess)),

        // Budgets and usage
        SettingsItem(id: "budgets", group: .budgets, title: "Budgets and spend", symbol: "chart.pie",
                     keywords: ["money", "cost", "limit", "monthly", "spend", "policies", "incidents", "top-up"], destination: .page(.budgets)),
        SettingsItem(id: "costs", group: .budgets, title: "Costs", symbol: "chart.bar.doc.horizontal",
                     keywords: ["usage", "tokens", "by agent", "by model"], destination: .page(.costs)),
        SettingsItem(id: "billing", group: .budgets, title: "Plan and billing", symbol: "creditcard",
                     keywords: ["invoice", "plan", "subscription", "payment", "upgrade", "cancel", "price", "renew"], destination: .page(.billing)),

        // Security
        SettingsItem(id: "security", group: .security, title: "Sign-in and devices", symbol: "lock.shield",
                     subtitle: "App lock, two-step sign-in, devices, API keys",
                     keywords: ["lock", "app lock", "face id", "touch id", "passcode", "2fa", "two-factor", "two step", "sessions", "devices", "sign out everywhere", "api keys", "tokens", "password"],
                     destination: .page(.security)),
        SettingsItem(id: "password", group: .security, title: "Change password", symbol: "key.horizontal",
                     keywords: ["new password", "forgot"], hiddenKey: "instance.profile", destination: .page(.password(.changePassword))),
        SettingsItem(id: "signInHistory", group: .security, title: "Sign-in history", symbol: "clock.arrow.circlepath",
                     keywords: ["login", "attempts", "audit"], hiddenKey: "instance.profile",
                     destination: .page(.signInHistory)),

        // Server (the instance's operators only)
        SettingsItem(id: "serverSecurity", group: .server, title: "Server security", symbol: "lock.trianglebadge.exclamationmark",
                     subtitle: "Two-step for everyone, failed sign-ins",
                     keywords: ["require 2fa", "everyone", "two factor", "sign-in activity", "username", "logs", "wrong password"],
                     needs: .instanceAdmin, destination: .page(.server(.security))),
        SettingsItem(id: "serverRuns", group: .server, title: "How much agents run at once", symbol: "speedometer",
                     keywords: ["run limits", "concurrent", "most", "memory", "disk", "queue", "waiting", "slow", "ram"],
                     needs: .instanceAdmin, hiddenKey: "instance.general.runAdmission", destination: .page(.server(.runs))),
        SettingsItem(id: "serverAI", group: .server, title: "AI access route", symbol: "arrow.triangle.branch",
                     keywords: ["claude", "codex", "subscription", "api key", "chatgpt", "openai", "every agent"],
                     needs: .instanceAdmin, hiddenKey: "instance.general.aiAccessRoute", destination: .page(.server(.ai))),
        SettingsItem(id: "serverVoice", group: .server, title: "Voice calls", symbol: "phone.bubble",
                     keywords: ["speech", "voice", "call", "vocabulary", "transcript", "longest call"],
                     needs: .instanceAdmin, hiddenKey: "instance.general.voiceCalls", destination: .page(.server(.voice))),
        SettingsItem(id: "serverBackups", group: .server, title: "Backups and data", symbol: "externaldrive.badge.timemachine",
                     keywords: ["backup", "retention", "how long", "feedback sharing", "privacy"],
                     needs: .instanceAdmin, destination: .page(.server(.backups))),
        SettingsItem(id: "serverTeams", group: .server, title: "Board email and team catalogue", symbol: "envelope.open",
                     keywords: ["meeting reminders", "slippage", "why requests", "kpi", "greatstone teams", "catalog"],
                     needs: .instanceAdmin, destination: .page(.server(.teams))),
        SettingsItem(id: "instanceAccess", group: .server, title: "Instance access", symbol: "person.badge.key",
                     keywords: ["instance admin", "users", "promote", "operator", "company access"], needs: .instanceAdmin, hiddenKey: "instance.access",
                     destination: .page(.instanceAccess)),
        SettingsItem(id: "environments", group: .server, title: "Environments", symbol: "server.rack",
                     keywords: ["sandbox", "runtime", "docker", "ssh", "where agents run", "default environment"], needs: .instanceAdmin, hiddenKey: "instance.environments",
                     destination: .page(.environments)),
        SettingsItem(id: "plugins", group: .server, title: "Plugins", symbol: "puzzlepiece.extension",
                     keywords: ["extensions", "add-ons", "install", "npm"], needs: .instanceAdmin, hiddenKey: "instance.plugins",
                     destination: .page(.plugins)),
        SettingsItem(id: "adapters", group: .server, title: "Adapters", symbol: "cpu",
                     keywords: ["claude", "codex", "cursor", "runtimes", "install", "npm"], needs: .instanceAdmin, hiddenKey: "instance.adapters",
                     destination: .page(.adapters)),
        SettingsItem(id: "experimental", group: .server, title: "Experimental", symbol: "flask",
                     keywords: ["labs", "beta", "flags", "prompt injection", "board secretary", "isolated workspaces", "plan", "entitlements"], needs: .instanceAdmin, hiddenKey: "instance.experimental",
                     destination: .page(.experimental)),

        // About
        SettingsItem(id: "updateLog", group: .about, title: "Update log", symbol: "list.bullet.rectangle.portrait",
                     subtitle: "Every build and what it added",
                     keywords: ["changelog", "feature log", "history", "releases", "builds", "testflight", "version"], destination: .page(.updateLog)),
        SettingsItem(id: "about", group: .about, title: "About GSAM", symbol: "info.circle",
                     keywords: ["version", "build", "server", "support"], destination: .page(.about)),
        SettingsItem(id: "support", group: .about, title: "Greatstone support", symbol: "lifepreserver",
                     keywords: ["help", "ticket", "contact"], destination: .page(.support)),
        SettingsItem(id: "website", group: .about, title: "Open GSAM on the web", symbol: "safari",
                     keywords: ["website", "browser", "admin"], destination: .action(.openWebsite)),
    ]
}
