import Foundation
import Testing
@testable import GSAM

/// Members, mute and leaving a chat with people; and "always allow" on a tool approval.
@MainActor
struct ChatDetailsTests {
    private static let chat = #"{"id":"t1","kind":"group","title":"Ops","unreadCount":0,"muted":false,"members":[{"type":"agent","id":"a1","name":"Sage","listening":true},{"type":"user","id":"u2","name":"Ama"},{"type":"user","id":"me","name":"Wren"}]}"#

    private func model(_ transport: FakeTransport) async -> ChatDetailsModel {
        transport.on("GET /api/team-chats/t1", json: Self.chat)
        transport.on("GET /api/companies/c1/user-directory", json: #"{"users":[{"principalId":"u2","status":"active","user":{"id":"u2","name":"Ama"}},{"principalId":"u3","status":"active","user":{"id":"u3","name":"Ben"}}]}"#)
        let model = ChatDetailsModel(client: ConnectorSetupTests.client(transport), chatId: "t1", companyId: "c1", me: "me")
        await model.load()
        return model
    }

    @Test func membersReadInOrderAndOnlyOthersCanBeAdded() async {
        let model = await model(FakeTransport())
        #expect(model.members("user").map(\.id) == ["me", "u2"] && model.members("agent").first?.listening == true)
        #expect(model.addablePeople.map(\.id) == ["u3"])
    }

    @Test func eachChangeIsSentAndARefusalIsSaid() async throws {
        let transport = FakeTransport()
        let model = await model(transport)
        transport.on("PUT /api/team-chats/t1/mute", json: Self.chat.replacingOccurrences(of: #""muted":false"#, with: #""muted":true"#))
        transport.on("PUT /api/team-chats/t1/agents/a1/listening", json: #"{"error":"Agents listen only in group chats"}"#, status: 422)
        transport.on("POST /api/team-chats/t1/members", json: Self.chat)
        await model.mute(true)
        #expect(model.chat?.muted == true)
        #expect(try ConnectorSetupTests.body(transport, "PUT /api/team-chats/t1/mute")["muted"] as? Bool == true)
        #expect(await model.add(people: ["u3"], agents: []))
        #expect(try ConnectorSetupTests.body(transport, "POST /api/team-chats/t1/members")["userIds"] as? [String] == ["u3"])
        await model.listen(model.members("agent")[0], false)
        #expect(model.error?.contains("group chats") == true && model.members("agent").first?.listening == true)
    }

    @Test func leavingRemovesOnlyTheReader() async {
        let transport = FakeTransport()
        let model = await model(transport)
        transport.on("DELETE /api/team-chats/t1/members/user/me", json: Self.chat)
        #expect(await model.leave())
        #expect(transport.requests.filter { $0.httpMethod == "DELETE" }.map { $0.url?.path() } == ["/api/team-chats/t1/members/user/me"])
    }

    @Test func alwaysAllowIsSentOnlyWhenChosen() async throws {
        let transport = FakeTransport()
        transport.on("POST /api/issues/i1/interactions/x1/accept", json: "{}")
        let client = ConnectorSetupTests.client(transport), ref = QuestionRef(issueId: "i1", interactionId: "x1")
        try await client.answer(ref, with: .accept())
        #expect(try ConnectorSetupTests.body(transport, "POST /api/issues/i1/interactions/x1/accept")["rememberAction"] == nil)
        try await client.answer(ref, with: .accept(rememberAction: true))
        #expect(try ConnectorSetupTests.body(transport, "POST /api/issues/i1/interactions/x1/accept")["rememberAction"] as? Bool == true)
    }
}
