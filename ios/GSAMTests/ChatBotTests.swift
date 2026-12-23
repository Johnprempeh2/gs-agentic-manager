import Foundation
import Testing
@testable import GSAM

/// Setting up and changing chat bots in the app.
@MainActor
struct ChatBotTests {
    private func json(_ status: String, step: String = "provider_setup", provider: String = "telegram", extra: String = "", setup: String = "") -> String {
        #"{"id":"b1","companyId":"c1","connectionId":"n1","provider":"\#(provider)","status":"\#(status)","assignedAgentId":"a1","assignedAgentName":"Sage Café"\#(extra),"setup":{"step":"\#(step)"\#(setup)}}"#
    }

    private func bot(_ json: String) throws -> ChatBot { try GSAMClient.decoder.decode(ChatBot.self, from: Data(json.utf8)) }

    private func model(_ provider: String, _ json: String, _ transport: FakeTransport = FakeTransport(), repairing: Bool = false) throws -> ChatBotModel {
        let app = try #require(ConnectorSetupTests.catalog.apps.first { app in app.methods.contains { app.flow($0) == .chatBot(provider: provider) } })
        let method = try #require(app.methods.first { app.flow($0) == .chatBot(provider: provider) })
        return ChatBotModel(provider: provider, appName: app.name, fields: method.keyFields, bot: try bot(json), client: ConnectorSetupTests.client(transport), companyId: "c1", repairing: repairing)
    }

    @Test func everyChatAppIsSetUpHere() {
        var here: Set<String> = [], elsewhere: Set<String> = []
        for app in ConnectorSetupTests.catalog.apps {
            for method in app.methods {
                switch app.flow(method) {
                case let .chatBot(provider): here.insert(provider)
                case .agentMail: break
                default: if method.purpose == "channel" || method.transport == "chat_sdk" { elsewhere.insert(method.provider ?? "?") }
                }
            }
        }
        #expect(here == ChatBot.providers)
        #expect(elsewhere.isEmpty)
    }

