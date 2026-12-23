import CryptoKit
import Foundation
import Testing
@testable import GSAM

/// Chat bots against a real server whose calls to the chat apps go to
/// `pretend-provider.mjs` (start it with `node --import
/// ios/scripts/pretend-chat-apps.mjs`, `GSAM_CHAT_WEBHOOK_PUBLIC_URL` set to
/// a made-up https address, and `SLACK_API_URL` to the provider's `/slack.com/api/`).
@MainActor
@Suite("Chat bots against a real server", .serialized, .enabled(if: ConnectorLab.addresses != nil))
struct ChatBotLiveTests {
    private struct Named: Decodable { let id: String }
    private struct Seen: Decodable {
        struct Webhook: Decodable { let url: String; let secret_token: String }
        struct Message: Decodable { let text: String }
        let webhook: Webhook?
        let messages: [Message]
    }

    private let pause = Duration.milliseconds(200)

    private func model(_ lab: ConnectorLab, _ provider: String, agent: Int = 0) async throws -> ChatBotModel {
        let app = try #require(try await lab.client.connectorCatalog(companyId: lab.company).apps.first { app in app.methods.contains { app.flow($0) == .chatBot(provider: provider) } })
        let method = try #require(app.methods.first { app.flow($0) == .chatBot(provider: provider) })
        let model = ChatBotModel(provider: provider, appName: app.name, fields: method.keyFields, client: lab.client, companyId: lab.company, pause: pause)
        model.agentId = lab.agents[agent]
        return model
    }

    private func listed(_ lab: ConnectorLab, _ model: ChatBotModel) async throws -> Connector? {
        try await lab.client.connectors(companyId: lab.company).first { $0.id == model.bot?.connectionId }
    }

    private func eventually(_ what: Comment, _ check: () async throws -> Bool) async throws {
        for _ in 0 ..< 100 {
            if try await check() { return }
            try await Task.sleep(for: pause)
        }
        Issue.record(what)
    }

