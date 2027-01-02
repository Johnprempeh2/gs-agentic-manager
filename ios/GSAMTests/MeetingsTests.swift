import Foundation
import Testing
import UIKit
import UserNotifications
@testable import GSAM

/// Today's "Next meetings": what shows, the Join link, and what Prep sends.
@Suite struct MeetingsTests {
    let now = Date(timeIntervalSince1970: 1_797_000_000)

    func meeting(_ id: String, in hours: Double, for minutes: Double = 30, allDay: Bool = false, declined: Bool = false) -> Meeting {
        let start = now.addingTimeInterval(hours * 3600)
        return Meeting(id: id, title: id, start: start, end: start.addingTimeInterval(minutes * 60), isAllDay: allDay, declined: declined)
    }

    struct FakeCalendar: CalendarSource {
        var access: CalendarAccess
        var grants = true
        var all: [Meeting]
        func requestAccess() async -> Bool { grants }
        func events(from: Date, to: Date) -> [Meeting] { all }
    }

    // MARK: Filtering

    @Test @MainActor func showsTheNextThreeInTwentyFourHoursWithoutAllDayOrDeclined() {
        let events = [
            meeting("later", in: 5),
            meeting("ended", in: -1),
            meeting("ongoing", in: -0.25),
            meeting("allDay", in: 1, for: 24 * 60, allDay: true),
            meeting("declined", in: 2, declined: true),
            meeting("soon", in: 1),
            meeting("tomorrowNight", in: 25),
            meeting("evening", in: 8),
        ]
        let model = MeetingsModel(source: FakeCalendar(access: .granted, all: events))
        model.refresh(now: now)
        #expect(model.state == .loaded(Meeting.upcoming(events, now: now)))
        #expect(Meeting.upcoming(events, now: now).map(\.id) == ["ongoing", "soon", "later"])
        #expect(Meeting.upcoming(Array(events.prefix(1)), now: now).map(\.id) == ["later"])
    }

    @Test @MainActor func accessIsAskedOnlyOnTapAndARefusalSaysSo() async {
        let model = MeetingsModel(source: FakeCalendar(access: .notAsked, grants: false, all: [meeting("soon", in: 1)]))
        model.refresh(now: now)
        #expect(model.state == .notAsked)
        await model.ask(now: now)
        #expect(model.state == .denied)

        let allowed = MeetingsModel(source: FakeCalendar(access: .notAsked, grants: true, all: [meeting("soon", in: 1)]))
        await allowed.ask(now: now)
        #expect(allowed.state == .loaded([meeting("soon", in: 1)]))
    }

    // MARK: The client

    func client(_ id: String, _ name: String, domain: String? = nil, website: String? = nil, people: [WSContact] = []) throws -> WSOrganisation {
        var json: [String: Any] = ["id": id, "name": name, "keyContacts": people.map { ["id": $0.id, "name": $0.name, "email": $0.email ?? NSNull() as Any] }]
        (json["domain"], json["website"]) = (domain, website)
        return try GSAMClient.decoder.decode(WSOrganisation.self, from: JSONSerialization.data(withJSONObject: json))
    }

    @Test func findsTheClientAMeetingWasWithOnlyWhenItIsCertain() throws {
        let dana = WSContact(id: "p1", name: "Dana Ellis", role: nil, email: "dana@lumen.example", phone: nil)
        let lumen = try client("lumen", "Lumen Events", domain: "lumen.example", people: [dana])
        let other = try client("brook", "Brook Dental", website: "https://www.brook.example/about")
        var met = meeting("m", in: -1)

        #expect(met.client(among: [lumen, other]) == nil)
        met.attendees = ["dana ellis "]
        #expect(met.client(among: [lumen, other])?.id == "lumen")
        (met.attendees, met.emails) = (["D. Ellis"], ["Dana@Lumen.example"])
        #expect(met.client(among: [lumen, other])?.id == "lumen")
        #expect(met.met([dana]).map(\.id) == ["p1"])
        // Somebody new, at the client's own address.
        met.emails = ["new@brook.example"]
        #expect(met.client(among: [lumen, other])?.id == "brook")
        // Two clients in one room: a person has to choose.
        met.emails = ["new@brook.example", "dana@lumen.example"]
        #expect(met.client(among: [lumen, other]) == nil)
    }

