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

    @Test(arguments: MailProvider.allCases)
    func aMailboxSignsInThroughTheCompanysApp(provider: MailProvider) async throws {
        let lab = try await ConnectorLab.shared()
        let handsBack = await lab.client.handsSignInsBack() == true
        let model = MailboxSignInModel(provider: provider, client: lab.client, companyId: lab.company)
        await model.load()
        #expect(model.needsApp && model.app?.redirectUri.hasSuffix(ConnectorOAuth.mailboxCallbackPath) == true, "\(model.error ?? "")")
        model.clientId = "made-up-\(provider.rawValue)"
        model.clientSecret = "made-up-secret"
        model.label = "Pat"
        model.access = ConnectorAccess(agentIds: [lab.agents[0]])
        await model.submit()
        #expect(model.error == nil && model.clientSecret.isEmpty && !model.needsApp, "\(model.error ?? "")")
        let signIn = try #require(model.signIn)
        if handsBack {
            try await lab.browse(signIn, sayingYes: true, signedInToWebsite: false) { $0.replacing(/state=[^&]+/, with: "state=someone-elses") }
            #expect(signIn.outcome == .notFinished)
            await signIn.start()
            try await lab.browse(signIn, sayingYes: false, signedInToWebsite: false)
            #expect(signIn.outcome == .denied)
            await signIn.start()
        }
        // An older server finishes only in a browser signed in to it; the app then sees it in the list.
        try await lab.browse(signIn, sayingYes: true, signedInToWebsite: !handsBack)
        #expect(signIn.outcome == .connected && signIn.address == (provider == .google ? "pat@fernway.example" : "sam@fernway.example"), "\(String(describing: signIn.outcome))")
        let made = try #require(try await lab.client.mailboxes(companyId: lab.company).first { $0.provider == provider.rawValue })
        #expect(made.label == "Pat" && made.agentIds == [lab.agents[0]] && !made.isBroken)

        // Again for the same mailbox: refused with the app's wrong secret, then accepted, and still one mailbox.
        if handsBack {
            let again = MailboxSignInModel(provider: provider, mailbox: made, client: lab.client, companyId: lab.company)
            await again.load()
            #expect(!again.needsApp && again.app?.clientId == "made-up-\(provider.rawValue)")
            again.changesApp = true
            again.clientSecret = "wrong"
            await again.submit()
            try await lab.browse(try #require(again.signIn), sayingYes: true, signedInToWebsite: false)
            guard case let .failed(why) = again.signIn?.outcome else { Issue.record("\(String(describing: again.signIn?.outcome))"); return }
            #expect(why.contains("client id or secret"), "\(why)")
            again.change()
            again.changesApp = true
            again.clientSecret = "made-up-secret"
            await again.submit()
            try await lab.browse(try #require(again.signIn), sayingYes: true, signedInToWebsite: false)
            #expect(again.signIn?.outcome == .connected)
            #expect(try await lab.client.mailboxes(companyId: lab.company).filter { $0.provider == provider.rawValue }.map(\.id) == [made.id])
        }
        try await lab.client.removeMailbox(companyId: lab.company, id: made.id)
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

        // Someone writes to the agent. It may not answer by itself, so a person does, from the task.
        var letter = URLRequest(url: lab.provider.appending(path: "agentmail/arrive"))
        letter.httpMethod = "POST"
        letter.setValue("application/json", forHTTPHeaderField: "Content-Type")
        letter.httpBody = try JSONEncoder().encode(["inbox_id": JSONValue.string("wren@mail.fernway.example"), "from": .string("Pat <pat@client.example>"), "subject": .string("A question"), "text": .string("When do you open?"),
                                                    "to": .strings(["wren@mail.fernway.example", "sam@client.example"])])
        _ = try await URLSession.shared.data(for: letter)
        struct Row: Decodable { let id: String; let title: String }
        var mail: TaskEmailModel?
        // The server looks for new mail once a minute.
        for _ in 0 ..< 90 where mail == nil {
            try await _Concurrency.Task.sleep(for: .seconds(1))
            let rows: [Row] = try await lab.client.send("GET", "/api/companies/\(lab.company)/issues")
            for row in rows where row.title.contains("A question") {
                let found = TaskEmailModel(client: lab.client, companyId: lab.company, issueId: row.id)
                await found.load()
                if found.canReply { mail = found }
            }
        }
        let problem = try await lab.client.agentInboxes(companyId: lab.company).first { $0.id == made.id }
        let answer = try #require(mail, "the email never became a task: \(String(describing: problem))")
        #expect(answer.recipients == ["pat@client.example"] && answer.hasMoreRecipients)
        answer.text = "We open on Monday."
        #expect(await answer.send(), "\(answer.error ?? "")")
        for _ in 0 ..< 20 where answer.thread?.messages.last?.isInbound != false { try await _Concurrency.Task.sleep(for: .seconds(1)); await answer.load() }
        let last = try #require(answer.thread?.messages.last)
        #expect(!last.isInbound && last.text == "We open on Monday." && last.to == ["pat@client.example"], "\(last)")
        #expect(answer.thread?.unsettled.isEmpty == true)
        #expect(try await sends(lab).filter { $0.hasSuffix("/reply") }.count == 1)

        // A new email about a task, with one of its files, gets its own task.
        let file = try await lab.client.uploadAttachment(companyId: lab.company, issueId: task.id, commentId: nil, data: Data("Prices".utf8), filename: "prices.txt", contentType: "text/plain")
        let fresh = TaskEmailModel(client: lab.client, companyId: lab.company, issueId: task.id)
        await fresh.load()
        #expect(fresh.isNew && fresh.inbox?.id == made.id)
        fresh.to = "Lee <lee@client.example>"
        fresh.subject = "Our prices"
        fresh.text = "They are in the file."
        fresh.fileIds = [file.id]
        #expect(await fresh.send(), "\(fresh.error ?? "")")
        for _ in 0 ..< 20 where fresh.written?.outcome == "queued" { try await _Concurrency.Task.sleep(for: .seconds(1)) }
        #expect(["sent", "delivered"].contains(fresh.written?.outcome ?? ""), "\(String(describing: fresh.written))")
        let own = try #require(fresh.written?.issueId)
        #expect(own != task.id)
        struct Outbox: Decodable { struct Mail: Decodable { let message_id: String; let text: String?; let files: Int? }; let messages: [Mail] }
        func outbox() async throws -> [Outbox.Mail] { try JSONDecoder().decode(Outbox.self, from: try await URLSession.shared.data(from: lab.provider.appending(path: "agentmail/seen")).0).messages }
        #expect(try await outbox().first { $0.text == "They are in the file." }?.files == 1)

        // The server lost the answer to two replies: a person says what happened to each, and nothing goes out again.
        for (words, arrived) in [("LOSE one", true), ("LOSE two", false)] {
            answer.text = words
            #expect(await answer.send(), "\(answer.error ?? "")")
            func lost() -> TaskEmailThread.Delivery? { answer.thread?.publications.first { $0.request?.text == words } }
            for _ in 0 ..< 20 where lost()?.outcome != "uncertain" { try await _Concurrency.Task.sleep(for: .seconds(1)); await answer.load() }
            let delivery = try #require(lost())
            if arrived {
                await answer.settle(delivery, messageId: "made-up")
                #expect(answer.error != nil && lost()?.outcome == "uncertain")
                let id = try #require(try await outbox().first { $0.text == words }?.message_id)
                for _ in 0 ..< 5 where lost()?.outcome == "uncertain" { await answer.settle(delivery, messageId: id); try await _Concurrency.Task.sleep(for: .seconds(1)) }
                #expect(["sent", "delivered"].contains(lost()?.outcome ?? ""), "\(answer.error ?? "")")
            } else {
                for _ in 0 ..< 5 where lost()?.outcome == "uncertain" { await answer.settle(delivery); try await _Concurrency.Task.sleep(for: .seconds(1)) }
                #expect(lost()?.outcome == "failed", "\(answer.error ?? "")")
            }
            #expect(try await outbox().filter { $0.text == words }.count == 1)
        }
        // The person's reply did not lift the rule, and the switch does.
        await page.load()
        #expect(page.sendsAlone == false)
        await page.letSendAlone()
        #expect(page.sendsAlone == true && page.error == nil, "\(page.error ?? "")")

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
