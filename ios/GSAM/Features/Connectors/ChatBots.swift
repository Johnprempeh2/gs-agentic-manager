import Foundation
import Observation

// Chat bots: one agent people talk to in Telegram, Discord, Slack or Teams.
// Same endpoints as the website's (`/chat-endpoints`). The server checks
// every key with the provider and says when a bot really answers.

/// One bot (`ChatEndpoint` on the server). It never carries a key.
struct ChatBot: Decodable, Identifiable, Equatable, Sendable {
    struct Setup: Decodable, Equatable, Sendable {
        /// `provider_setup`, `test` or `complete`.
        var step: String? = nil
        var testStartedAt: Date? = nil
        var providerUrl: String? = nil
        /// Where the provider sends messages; Teams calls it the messaging endpoint.
        var webhookUrl: String? = nil
        var messagingEndpoint: String? = nil
        var webhookVerifiedAt: Date? = nil
        var command: String? = nil
        var slackApp: SlackApp? = nil
    }

    let id: String
    var connectionId: String? = nil
    let provider: String
    /// `draft`, `verifying`, `active`, `paused`, `attention`, `revoked` or `archived`.
    var status: String
    let assignedAgentId: String
    var assignedAgentName: String? = nil
    var providerAccountId: String? = nil
    var providerAccountLabel: String? = nil
    var botLabel: String? = nil
    var botUsername: String? = nil
    var allowDirectMessages: Bool? = nil
    var allowGroupChats: Bool? = nil
    var allowUnlinkedPeople: Bool? = nil
    /// Slack only.
    var communicationInstructions: String? = nil
    var healthMessage: String? = nil
    var lastError: String? = nil
    var setup: Setup? = nil

    /// The ones the app can set up; the rest have a setup of their own.
    static let providers: Set<String> = ["telegram", "discord", "slack", "microsoft-teams"]

    var agentName: String { assignedAgentName ?? "The agent" }
    /// Works or worked: paused counts, waiting for its first test does not.
    var isFinished: Bool { setup?.step == "complete" && ["active", "paused"].contains(status) }
    /// The bot as people type it.
    var mention: String { "@" + (botUsername ?? botLabel ?? agentName).trimmingCharacters(in: CharacterSet(charactersIn: "@")) }
}

/// What Slack is told to create.
struct SlackApp: Codable, Equatable, Sendable {
    var appName: String
    var botName: String
    var command: String
}

/// Someone who wrote to the bot, and who they are here.
struct ChatPerson: Decodable, Identifiable, Equatable, Sendable {
    let principalId: String
    let externalLabel: String
    var externalDetail: String? = nil
    var paperclipUserId: String? = nil
    var paperclipUserLabel: String? = nil
    var status: String? = nil
    /// Slack: when they last sent the connect command.
    var lastConnectAt: Date? = nil
    var id: String { principalId }
    var isLinked: Bool { status == "linked" }
}

/// A channel the bot can be let into.
struct ChatRoom: Decodable, Identifiable, Equatable, Sendable {
    let id: String
    let type: String
    let label: String
    var availability: String? = nil
    var enabled: Bool = false
}

extension GSAMClient {
    func chatBots(companyId: String) async throws -> [ChatBot] {
        try await send("GET", "/api/companies/\(companyId)/chat-endpoints")
    }

    func chatBot(id: String) async throws -> ChatBot { try await send("GET", "/api/chat-endpoints/\(id)") }

    func createChatBot(companyId: String, provider: String, agentId: String) async throws -> ChatBot {
        try await send("POST", "/api/companies/\(companyId)/chat-endpoints", body: ["provider": provider, "assignedAgentId": agentId])
    }

    /// `configure`, `reconnect`, `verify`, `pause`, `resume` or `remove`. Keys
    /// go in this one request to the signed-in server and nowhere else.
    func chatBotAction(id: String, _ action: String, credentials: [String: String] = [:]) async throws -> ChatBot {
        var body: [String: JSONValue] = ["action": .string(action)]
        if !credentials.isEmpty { body["credentials"] = .object(credentials.mapValues(JSONValue.string)) }
        return try await send("POST", "/api/chat-endpoints/\(id)/setup", rawBody: try JSONEncoder().encode(body))
    }

