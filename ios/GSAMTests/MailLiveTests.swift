import Foundation
import Testing
@testable import GSAM

/// Mailboxes and agents' addresses against a real server whose mail providers
/// are `pretend-provider.mjs`. No mail can leave: the test server reaches only this Mac.
@MainActor
@Suite("Mail against a real server", .serialized, .enabled(if: ConnectorLab.addresses != nil))
struct MailLiveTests {
    private struct Seen: Decodable { let sends: [String] }

    private func sends(_ lab: ConnectorLab) async throws -> [String] {
        try JSONDecoder().decode(Seen.self, from: try await URLSession.shared.data(from: lab.provider.appending(path: "agentmail/seen")).0).sends
    }

    @Test func aMailboxIsAddedChangedAndRemoved() async throws {
        let lab = try await ConnectorLab.shared()
        let model = MailboxesModel(client: lab.client, companyId: lab.company)
        await model.load()
        model.form = MailboxForm(address: "support@fernway.example", password: "wrong-pass", label: "Support", host: "127.0.0.1",
                                 port: "\(try #require(lab.provider.port) + 1)", secure: false, access: ConnectorAccess(agentIds: [lab.agents[0]]))
        #expect(await model.add() == false)
        #expect(model.error?.contains("app password") == true, "\(model.error ?? "")")
        #expect(model.all.isEmpty)
        model.form.password = "made-up-pass"
        #expect(await model.add(), "\(model.error ?? "")")
        let made = try #require(model.all.first)
        #expect(made.label == "Support" && made.agentIds == [lab.agents[0]] && !made.allowDrafts && !made.isBroken)

        await model.setDrafts(made.id, true)
        await model.setAccess(made.id, .everyone)
        #expect(model.error == nil)
        let other = MailboxesModel(client: lab.client, companyId: lab.company)
        await other.load()
        #expect(other.mailbox(made.id)?.allowDrafts == true && other.mailbox(made.id)?.allAgents == true)
        await model.check(made.id)
        #expect(model.note != nil && model.error == nil)
        try await lab.client.removeMailbox(companyId: lab.company, id: made.id)
        await other.load()
        #expect(other.all.isEmpty)
    }

    @Test func anAgentGetsAnAddressAndCannotSendByItself() async throws {
        struct Key: Decodable { let token: String }
        struct Made: Decodable { let id: String }
        let lab = try await ConnectorLab.shared()
        // Its work is to wait, so there is a run to send from. A full disk on this machine must not hold it.
        let _: JSONValue = try await lab.client.send("PATCH", "/api/instance/settings/general", rawBody: Data(#"{"runAdmission":{"minFreeDiskGb":2,"minAvailableMemoryMb":100}}"#.utf8))
        let worker: Made = try await lab.client.send("POST", "/api/companies/\(lab.company)/agents", rawBody: try JSONEncoder().encode([
            "name": JSONValue.string("Postie"), "adapterType": .string("process"), "adapterConfig": .object(["command": .string("/bin/sleep"), "args": .strings(["90"])]),
        ]))
        let agent = worker.id
        let task: Made = try await lab.client.send("POST", "/api/companies/\(lab.company)/issues", rawBody: try JSONEncoder().encode(["title": JSONValue.string("Write to someone"), "assigneeAgentId": .string(agent), "status": .string("todo")]))
        struct Task: Decodable { let executionRunId: String? }
        var run: String?
        for _ in 0 ..< 100 where run == nil {
            run = (try await lab.client.send("GET", "/api/issues/\(task.id)") as Task).executionRunId
            try await _Concurrency.Task.sleep(for: .milliseconds(300))
        }
        let working = try #require(run, "the agent never started")
        let model = AgentMailModel(accounts: [], client: lab.client, companyId: lab.company)
        model.apiKey = "am_wrong"
        await model.connect()
        #expect(model.error != nil && model.stage == .key)
        model.apiKey = "am_made-up"
        await model.connect()
        #expect(model.error == nil && model.stage == .address, "\(model.error ?? "")")
        #expect(model.reach?.usableDomains == ["agentmail.to", "mail.fernway.example"])
        model.agentId = agent
        model.username = "wren"
        model.domain = "mail.fernway.example"
        await model.make()
        #expect(model.error == nil && model.made?.address == "wren@mail.fernway.example", "\(model.error ?? "")")

        // With its own key, as an agent at work would.
        let made = try #require(model.made)
        let key: Key = try await lab.client.send("POST", "/api/agents/\(agent)/keys", body: ["name": "Live test"])
        /// Asks to send as the agent; the answer's status and words.
        func send() async throws -> (Int, String) {
            let mail: [String: JSONValue] = ["endpointId": .string(made.id), "parentIssueId": .string(task.id), "to": .strings(["someone@fernway.example"]), "subject": .string("Hello"),
                                             "text": .string("Hello"), "idempotencyKey": .string(UUID().uuidString.lowercased())]
            var request = URLRequest(url: try #require(ConnectorLab.addresses).server.appending(path: "/api/companies/\(lab.company)/email/send"))
            request.httpMethod = "POST"
            request.httpBody = try JSONEncoder().encode(mail)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue("Bearer \(key.token)", forHTTPHeaderField: "Authorization")
            request.setValue(working, forHTTPHeaderField: "X-Paperclip-Run-Id")
            let (data, response) = try await URLSession.shared.data(for: request)
            return ((response as? HTTPURLResponse)?.statusCode ?? 0, String(decoding: data, as: UTF8.self))
        }
        let refused = try await send()
        #expect(refused.0 == 403 && refused.1.contains("may not send email by itself"), "\(refused)")
        #expect(try await sends(lab).isEmpty)

        let connector = try #require(try await lab.client.connectors(companyId: lab.company).first { $0.id == made.connectionId })
        #expect(connector.isMailInbox && connector.brandKey == "agentmail")
        let page = AgentInboxModel(connectionId: connector.id, client: lab.client, companyId: lab.company)
        await page.load()
        #expect(page.sendsAlone == false && page.inbox?.assignedAgentId == agent)
        // The rule is what stops it: without it the page says so, and puts it back.
        struct Rules: Decodable { struct Rule: Decodable { let id: String; let policyType: String }; let policies: [Rule] }
        let rules: Rules = try await lab.client.send("GET", "/api/companies/\(lab.company)/tools/policies")
        for rule in rules.policies where rule.policyType == "block" {
            let _: JSONValue = try await lab.client.send("PATCH", "/api/companies/\(lab.company)/tools/policies/\(rule.id)", rawBody: Data(#"{"enabled":false}"#.utf8))
        }
        await page.load()
        #expect(page.sendsAlone == true)
        let allowed = try await send()
        #expect(allowed.0 == 202, "\(allowed)")
        await page.stopSendingAlone()
        #expect(page.sendsAlone == false && page.error == nil, "\(page.error ?? "")")
        #expect(try await send().0 == 403)

        let _: JSONValue = try await lab.client.send("POST", "/api/heartbeat-runs/\(working)/cancel")

        await page.setPaused(true)
        #expect(page.error == nil && page.inbox?.status == "paused", "\(page.error ?? "")")
        await page.setPaused(false)
        #expect(page.error == nil && page.inbox?.status == "active", "\(page.error ?? "")")

        let detail = lab.page(connector)
        await detail.load()
        await detail.disconnect()
        #expect(detail.disconnected && detail.error == nil)
        #expect(try await lab.client.connectors(companyId: lab.company).contains { $0.id == connector.id } == false)
    }
}
