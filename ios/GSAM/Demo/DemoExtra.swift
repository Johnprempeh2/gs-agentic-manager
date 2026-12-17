#if DEBUG
import Foundation

/// Sample answers for the newer screens, kept apart from DemoMode so each
/// feature owns its own sample data. Nil means "not mine".
enum DemoExtra {
    static func body(path: String, query: String, method: String, empty: Bool) -> String? {
        // The org chart: a bigger team, one agent whose manager was removed.
        if DemoMode.opensOrgChart, path.hasSuffix("/agents") {
            return #"""
            [{"id":"ag1","name":"Everest","title":"Lead agent","role":"ceo","status":"idle","reportsTo":null},
             {"id":"ag2","name":"Mica","title":"Designer","role":"designer","status":"running","reportsTo":"ag1"},
             {"id":"ag3","name":"Ridge","title":"Operations","role":"engineer","status":"idle","reportsTo":"ag1"},
             {"id":"ag4","name":"Summit","title":"Finance","role":"cfo","status":"running","reportsTo":"ag1"},
             {"id":"ag5","name":"Quill","title":"Writer","role":"general","status":"idle","reportsTo":"ag2"},
             {"id":"ag6","name":"Flint","title":"Engineer","role":"engineer","status":"running","reportsTo":"ag3"},
             {"id":"ag7","name":"Harbor","title":"Support","role":"general","status":"paused","reportsTo":"ag3"},
             {"id":"ag8","name":"Sable","title":"Researcher","role":"researcher","status":"idle","reportsTo":"ag9"},
             {"id":"ag9","name":"Atlas","title":"Old lead","role":"general","status":"terminated","reportsTo":null}]
            """#
        }
        // Chat presence (server PR 1522): Everest has read John's question and is writing.
        if path.hasSuffix("/typing") || path.hasSuffix("/read-receipts") {
            guard DemoMode.showsChatPresence, path.hasPrefix("/api/issues/chat1/") else {
                return path.hasSuffix("/typing") ? #"{"typing":[]}"# : #"{"receipts":[]}"#
            }
            return path.hasSuffix("/typing")
                ? #"{"typing":[{"actorType":"agent","userId":null,"agentId":"ag1","name":"Everest","expiresAt":null}]}"#
                : #"{"receipts":[{"actorType":"agent","userId":null,"agentId":"ag1","name":"Everest","lastReadAt":"\#(ago(60))","lastReadCommentId":"m5"}]}"#
        }
        if DemoMode.showsChatPresence, path == "/api/issues/chat1/comments", method == "GET" {
            guard !query.contains("after=") else { return "[]" }
            return #"""
            [{"id":"m5","issueId":"chat1","authorType":"user","authorAgentId":null,"authorUserId":"u1","createdAt":"\#(ago(120))","body":"Great. Can you add the Q4 numbers after the pricing slide?"},
             {"id":"m4","issueId":"chat1","authorType":"agent","authorAgentId":"ag1","authorUserId":null,"createdAt":"\#(ago(600))","body":"The deck is ready. I put the **pricing** slide second."},
             {"id":"m2","issueId":"chat1","authorType":"user","authorAgentId":null,"authorUserId":"u1","createdAt":"\#(ago(3_600))","body":"Can you make the Innovation Day deck shorter? Ten slides at most."},
             {"id":"m1","issueId":"chat1","authorType":"agent","authorAgentId":"ag1","authorUserId":null,"createdAt":"\#(ago(90_000))","body":"Good morning John. Three tasks finished overnight."}]
            """#
        }
        // Picking the lead (server PR 1524).
        if path.hasSuffix("/default-chat-agent") {
            return #"{"agent":{"id":"ag1","name":"Everest","urlKey":"everest"},"source":"lead","defaultChatAgentId":null}"#
        }
        if method == "PATCH", path.hasPrefix("/api/companies/") {
            return #"{"id":"c1","name":"Greatstone International","issuePrefix":"GRE"}"#
        }
        if path.hasSuffix("/notification-preferences") {
            return #"{"decisions":true,"assignedTasks":true,"teamChat":false,"finishedWork":true,"dealsClosed":true,"morningSummary":true,"morningSummaryHour":8,"eveningSummary":false,"eveningSummaryHour":18,"weeklyReport":true,"quietHoursStart":22,"quietHoursEnd":7,"quietWeekends":false,"pausedUntil":null}"#
        }
        if path.hasPrefix("/api/cases/"), path.hasSuffix("/events") {
            return #"[{"id":"e2","kind":"stage_changed","createdAt":"\#(ago(3 * 86_400))","actorAgentName":"Everest"},{"id":"e1","kind":"created","createdAt":"\#(ago(20 * 86_400))","actorAgentName":null}]"#
        }
        if path.hasSuffix("/morning-summary") {
            return #"""
            {"companyId":"c1","generatedAt":"\#(ago(0))","since":"\#(ago(86_400))",
             "needsYou":{"count":2,"items":[]},
             "dueToday":{"count":2,"items":[{"id":"i22","identifier":"GRE-4222","title":"Book the venue for Innovation Day","dueDate":"2000-01-01"},{"id":"i30","identifier":"GRE-4230","title":"Send the December invoice to Northwind","dueDate":null}]},
             "finished":{"count":5,"items":[{"id":"i09","identifier":"GRE-4209","title":"Draft the Innovation Day deck","dueDate":null},{"id":"i07","identifier":"GRE-4207","title":"Reconcile November spend","dueDate":null}]},
             "stuck":{"count":1,"items":[]},
             "deals":{"won":1,"lost":0,"items":[{"id":"c12","pipelineId":"p1","title":"Proviso agent rollout, phase 1","outcome":"won"}]},
             "dealNextSteps":{"count":1,"items":[{"id":"c14","identifier":null,"title":"Northwind AI readiness review: follow up with the COO","dueDate":null,"href":"/GRE/pipelines/p1/cases/c14"}]},
             "handoff":{"focus":{"text":"Finish the APNs release and test alerts on the phone","by":"Claude Code"},"threadCount":2,"threads":[],"waiting":null,"lastTool":null,"changesSince":1}}
            """#
        }
        if path.hasSuffix("/push/test") { return #"{"targets":1,"delivered":1}"# }
        // Voice: Everest's newest message is a voice note, and calls are on.
        if path.hasSuffix("/voice-calls/status") {
            return #"{"enabled":true,"detail":null,"speech":"local","model":"haiku","maxMinutes":30}"#
        }
        if path == "/api/issues/chat1/attachments" {
            return #"[{"id":"vn1","issueCommentId":"m4","contentType":"audio/wav","byteSize":160044,"originalFilename":"voice-note.caf","contentPath":"/api/attachments/vn1/content"}]"#
        }
        if path.hasSuffix("/attachments"), method == "POST" {
            return #"{"id":"vn-sent","issueCommentId":null,"contentType":"audio/mp4","byteSize":1,"originalFilename":"voice-note.m4a","contentPath":"/api/attachments/vn-sent/content"}"#
        }
        return DemoInbox.body(path: path, query: query, method: method, empty: empty)
            ?? DemoWorkspace.body(path: path, method: method, empty: empty)
    }

    /// Five seconds of a voice-like hum for the demo voice note.
    static let voiceNoteAudio: Data = {
        let rate = 16_000.0
        let samples = (0 ..< Int(rate * 5)).map { index -> Float in
            let time = Double(index) / rate
            let syllables = max(0, sin(time * .pi * 3.1)) * (0.6 + 0.4 * sin(time * 1.7))
            return Float(0.25 * syllables * sin(2 * .pi * 180 * time))
        }
        return WAV.encode(samples, inputRate: rate)
    }()

    static func ago(_ seconds: TimeInterval) -> String {
        Date().addingTimeInterval(-seconds).formatted(.iso8601)
    }
}

#endif
