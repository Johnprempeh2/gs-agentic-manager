import Foundation
import Testing
@testable import GSAM

/// Mailboxes agents read, and addresses agents have.
@MainActor
struct MailTests {
    private static let mailbox = #"{"id":"m1","label":"Support","address":"support@fernway.example","host":"imap.fernway.example","provider":"imap","healthStatus":"ok","allAgents":false,"agentIds":["a1"],"allowDrafts":false}"#
    private static let account = #"{"id":"n1","name":"AgentMail","status":"active","enabled":true,"healthStatus":"ok","transport":"rest_api","connectionPurpose":"tool","config":{"provider":"agentmail"}}"#
    private static let organization = #"{"scope":{"scope_type":"organization"},"inboxes":[{"inbox_id":"hello@agentmail.to"}],"domains":[{"domain":"a.example","status":"VERIFIED"},{"domain":"b.example","status":"PENDING"}]}"#
    private static let inbox = #"{"id":"i1","connectionId":"n2","assignedAgentId":"a1","address":"sage@agentmail.to","status":"active","receiveMode":"websocket"}"#

    private func connector(_ json: String) throws -> Connector { try GSAMClient.decoder.decode(Connector.self, from: Data(json.utf8)) }
    private func rules(_ json: String) throws -> [ConnectorPolicy] { try GSAMClient.decoder.decode([ConnectorPolicy].self, from: Data(json.utf8)) }

    @Test func commonProvidersFillInTheirServer() {
        var form = MailboxForm(address: " Pat@Gmail.com ", password: "p")
        #expect(form.server == "imap.gmail.com" && form.problem == nil)
        form.address = "pat@fernway.example"
        #expect(form.problem?.contains("mail server") == true)
        form.host = "imap.fernway.example/x"
        #expect(form.problem != nil)
        form.host = "imap.fernway.example"
        #expect(form.problem == nil)
        form.port = "99999"
        #expect(form.problem?.contains("port") == true)
        #expect(MailboxForm(address: "pat").problem?.contains("address") == true)
    }