    /// What a chat app would send to the server's public address.
    private func deliver(_ lab: ConnectorLab, _ address: String, _ body: Data, _ headers: [String: String]) async throws -> Int {
        let server = try #require(ConnectorLab.addresses).server
        var request = URLRequest(url: server.appending(path: try #require(URL(string: address)).path()))
        request.httpMethod = "POST"
        request.httpBody = body
        headers.forEach { request.setValue($1, forHTTPHeaderField: $0) }
        return (try await URLSession.shared.data(for: request).1 as? HTTPURLResponse)?.statusCode ?? 0
    }

    @Test func telegramFromNothingToAnsweringAndGone() async throws {
        let lab = try await ConnectorLab.shared()
        // The agent runs the made-up `claude` on the throwaway server's path; a full disk on this machine must not hold it.
        let _: JSONValue = try await lab.client.send("PATCH", "/api/instance/settings/general", rawBody: Data(#"{"runAdmission":{"minFreeDiskGb":2,"minAvailableMemoryMb":100}}"#.utf8))
        let agent: Named = try await lab.client.send("POST", "/api/companies/\(lab.company)/agents", rawBody: try JSONEncoder().encode([
            "name": JSONValue.string("Echo"), "adapterType": .string("claude_local"), "adapterConfig": .object(["engine": .string("cli")]),
        ]))
        let model = try await model(lab, "telegram")
        model.agentId = agent.id
        await model.create()
        #expect(model.error == nil)
        #expect(model.stage == .connect)

        // A wrong token is refused in words, without the token, and stays fixable.
        model.values["botToken"] = "7001:wrong-made-up-token"
        await model.connect()
        let words = try #require(model.error)
        #expect(!words.contains("wrong-made-up-token"), "\(words)")
        #expect(model.stage == .connect)
        #expect(model.values["botToken"] == nil)
        #expect(try await listed(lab, model)?.state != .connected)

        model.values["botToken"] = "7001:good-made-up-token"
        await model.connect()
        #expect(model.error == nil)
        #expect(model.stage == .test)
        #expect(model.bot?.botUsername == "sage_test_bot")
        // The keys work, the bot is unproven: not "connected" in the list.
        #expect(try await listed(lab, model)?.isDraft == true)

        await model.finish()
        #expect(model.error?.contains("Send the test message") == true)
        #expect(model.stage == .test)

        let seen = try await URLSession.shared.data(from: lab.provider.appending(path: "telegram/seen")).0
        let hook = try #require(try JSONDecoder().decode(Seen.self, from: seen).webhook)
        func say(_ id: Int, _ text: String) async throws {
            let person: [String: Any] = ["id": 501, "is_bot": false, "first_name": "Pat", "username": "pat_test"]
            let body = try JSONSerialization.data(withJSONObject: ["update_id": id, "message": [
                "message_id": id, "date": Int(Date.now.timeIntervalSince1970), "text": text, "from": person, "chat": ["id": 501, "type": "private", "first_name": "Pat", "username": "pat_test"],
            ] as [String: Any]])
            #expect(try await deliver(lab, hook.url, body, ["Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": hook.secret_token]) == 200)
        }
        try await say(1, "/start")
        try await eventually("nobody appeared after /start") { await model.look(); return !model.people.isEmpty }
        let me = try #require(model.candidates.first)
        #expect(!me.isLinked)
        await model.linkMe(me)
        #expect(model.error == nil)
        #expect(model.isLinkedToMe)

        try await say(2, "Help me test this")
        try await eventually("the bot never went live") { await model.finish(); return model.stage == .done }
        let messages = try JSONDecoder().decode(Seen.self, from: try await URLSession.shared.data(from: lab.provider.appending(path: "telegram/seen")).0).messages
        #expect(messages.contains { $0.text.contains("hello") })
        let connector = try #require(try await listed(lab, model))
        #expect(connector.state == .connected && !connector.isDraft)

        // What it did, and the server's own no for what did not fail.
        let botId = try #require(model.bot?.id)
        let talk = try #require(try await lab.client.botConversations(botId: botId).first)
        #expect(talk.taskHref?.contains("/issues/") == true, "\(talk)")
        let did = try await lab.client.botActivity(botId: botId)
        let came = try #require(did.items.first { $0.kind == "delivery" && $0.status == "processed" })
        let went = try #require(did.items.first { $0.kind == "publication" && $0.status == "published" })
        #expect(!came.canGoAgain && went.choices.isEmpty)
        await #expect(throws: (any Error).self) { try await lab.client.replay(came, botId: botId) }
        do { try await lab.client.replay(came, botId: botId) } catch { #expect(ConnectorProblem.text(error).contains("Only a failed delivery"), "\(error)") }
        do { try await lab.client.settle(went, .arrived, botId: botId); Issue.record("a sent answer was settled") } catch GSAMError.server(let status, _) { #expect(status == 409) }

        // Changes are read back by a page that knows nothing.
        await model.set("allowDirectMessages", .bool(false))
        await model.set("allowUnlinkedPeople", .bool(true))
        #expect(model.error == nil)
        let read = try await lab.client.chatBot(id: try #require(model.bot?.id))
        #expect(read.allowDirectMessages == false && read.allowUnlinkedPeople == true)
        await model.setPaused(true)
        #expect(model.error == nil && model.bot?.status == "paused")
        #expect(try await listed(lab, model)?.state == .off)
        await model.setPaused(false)
        #expect(model.error == nil && model.bot?.status == "active")
        await model.unlink(try #require(model.people.first))
        #expect(!model.isLinkedToMe)

        let page = lab.page(connector)
        await page.load()
        #expect(page.bot?.id == model.bot?.id)
        await page.disconnect()
        #expect(page.disconnected)
        #expect(try await listed(lab, model) == nil)
    }

    @Test func discordFindsItsChannelsAndKeepsThem() async throws {
        let lab = try await ConnectorLab.shared()
        let model = try await model(lab, "discord")
        await model.create()
        model.values = ["applicationId": "100000000000000001", "guildId": "100000000000000002", "botToken": "wrong-token"]
        await model.connect()
        #expect(model.error != nil && model.stage == .connect)
        #expect(model.values == ["applicationId": "100000000000000001", "guildId": "100000000000000002"])
        model.values["botToken"] = "made-up-token"
        await model.connect()
        #expect(model.error == nil)
        #expect(model.stage == .test)
        await model.look()
        #expect(model.rooms.map(\.label).count == 2)
        let room = try #require(model.rooms.first)
        #expect(!room.enabled)
        await model.setRoom(room, true)
        #expect(model.error == nil)
        #expect(try await lab.client.chatRooms(botId: try #require(model.bot?.id)).first { $0.id == room.id }?.enabled == true)
        await model.finish()
        #expect(model.error != nil && model.stage == .test)
        try await remove(lab, model)
    }

    @Test func slackWaitsForSlackThenForYou() async throws {
        let lab = try await ConnectorLab.shared()
        let model = try await model(lab, "slack")
        await model.create()
        model.slackApp = SlackApp(appName: "Sage", botName: "sage", command: "/sage")
        let page = try #require(await model.slackCreationPage(), "\(model.error ?? model.blocked ?? "")")
        #expect(page.host() == "api.slack.com")
        #expect(try await lab.client.chatBot(id: try #require(model.bot?.id)).setup?.slackApp == model.slackApp)

        model.values = ["botToken": "xoxb-made-up", "signingSecret": "made-up-signing-secret"]
        await model.connect()
        #expect(model.error == nil)
        #expect(model.stage == .verify)
        await model.look()
        #expect(model.stage == .verify)

        let address = try #require(model.bot?.setup?.webhookUrl)
        func signed(_ body: String, _ type: String) async throws -> Int {
            let time = "\(Int(Date.now.timeIntervalSince1970))"
            let mark = HMAC<SHA256>.authenticationCode(for: Data("v0:\(time):\(body)".utf8), using: SymmetricKey(data: Data("made-up-signing-secret".utf8)))
            return try await deliver(lab, address, Data(body.utf8), ["Content-Type": type, "X-Slack-Request-Timestamp": time, "X-Slack-Signature": "v0=" + mark.map { String(format: "%02x", $0) }.joined()])
        }
        #expect(try await signed(#"{"type":"url_verification","challenge":"made-up"}"#, "application/json") == 200)
        try await eventually("Slack's check was not noticed") { await model.look(); return model.stage == .test }

        await model.finish()
        #expect(model.stage == .test && model.error != nil)
        #expect(try await signed("command=%2Fsage&text=connect&team_id=T100&team_domain=fernway&user_id=U501&user_name=pat&channel_id=C100&channel_name=help&trigger_id=1.2&api_app_id=A100&response_url=https%3A%2F%2Fhooks.slack.com%2Fcommands%2Fmade-up", "application/x-www-form-urlencoded") == 200)
        try await eventually("the account did not appear") { await model.look(); return !model.candidates.isEmpty }
        await model.linkMe(try #require(model.candidates.first))
        #expect(model.error == nil && model.isLinkedToMe)
        await model.finish()
        #expect(model.error == nil && model.stage == .done)

        await model.set("communicationInstructions", .string("Answer briefly."))
        #expect(try await lab.client.chatBot(id: try #require(model.bot?.id)).communicationInstructions == "Answer briefly.")
        try await remove(lab, model)
    }

    @Test func teamsChecksItsSecretAndWaitsForTheTest() async throws {
        let lab = try await ConnectorLab.shared()
        let model = try await model(lab, "microsoft-teams")
        await model.create()
        #expect(model.blocked == nil)
        #expect(model.bot?.setup?.messagingEndpoint?.hasPrefix("https://chat.test.example/") == true)
        model.values = ["clientId": UUID().uuidString.lowercased(), "tenantId": UUID().uuidString.lowercased(), "clientSecret": "wrong-secret"]
        await model.connect()
        #expect(model.error?.contains("Microsoft") == true)
        model.values["clientSecret"] = "made-up-secret"
        await model.connect()
        #expect(model.error == nil && model.stage == .test)
        await model.finish()
        #expect(model.error != nil && model.stage == .test)
        await model.set("allowGroupChats", .bool(true))
        #expect(try await lab.client.chatBot(id: try #require(model.bot?.id)).allowGroupChats == true)
        try await remove(lab, model)
    }

    private func agent(_ lab: ConnectorLab, _ name: String, _ adapter: String) async throws -> String {
        let made: Named = try await lab.client.send("POST", "/api/companies/\(lab.company)/agents", rawBody: try JSONEncoder().encode(["name": JSONValue.string(name), "adapterType": .string(adapter)]))
        return made.id
    }

    @Test func gitHubFromNothingToLive() async throws {
        struct Key: Decodable { let key: String }
        let lab = try await ConnectorLab.shared()
        let key = try JSONDecoder().decode(Key.self, from: try await URLSession.shared.data(from: lab.provider.appending(path: "github/key")).0).key
        let model = try await model(lab, "github")
        model.agentId = try await agent(lab, "Reviewer", "codex_local")
        #expect(try await lab.client.agentRuntimes(companyId: lab.company).first { $0.id == model.agentId }?.worksOnGitHub == true)
        #expect(try await lab.client.agentRuntimes(companyId: lab.company).first { $0.id == lab.agents[0] }?.worksOnGitHub == false)
        await model.create()
        #expect(model.error == nil && model.blocked == nil && model.stage == .connect)
        await model.makeWebhookSecret()
        let secret = try #require(model.values["webhookSecret"])
        let address = try #require(model.bot?.setup?.webhookUrl)
        #expect(ChatGuide.gitHubRegistration(name: "Sage", organization: "", webhook: address) != nil)

        model.values["appId"] = "101"
        model.values["privateKey"] = key
        await model.connect()
        #expect(model.error == nil, "\(model.error ?? "")")
        #expect(model.values.isEmpty)
        #expect(model.stage == .install, "\(String(describing: model.bot))")

        // Not installed yet: said, and nothing moves.
        await model.readRepositories()
        #expect(model.error != nil && model.stage == .install)
        _ = try await URLSession.shared.data(from: lab.provider.appending(path: "github/install"))
        await model.readRepositories()
        #expect(model.error == nil && model.stage == .repositories, "\(model.error ?? "")")
        await model.setRoom(try #require(model.rooms.first), true)
        #expect(model.error == nil && model.rooms.first?.enabled == true)

        func say(_ event: String, _ body: [String: Any]) async throws {
            let data = try JSONSerialization.data(withJSONObject: body)
            let mark = HMAC<SHA256>.authenticationCode(for: data, using: SymmetricKey(data: Data(secret.utf8))).map { String(format: "%02x", $0) }.joined()
            let status = try await deliver(lab, address, data, ["Content-Type": "application/json", "X-GitHub-Event": event, "X-GitHub-Delivery": UUID().uuidString.lowercased(),
                                                                "X-Hub-Signature-256": "sha256=\(mark)", "X-GitHub-Hook-Installation-Target-ID": "101", "X-GitHub-Hook-Installation-Target-Type": "integration"])
            #expect((200 ..< 300).contains(status), "\(event): \(status)")
        }
        try await say("ping", ["zen": "Made up.", "hook_id": 1, "hook": ["type": "App", "id": 1, "app_id": 101, "active": true] as [String: Any]])
        // The server answers GitHub first and reads the ping after.
        let botId = try #require(model.bot?.id)
        try await eventually("the ping was not read") { try await lab.client.chatBot(id: botId).setup?.webhookVerifiedAt != nil }
        await model.useRepositories()
        #expect(model.error == nil, "\(model.error ?? "")")
        if model.checks?.ready == false {
            #expect(model.stage == .check)
            await model.allowGitHubTools()
        }
        #expect(model.checks?.ready == true && model.stage == .test, "\(String(describing: model.checks)) \(model.error ?? "")")
        await model.finish()
        #expect(model.error != nil && model.stage == .test)

        let owner: [String: Any] = ["id": 201, "login": "fernway", "type": "Organization"], person: [String: Any] = ["id": 501, "login": "pat-test", "type": "User"]
        let now = ISO8601DateFormatter().string(from: .now)
        try await say("issue_comment", [
            "action": "created", "sender": person, "installation": ["id": 401],
            "repository": ["id": 301, "name": "notes", "full_name": "fernway/notes", "private": true, "owner": owner] as [String: Any],
            "issue": ["id": 601, "number": 7, "title": "A note", "body": "", "state": "open", "user": person, "html_url": "https://github.com/fernway/notes/issues/7"] as [String: Any],
            "comment": ["id": 701, "body": "@sage-test help me test this", "user": person, "author_association": "MEMBER", "created_at": now, "updated_at": now, "html_url": "https://github.com/fernway/notes/issues/7#issuecomment-701"] as [String: Any],
        ])
        try await eventually("nobody appeared after the comment") { await model.look(); return !model.candidates.isEmpty }
        await model.linkMe(try #require(model.candidates.first))
        #expect(model.error == nil && model.isLinkedToMe)
        await model.finish()
        #expect(model.error == nil && model.stage == .done, "\(model.error ?? "")")

        // The rules are saved, read back, and refused when they are old.
        let id = try #require(model.bot?.id)
        let old = try await lab.client.gitHubRules(botId: id)
        var rules = old
        rules[text: "instructions"] = "Look at the tests first."
        rules[list: "targetBranches"] = ["main"]
        _ = try await lab.client.saveGitHubRules(botId: id, rules)
        let read = try await lab.client.gitHubRules(botId: id)
        #expect(read[text: "instructions"] == "Look at the tests first." && read[list: "targetBranches"] == ["main"])
        #expect(read.configuration["toolsEnabled"] == .bool(true))
        await #expect(throws: GSAMError.self) { try await lab.client.saveGitHubRules(botId: id, old) }
        try await remove(lab, model)
    }

    @Test func iMessageAsksPhotonForItsNumber() async throws {
        let lab = try await ConnectorLab.shared()
        let model = try await model(lab, "imessage-photon")
        await model.create()
        model.values = ["projectId": "refused", "projectSecret": "made-up-secret"]
        await model.connect()
        #expect(model.error != nil && model.stage == .connect && model.values["projectSecret"] == nil)
        #expect(!model.keepsKeys)

        model.values = ["projectId": "fernway", "projectSecret": "made-up-secret"]
        await model.connect()
        #expect(model.error == nil, "\(model.error ?? "")")
        #expect(model.photon?.lines.count == 2)
        await model.usePhoton(model.photon?.lines.first { $0.phoneNumber == "+15550100177" })
        #expect(model.error == nil && model.values.isEmpty, "\(model.error ?? "")")
        #expect(model.stage == .test && model.bot?.photonAllocation == "dedicated" && model.bot?.botExternalId == "+15550100177", "\(String(describing: model.bot))")
        await model.finish()
        #expect(model.error != nil && model.stage == .test)
        try await remove(lab, model)

        // A shared project has one way to go, so nothing is asked.
        let shared = try await self.model(lab, "imessage-photon", agent: 1)
        await shared.create()
        shared.values = ["projectId": "shared-one", "projectSecret": "made-up-secret"]
        await shared.connect()
        #expect(shared.error == nil && shared.photon == nil && shared.stage == .test && shared.bot?.photonAllocation == "shared", "\(shared.error ?? "")")
        try await remove(lab, shared)
    }

    private func remove(_ lab: ConnectorLab, _ model: ChatBotModel) async throws {
        let page = lab.page(try #require(try await listed(lab, model)))
        await page.disconnect()
        #expect(page.error == nil && page.disconnected)
        #expect(try await listed(lab, model) == nil)
    }
}