    func updateChatBot(id: String, _ fields: [String: JSONValue]) async throws -> ChatBot {
        try await send("PATCH", "/api/chat-endpoints/\(id)", rawBody: try JSONEncoder().encode(fields))
    }

    /// Goes live, once the server saw the test: a real answer, or for Slack your linked account.
    func finishChatBot(_ bot: ChatBot) async throws -> ChatBot {
        try await send("POST", "/api/chat-endpoints/\(bot.id)/\(bot.provider == "slack" ? "finish" : "test")")
    }

    func chatPeople(botId: String) async throws -> [ChatPerson] { try await send("GET", "/api/chat-endpoints/\(botId)/principals") }

    func chatRooms(botId: String) async throws -> [ChatRoom] { try await send("GET", "/api/chat-endpoints/\(botId)/resources") }

    func setChatRoom(botId: String, roomId: String, enabled: Bool) async throws -> [ChatRoom] {
        let row = JSONValue.object(["id": .string(roomId), "enabled": .bool(enabled)])
        return try await send("PUT", "/api/chat-endpoints/\(botId)/resources", rawBody: try JSONEncoder().encode(["resources": JSONValue.array([row])]))
    }

    /// A private link that ties a chat account to whoever opens it, once.
    func chatLink(botId: String, personId: String) async throws -> URL {
        struct Intent: Decodable { let confirmationUrl: String }
        let intent: Intent = try await send("POST", "/api/chat-endpoints/\(botId)/principals/\(personId)/link-intent")
        guard let url = SameServer.url(intent.confirmationUrl, server: baseURL) ?? URL(string: intent.confirmationUrl), url.scheme != nil else { throw GSAMError.unreadableResponse }
        return url
    }

    /// Ties a chat account to the person signed in here.
    func linkMyChatAccount(botId: String, personId: String) async throws {
        let link = try await chatLink(botId: botId, personId: personId)
        guard let token = URLComponents(url: link, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "token" })?.value else { throw GSAMError.unreadableResponse }
        let _: Ignored = try await send("POST", "/api/chat-identity-links/confirm", body: ["token": token])
    }

    func unlinkChatPerson(botId: String, personId: String) async throws {
        let _: Ignored = try await send("DELETE", "/api/chat-endpoints/\(botId)/principals/\(personId)/link")
    }
}

/// Setting one bot up, and changing it later. Keys live here only until they
/// are sent, then are cleared; they are never saved, cached or logged.
@MainActor
@Observable
final class ChatBotModel {
    enum Stage: Equatable, Sendable {
        case agent
        case connect
        /// Slack must first reach the server.
        case verify
        case test
        case done
    }

    let provider: String
    let appName: String
    let fields: [ConnectorCatalog.Field]
    let client: GSAMClient
    let companyId: String
    let pause: Duration

    private(set) var bot: ChatBot?
    var agentId: String?
    var values: [String: String] = [:]
    var slackApp = SlackApp(appName: "", botName: "", command: "")
    /// A working bot whose key is being replaced.
    private(set) var repairing = false
    private(set) var people: [ChatPerson] = []
    private(set) var rooms: [ChatRoom] = []
    /// The person signed in, to tell "you" from a teammate.
    private(set) var me: String?
    private(set) var working = false
    var error: String?

    init(provider: String, appName: String, fields: [ConnectorCatalog.Field], bot: ChatBot? = nil, client: GSAMClient, companyId: String,
         repairing: Bool = false, pause: Duration = .seconds(2)) {
        self.provider = provider
        self.appName = appName
        // IDs before secrets, as the steps ask for them.
        self.fields = fields.filter { !$0.isSecret } + fields.filter(\.isSecret)
        self.client = client
        self.companyId = companyId
        self.repairing = repairing
        self.pause = pause
        if let bot { use(bot) }
    }

    func use(_ bot: ChatBot) {
        self.bot = bot
        guard slackApp.appName.isEmpty else { return }
        slackApp = bot.setup?.slackApp ?? Self.slackApp(for: bot.agentName, command: bot.setup?.command)
    }

    var stage: Stage {
        guard let bot else { return .agent }
        if repairing || ["draft", "attention", "revoked"].contains(bot.status) { return .connect }
        switch bot.setup?.step {
        case "complete": return .done
        case "test": return .test
        default: return bot.providerAccountId == nil ? .connect : .verify
        }
    }

