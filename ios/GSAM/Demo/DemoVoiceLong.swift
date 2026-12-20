#if DEBUG
import Foundation

/// `-GSAMDemo voicelong`: Everest's long morning summary with a voice note
/// whose recording will not load (GRE-9362). Play reads the words aloud from
/// the demo's speech (DemoExtra.speech, no network), in pieces.
/// `-GSAMVoiceFails YES` makes the read-aloud fail too, for "Couldn't play · Retry".
enum DemoVoiceLong {
    static func covers(_ screen: DemoMode.Screen) -> Bool { screen == .voicelong }

    /// The demo server's answers for this demo; nil means "not mine".
    static func response(screen: DemoMode.Screen, path: String, query: String, method: String) -> (Data, Int)? {
        guard covers(screen) else { return nil }
        switch (method, path) {
        case ("GET", "/api/issues/chat1/comments"):
            return (Data((query.contains("after=") ? "[]" : comments).utf8), 200)
        case ("GET", "/api/issues/chat1/attachments"):
            return (Data(#"[{"id":"vl-audio","issueCommentId":"vl2","contentType":"audio/x-caf","byteSize":212,"originalFilename":"voice-note.caf","contentPath":"/api/attachments/vl-audio/content"}]"#.utf8), 200)
        case ("GET", "/api/attachments/vl-audio/content"):
            // Not audio: what was saved as the recording was an error.
            return (Data(#"{"error":"A voice note can hold about 2000 characters; send the rest as text"}"#.utf8), 200)
        case ("POST", "/api/companies/c1/speech") where UserDefaults.standard.bool(forKey: "GSAMVoiceFails"):
            return (Data(#"{"error":"Speech is not available: the voice service is not running."}"#.utf8), 422)
        default:
            return nil
        }
    }

    static let summary = """
    Good morning John. Here is where things stand at **09:00**.

    ## Needs you today
    1. **Innovation Day venue**: the hold on room B ends at noon. [Confirm it here](https://gsam.example.ts.net:3100/GRE/issues/GRE-4222) or I will release it.
    2. **Northwind invoice**: the December invoice is drafted and checked against the contract. It needs your yes before it goes.
    3. **Meridian phase 2**: their COO asked for a call this week. I suggested Thursday at 2pm; reply here if another time suits.

    ## Finished overnight
    - The Innovation Day deck is drafted, six slides, in the new emerald palette.
    - November spend is reconciled. We came in four percent under budget, mostly on travel.
    - Mica tidied the client list and merged three duplicates.

    ## In progress
    - Atlas is writing the speaker notes and expects to finish by lunch.
    - The Northwind readiness review is booked for Friday; the agenda is at https://gsam.example.ts.net:3100/GRE/deliverables/d7.

    ## Worth knowing
    The projector in room B failed its check yesterday. Facilities have a spare, but it needs collecting before 10am on the day. I have added a task for it, `GRE-4231`, and assigned it to Atlas.

    That's everything for now. I will check in again at one o'clock, or sooner if anything moves.
    """

    private static var comments: String {
        let body = String(data: try! JSONSerialization.data(withJSONObject: summary, options: .fragmentsAllowed), encoding: .utf8)!
        return """
        [{"id":"vl2","issueId":"chat1","authorType":"agent","authorAgentId":"ag1","authorUserId":null,"createdAt":"\(DemoExtra.ago(900))","body":\(body)},
         {"id":"vl1","issueId":"chat1","authorType":"user","authorAgentId":null,"authorUserId":"u1","createdAt":"\(DemoExtra.ago(54_000))",
          "body":"Send me the morning summary as a voice note tomorrow."}]
        """
    }
}
#endif
