import Foundation
import Testing
@testable import GSAM

/// Updates: what others did on my tasks, as cards that read like notifications.
@MainActor
@Suite struct UpdatesTests {
    let transport = FakeTransport()
    var session: Session { TaskThreadsTests.session(transport) }

    private static func update(_ id: String, _ task: String, _ action: String, at minute: Int, by actor: String = "ag1", _ extra: String = "") -> String {
        let time = TaskThreadsTests.date(minute: minute).formatted(.iso8601)
        return #"{"id":"\#(id)","issueId":"\#(task)","action":"issue.\#(action)","actorType":"agent","actorId":"\#(actor)","actorName":"Mica","createdAt":"\#(time)"\#(extra)}"#
    }

    private func loaded(updates: String?) async -> InboxModel {
        transport.on("/read", json: "{}")
        transport.on("/agents", json: "[]")
        transport.on("GET /api/companies/c1/issues", json: UpdateThreadsTests.tree)
        if let updates {
            transport.on("GET /api/companies/c1/activity/mine", json: updates)
        } else {
            transport.on("GET /api/companies/c1/activity/mine", json: #"{"error":"Not found"}"#, status: 404)
        }
        let model = InboxModel(session: session, defaults: .fresh)
        await model.load()
        await model.loadUpdates()
        return model
    }

    @Test func aCardTellsWhatHappenedOnTheTaskAndItsSubtasks() async throws {
        let model = await loaded(updates: "[" + [
            Self.update("a", "1", "updated", at: 9, #","status":"done","previousStatus":"in_progress""#),
            Self.update("b", "2", "comment_added", at: 30, #","words":"The **copy** is ready.""#),
        ].joined(separator: ",") + "]")

        // "Solo" and "Orphan" have no news and are read, so they are not updates.
        let stacks = model.stacks()
        #expect(stacks.map(\.row.task.title) == ["Launch"])
        let launch = try #require(stacks.first)
        #expect(launch.events.map(\.update.id) == ["b", "a"])
        // Each opens the task it happened on.
        #expect(launch.events.map(\.row.id) == ["2", "1"])
        #expect(launch.events.map { "\($0.update.who) \($0.update.did)" } == ["Mica wrote", "Mica finished this"])
        #expect(launch.events[0].update.said == "The copy is ready.")
        #expect(launch.date == TaskThreadsTests.date(minute: 30))
        // Catch me up reads the news, not what the task asks for, and names the task the card names.
        #expect(launch.subject.id == "2")
        #expect(InboxCatchUp.items(stacks).map(\.detail) == ["Mica wrote: The copy is ready. / Mica finished this"])

        #expect(model.stacks(.finished).first?.events.map(\.update.id) == ["a"])
        #expect(model.stacks(.files).isEmpty)
        #expect(UpdateStack.sections(stacks).map(\.title) == ["New"])

        await model.setRead(true, launch.row)
        #expect(UpdateStack.sections(model.stacks()).map(\.title) != ["New"])
    }

    @Test func anOlderServerStillShowsWhereEachTaskStands() async {
        let model = await loaded(updates: nil)

        #expect(model.updatesTried)
        #expect(model.updates == nil)
        #expect(model.stacks().map(\.row.task.title) == ["Launch", "Solo", "Orphan"])
        let events = model.stacks().flatMap(\.events)
        #expect(events.isEmpty)
    }

    @Test func aChangeAndItsCommentAreOnePieceOfNews() throws {
        func make(_ json: String) throws -> TaskUpdate { try GSAMClient.decoder.decode(TaskUpdate.self, from: Data(json.utf8)) }
        let done = try make(Self.update("done", "1", "updated", at: 10, #","status":"done","previousStatus":"todo""#))
        let said = try make(Self.update("said", "1", "comment_added", at: 9, #","words":"All good.""#))
        let after = try make(Self.update("after", "1", "comment_added", at: 11, #","words":"All good.""#))
        let earlier = try make(Self.update("earlier", "1", "comment_added", at: 2, #","words":"Starting.""#))
        let other = try make(Self.update("other", "1", "comment_added", at: 9, by: "ag2", #","words":"Nice.""#))

        for pair in [[said, done], [done, after]] {
            let merged = TaskUpdate.merged(pair)
            #expect(merged.map(\.id) == ["done"])
            #expect(merged.first?.said == "All good.")
        }
        // Too long before, or someone else: news of its own.
        #expect(TaskUpdate.merged([earlier, done]).map(\.id) == ["done", "earlier"])
        #expect(TaskUpdate.merged([other, done]).map(\.id) == ["done", "other"])
    }

    @Test func theSameNewsAgainIsOneLine() throws {
        func make(_ id: String, _ action: String, at hour: Int, by: String = "ag1", _ name: String) throws -> TaskUpdate {
            try GSAMClient.decoder.decode(TaskUpdate.self, from: Data(Self.update(id, "1", action, at: hour, by: by, #","name":"\#(name)""#).utf8))
        }
        let saves = try [make("a", "document_updated", at: 9, "Plan"), make("b", "document_updated", at: 10, "Plan"), make("c", "document_updated", at: 11, "Plan")]
        let once = TaskUpdate.merged(saves)
        #expect(once.map(\.id) == ["c"])
        #expect(once.first?.did == "changed Plan 3 times")
        // Written first and then changed, another document, or someone else: lines of their own.
        #expect(try TaskUpdate.merged([make("a", "document_created", at: 9, "Plan"), saves[1]]).map(\.did) == ["changed Plan", "wrote Plan"])
        #expect(try TaskUpdate.merged([make("a", "document_updated", at: 9, "Notes"), saves[1]]).count == 2)
        #expect(try TaskUpdate.merged([make("a", "document_updated", at: 9, by: "ag2", "Plan"), saves[1]]).count == 2)
    }

    @Test func wordsReadPlainlyAlsoWhenCutInsideALink() throws {
        let base = try GSAMClient.decoder.decode(TaskUpdate.self, from: Data(Self.update("a", "1", "comment_added", at: 1).utf8))
        func plain(_ words: String) -> String? { var copy = base; copy.words = words; return copy.readable.said }
        #expect(plain("See [the draft](https://example.com/dra") == "See the draft")
        #expect(plain("See [the dra") == "See the dra")
        #expect(plain("See [the draft](https://example.com) now") == "See the draft now")
        #expect(base.said == nil)
    }

    @Test func everyKindReadsAsASentence() throws {
        func did(_ action: String, _ extra: String = "") throws -> String {
            try GSAMClient.decoder.decode(TaskUpdate.self, from: Data(Self.update("a", "1", action, at: 1, extra).utf8)).did
        }
        #expect(try did("updated", #","status":"in_review","previousStatus":"in_progress""#) == "wants this checked")
        #expect(try did("updated", #","status":"blocked","previousStatus":"in_progress""#) == "is blocked")
        #expect(try did("updated", #","status":"in_progress","previousStatus":"todo""#) == "started this")
        #expect(try did("updated", #","status":"todo","previousStatus":"done""#) == "opened this again")
        #expect(try did("updated", #","status":"cancelled","previousStatus":"todo""#) == "cancelled this")
        #expect(try did("updated", #","givenToMe":true"#) == "gave you this")
        #expect(try did("thread_interaction_created", #","interactionKind":"ask_user_questions""#) == "asked a question")
        #expect(try did("work_product_created", #","name":"Header draft""#) == "delivered Header draft")
        #expect(try did("document_updated", #","name":"Plan""#) == "changed Plan")
        #expect(try did("attachment_added", #","name":"header.png""#) == "added header.png")
        #expect(try did("created") == "made this task")
    }
}