    /// The server may already hold this bot's keys, so blanks keep them.
    var keepsKeys: Bool { bot.map { $0.status != "draft" } ?? false }

    /// Why this server cannot run such a bot at all; nil when it can.
    var blocked: String? {
        guard let setup = bot?.setup, ["slack", "microsoft-teams"].contains(provider) else { return nil }
        guard let address = setup.webhookUrl ?? setup.messagingEndpoint, address.hasPrefix("https://") else {
            return "\(appName) sends messages to your GSAM server over the internet, and this server has no public HTTPS address yet."
        }
        return nil
    }

    /// The first thing still missing or wrong; nil when it can be sent.
    var problem: String? {
        if let blocked { return blocked }
        for field in fields {
            let value = (values[field.key] ?? "").tidy
            if value.isEmpty, keepsKeys { continue }
            if let problem = field.problem(value) ?? Self.problem(provider, field, value) { return problem }
        }
        return nil
    }

    private static func problem(_ provider: String, _ field: ConnectorCatalog.Field, _ value: String) -> String? {
        switch (provider, field.key) {
        case ("telegram", "botToken"):
            value.wholeMatch(of: /\d+:\S+/) == nil ? "The token looks like 123456789:AA… Copy all of it from BotFather." : nil
        case ("discord", "applicationId"), ("discord", "guildId"):
            value.wholeMatch(of: /\d{17,20}/) == nil ? "The \(field.label) is a long number, such as 123456789012345678." : nil
        case ("slack", "botToken"):
            value.hasPrefix("xoxb-") ? nil : "The Bot User OAuth Token starts with xoxb-. It is under OAuth & Permissions."
        case ("slack", "signingSecret"):
            value.lowercased().prefixMatch(of: /x[a-z0-9]*-/) == nil ? nil : "That is a token. The Signing Secret is under Basic Information and has no such start."
        case ("microsoft-teams", "clientId"), ("microsoft-teams", "tenantId"):
            UUID(uuidString: value) == nil ? "The \(field.label) looks like 1a2b3c4d-0000-0000-0000-000000000000." : nil
        default: nil
        }
    }

    // MARK: Setup

    func create() async {
        guard let agentId, bot == nil else { return }
        await run { [self] in use(try await client.createChatBot(companyId: companyId, provider: provider, agentId: agentId)) }
    }

    func connect() async {
        guard let bot, problem == nil, !working else { return }
        let sent = values.mapValues(\.tidy).filter { !$0.value.isEmpty }
        let secret = Set(fields.filter(\.isSecret).map(\.key))
        // Out of the form before the request goes.
        values = values.filter { !secret.contains($0.key) }
        await run(hiding: sent.filter { secret.contains($0.key) }.map(\.value)) { [self] in
            do {
                self.bot = try await client.chatBotAction(id: bot.id, bot.status == "draft" ? "configure" : "reconnect", credentials: sent)
            } catch {
                // The answer can be lost after the server did it, and a refusal changes the bot's state too.
                if let now = try? await client.chatBot(id: bot.id) {
                    self.bot = now
                    if bot.status != "verifying", now.status == "verifying" { repairing = false; return }
                }
                throw error
            }
            repairing = false
            values = [:]
        }
    }

    /// Saves the names, then gives Slack's own "create this app" page.
    func slackCreationPage() async -> URL? {
        guard let bot, slackAppProblem == nil, blocked == nil else { return nil }
        var page: URL?
        await run { [self] in
            if bot.setup?.slackApp != slackApp {
                self.bot = try await client.updateChatBot(id: bot.id, ["slackApp": .object([
                    "appName": .string(slackApp.appName), "botName": .string(slackApp.botName), "command": .string(slackApp.command),
                ])])
            }
            page = SlackManifest.creationPage(app: slackApp, agentName: bot.agentName, webhook: bot.setup?.webhookUrl ?? "")
        }
        return page
    }

