#if DEBUG
import Foundation

/// `-GSAMDemo review`: Mica's Innovation Day brief (Markdown, version 2)
/// waiting on John's review, with its review card. Nil means "not mine".
enum DemoReview {
    static func response(path: String, method: String) -> Data? {
        switch (method, path) {
        case ("GET", "/api/companies/c1/deliverables/w8"): Data(deliverable.utf8)
        case ("GET", "/api/demo/files/w8.md"): Data(brief.utf8)
        case ("GET", "/api/companies/c1/decisions-feed"): Data(feed.utf8)
        case ("PATCH", "/api/issues/t8"): Data("{}".utf8)
        default: nil
        }
    }

    private static var deliverable: String {
        """
        {"id":"w8","title":"Innovation Day run of show","kind":"brief","stage":"in_review","version":2,"versionCount":2,
         "summary":"Version 2 moves the client panel before lunch and cuts the agenda to six sessions, as you asked. Timings are in the list.",
         "openPath":"/api/demo/files/w8.md","contentType":"text/markdown","originalFilename":"run-of-show.md",
         "issue":{"id":"t8","identifier":"GRE-4240","title":"Write the Innovation Day run of show"},
         "project":{"id":"pr1","name":"Innovation Day"},"createdByAgent":{"id":"ag2","name":"Mica"},"updatedAt":"\(DemoExtra.ago(1_200))"}
        """
    }

    private static let brief = """
    # Innovation Day run of show

    **Thursday 15 January**, Hult London campus. Doors at 08:30.

    ## Morning

    - **09:00** Welcome from John, ten minutes
    - **09:15** Keynote: *agents that run a company*
    - **10:30** Client panel with Hult and T&EM

    ## Afternoon

    - **13:30** Live build: a proposal deck in twenty minutes
    - **15:00** Workshops in three rooms
    - **16:30** Close and drinks

    Everything runs from the one deck; the panel questions go to the speakers on Monday.
    """

    private static var feed: String {
        """
        {"count":1,"assignableAgents":[{"id":"ag2","name":"Mica"}],"cards":[
          {"id":"task:t8","kind":"review","task":{"kind":"issue","id":"t8","title":"Write the Innovation Day run of show","identifier":"GRE-4240","status":"in_review","href":"/GRE/issues/GRE-4240"},
           "title":"Write the Innovation Day run of show","decision":"Approve the run of show, or send it back with changes.",
           "why":{"text":"The venue needs the timings by Friday.","waitingSince":"\(DemoExtra.ago(1_200))"},"recommendation":null,"questions":[],
           "reason":"Waiting for your review.","waiting":{"id":"ag2","name":"Mica"},"nextStep":"Mica sends it to the venue.","severity":"high","activityAt":"\(DemoExtra.ago(1_200))",
           "actions":[
             {"id":"approve","label":"Approve","description":"Approve the review. The task moves to its next stage or is done.","recommended":false,"disabledReason":null,"type":"request","requests":[{"method":"PATCH","path":"/api/issues/t8","body":{"status":"done","comment":"Approved from Decisions."}}],"href":null,"input":null},
             {"id":"request_changes","label":"Request changes","description":"Send the task back to its owner with what must change. The owner is woken.","recommended":false,"disabledReason":null,"type":"request","requests":[{"method":"PATCH","path":"/api/issues/t8","body":{"status":"in_progress"}}],"href":null,"input":{"field":"comment","type":"text","label":"What must change","required":true,"options":null}}
           ],"atDesk":null,
           "items":[{"sourceKind":"review","subject":{"id":"t8","metadata":null},"relatedIssue":null,"detail":{"kind":"generic","summaryExcerpt":null,"images":[]}}]}
        ]}
        """
    }
}
#endif