    @Test func aWriteUpGoesOnTheClientsPageAsTheMeeting() {
        let dana = WSContact(id: "p1", name: "Dana Ellis", role: nil, email: nil, phone: nil)
        var met = meeting("Launch plan", in: -1, for: 45)
        met.attendees = ["Dana Ellis"]
        #expect(met.agreed(in: met.writeUpMessage + "Send the price.") == "Send the price.")
        // The opening was rewritten: all of it is kept.
        #expect(met.agreed(in: " We said yes. ") == "We said yes.")

        let log = ContactLog(after: met, saying: met.agreed(in: met.writeUpMessage + "Send the price."), with: met.met([dana]))
        #expect(log.body(dealId: nil) == [
            "kind": .string("meeting"), "subject": .string("Launch plan"), "body": .string("Send the price."), "contactId": .string("p1"),
            "occurredAt": .string(met.start.formatted(.iso8601)), "durationMinutes": .number(45),
        ])
        // Two of them: no one person to name.
        #expect(ContactLog(after: met, saying: "", with: [dana, dana]).contactId == "")
    }

    // MARK: Writing up

    @Test @MainActor func offersToWriteUpTheLastMeetingWithPeople() {
        func met(_ id: String, in hours: Double, declined: Bool = false) -> Meeting {
            var one = meeting(id, in: hours, declined: declined)
            one.attendees = ["Ben Carter", "Priya Shah"]
            return one
        }
        let events = [met("old", in: -4), met("first", in: -2), met("last", in: -1), meeting("alone", in: -0.75), met("declined", in: -0.6, declined: true), met("ongoing", in: -0.25)]
        #expect(Meeting.justFinished(events, now: now)?.id == "last")
        #expect(Meeting.justFinished([met("old", in: -4)], now: now) == nil)

        UserDefaults.standard.removeObject(forKey: MeetingsModel.writtenUpKey)
        defer { UserDefaults.standard.removeObject(forKey: MeetingsModel.writtenUpKey) }
        let model = MeetingsModel(source: FakeCalendar(access: .granted, all: events))
        model.refresh(now: now)
        #expect(model.finished?.id == "last")
        model.putAway(met("last", in: -1))
        model.refresh(now: now)
        #expect(model.finished == nil)
        // Next week's date of the same repeating meeting is offered again.
        let nextWeek = MeetingsModel(source: FakeCalendar(access: .granted, all: [met("last", in: 7 * 24 - 1)]))
        nextWeek.refresh(now: now.addingTimeInterval(7 * 24 * 3600))
        #expect(nextWeek.finished?.id == "last")
    }

    @Test func theWriteUpNamesTheMeetingAndThePeople() {
        var one = meeting("Client review", in: -1)
        #expect(one.writeUpMessage.hasPrefix("My meeting \"Client review\" has finished. Please make a task for each follow-up"))
        one.attendees = ["Ben Carter"]
        #expect(one.writeUpMessage.hasPrefix("My meeting \"Client review\" with Ben Carter has finished."))
        #expect(one.writeUpMessage.hasSuffix("What we agreed: "))
    }

    @Test func remindsWhenAMeetingWithPeopleEnds() throws {
        func met(_ id: String, in hours: Double, declined: Bool = false) -> Meeting {
            var one = meeting(id, in: hours, declined: declined)
            one.attendees = ["Ben Carter"]
            return one
        }
        let requests = MeetingReminder.requests(
            [met("later", in: 5), met("soon", in: 1), met("ended", in: -1), meeting("alone", in: 2), met("declined", in: 3, declined: true), met("farOff", in: 8 * 24)], now: now)
        #expect(requests.map(\.content.title) == ["soon has finished", "later has finished"])
        let first = try #require(requests.first)
        #expect(first.content.categoryIdentifier == MeetingReminder.categoryId)
        #expect(first.content.userInfo["meeting"] as? String == met("soon", in: 1).occurrence)
        #expect(first.content.userInfo["opening"] as? String == met("soon", in: 1).writeUpMessage)
        let trigger = try #require(first.trigger as? UNCalendarNotificationTrigger)
        #expect(Calendar.current.date(from: trigger.dateComponents) == met("soon", in: 1).end)
        #expect(MeetingReminder.requests((1...60).map { met("m\($0)", in: Double($0)) }, now: now).count == MeetingReminder.most)
    }

    /// Words that did not send wait in that meeting's write-up, and no other's.
    @Test @MainActor func wordsThatDidNotSendAreKept() async {
        defer { for key in [MeetingsModel.unsentKey, MeetingsModel.writtenUpKey] { UserDefaults.standard.removeObject(forKey: key) } }
        #expect(await MeetingReminder.answer("  ", opening: "", occurrence: "m1", client: nil))
        #expect(MeetingsModel.unsent("m1") == "")
        #expect(await !MeetingReminder.answer("Send the prices", opening: "", occurrence: "m1", client: nil))
        #expect(MeetingsModel.unsent("m1") == "Send the prices")
        #expect(MeetingsModel.unsent("m2") == "")
        MeetingsModel.done("m1")
        #expect(MeetingsModel.unsent("m1") == "")
    }

    /// iOS ends the app when a tapped alert is answered from any other thread.
    @Test func tappedAlertsAreAnsweredOnTheMainThread() async {
        let onMain = await withCheckedContinuation { answer in
            NotificationRouter.run({ await Task.detached { try? await Task.sleep(for: .milliseconds(20)) }.value }, then: { answer.resume(returning: Thread.isMainThread) })
        }
        #expect(onMain)
    }

    /// A tapped alert closes an open sheet, but asks first about typed words.
    @Test @MainActor func sheetsWithTypedWordsAreAskedAbout() {
        let sheet = UIViewController(), field = UITextField(), notes = UITextView(), search = UISearchTextField()
        sheet.view.addSubview(UIView())
        sheet.view.subviews[0].addSubview(field)
        sheet.view.addSubview(notes)
        // A search is quick to type again.
        search.text = "Ama"
        sheet.view.addSubview(search)
        #expect(!OpenSheets.holdsWork(sheet))
        field.text = "Call Ama"
        #expect(OpenSheets.holdsWork(sheet))
        field.text = ""
        notes.text = "Agreed"
        #expect(OpenSheets.holdsWork(sheet))
        notes.isEditable = false
        #expect(!OpenSheets.holdsWork(sheet))
        sheet.isModalInPresentation = true
        #expect(OpenSheets.holdsWork(sheet))
        #expect(OpenSheets.question {}.actions.map(\.title) == ["Stay", "Leave"])
    }

    /// With nothing in the way, what an alert opens is there at once.
    @Test @MainActor func opensAtOnceWithNoSheet() {
        var opened = false
        OpenSheets.close { opened = true }
        #expect(opened)
    }

    /// A link opened while a page slides away waits for it; before, the link was lost and the old page came back.
    @Test @MainActor func waitsForAPageThatIsClosing() async {
        let sheet = ClosingSheet()
        Task {
            try? await Task.sleep(for: .milliseconds(80))
            sheet.closing = false
        }
        await OpenSheets.closed(sheet)
        #expect(!sheet.closing)
    }

    // MARK: Meeting links

    @Test func findsZoomTeamsAndMeetLinks() {
        var zoom = meeting("z", in: 1)
        zoom.location = "https://us02web.zoom.us/j/81234567890?pwd=abc"
        #expect(zoom.meetingLink?.service == .zoom)
        #expect(zoom.meetingLink?.url.absoluteString == "https://us02web.zoom.us/j/81234567890?pwd=abc")
        #expect(zoom.place == "Zoom")

        var teams = meeting("t", in: 1)
        teams.location = "Room 4"
        teams.notes = "Join on your computer:\nhttps://teams.microsoft.com/l/meetup-join/19%3ameeting_abc"
        #expect(teams.meetingLink?.service == .teams)
        #expect(teams.place == "Room 4")

        var meet = meeting("m", in: 1)
        meet.url = URL(string: "https://meet.google.com/abc-defg-hij")
        #expect(meet.meetingLink?.service == .meet)
        #expect(meet.meetingLink?.url.host() == "meet.google.com")

        var none = meeting("n", in: 1)
        none.location = "Dishoom, King's Cross"
        none.notes = "Agenda at https://docs.example.com/agenda and zoom.us is not a link here"
        #expect(none.meetingLink == nil)
        #expect(none.place == "Dishoom, King's Cross")
    }

    // MARK: Prep

    @Test func thePrepMessageListsWhoAndCutsTheNotes() {
        var m = meeting("Northwind pricing review", in: 1, for: 90)
        m.attendees = ["Ben Carter", "ana@northwind.example"]
        m.notes = "  " + String(repeating: "a", count: 600) + "  "
        let text = m.prepMessage(locale: Locale(identifier: "en_GB"), timeZone: TimeZone(identifier: "UTC")!)
        let time = m.start.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: Locale(identifier: "en_GB"), timeZone: TimeZone(identifier: "UTC")!))
        #expect(text == "Please prepare me for my meeting: Northwind pricing review at \(time), 1 hour 30 minutes. With: Ben Carter, ana@northwind.example. Notes: \(String(repeating: "a", count: 500)). Give me a short brief: who they are, what we last discussed, open items, and two questions to ask.")

        let bare = meeting("Standup", in: 1, for: 15).prepMessage()
        #expect(!bare.contains("With:") && !bare.contains("Notes:"))
        #expect(bare.contains(", 15 minutes."))
        #expect(Meeting.duration(3600) == "1 hour")
        var dotted = meeting("Lunch", in: 1)
        dotted.notes = "Bring the deck."
        #expect(dotted.prepMessage().contains("Notes: Bring the deck. Give me"))
    }

    @Test func theClientIsNamedWithTheirOpenDealAndInThePrep() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/organisations", json: """
        {"items":[{"id":"o1","name":"Lumen Events","status":"prospect","keyContacts":[{"id":"k1","name":"Dana Ellis"}],
          "pipelines":[{"stageName":"Won","terminalKind":"done"},{"stageName":"Proposal","terminalKind":null}]},
         {"id":"o2","name":"Brook & Co","status":"client","pipelines":[{"stageName":"Won","terminalKind":"done"}]}],"nextCursor":null}
        """)
        let company = Company(id: "c1", name: "Harbour Studio", issuePrefix: "HAR")
        let clients = try #require(await GSAMClient(baseURL: Fixtures.baseURL, token: "t", transport: transport).meetingClients(of: company))
        var m = meeting("Autumn launch", in: 1)
        m.attendees = ["Dana Ellis", "Marco Bell"]

        let client = try #require(m.client(among: clients))
        #expect(client.href(in: company) == "/HAR/clients/o1")
        #expect(MeetingClientCard.facts(client, last: nil) == "Prospect \u{00B7} Proposal")
        #expect(clients[1].openStage == nil)
        #expect(m.prepMessage(client: client).contains("With: Dana Ellis, Marco Bell. Client: Lumen Events. Give me"))
        // Who was invited stays on the device.
        #expect(transport.sent.count == 1)
        #expect(!transport.sent.contains { $0.url?.absoluteString.contains("Dana") == true })
    }

    @Test func prepGoesToTheLeadsChat() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/agents", json: """
        [{"id":"ag0","name":"Atlas","title":"CEO","role":"ceo","status":"idle","reportsTo":null},
         {"id":"ag1","name":"Everest","title":"Chief of Staff","role":"general","status":"idle","reportsTo":"ag0"}]
        """)
        transport.on("GET /api/companies/c2/agents", json: "[]")
        transport.on("POST /api/companies/c1/chats/", json: #"{"id":"chat1"}"#)
        transport.on("POST /api/issues/chat1/comments", json: SiriAskTests.comment(id: "q1", author: "user", body: "x", at: "2026-11-06T10:00:00Z"), status: 201)
        transport.on("GET /api/companies", json: """
        [{"id":"c1","name":"Greatstone International","issuePrefix":"GRE","defaultChatAgentId":"ag1"},{"id":"c2","name":"Second Co","issuePrefix":"SEC"}]
        """)
        let text = meeting("Northwind", in: 1).prepMessage()

        let said = try await MeetingsModel.sendPrep(text, client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport))

        #expect(said == "Sent to Everest.")
        #expect(transport.sent.contains { $0.httpMethod == "POST" && $0.url?.path() == "/api/companies/c1/chats/ag1" })
        let posted = try #require(transport.sent.first { $0.httpMethod == "POST" && $0.url?.path() == "/api/issues/chat1/comments" })
        let body = try JSONDecoder().decode([String: String].self, from: try #require(posted.httpBody))
        #expect(body["body"] == text)
    }

    /// Two companies: the other one's lead comes first by name, and must not get this meeting.
    @Test func aMeetingGoesToTheLeadTheSheetNamed() async throws {
        let transport = FakeTransport()
        transport.on("GET /api/companies/c1/agents", json: #"[{"id":"ag1","name":"Everest","role":"ceo","status":"idle","reportsTo":null}]"#)
        transport.on("GET /api/companies/c2/agents", json: #"[{"id":"b1","name":"Ada","role":"ceo","status":"idle","reportsTo":null}]"#)
        transport.on("POST /api/companies/c1/chats/", json: #"{"id":"chat1"}"#)
        transport.on("POST /api/issues/chat1/comments", json: SiriAskTests.comment(id: "q1", author: "user", body: "x", at: "2026-11-06T10:00:00Z"), status: 201)
        transport.on("GET /api/companies", json: #"[{"id":"c1","name":"One","issuePrefix":"ONE"},{"id":"c2","name":"Two","issuePrefix":"TWO"}]"#)

        let said = try await MeetingsModel.sendPrep("Hello", to: "ag1", client: GSAMClient(baseURL: Fixtures.baseURL, token: "board-token", transport: transport))

        #expect(said == "Sent to Everest.")
        #expect(!transport.sent.contains { $0.httpMethod == "POST" && $0.url?.path().contains("/c2/") == true })
    }
}

private final class ClosingSheet: UIViewController {
    var closing = true
    override var isBeingDismissed: Bool { closing }
    override var presentingViewController: UIViewController? { self }
}
