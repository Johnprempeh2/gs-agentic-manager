import Foundation
import Testing
@testable import GSAM

/// The sample company answers in the server's own shapes: every screen's read
/// goes through the app's real client and must come back with something in it.
@MainActor
struct SampleCompanyTests {
    /// Moves on by hand, so an agent's reply does not have to be waited for.
    private final class Clock: @unchecked Sendable { var now = Date() }

    private let clock = Clock()
    private let client: GSAMClient
    private let id = "harbour"

    init() {
        let clock = clock
        client = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { clock.now }))
    }

    @Test func everyScreenHasSomethingToShow() async throws {
        let company = try #require(try await client.companies().first)
        #expect(company.id == id && company.name == LookAround.company)
        let agents = try await client.agents(companyId: id)
        #expect(agents.map(\.name) == LookAround.team.map(\.name))
        #expect(agents.filter(\.isWorking).map(\.name) == LookAround.team.filter(\.isWorking).map(\.name))
        #expect(try await client.decisionsFeed(companyId: id).cards.count == 3)
        #expect(try await client.agentChats(companyId: id).count == 3)
        #expect(try await client.teamChats(companyId: id).first?.unreadCount == 0)
        #expect(try await client.comments(issueId: "chat-ada").count == 4)
        #expect(try await client.taskUpdates(companyId: id).count == 6)
        #expect(try await client.wsProjects(companyId: id).allSatisfy { ($0.taskCount ?? 0) > 0 })
        #expect(try await client.projectTree(id: "launch").nodes.contains { $0.terminalBlockerId == "t43" })
        #expect(try await client.wsGoals(companyId: id).allSatisfy { $0.fraction != nil })
        #expect(try await client.wsOrganisationPage(companyId: id, status: "client", search: "", limit: 50).items.count == 2)
        #expect(try await client.wsOrganisationCounts(companyId: id, search: "")["all"] == 5)
        #expect(try await client.wsOrganisation(companyId: id, id: "lumen").contacts.count == 2)
        let pipeline = try #require(try await client.wsPipelines(companyId: id).first)
        #expect(try await client.wsDeals(pipelineId: pipeline.id).count == 4)
        #expect(try await client.wsDeliverables(companyId: id).deliverables.count == 3)
        #expect(try await client.blockedWork(companyId: id).rootCauses?.first?.owner.type == .user)
        #expect(try await client.morningSummary(companyId: id).dueToday.count > 0)
        #expect(try await client.agentRuns(companyId: id, agentId: "noah").contains { $0.status == "running" })
        #expect(try await client.agentInstructions(agentId: "ada", companyId: id).contains("Harbour Studio"))
        #expect(try await client.doneTasks(companyId: id, since: clock.now.addingTimeInterval(-7 * 86_400)).count == 15)
        #expect(try await client.approvals(companyId: id).count == 4)
        #expect(try await client.search(companyId: id, query: "lumen").results.count > 3)
        let day = clock.now.formatted(.iso8601.year().month().day())
        #expect(try await client.companyCalendar(companyId: id, from: day, to: day, scope: .all).items.count > 5)
        #expect(try await !client.intelTopics(companyId: id).topics.isEmpty)
        let summary = try #require(try await client.intelReports(companyId: id, limit: 6).first)
        #expect(try await client.intelReport(companyId: id, date: summary.reportDate, kind: "daily_pulse")?.sections.trends?.count == 2)
        let file = try #require(try await client.wsDeliverables(companyId: id).deliverables.first?.openPath)
        #expect(try await String(decoding: client.imageData(path: file), as: UTF8.self).hasPrefix("# Spring launch"))
        // Every task's own page, and every agent's, not only the first.
        for task in try await client.tasks(companyId: id, statuses: TaskItem.openStatuses) {
            #expect(try await client.taskDetails(id: task.id).title == task.title)
        }
    }

    @Test func approvingFinishesTheWorkAndTheAgentSaysSo() async throws {
        let card = try #require(try await client.decisionsFeed(companyId: id).cards.first)
        let approve = try #require(card.actions.first { $0.id == "approve" })
        for request in approve.requests { try await client.perform(request, body: request.body) }
        #expect(try await !client.decisionsFeed(companyId: id).cards.contains { $0.id == card.id })
        #expect(try await client.task(id: "t41").status == "done")
        #expect(try await client.typing(issueId: "t41").typing.map(\.name) == ["Noah"])
        clock.now += 5
        #expect(try await client.typing(issueId: "t41").typing.isEmpty)
        #expect(try await client.comments(issueId: "t41").first?.body.hasPrefix("Sent.") == true)
    }

    @Test func anAnsweredQuestionLeavesDecisions() async throws {
        let set = try #require(try await client.interactions(issueId: "t42").first)
        #expect(set.isAnswerableHere)
        try await client.answerQuestions(QuestionRef(issueId: "t42", interactionId: set.id), answers: [])
        #expect(try await client.decisionsFeed(companyId: id).cards.count == 2)
        #expect(try await client.interactions(issueId: "t42").isEmpty)
    }

    @Test func aMessageIsPostedOnceAndAnsweredTruthfully() async throws {
        let sent = try await client.postComment(issueId: "chat-ada", body: LookAround.questions[1].ask, clientRequestId: "one")
        _ = try await client.postComment(issueId: "chat-ada", body: LookAround.questions[1].ask, clientRequestId: "one")
        #expect(try await client.comments(issueId: "chat-ada", after: sent.id).isEmpty)
        clock.now += 5
        #expect(try await client.comments(issueId: "chat-ada", after: sent.id).map(\.body) == [LookAround.questions[1].answer])
        #expect(try await client.agentChats(companyId: id).first?.unreadCount == 1)
        // Anything it cannot know, it says is a sample.
        #expect(SampleServer.words(for: "Book me a flight", isTask: false).contains("sample company"))
    }

    @Test func aNewTaskAndAMovedDealStay() async throws {
        let made = try await client.createTask(companyId: id, title: "Order the flowers", description: nil, assigneeAgentId: "iris", projectId: "launch")
        #expect(try await client.tasks(companyId: id, statuses: ["todo"]).first?.id == made.id)
        try await client.updateTask(id: made.id, fields: ["status": .string("done"), "assigneeAgentId": .null])
        let task = try await client.task(id: made.id)
        #expect(task.status == "done" && task.assigneeAgentId == nil && task.completedAt != nil)
        #expect(client.webURL(for: "/HAR/issues/HAR-41") == nil)
        #expect(try await client.wsMoveDeal(id: "d4", toStageKey: "meeting", expectedVersion: 1)?.stageId == "meeting")
    }

    @Test func whatItDoesNotHaveIsSaidPlainly() async {
        await #expect(throws: GSAMError.server(status: 404, message: "This part is not in the sample company. It works in your own GSAM.")) {
            let _: JSONValue = try await client.send("GET", "/api/companies/harbour/secrets")
        }
    }

    @Test func leavingKeepsTheirEnquiryAndSavesNoSignIn() async throws {
        let defaults = UserDefaults.fresh, tokens = InMemoryTokenStore()
        defaults.set("asked", forKey: GSAMEnquiry.sentKey)
        // Its own switch: the app's is shared with every test running beside this one.
        var isOpen = false
        let store = SessionStore(tokenStore: tokens, transport: FakeTransport(), defaults: defaults, sleep: { _ in }, sampleOpened: { isOpen = $0 })
        await store.openSample()
        guard case let .signedIn(session) = store.state else { Issue.record("The sample did not open"); return }
        #expect(session.isSample && isOpen)
        #expect(try tokens.read() == nil)
        #expect(defaults.string(forKey: SessionStore.serverAddressKey) == nil && defaults.data(forKey: SessionStore.savedAccountKey) == nil)
        #expect(Set(SettingsCatalog.visible(access: SettingsAccess(), companyId: nil, sample: true).map(\.id)).isSubset(of: SampleCompany.settings))
        await store.signOut()
        #expect(store.state == .signedOut(message: nil) && !isOpen)
        #expect(defaults.string(forKey: GSAMEnquiry.sentKey) == "asked")
    }
}