    var slackAppProblem: String? {
        if slackApp.appName.tidy.isEmpty || slackApp.appName.count > 35 { return "The app name needs 1 to 35 characters." }
        if slackApp.botName.wholeMatch(of: /[a-z0-9._-]{1,80}/) == nil { return "The bot name takes lowercase letters, numbers, dots, hyphens and underscores." }
        if slackApp.command.wholeMatch(of: /\/[a-z0-9_-]{1,31}/) == nil { return "The command starts with / and takes lowercase letters, numbers, hyphens and underscores." }
        return nil
    }

    static func slackApp(for agent: String, command: String?) -> SlackApp {
        let plain = agent.folding(options: .diacriticInsensitive, locale: nil).lowercased()
            .replacingOccurrences(of: "[^a-z0-9._-]+", with: "-", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: "-"))
        let name = plain.isEmpty ? "gsam-agent" : String(plain.prefix(24))
        return SlackApp(appName: name, botName: name, command: command ?? "/\(name.replacingOccurrences(of: ".", with: "-"))")
    }

    /// Runs while the page waits for the provider or for the first message.
    func watch() async {
        while !Task.isCancelled, stage == .verify || stage == .test {
            await look()
            try? await Task.sleep(for: pause)
        }
    }

    func look() async {
        guard !working, let bot else { return }
        if stage == .verify {
            guard let now = try? await client.chatBot(id: bot.id), !working else { return }
            self.bot = now
            if now.setup?.webhookVerifiedAt != nil { await run { [self] in self.bot = try await client.chatBotAction(id: bot.id, "verify") } }
        } else {
            await loadAround()
        }
    }

    /// Who wrote, where it may work, and who is asking. What fails keeps what it had.
    func loadAround() async {
        guard let bot else { return }
        async let people = try? client.chatPeople(botId: bot.id)
        async let rooms = try? client.chatRooms(botId: bot.id)
        if me == nil, let connection = bot.connectionId { me = try? await client.connectorGrants(id: connection).currentUserId }
        if let people = await people { self.people = people }
        // Group chats in Teams have one switch of their own.
        if let rooms = await rooms { self.rooms = rooms.filter { !(provider == "microsoft-teams" && $0.type == "group_chat") } }
    }

    /// During setup, Slack accounts count only once they sent the command for this setup.
    var candidates: [ChatPerson] {
        guard provider == "slack", stage == .test else { return people }
        return people.filter { person in person.lastConnectAt.map { $0 >= bot?.setup?.testStartedAt ?? .distantPast } ?? false }
    }

    var isLinkedToMe: Bool { me != nil && people.contains { $0.isLinked && $0.paperclipUserId == me } }

    func finish() async {
        guard let bot else { return }
        await run { [self] in self.bot = try await client.finishChatBot(bot) }
    }

    // MARK: People and places

    func linkMe(_ person: ChatPerson) async {
        await change { try await $0.linkMyChatAccount(botId: $1, personId: person.id) }
    }

    func unlink(_ person: ChatPerson) async {
        await change { try await $0.unlinkChatPerson(botId: $1, personId: person.id) }
    }

    func link(for person: ChatPerson) async -> URL? {
        var link: URL?
        await change { link = try await $0.chatLink(botId: $1, personId: person.id) }
        return link
    }

    func setRoom(_ room: ChatRoom, _ enabled: Bool) async {
        await change { _ = try await $0.setChatRoom(botId: $1, roomId: room.id, enabled: enabled) }
    }

    private func change(_ body: (GSAMClient, String) async throws -> Void) async {
        guard let bot else { return }
        await run { [self] in try await body(client, bot.id) }
        await loadAround()
    }

    // MARK: Later

    func refresh() async {
        guard let bot else { return }
        if let now = try? await client.chatBot(id: bot.id) { self.bot = now }
        await loadAround()
    }

    func set(_ field: String, _ value: JSONValue) async {
        guard let bot else { return }
        await run { [self] in self.bot = try await client.updateChatBot(id: bot.id, [field: value]) }
    }

    func setPaused(_ paused: Bool) async {
        guard let bot else { return }
        await run { [self] in
            do { self.bot = try await client.chatBotAction(id: bot.id, paused ? "pause" : "resume") } catch {
                // A failed resume leaves it needing attention; show that, not the old state.
                if let now = try? await client.chatBot(id: bot.id) { self.bot = now }
                throw error
            }
        }
    }

    private func run(hiding secrets: [String] = [], _ body: () async throws -> Void) async {
        working = true
        error = nil
        defer { working = false }
        do { try await body() } catch { self.error = ConnectorProblem.text(error, hiding: secrets) }
    }
}