    @Test func aFailedMessageGoesAgainAndAnUnsureOneIsSettled() async throws {
        func item(_ kind: String, _ status: String, _ rest: String = "") throws -> BotActivity {
            try GSAMClient.decoder.decode(BotActivity.self, from: Data(#"{"id":"m1","kind":"\#(kind)","status":"\#(status)","summary":"s","createdAt":"2026-12-01T10:00:00.000Z"\#(rest)}"#.utf8))
        }
        let all = #","resolutionActions":["mark_delivered","retry_anyway","cancel"]"#
        func file(_ phase: String) -> String { all + #","replayable":true,"fileTransfer":{"provider":"microsoft-teams","phase":"\#(phase)","filename":"a.pdf","version":3}"# }
        #expect(try item("delivery", "failed", #","replayable":true"#).canGoAgain)
        #expect(try !item("delivery", "failed", #","replayable":false"#).canGoAgain)
        #expect(try !item("action", "failed", #","replayable":true"#).canGoAgain)
        #expect(try !item("publication", "failed", file("expired")).canGoAgain)
        #expect(try item("publication", "delivery_unknown", all).choices == [.arrived, .again, .drop])
        #expect(try item("action", "delivery_unknown", #","resolutionActions":["cancel"]"#).choices == [.drop])
        #expect(try item("publication", "published", all).choices.isEmpty)
        // A file partway up may only be dropped, unless just its notice is unsure.
        #expect(try item("publication", "delivery_unknown", file("upload_unknown")).choices == [.drop])
        #expect(try item("publication", "delivery_unknown", file("file_info_unknown")).choices.count == 3)
        #expect(try item("publication", "delivery_unknown", file("uploading")).choices.isEmpty)

        let transport = FakeTransport()
        transport.on("POST", json: "")
        let client = ConnectorSetupTests.client(transport)
        try await client.replay(item("delivery", "failed"), botId: "b1")
        try await client.replay(item("publication", "failed"), botId: "b1")
        try await client.settle(item("action", "delivery_unknown"), .again, botId: "b1")
        try await client.settle(item("publication", "delivery_unknown", file("conflict")), .drop, botId: "b1")
        #expect(transport.sent.map { $0.url?.path() } == ["deliveries/m1/replay", "publications/m1/replay", "actions/m1/resolve", "publications/m1/resolve"].map { "/api/chat-endpoints/b1/\($0)" })
        let body = try #require(transport.sent.last?.httpBody)
        #expect(try JSONDecoder().decode(JSONValue.self, from: body) == .object(["action": .string("cancel"), "fileTransfer": .object(["phase": .string("conflict"), "version": .number(3)])]))
    }

    @Test func stagesFollowTheServer() throws {
        #expect(try model("telegram", json("draft")).stage == .connect)
        #expect(try model("telegram", json("verifying", step: "test")).stage == .test)
        #expect(try model("telegram", json("active", step: "complete")).stage == .done)
        #expect(try model("telegram", json("paused", step: "complete")).stage == .done)
        #expect(try model("telegram", json("attention", step: "test")).stage == .connect)
        #expect(try model("slack", json("verifying", provider: "slack", extra: #","providerAccountId":"T1""#)).stage == .verify)
        #expect(try model("telegram", json("active", step: "complete"), repairing: true).stage == .connect)
    }

    @Test func wrongShapesAreCaughtBeforeSending() throws {
        let telegram = try model("telegram", json("draft"))
        #expect(telegram.problem != nil)
        telegram.values["botToken"] = "hello"
        #expect(telegram.problem?.contains("BotFather") == true)
        telegram.values["botToken"] = " 123:AAbb \n"
        #expect(telegram.problem == nil)

        let discord = try model("discord", json("draft", provider: "discord"))
        discord.values = ["applicationId": "Sage", "guildId": "123456789012345678", "botToken": "t"]
        #expect(discord.problem?.contains("long number") == true)
        discord.values["applicationId"] = "123456789012345678"
        #expect(discord.problem == nil)

        let address = #","webhookUrl":"https://gsam.example.com/api/chat-webhooks/p/slack""#
        let slack = try model("slack", json("draft", provider: "slack", setup: address))
        slack.values = ["botToken": "xapp-1", "signingSecret": "abc"]
        #expect(slack.problem?.contains("xoxb-") == true)
        slack.values = ["botToken": "xoxb-1", "signingSecret": "xoxb-1"]
        #expect(slack.problem?.contains("Signing Secret") == true)
        slack.values["signingSecret"] = "abc"
        #expect(slack.problem == nil)
        #expect(try model("slack", json("draft", provider: "slack")).blocked != nil)
        #expect(try model("microsoft-teams", json("draft", provider: "microsoft-teams", setup: #","messagingEndpoint":"http://127.0.0.1/x""#)).blocked != nil)
    }

    @Test func keysAreSentOnceAndClearedEvenWhenRefused() async throws {
        let transport = FakeTransport()
        transport.on("POST /api/chat-endpoints/b1/setup", json: #"{"error":"Telegram rejected 123:AAbb"}"#, status: 422)
        transport.on("GET /api/chat-endpoints/b1", json: json("attention"))
        let model = try model("telegram", json("draft"), transport)
        model.values["botToken"] = " 123:AAbb "
        await model.connect()
        #expect(model.values.isEmpty)
        #expect(model.error != nil && model.error?.contains("AAbb") == false)
        #expect(model.bot?.status == "attention" && model.keepsKeys)
        let body = try ConnectorSetupTests.body(transport, "/setup")
        #expect(body["action"] as? String == "configure")
        #expect((body["credentials"] as? [String: String]) == ["botToken": "123:AAbb"])

        // Tried again with nothing typed: the server's own copy is checked.
        await model.connect()
        let again = try ConnectorSetupTests.body(transport, "/setup")
        #expect(again["action"] as? String == "reconnect" && again["credentials"] == nil)
    }

    private static let hook = #","webhookUrl":"https://gsam.example.com/api/chat-webhooks/p/github""#
    private static let app = #","github":{"stage":"install","appSlug":"sage"}"#

    @Test func gitHubGoesThroughItsOwnSteps() async throws {
        let transport = FakeTransport()
        transport.on("POST /api/chat-endpoints/b1/github/verify", json: #"{"ready":true,"checks":[]}"#)
        #expect(try model("github", json("draft", provider: "github")).blocked != nil)
        #expect(try model("github", json("draft", provider: "github", setup: Self.hook)).stage == .connect)
        #expect(try model("github", json("attention", provider: "github", setup: Self.hook + Self.app)).stage == .install)
        #expect(try model("github", json("attention", provider: "github", setup: Self.hook + Self.app.replacing("install", with: "repositories"))).stage == .repositories)
        let testing = try model("github", json("verifying", step: "test", provider: "github", setup: Self.hook + Self.app), transport)
        #expect(testing.stage == .check)
        await testing.check()
        #expect(testing.stage == .test)
        #expect(try model("github", json("active", step: "complete", provider: "github", setup: Self.hook + Self.app)).stage == .done)
    }

    @Test func aGitHubKeyIsCheckedSentOnceAndCleared() async throws {
        let transport = FakeTransport()
        transport.on("POST /api/chat-endpoints/b1/setup-secret", json: #"{"webhookSecret":"made-up-hook"}"#)
        transport.on("POST /api/chat-endpoints/b1/github/app", json: #"{"error":"GitHub refused made-up-hook"}"#, status: 422)
        transport.on("GET /api/chat-endpoints/b1", json: json("draft", provider: "github", setup: Self.hook))
        let model = try model("github", json("draft", provider: "github", setup: Self.hook), transport)
        model.values = ["appId": "12", "privateKey": "neutral text"]
        #expect(model.problem?.contains(".pem") == true)
        model.values["privateKey"] = "stands in for a PRIVATE KEY file"
        #expect(model.problem?.contains("webhook secret") == true)
        await model.makeWebhookSecret()
        #expect(model.problem == nil)
        await model.connect()
        #expect(model.values == ["appId": "12"])
        #expect(model.error != nil && model.error?.contains("made-up-hook") == false)
        #expect(try ConnectorSetupTests.body(transport, "/github/app").keys.sorted() == ["appId", "privateKey", "webhookSecret"])
        // Nothing was accepted, so there is nothing to keep.
        #expect(!model.keepsKeys)
    }

    @Test func gitHubsPageIsFilledInWithoutTheSecret() throws {
        let page = try #require(ChatGuide.gitHubRegistration(name: String(repeating: "n", count: 40), organization: "fernway", webhook: "https://gsam.example.com/hook"))
        let parts = try #require(URLComponents(string: page)), items = parts.queryItems ?? []
        #expect(parts.host == "github.com" && parts.path == "/organizations/fernway/settings/apps/new")
        #expect(items.first { $0.name == "name" }?.value?.count == 34)
        #expect(items.first { $0.name == "public" }?.value == "false")
        #expect(items.first { $0.name == "webhook_url" }?.value == "https://gsam.example.com/hook")
        #expect(!page.contains("secret"))
        #expect(ChatGuide.gitHubRegistration(name: "n", organization: "a/../b", webhook: "https://gsam.example.com") == nil)
        #expect(ChatGuide.gitHubRegistration(name: "n", organization: "", webhook: "http://gsam.example.com") == nil)
    }

    @Test func gitHubRulesKeepWhatTheAppDoesNotShow() throws {
        var rules = try GSAMClient.decoder.decode(GitHubRulesRecord.self, from: Data(#"{"revision":3,"configuration":{"people":[{"id":7}],"defaults":{"invocation":"mentions_only","ratingThreshold":4,"eventPrompts":{"opened":"x"}}}}"#.utf8))
        let before = rules
        #expect(rules[text: "ratingThreshold"] == "4")
        rules[on: "allowApprove"] = true
        #expect(rules.configuration["people"] == before.configuration["people"])
        #expect(rules.defaults["eventPrompts"] == before.defaults["eventPrompts"])
        #expect(rules.defaults["allowApprove"] == .bool(true))
    }

    @Test func photonAsksWhichNumberAndForgetsTheSecret() async throws {
        let transport = FakeTransport()
        let line = { (id: String, free: Bool) in #"{"lineId":"\#(id)","phoneNumber":"+1555010014\#(id)","eligible":\#(free)}"# }
        transport.on("POST /api/chat-endpoints/b1/photon/inspect", json: #"{"projectId":"p","projectName":"P","allocation":"dedicated","eligible":true,"lines":[\#(line("1", true)),\#(line("2", true))]}"#)
        transport.on("POST /api/chat-endpoints/b1/setup", json: json("verifying", step: "test", provider: "imessage-photon", extra: #","botExternalId":"+15550100142","photonAllocation":"dedicated""#))
        let model = try model("imessage-photon", json("draft", provider: "imessage-photon"), transport)
        model.values = ["projectId": "p/../q", "projectSecret": "made-up"]
        #expect(model.problem?.contains("Project ID") == true)
        model.values["projectId"] = "p"
        await model.connect()
        #expect(model.photon?.lines.count == 2 && model.stage == .connect)
        await model.usePhoton(model.photon?.lines[1])
        #expect(model.values.isEmpty && model.photon == nil && model.stage == .test)
        let body = try ConnectorSetupTests.body(transport, "/setup")
        #expect(body["photon"] as? [String: String] == ["allocation": "dedicated", "projectId": "p", "lineId": "2"])

        // Leaving the choice drops the secret.
        let left = try self.model("imessage-photon", json("draft", provider: "imessage-photon"), transport)
        left.values = ["projectId": "p", "projectSecret": "made-up"]
        await left.connect()
        await left.usePhoton(nil)
        #expect(left.values.isEmpty)
    }

    @Test func aDroppedPhotonLineStaysOnTheTest() async throws {
        let transport = FakeTransport()
        let extra = #","photonAllocation":"shared""#
        transport.on("POST /api/chat-endpoints/b1/setup", json: json("verifying", step: "test", provider: "imessage-photon", extra: extra))
        transport.on("GET /api/chat-endpoints/b1", json: json("verifying", step: "test", provider: "imessage-photon", extra: extra))
        let model = try model("imessage-photon", json("attention", step: "test", provider: "imessage-photon", extra: extra), transport)
        #expect(model.stage == .test)
        await model.look()
        #expect(model.stage == .test && model.bot?.status == "verifying")
        model.changeKeys()
        #expect(model.stage == .connect)
        model.values = ["projectSecret": "made-up"]
        await model.connect()
        #expect(model.stage == .test && model.values.isEmpty)
        // Other apps, and a bot that was already live, still ask for the keys.
        #expect(try self.model("telegram", json("attention", step: "test")).stage == .connect)
        #expect(try self.model("imessage-photon", json("attention", step: "complete", provider: "imessage-photon", extra: extra)).stage == .connect)
    }

    @Test func aLostAnswerIsReadBackFromTheServer() async throws {
        let transport = FakeTransport()
        transport.on("POST /api/chat-endpoints/b1/setup", json: "{}", status: 502)
        transport.on("GET /api/chat-endpoints/b1", json: json("verifying", step: "test"))
        let model = try model("telegram", json("draft"), transport)
        model.values["botToken"] = "123:AAbb"
        await model.connect()
        #expect(model.error == nil && model.stage == .test)
    }

    @Test func linkingYourselfStaysInTheApp() async throws {
        let transport = FakeTransport()
        transport.on("POST /api/chat-endpoints/b1/principals/p1/link-intent", json: #"{"confirmationUrl":"https://gsam.example.com/chat/link?token=made-up","expiresAt":"2026-12-23T10:00:00Z"}"#)
        transport.on("POST /api/chat-identity-links/confirm", json: "{}")
        try await ConnectorSetupTests.client(transport).linkMyChatAccount(botId: "b1", personId: "p1")
        #expect(try ConnectorSetupTests.body(transport, "chat-identity-links/confirm")["token"] as? String == "made-up")
    }

    /// The connection reads as active while the bot waits for its test.
    @Test func theListTellsTheBotsOwnState() async throws {
        let connection = #"{"id":"n1","name":"Telegram: Sage","status":"active","enabled":true,"healthStatus":"healthy","transport":"chat_sdk","connectionPurpose":"channel","config":{"provider":"telegram"}}"#
        for (status, state, draft) in [("verifying", nil, true), ("active", .connected, false), ("paused", .off, false), ("attention", .needsAttention, false)] as [(String, Connector.State?, Bool)] {
            let transport = FakeTransport()
            transport.on("GET /api/companies/c1/tools/connections", json: #"{"connections":[\#(connection)]}"#)
            transport.on("GET /api/companies/c1/chat-endpoints", json: "[\(json(status))]")
            let connector = try #require(try await ConnectorSetupTests.client(transport).connectors(companyId: "c1").first)
            #expect(connector.isDraft == draft, "\(status)")
            if let state { #expect(connector.state == state, "\(status)") }
            #expect(connector.brandKey == "telegram")
        }
    }

    @Test func slackIsAskedForWhatTheServerNeeds() throws {
        let root = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        func list(_ file: String, _ name: String) throws -> [String] {
            let text = try String(contentsOf: root.appending(path: file), encoding: .utf8)
            let start = try #require(text.range(of: name)), end = try #require(text.range(of: "]", range: text.range(of: "= [", range: start.upperBound ..< text.endIndex)!.upperBound ..< text.endIndex))
            return text[start.upperBound ..< end.lowerBound].matches(of: /"([^"]+)"/).map { String($0.1) }
        }
        let scopes = try list("server/src/services/chat-channels.ts", "const REQUIRED_SLACK_BOT_SCOPES") + list("packages/shared/src/slack-tools.ts", "SLACK_BOT_TOOL_SCOPES")
        #expect(Set(SlackManifest.scopes) == Set(scopes))
        let page = try String(contentsOf: root.appending(path: "ui/src/pages/apps/chat/ChatEndpointSetup.tsx"), encoding: .utf8)
        for event in SlackManifest.events { #expect(page.contains(event), "\(event)") }

        let app = ChatBotModel.slackApp(for: "Sage Café", command: nil)
        #expect(app == SlackApp(appName: "sage-cafe", botName: "sage-cafe", command: "/sage-cafe"))
        let address = try #require(SlackManifest.creationPage(app: app, agentName: "Sage \"Café\" & co", webhook: "https://gsam.example.com/hook"))
        let sent = try #require(URLComponents(url: address, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "manifest_yaml" }?.value)
        #expect(try JSONSerialization.jsonObject(with: Data(sent.utf8)) is [String: Any])
        #expect(SlackManifest.creationPage(app: app, agentName: "Sage", webhook: "http://127.0.0.1/hook") == nil)
    }

    @Test func discordAndTeamsHelpOnlyComesWithRealIds() {
        #expect(ChatGuide.discordInstall(applicationId: "1&x=2", guildId: "") == nil)
        #expect(ChatGuide.discordInstall(applicationId: "123456789012345678", guildId: "876543210987654321")?.contains("guild_id=876543210987654321") == true)
        #expect(ChatGuide.teamsSettings(clientId: "nope") == nil)
        #expect(ChatGuide.teamsSettings(clientId: "1a2b3c4d-1111-2222-3333-444455556666")?.contains("ChannelMessage.Read.Group") == true)
    }
}