    @Test func aMailboxPasswordLeavesTheFormAndTheKeyIsKeptForARetry() async throws {
        let transport = FakeTransport()
        transport.on("POST /api/companies/c1/mailboxes", json: #"{"error":"Sign-in failed for made-up-pass"}"#, status: 422)
        transport.on("GET /api/companies/c1/mailboxes", json: "[\(Self.mailbox)]")
        let model = MailboxesModel(client: ConnectorSetupTests.client(transport), companyId: "c1")
        model.form = MailboxForm(address: "pat@gmail.com", password: "made-up-pass", access: ConnectorAccess(agentIds: ["a1"]))
        #expect(await model.add() == false)
        #expect(model.form.password.isEmpty && model.error?.contains("made-up-pass") == false)
        let first = try ConnectorSetupTests.body(transport, "POST /api/companies/c1/mailboxes")
        #expect(first["label"] as? String == "pat@gmail.com" && first["username"] as? String == "pat@gmail.com" && first["agentIds"] as? [String] == ["a1"])
        model.form.password = "made-up-pass"
        #expect(await model.add() == false)
        #expect(try ConnectorSetupTests.body(transport, "POST /api/companies/c1/mailboxes")["idempotencyKey"] as? String == first["idempotencyKey"] as? String)
    }

    @Test func aMailboxSignInReadsTheServersReply() async throws {
        let page = "https://accounts.google.com/auth?state=s1&redirect_uri=https%3A%2F%2Fgsam.example.ts.net%3A3100%2Fapi%2Fmailbox-oauth%2Fcallback"
        func finish(_ location: String, error: Bool = false) async throws -> (MailboxSignIn, FakeTransport) {
            let transport = FakeTransport()
            transport.on("POST /api/companies/c1/mailbox-oauth/start", json: #"{"authorizationUrl":"\#(page)"}"#)
            transport.on("GET /api/companies/c1/mailboxes", json: "[]")
            transport.on("GET /api/mailbox-oauth/callback", .init(status: 303, headers: ["Location": location]))
            let signIn = MailboxSignIn(provider: .google, label: "Support", access: ConnectorAccess(agentIds: ["a1"]), client: ConnectorSetupTests.client(transport), companyId: "c1", pause: .milliseconds(200))
            await signIn.start()
            await signIn.present { _ in URL(string: "gsam://oauth?state=s1&\(error ? "error=access_denied" : "code=c")")! }
            return (signIn, transport)
        }
        let (done, transport) = try await finish("/GRE/apps/mailboxes?mailboxConnected=pat%2Bmail%40fernway.example")
        #expect(done.outcome == .connected && done.address == "pat+mail@fernway.example")
        let body = try ConnectorSetupTests.body(transport, "/start")
        #expect(body["provider"] as? String == "google" && body["label"] as? String == "Support" && body["agentIds"] as? [String] == ["a1"] && body["allAgents"] as? Bool == false)
        #expect(try await finish("/GRE/apps/mailboxes?mailboxError=Sign+in+again+%26+wait.").0.outcome == .failed("Sign in again & wait."))
        #expect(try await finish("/GRE/apps/mailboxes?mailboxError=Mailbox+sign-in+was+cancelled.", error: true).0.outcome == .denied)
    }

    @Test func theCompanysAppSecretLeavesTheForm() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/mailbox-oauth/apps", json: #"[{"provider":"microsoft","configured":false,"clientId":null,"tenant":null,"redirectUri":"https://gsam.example.ts.net:3100/api/mailbox-oauth/callback"}]"#)
        transport.on("PUT /api/companies/c1/mailbox-oauth/apps/microsoft", json: #"{"error":"No: made-up-secret"}"#, status: 422)
        let model = MailboxSignInModel(provider: .microsoft, client: ConnectorSetupTests.client(transport), companyId: "c1")
        await model.load()
        #expect(model.needsApp && model.problem?.contains("client ID") == true)
        model.clientId = " id "
        model.clientSecret = "made-up-secret"
        model.tenant = "bad tenant"
        #expect(model.problem?.contains("tenant") == true)
        model.tenant = "fernway.example"
        await model.submit()
        #expect(model.clientSecret.isEmpty && model.signIn == nil && model.error?.contains("made-up-secret") == false)
        #expect(try ConnectorSetupTests.body(transport, "/microsoft") as? [String: String] == ["clientId": "id", "clientSecret": "made-up-secret", "tenant": "fernway.example"])
    }

    @Test func onlyAnExactRuleCountsAsStoppingAnAgent() throws {
        let exact = #""selectors":{"agentId":"a1","providerType":"agentmail","toolNames":["email.send","email.reply"]}"#
        #expect(MailRule.stops("a1", in: try rules(#"[{"policyType":"block","enabled":true,\#(exact)}]"#)))
        #expect(!MailRule.stops("a2", in: try rules(#"[{"policyType":"block","enabled":true,\#(exact)}]"#)))
        #expect(!MailRule.stops("a1", in: try rules(#"[{"policyType":"block","enabled":false,\#(exact)}]"#)))
        #expect(!MailRule.stops("a1", in: try rules(#"[{"policyType":"allow","enabled":true,\#(exact)}]"#)))
        #expect(!MailRule.stops("a1", in: try rules(#"[{"policyType":"block","enabled":true,\#(exact),"conditions":{"riskLevel":"read"}}]"#)))
        #expect(!MailRule.stops("a1", in: try rules(#"[{"policyType":"block","enabled":true,"selectors":{"agentId":"a1","toolNames":["email.send"]}}]"#)))
    }

    private func setup(_ transport: FakeTransport) async throws -> AgentMailModel {
        transport.on("POST /api/companies/c1/email/connections/n1/inspect", json: Self.organization)
        let model = AgentMailModel(accounts: [], account: try connector(Self.account), client: ConnectorSetupTests.client(transport), companyId: "c1")
        await model.inspect()
        model.agentId = "a1"
        model.username = "sage"
        return model
    }

    @Test func noAddressIsMadeWhenTheRuleCannotBe() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/tools/policies", json: #"{"policies":[]}"#)
        transport.on("POST /api/companies/c1/tools/policies", json: #"{"error":"no"}"#, status: 403)
        transport.on("POST /api/companies/c1/email/inboxes", json: Self.inbox)
        let model = try await setup(transport)
        #expect(model.reach?.usableDomains == ["agentmail.to", "a.example"])
        await model.make()
        #expect(model.error != nil && model.made == nil && model.stage == .address)
        #expect(!transport.sent.contains { $0.url?.path().hasSuffix("/email/inboxes") == true })
    }

    @Test func theRuleComesBeforeTheAddress() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/tools/policies", json: #"{"policies":[]}"#)
        transport.on("POST /api/companies/c1/tools/policies", json: "{}")
        transport.on("POST /api/companies/c1/email/inboxes", json: Self.inbox)
        let model = try await setup(transport)
        model.username = "Sage Café"
        #expect(model.problem?.contains("lowercase") == true)
        #expect(AgentMailModel.username(for: "Sage Café!") == "sage-cafe")
        model.username = "sage"
        await model.make()
        #expect(model.error == nil && model.stage == .done)
        let rule = try ConnectorSetupTests.body(transport, "/tools/policies")
        #expect(rule["policyType"] as? String == "block")
        #expect((rule["selectors"] as? [String: Any])?["toolNames"] as? [String] == ["email.send", "email.reply"])
        let made = try ConnectorSetupTests.body(transport, "/email/inboxes")
        #expect(made["username"] as? String == "sage" && made["domain"] as? String == "agentmail.to" && made["inboxId"] == nil)
    }

    @Test func aRuleThatWasTurnedOffIsPutBack() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/tools/policies", json: #"{"policies":[{"id":"r1","name":"\#(MailRule.name("a1"))","policyType":"block","enabled":false}]}"#)
        transport.on("PATCH /api/companies/c1/tools/policies/r1", json: "{}")
        try await ConnectorSetupTests.client(transport).stopSendingAlone(companyId: "c1", agentId: "a1")
        #expect(try ConnectorSetupTests.body(transport, "PATCH /api/companies/c1/tools/policies/r1")["enabled"] as? Bool == true)
    }