/// The app Slack is asked to create, as the website asks (`ChatEndpointSetup`).
/// `ChatBotTests` checks the lists against the server's own.
enum SlackManifest {
    static let scopes = [
        "app_mentions:read", "assistant:write", "channels:history", "channels:read", "chat:write", "commands", "files:read", "files:write",
        "groups:history", "groups:read", "im:history", "im:read", "mpim:history", "mpim:read", "reactions:read", "reactions:write", "users:read",
        "im:write", "emoji:read", "pins:read", "pins:write", "bookmarks:read", "bookmarks:write", "channels:manage", "channels:write.topic",
        "groups:write", "groups:write.topic", "canvases:read", "canvases:write", "lists:read", "lists:write",
    ]
    static let events = [
        "agent_session_stopped", "app_mention", "message.channels", "message.groups", "message.im", "message.mpim", "member_joined_channel",
        "member_left_channel", "channel_left", "group_left", "reaction_added", "reaction_removed", "channel_archive", "group_archive",
        "channel_unarchive", "group_unarchive", "channel_deleted", "channel_rename", "group_rename", "app_uninstalled", "tokens_revoked",
    ]

    /// JSON, which is YAML too: Slack's page takes YAML.
    static func text(app: SlackApp, agentName: String, webhook: String) -> String {
        let manifest: JSONValue = .object([
            "display_information": .object(["name": .string(app.appName.tidy)]),
            "features": .object([
                "app_home": .object(["home_tab_enabled": .bool(false), "messages_tab_enabled": .bool(true), "messages_tab_read_only_enabled": .bool(false)]),
                "agent_view": .object(["agent_description": .string("Work with a GSAM agent in a task-backed conversation.")]),
                "bot_user": .object(["display_name": .string(app.botName)]),
                "slash_commands": .array([.object([
                    "command": .string(app.command), "description": .string("Start or manage work with \(agentName)"),
                    "usage_hint": .string("status | new | close | <task>"), "should_escape": .bool(false), "url": .string(webhook),
                ])]),
            ]),
            "oauth_config": .object(["scopes": .object(["bot": .strings(scopes)])]),
            "settings": .object([
                "org_deploy_enabled": .bool(false), "socket_mode_enabled": .bool(false), "token_rotation_enabled": .bool(false),
                "event_subscriptions": .object(["request_url": .string(webhook), "bot_events": .strings(events)]),
                "interactivity": .object(["is_enabled": .bool(true), "request_url": .string(webhook)]),
            ]),
        ])
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return (try? encoder.encode(manifest)).map { String(decoding: $0, as: UTF8.self) } ?? ""
    }

    static func creationPage(app: SlackApp, agentName: String, webhook: String) -> URL? {
        let plain = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.~")
        guard webhook.hasPrefix("https://"), let query = text(app: app, agentName: agentName, webhook: webhook).addingPercentEncoding(withAllowedCharacters: plain) else { return nil }
        return URL(string: "https://api.slack.com/apps?new_app=1&manifest_yaml=\(query)")
    }
}

/// The words and links for each provider.
struct ChatGuide: Sendable {
    var steps: [String]
    var links: [(title: String, address: String)]
    /// The first conversation; `{bot}` is the bot as people type it.
    var test: [String]
    var note: String?

