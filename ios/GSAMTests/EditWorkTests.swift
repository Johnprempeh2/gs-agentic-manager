import Foundation
import Testing
@testable import GSAM

/// Changing a project and a goal: only what changed is sent.
@MainActor
@Suite(.timeLimit(.minutes(5))) struct EditWorkTests {
    private let sample = GSAMClient(baseURL: SampleCompany.address, token: "sample", transport: SampleServer(now: { .now }))

    @Test func aProjectSendsOnlyItsChange() throws {
        let project = try GSAMClient.decoder.decode(WSProject.self, from: Data(#"{"id":"p1","name":"Launch","status":"planned","leadAgentId":"a1","targetDate":"2027-01-10T00:00:00.000Z"}"#.utf8))
        var draft = ProjectDraft(project)
        #expect(draft.due == "2027-01-10")
        #expect(draft.changes(from: project).isEmpty)
        draft.status = "in_progress"
        draft.lead = ""
        draft.due = "2027-02-01"
        draft.details = " "
        #expect(draft.changes(from: project) == ["status": .string("in_progress"), "leadAgentId": .null, "targetDate": .string("2027-02-01")])
    }

    @Test func aGoalSendsOnlyItsChange() throws {
        let goal = try GSAMClient.decoder.decode(WSGoal.self, from: Data(#"{"id":"g1","title":"Win ten clients","description":"Signed","status":"active","targetDate":"2027-03-31"}"#.utf8))
        var draft = GoalDraft(goal)
        #expect(draft.changes(from: goal).isEmpty)
        draft.status = "achieved"
        draft.due = ""
        #expect(draft.changes(from: goal) == ["status": .string("achieved"), "targetDate": .null])
    }

    /// "Achieved" and "At risk" cannot both be true.
    @Test func aFinishedGoalIsNotJudged() throws {
        func rag(_ status: String) throws -> String? {
            try GSAMClient.decoder.decode(WSGoal.self, from: Data(#"{"id":"g","title":"T","status":"\#(status)","ragRollup":{"status":"amber"}}"#.utf8)).rag?.label
        }
        #expect(try rag("active") == "At risk")
        #expect(try rag("achieved") == nil)
        #expect(try rag("cancelled") == nil)
    }

    /// Every status the server knows has its own words.
    @Test func everyStatusHasAName() {
        #expect(Set(WSProject.statuses.map { WSProject.parts(of: $0).label }).count == WSProject.statuses.count)
        #expect(WSGoal.parts(of: "achieved").label == "Achieved")
    }

    @Test func theSampleCompanyKeepsAnEdit() async throws {
        let company = try #require(try await sample.companies().first)
        let project = try #require(try await sample.wsProjects(companyId: company.id).first)
        let saved = try await sample.updateProject(project.id, ["name": .string("Spring launch"), "targetDate": .string("2027-02-01")])
        #expect(saved.name == "Spring launch" && saved.taskCount == project.taskCount)
        #expect(try await sample.wsProjects(companyId: company.id).first { $0.id == project.id }?.targetDate == "2027-02-01")

        let goal = try await sample.wsGoal(id: "g1")
        _ = try await sample.updateGoal("g1", ["status": .string("achieved")])
        let after = try await sample.wsGoal(id: "g1")
        #expect(after.status == "achieved" && after.title == goal.title)
    }
}