    @Test func onlyTheRulesThatStopTheAgentAreLifted() async throws {
        let transport = FakeTransport()
        let stop = #""policyType":"block","enabled":true,"selectors":{"agentId":"a1","providerType":"agentmail","toolNames":["email.send","email.reply"]}"#
        transport.on("GET /api/companies/c1/tools/policies", json: #"{"policies":[{"id":"r1","name":"One",\#(stop)},{"id":"r2","name":"Other","policyType":"block","enabled":true,"selectors":{"agentId":"a1","toolNames":["delete"]}}]}"#)
        transport.on("PATCH /api/companies/c1/tools/policies/r1", json: "{}")
        try await ConnectorSetupTests.client(transport).letSendAlone(companyId: "c1", agentId: "a1")
        let sent = try ConnectorSetupTests.body(transport, "PATCH /api/companies/c1/tools/policies/r1")
        #expect(sent["enabled"] as? Bool == false && sent.count == 1)
    }

    @Test func anAgentsWordsBecomePlainEmail() {
        #expect(TaskEmailModel.plain("The **pricing** slide.\n\nSee [the deck](https://example.com/deck) or https://example.com/faq") ==
            "The pricing slide.\n\nSee the deck (https://example.com/deck) or https://example.com/faq")
    }

    @Test func aReplyGoesToWhoWroteAndIsNeverSentTwice() async throws {
        let transport = FakeTransport()
        let path = "/api/companies/c1/email"
        transport.on("GET \(path)/tasks/t0", json: "null")
        let none = TaskEmailModel(client: ConnectorSetupTests.client(transport), companyId: "c1", issueId: "t0")
        await none.load()
        #expect(none.thread == nil && !none.canReply)

        transport.on("GET \(path)/tasks/t1", json: #"""
        {"conversationId":"cv1","issueId":"t1","subject":"Hi","endpoint":{"id":"in1","connectionId":"cn1","assignedAgentId":"a1","address":"sage@agentmail.to","status":"active"},
         "messages":[{"id":"m1","providerMessageId":"pm1","direction":"inbound","from":"Pat <pat@example.com>","to":["Sage@agentmail.to","sam@example.com"],"cc":["PAT@example.com"],"text":"Hello","timestamp":"2026-12-23T06:00:00.000Z"},
          {"id":"m2","providerMessageId":"pm2","direction":"outbound","from":"sage@agentmail.to","to":["pat@example.com"],"text":"Hi","timestamp":"2026-12-23T06:01:00.000Z"}],
         "publications":[{"id":"p0","outcome":"failed","createdAt":"2026-12-23T05:00:00.000Z"},{"id":"p1","outcome":"sent","createdAt":"2026-12-23T06:01:00.000Z"},{"id":"p2","outcome":"failed","createdAt":"2026-12-23T07:00:00.000Z"}]}
        """#)
        transport.on("POST \(path)/send", json: "{}", status: 500)
        let model = TaskEmailModel(client: ConnectorSetupTests.client(transport), companyId: "c1", issueId: "t1")
        await model.load()
        #expect(model.canReply && model.hasMoreRecipients && model.recipients == ["pat@example.com"])
        #expect(model.thread?.unsettled.map(\.id) == ["p2"])
        model.toEveryone = true
        #expect(model.recipients == ["pat@example.com", "sam@example.com"])
        model.text = " Monday. "
        #expect(await model.send() == false)
        #expect(model.error != nil && model.text == " Monday. ")
        let first = try ConnectorSetupTests.body(transport, "\(path)/send")
        #expect(first["text"] as? String == "Monday." && first["replyToMessageId"] as? String == "pm1" && first["replyAll"] as? Bool == true)
        #expect(await model.send() == false)
        #expect(try ConnectorSetupTests.body(transport, "\(path)/send")["idempotencyKey"] as? String == first["idempotencyKey"] as? String)
        model.text = "Tuesday."
        #expect(await model.send() == false)
        #expect(try ConnectorSetupTests.body(transport, "\(path)/send")["idempotencyKey"] as? String != first["idempotencyKey"] as? String)
    }

    @Test func aNewEmailNeedsWholeAddressesAndTakesItsFiles() async throws {
        #expect(TaskEmailModel.addresses("pat@a.example, Sam <sam@b.example>;x@c.example") == ["pat@a.example", "sam@b.example", "x@c.example"])
        for wrong in ["", " , ", "pat", "pat@a", "pat@a.example sam@b.example", "pat@a.example, sam"] { #expect(TaskEmailModel.addresses(wrong) == nil, "\(wrong)") }

        let transport = FakeTransport(), path = "/api/companies/c1/email"
        transport.on("GET \(path)/tasks/t1", json: "null")
        transport.on("GET \(path)/inboxes", json: #"[{"id":"in0","connectionId":"n0","assignedAgentId":"a0","address":"old@a.example","status":"paused"},{"id":"in1","connectionId":"n1","assignedAgentId":"a1","address":"sage@a.example","status":"active"}]"#)
        transport.on("POST \(path)/send", json: #"{"id":"p1","issueId":"t2","outcome":"queued"}"#)
        transport.on("GET \(path)/deliveries/p1", json: #"{"id":"p1","issueId":"t2","outcome":"sent"}"#)
        let model = TaskEmailModel(client: ConnectorSetupTests.client(transport), companyId: "c1", issueId: "t1")
        await model.load()
        #expect(model.isNew && model.inboxes.map(\.id) == ["in1"])
        model.to = "Pat <pat@a.example>"
        model.text = "Hello"
        #expect(!model.isReady)
        model.subject = " Hi "
        model.fileIds = ["f1"]
        #expect(await model.send())
        let body = try ConnectorSetupTests.body(transport, "\(path)/send")
        #expect(body["parentIssueId"] as? String == "t1" && body["endpointId"] as? String == "in1" && body["subject"] as? String == "Hi")
        #expect(body["to"] as? [String] == ["pat@a.example"] && body["attachmentIds"] as? [String] == ["f1"])
        #expect(body["conversationId"] == nil && body["replyAll"] == nil)
        #expect(model.written?.issueId == "t2" && model.text.isEmpty && model.fileIds.isEmpty)
    }

    @Test func aKeyForOneInboxUsesThatInbox() async throws {
        let transport = FakeTransport()
        transport.on("POST /api/companies/c1/email/connections/n1/inspect", json: #"{"scope":{"scope_type":"inbox"},"inboxes":[{"inbox_id":"one@agentmail.to"}],"domains":[]}"#)
        transport.on("POST /api/companies/c1/email/connections", json: Self.account)
        let model = AgentMailModel(accounts: [], client: ConnectorSetupTests.client(transport), companyId: "c1")
        model.apiKey = " am_made-up "
        await model.connect()
        #expect(model.apiKey.isEmpty && model.existingAddress == "one@agentmail.to")
        #expect(try ConnectorSetupTests.body(transport, "/email/connections")["apiKey"] as? String == "am_made-up")
        #expect(try connector(Self.account).isMailAccount && !connector(Self.account).isMailInbox)
    }
}