    static func of(_ provider: String) -> ChatGuide {
        switch provider {
        case "telegram": ChatGuide(
            steps: ["Open BotFather in Telegram and send **/newbot**.", "Give the bot a name, then a username that ends in **bot**.", "Copy the token it sends back and paste it below."],
            links: [("Open BotFather", "https://t.me/BotFather")],
            test: ["Open the bot's private chat and tap **Start**. That tells GSAM which account is yours.", "Choose your account under “Your account” below.", "Send the bot: **Help me test this**", "When the agent has answered, come back and finish."],
            note: "In a group, start work with **/task{bot}** and your request, or reply to one of its messages. Telegram does not pass on other messages.")
        case "discord": ChatGuide(
            steps: ["In Discord's developer page, make a new application. Copy its **Application ID** from General Information.", "Under **Bot**, turn on **Message Content Intent**, then reset the token and copy it.",
                    "In the Discord app, turn on **Developer Mode** under Advanced settings. Then open your server's menu and copy the **Server ID**.", "Paste the two IDs below, add the bot to your server, then paste the token."],
            links: [("Open Discord's developer page", "https://discord.com/developers/applications")],
            test: ["Turn on a channel under “Where it works” below.", "In that channel, write a new message that mentions **{bot}**.", "Choose your account under “Your account” below, then mention it once more in a new message.", "Reply once inside the thread it opens, without a mention.", "When the agent has answered, come back and finish."],
            note: "For direct messages, people also need them turned on in the server's privacy settings.")
        case "slack": ChatGuide(
            steps: ["Under **Basic Information**, copy the **Signing Secret**.", "Under **Install App**, install it to your workspace.", "Under **OAuth & Permissions**, copy the **Bot User OAuth Token**."],
            links: [("Open your Slack apps", "https://api.slack.com/apps")],
            test: ["Send the command below in Slack. It tells GSAM which account is yours and starts no work.", "Choose your account under “Your account” below.", "Then finish. To try it, invite **{bot}** to a channel and mention it."],
            note: "Invite the bot to a channel, then mention it to start a conversation.")
        default: ChatGuide(
            steps: ["In Microsoft Entra, register an app for **this organisation only**. Copy its application and directory IDs, then make a client secret and copy its **value**.",
                    "In Azure, create an Azure Bot: **Single Tenant**, the same application ID, and the messaging address below. Add its **Microsoft Teams** channel.",
                    "In Teams' developer page, create an app and add that bot for Personal, Team and Group chat. Merge in the settings that appear below once you paste the application ID.",
                    "Download the package and install it in the team or chat where people will use it."],
            links: [("Open Microsoft Entra", "https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade"), ("Create an Azure Bot", "https://portal.azure.com/#create/Microsoft.AzureBot"), ("Open Teams' developer page", "https://dev.teams.microsoft.com/apps")],
            test: ["In a channel where the app is installed, start a new post that mentions **{bot}**.", "Choose your account under “Your account” below, then mention it in another new post.", "Reply once under that post, without a mention.", "When the agent has answered, come back and finish."],
            note: "Works in personal chats, group chats and standard channels, not in private or shared ones.")
        }
    }

    /// Adds the bot to a server with only the permissions it needs.
    static func discordInstall(applicationId: String, guildId: String) -> String? {
        guard applicationId.wholeMatch(of: /\d{17,20}/) != nil else { return nil }
        let server = guildId.wholeMatch(of: /\d{17,20}/) == nil ? "" : "&guild_id=\(guildId)&disable_guild_select=true"
        return "https://discord.com/oauth2/authorize?client_id=\(applicationId)&permissions=309237763136&scope=bot\(server)"
    }

    /// What the Teams app needs beside its name and icons.
    static func teamsSettings(clientId: String) -> String? {
        guard UUID(uuidString: clientId) != nil else { return nil }
        func command(_ title: String, _ words: String) -> JSONValue { .object(["title": .string(title), "description": .string(words)]) }
        func permission(_ name: String) -> JSONValue { .object(["name": .string(name), "type": .string("Application")]) }
        let settings: JSONValue = .object([
            "bots": .array([.object([
                "botId": .string(clientId), "scopes": .strings(["personal", "team", "groupChat"]), "supportsFiles": .bool(true), "isNotificationOnly": .bool(false),
                "commandLists": .array([.object(["scopes": .strings(["personal", "groupChat"]), "commands": .array([
                    command("/status", "Show the active GSAM task status"), command("/new", "Start a new GSAM task in this chat"), command("/close", "Close the active chat conversation"),
                ])])]),
            ])]),
            // Teams wants an address here and never opens it.
            "webApplicationInfo": .object(["id": .string(clientId), "resource": .string("https://paperclip.ing")]),
            "authorization": .object(["permissions": .object(["resourceSpecific": .array([permission("ChannelMessage.Read.Group"), permission("ChatMessage.Read.Chat")])])]),
        ])
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        return (try? encoder.encode(settings)).map { String(decoding: $0, as: UTF8.self) }
    }
}
