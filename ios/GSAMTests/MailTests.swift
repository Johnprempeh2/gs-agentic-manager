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
