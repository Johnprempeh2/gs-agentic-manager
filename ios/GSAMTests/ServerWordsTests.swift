import Foundation
import Testing
@testable import GSAM

/// What a person reads when the server says no.
struct ServerWordsTests {
    private static let gone = "It may have been deleted, or your login cannot see it."
    private static let changed = "This changed while you had it open. Open it again to see how it is now, then try again."

    @Test(arguments: [
        // Names of parts of the code become what the app calls them.
        ("Issue not found", 404, "This task was not found. \(gone)"),
        ("Pipeline case not found", 404, "This deal was not found. \(gone)"),
        ("Organisation not found", 404, "This client was not found. \(gone)"),
        ("Target agent not found.", 404, "This agent was not found. \(gone)"),
        ("Execution workspace not found", 404, "This was not found. \(gone)"),
        ("API route not found", 404, "Your GSAM does not have this yet. It needs an update first."),
        // Somebody else was first.
        ("Pipeline case version conflict", 409, changed),
        ("The queued message targets a stale run", 409, changed),
        ("decision_already_resolved", 409, changed),
        // What only a programmer can use.
        ("Validation error", 400, "GSAM did not accept this. If you typed something, check it, then try again. (Error 400)"),
        ("limit must be a positive integer", 400, "GSAM did not accept this. If you typed something, check it, then try again. (Error 400)"),
        ("assigneeAgentId must be a UUID or 'null'", 422, "GSAM did not accept this. If you typed something, check it, then try again. (Error 422)"),
        ("Internal server error", 500, "Something went wrong in GSAM. Try again in a minute. (Error 500)"),
        ("Search rate limit exceeded", 429, "That was too much at once. Wait a minute, then try again."),
        ("Issue is blocked by unresolved blockers", 409, "This task waits for other tasks that are not done yet."),
        ("in_progress issues require an assignee", 422, "A task in progress needs someone to do it. Choose who first."),
        // The rest of a good sentence stays.
        ("Issue can only have one assignee", 422, "GSAM said: Task can only have one assignee"),
        ("Only board users can change a client", 409, "GSAM said: Only people can change a client"),
    ] as [(String, Int, String)])
    func codeWordsBecomePlain(_ said: String, _ status: Int, _ expected: String) {
        #expect(GSAMError.server(status: status, message: said).localizedDescription == expected)
    }

    /// A sentence for people, a file's own name and a setting's name are kept.
    @Test(arguments: [
        "Task is paused. Resume it before sending a message.", "plan_final.pdf is larger than the 20 MB limit", "Secret already exists: STRIPE_KEY",
        "The page you linked was not found", "That file is not a PNG, JPEG or WebP image", "Your iPhone needs an update", "Reconnect GitHub, then try again",
        "There was an issue with the payment", "Sign in to your iCloud account again",
    ])
    func sentencesForPeopleStay(_ said: String) {
        #expect(GSAMError.server(status: 409, message: said).localizedDescription == "GSAM said: \(said)")
    }

    @Test func noWordsAtAllStillSaysWhatToDo() {
        for status in [400, 404, 409, 418, 422, 500, 502, 503, 504] {
            for message in [nil, "", "  "] {
                let said = GSAMError.server(status: status, message: message).localizedDescription
                #expect(said.contains("try again") || said.contains("Try again") || status == 404)
                #expect(!said.hasPrefix("GSAM said"))
            }
        }
        #expect(GSAMError.server(status: 503, message: nil).localizedDescription.contains("is not answering"))
    }

    /// A huge answer does not hold up the screen.
    @Test func aHugeMessageIsQuick() {
        let start = ContinuousClock.now
        for filler in ["a", "a_", " ", "aB"] { _ = ServerWords.say(String(repeating: filler, count: 50_000), status: 400) }
        #expect(ContinuousClock.now - start < .seconds(2))
    }
}
