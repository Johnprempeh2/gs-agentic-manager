import Foundation

/// The complete history of the iPhone app, one entry per TestFlight build,
/// newest first. "What's new" shows the highlights after an update; this is
/// everything. Written from the "iOS: build N" commits and PR 1515's changelog.
enum UpdateLog {
    enum Tag: String, CaseIterable, Identifiable, Sendable {
        case today = "Today"
        case chat = "Chat"
        case decisions = "Decisions"
        case tasks = "Tasks"
        case team = "Team"
        case voice = "Voice"
        case alerts = "Alerts"
        case widgets = "Widgets"
        case siri = "Siri"
        case workspace = "Workspace"
        case settings = "Settings"
        case security = "Security"
        case accessibility = "Accessibility"
        case speed = "Speed"
        case fixes = "Fixes"

        var id: String { rawValue }
    }

    struct Build: Identifiable, Equatable, Sendable {
        /// One build, or a run of early ones told together.
        let builds: ClosedRange<Int>
        /// The day it went to TestFlight (yyyy-MM-dd).
        let date: String
        let headline: String
        let changes: [String]
        let tags: [Tag]
        var tryIt: DeepLink? = nil

        var id: Int { builds.upperBound }

        var label: String {
            builds.count == 1 ? "Build \(builds.lowerBound)" : "Builds \(builds.lowerBound)–\(builds.upperBound)"
        }

        var day: Date? {
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.dateFormat = "yyyy-MM-dd"
            return formatter.date(from: date)
        }

        func contains(_ build: Int) -> Bool { builds.contains(build) }

        func matches(_ query: String) -> Bool {
            let text = ([label, headline] + changes + tags.map(\.rawValue)).joined(separator: " ").lowercased()
            return query.lowercased().split(separator: " ").allSatisfy { text.contains($0) }
        }
    }

    /// Newest first, filtered by every word of `query` and by `tag`.
    static func filtered(_ query: String, tag: Tag?, in builds: [Build] = all) -> [Build] {
        builds.filter { (tag == nil || $0.tags.contains(tag!)) && $0.matches(query.trimmingCharacters(in: .whitespaces)) }
    }

    static let all: [Build] = [
        Build(builds: 190...190, date: "2026-12-30", headline: "Blocked shows what to move first",
              changes: [
                  "The Blocked page starts with the task that holds up the most others, its next step, and the tasks waiting behind it.",
                  "The rest are sorted by who can move them: you, a person, an agent by name, or nobody yet.",
                  "Tasks that can move again, because what they waited for is done, have a place of their own.",
                  "When blocked tasks cannot load, the page says so and offers to try again. Before, it said that nothing was blocked.",
                  "Task and deal numbers are in the same lettering as the words beside them.",
                  "On an agent's page, its instructions read as text instead of code, and its budget has room at the largest text sizes.",
                  "At the largest text sizes, the rows on Today show all their words.",
              ],
              tags: [.today, .tasks, .team, .accessibility, .fixes]),
        Build(builds: 189...189, date: "2026-12-30", headline: "Clearer first steps, and choices that match",
              changes: [
                  "Every choice in Settings and in the task forms is in GSAM's own lettering, lines up with the edge of its card and is easier to tap.",
                  "A grey button now says what it is waiting for: your name and company when you ask for your own GSAM, or a part to add when you change your plan.",
                  "The page for asking for your own GSAM has lost the hard line across its top, and shows its name there as you scroll.",
                  "In Look around first, every step opens at its very top.",
                  "After you archive an update, the bar names the task instead of giving its number.",
                  "Report a problem no longer cuts words in half at the largest text sizes, and wide pictures stay inside their tiles in Settings.",
              ],
              tags: [.settings, .tasks, .accessibility, .fixes]),
        Build(builds: 188...188, date: "2026-12-30", headline: "Catch me up finishes in Updates",
              changes: [
                  "In Updates, Catch me up now finishes. It could stay on \"Reading\" for ever. It has a card of its own, and its links keep opening the right tasks after you read or archive one.",
                  "A summary you close while it is being written stays closed.",
                  "Catch me up and Explain fill in line by line. The finished summary used to slide down over the one being written.",
                  "A task's status, deliverables and owner sit closer together, so more of the task shows. They are as easy to tap as before.",
                  "At the largest text sizes, What's new gives its words the full width.",
              ],
              tags: [.chat, .tasks, .accessibility, .fixes]),
        Build(builds: 187...187, date: "2026-12-30", headline: "What's new is up to date again",
              changes: [
                  "What's new had stopped at build 96, so nobody was told about anything after it. It now has the best of every build since, and shows you what you missed, once.",
                  "Try it opens the right page, down to the one in Settings.",
              ],
              tags: [.today, .settings, .fixes]),
        Build(builds: 186...186, date: "2026-12-30", headline: "Choose which alerts reach you in a Focus",
              changes: [
                  "Messages, decisions, or finished work and summaries: pick which GSAM alerts come through while Work, Sleep or any other Focus is on.",
                  "Set it up in your device's own Settings: Focus, your Focus, Add Filter, GSAM. It needs the latest GSAM server.",
              ],
              tags: [.alerts, .settings]),
        Build(builds: 185...185, date: "2026-12-30", headline: "Tips for the things you can't see",
              changes: [
                  "The app now tells you about its hidden gestures: hold the Ask bar to talk, hold a message to react, pin, copy or share, and swipe a decision to answer it (iOS 27).",
                  "Each tip waits until your third visit and shows where it works, with at most one new tip a day.",
                  "Close a tip and it stays closed. Hold the bar or swipe a decision, and that tip goes by itself.",
              ],
              tags: [.today, .chat, .decisions]),
        Build(builds: 184...184, date: "2026-12-30", headline: "The largest text sizes read better",
              changes: [
                  "With very large text, a project's name is no longer cut short, and a focus session's title no longer breaks inside a word.",
                  "Buttons keep some room around their words at those sizes, and \"2 hrs\" stays on one line.",
                  "Team view shows every agent's initials with very large text, and its top crew name is no longer faded.",
                  "A tool in Intelligence says \"Visit its website\" instead of \"Read the source\".",
              ],
              tags: [.accessibility, .fixes]),
        Build(builds: 183...183, date: "2026-12-30", headline: "Buttons are easier to hit",
              changes: [
                  "About thirty small buttons across the app answer anywhere in the space around them, not only on their words or icon: Not now on Today, Undo, Skip, Desk, Explain, Open the task and the small crosses.",
              ],
              tags: [.today, .fixes]),
        Build(builds: 182...182, date: "2026-12-30", headline: "Share your look with your team",
              changes: [
                  "Settings, Theme and background, Share your look: a code and a link that put your theme, colour and background on a colleague's GSAM. They see it at once, and keep it or go back with one tap. Your own photo is never sent. It works from a GSAM chat too.",
                  "In Settings, a button that has a row to itself answers a tap anywhere in the row, not only on its words.",
                  "Tools in Intelligence can be saved for later, like stories, and have an Ask button: your lead says what the tool would do for you and what it would cost.",
                  "At large text sizes, a decision's details never start a line with a stray dot.",
              ],
              tags: [.settings, .workspace, .fixes]),
        Build(builds: 181...181, date: "2026-12-30", headline: "Your colours, straight from your logo",
              changes: [
                  "Choose a picture of your company's logo, and GSAM finds the colours in it and puts the main one on. The others are one tap away, and a black and white logo gets Mono. It is in Settings, Theme and background, under \u{201C}Your colour\u{201D}. The picture stays on your device and is not kept.",
                  "New to GSAM? \u{201C}Look around first\u{201D} now ends with the app in your own logo's colour.",
                  "The colour picker opens on the first tap, even just after a restart.",
              ],
              tags: [.settings, .fixes]),
        Build(builds: 180 ... 180, date: "2026-12-29", headline: "Your colour, all through GSAM",
              changes: [
                  "A new theme, Your colour: pick your company's colour, or any other, in Settings, Theme and background. The whole app wears it at once, in light and dark, and so do your widgets.",
                  "GSAM makes the colour darker or lighter where words need it, so everything stays easy to read.",
              ],
              tags: [.settings, .today]),
        Build(builds: 179 ... 179, date: "2026-12-29", headline: "Your own photo behind GSAM",
              changes: [
                  "Choose one of your photos as the background in Settings, Theme and background. It stays on this device, and GSAM fades it just enough to keep every word readable.",
                  "A new theme, Mono: off-white by day and black at night, with your device.",
                  "Your background now shows behind your chats too, held still while you read.",
                  "Calendar's title is no longer cut short in the week of New Year.",
              ],
              tags: [.settings, .chat, .today]),
        Build(builds: 178 ... 178, date: "2026-12-29", headline: "Pick your colours on day one",
              changes: [
                  "The welcome tour has a new card: tap a theme and the app wears it at once. Play the tour again from Settings.",
              ],
              tags: [.settings]),
        Build(builds: 177 ... 177, date: "2026-12-29", headline: "Your theme, outside the app too",
              changes: [
                  "Home Screen widgets, the Lock Screen's agents at work and the share sheet now wear the theme you choose in Settings.",
                  "The small words on widgets are easier to read.",
              ],
              tags: [.widgets, .settings]),
        Build(builds: 176 ... 176, date: "2026-12-29", headline: "Updates that tell you what happened",
              changes: [
                  "Projects, Updates now reads like notifications: who wrote, finished, asked or delivered something, with their words. What is new comes first.",
                  "When more has happened on a task, its card says so. Tap \"2 more\" to read the rest without leaving the page.",
                  "Show only messages, finished work or files with the buttons at the top.",
              ],
              tags: [.tasks]),
        Build(builds: 175 ... 175, date: "2026-12-29", headline: "Make GSAM yours: themes, backgrounds and app icons",
              changes: [
                  "Choose from seven themes in Settings, Theme and background: Greatstone, Black, Off-white, Charcoal, Emerald, Teal and Violet. The Greatstone mark stays, in the colours of your theme.",
                  "The new background is the sea of lines from the Greatstone website. There are eight more, from slow orbits to a plain page, and a switch to keep yours still.",
                  "Your background now runs behind every main page, not only Today.",
                  "Six app icons for your Home Screen, including a black one and an off-white one.",
                  "Chats are tidier: a task opens from its name in the message, without a second card under it.",
              ],
              tags: [.settings, .today, .chat]),
        Build(builds: 174...174, date: "2026-12-25", headline: "Every tab has the green light",
              changes: ["Messages, Desk, Calendar and Projects now have the green light at the top that Today has.",
                        "So do Agents, Blocked and a project's deliverables."],
              tags: [.today, .chat, .decisions, .tasks]),
        Build(builds: 173...173, date: "2026-12-25", headline: "Keyboard shortcuts",
              changes: ["With a keyboard: Command 1 to 5 change tab, Command N starts a task, Shift Command N a message, and Command K searches from any page.",
                        "In a chat, Command Return sends and Command F finds. In a form, Escape cancels and Command Return creates.",
                        "On iPad they are listed in the menu bar at the top, and when you hold Command. Settings there opens GSAM's own.",
                        "On iPad, the window's buttons no longer cover Close in Team view and in One at a time, the start of the search bar, or the top of Your week."],
              tags: [.accessibility, .speed, .fixes]),
        Build(builds: 172...172, date: "2026-12-25", headline: "Today's green light, on more pages",
              changes: ["Clients, goals, deliverables, pipelines, deals and projects now have the green light Today has.",
                        "A project, a goal, a client or an agent no longer shows its name twice. The bar shows it once you scroll past it.",
                        "The bar on a task shows its number, not the start of a title that is already below it.",
                        "In task lists, the line with the status and who has it now uses the full width, so names are not cut short.",
                        "Rows under Clients no longer all say Client. A deal says when it moved to its stage in plain English."],
              tags: [.workspace, .tasks, .team, .fixes]),
        Build(builds: 171...171, date: "2026-12-25", headline: "Nothing you type is lost by accident",
              changes: ["Cancel now asks before it throws away what you typed, and a swipe down no longer closes the sheet once you have started. This covers new tasks, projects, goals, clients, contacts, deals, focus sessions, groups and polls.",
                        "The same goes for a problem report, a meeting write-up, asking for changes, a reason for a decision, editing a task, your Intelligence topics and a plan request.",
                        "VoiceOver no longer reads out the name of an arrow before a task's sub-tasks."],
              tags: [.tasks, .workspace, .accessibility, .fixes]),
        Build(builds: 170...170, date: "2026-12-25", headline: "Keep listening on every tab",
              changes: ["While your briefing or the news plays, a small player sits above the tab bar on every tab: pause, stop, or tap it to go back to it. It needs iOS 26.1 or later.",
                        "Choose how fast it reads: 1\u{00D7}, 1.25\u{00D7}, 1.5\u{00D7} or 2\u{00D7}. It remembers.",
                        "It pauses when your headphones come out, so your day is not read to the room.",
                        "It no longer talks over a call to an agent, a voice note or dictation, and it carries on after a phone call."],
              tags: [.today, .voice, .fixes]),
        Build(builds: 169...169, date: "2026-12-25", headline: "Tap an agent's name in its chat",
              changes: ["In a chat with an agent, its face and name open its page: what it is on, its budget, Give work and Pause.",
                        "On an agent's page opened from a chat, its manager and its team now open.",
                        "A goal opened from Today now opens its sub-goals."],
              tags: [.chat, .team, .fixes]),
        Build(builds: 168...168, date: "2026-12-25", headline: "Give an agent work from its own page",
              changes: ["An agent's page has a Give work button. It opens a new task with that agent already chosen, then opens the task.",
                        "If the agent is paused, the new task says it starts once you resume it.",
                        "Some buttons seemed to do nothing, because the page they opened went behind the one you were on. Examples are Message on Watch it work, and a task in a project you opened from the widget. They now open in front.",
                        "On a deliverable, the icons sit right beside the words again, and VoiceOver reads its stage.",
                        "The light at the top of an agent's page and Watch it work now starts at the top of the screen, with no line across it."],
              tags: [.tasks, .team, .fixes]),
        Build(builds: 167...167, date: "2026-12-25", headline: "Read the news from start to finish",
              changes: ["At the foot of each story in Intelligence, tap the next one to read on without going back to the list.",
                        "Once a new company is set up, Today offers to invite a colleague.",
                        "An invite link now says which company it is for when you send it.",
                        "Cards no longer show through the tab bar on Intelligence, Clients, Goals, Pipelines and Deliverables."],
              tags: [.today, .settings, .fixes]),
        Build(builds: 166...166, date: "2026-12-25", headline: "Cards open into their pages",
              changes: ["Tap a story in Intelligence and its card grows into the page. Pull the page down to put it back.",
                        "Your week opens from its card on Today and closes back into it. Pulling it down no longer shows a white strip above.",
                        "What's new says your lead, whatever yours is called."],
              tags: [.today, .fixes]),
        Build(builds: 165...165, date: "2026-12-25", headline: "Find your widgets, and read them on any Home Screen",
              changes: ["Settings has a Widgets page: every widget, how to add one, and which are already on your screens.",
                        "When you pick a widget, Needs you now shows a sample decision with its Approve button. It used to show an empty card.",
                        "On a tinted or clear Home Screen, the buttons on a widget stay readable.",
                        "There, a project's dot has its own shape for on track, at risk, late or done, as colour can't tell them apart."],
              tags: [.widgets, .settings, .accessibility, .fixes]),
        Build(builds: 164...164, date: "2026-12-25", headline: "Your first agent knows what you asked for",
              changes: ["If you asked for GSAM from this phone, your first agent can start from your enquiry. One tap fills in what you asked for, to check before you send it.",
                        "While you wait for your GSAM, see what you asked for and three things to get ready.",
                        "Ask about a plan and GSAM now tells you what happens to your plan. It used to tell you to sign in, which you already had."],
              tags: [.today, .decisions, .settings, .fixes]),
        Build(builds: 163...163, date: "2026-12-25", headline: "Easier to read at large text sizes",
              changes: ["With large text, your week no longer splits words across two lines, and its numbers stack so they fit.",
                        "Buttons grow with your text size until they fill their circle, then stop.",
                        "With large text, the bar above a session slides sideways, so the project's name and every button can be read.",
                        "The call button in a chat is grey while GSAM checks if calls are on. It used to be an empty circle."],
              tags: [.accessibility, .chat, .fixes]),
        Build(builds: 162...162, date: "2026-12-25", headline: "Chats open at once too",
              changes: [
                  "A chat you have opened before shows its messages straight away, even with no signal, then adds the new ones.",
                  "Projects, clients, deals, goals, deliverables, Intelligence and the calendar open the same way.",
              ], tags: [.speed, .chat, .workspace]),
        Build(builds: 161...161, date: "2026-12-25", headline: "Opens at once",
              changes: [
                  "GSAM opens straight away with what you saw last time, then updates it. Today says Updating until it is done.",
                  "Today no longer says all is quiet before it knows.",
              ], tags: [.speed, .today, .chat, .decisions]),
        Build(builds: 160...160, date: "2026-12-25", headline: "An alert never costs you your words",
              changes: [
                  "If you tap an alert while a page holds words you have not sent, GSAM asks before it leaves that page. If you stay, nothing opens behind it.",
                  "In the sample company, pick the agents you would want. They are filled in when you ask for your own GSAM.",
              ], tags: [.alerts, .fixes]),
        Build(builds: 159...159, date: "2026-12-25", headline: "Your plan on the Lock Screen",
              changes: [
                  "The Lock Screen and Dynamic Island show how far your plan is, beside who is working.",
                  "Suggested replies stay away while an agent's card waits for you, and after you answer it.",
                  "Finished set-up steps take less room, so the work under them shows.",
              ], tags: [.widgets, .chat, .today]),
        Build(builds: 158...158, date: "2026-12-25", headline: "See how far your work has got",
              changes: [
                  "Today and each project show how many of a session's tasks are done, without opening it.",
                  "Today says which agent is on a session's work, not only the lead.",
                  "When every task is done, the session offers what they made and closes in one tap.",
              ], tags: [.today, .tasks, .chat]),
        Build(builds: 157...157, date: "2026-12-25", headline: "Watch a plan become work",
              changes: [
                  "A focus session shows the tasks it set off: how many are done, who is on what, and one tap to open them.",
                  "Tasks, files and questions that arrive while a session is open show up by themselves.",
                  "The first conversation with a new company's lead shows on Today, so you can pick it up again.",
              ], tags: [.tasks, .chat, .team]),
        Build(builds: 156...156, date: "2026-12-25", headline: "Read the plan before you approve it",
              changes: [
                  "When an agent asks you to approve a plan or a document, one tap opens it from the same page.",
                  "Answer an agent in a chat and GSAM offers to tell you when it needs you again. It asks only until you choose.",
              ], tags: [.decisions, .alerts, .chat]),
        Build(builds: 155...155, date: "2026-12-25", headline: "Your first agent starts the conversation",
              changes: [
                  "Hire your first agent and it asks what you need, then suggests a plan and a team for you to approve. Nothing runs until you answer.",
                  "Hired it already? Start a project on Today opens the same conversation.",
                  "Get started stays on Today while an agent has a question for you.",
              ], tags: [.team, .today, .tasks]),
        Build(builds: 154...154, date: "2026-12-25", headline: "Today makes sense from the first minute",
              changes: [
                  "Before a company has an agent, Today and the bar at the bottom lead to hiring one. The briefing appears once there is somebody to write it.",
                  "Today and Messages show a new agent as soon as you hire it.",
                  "An empty Messages has one clear button, and a second one when there are people to write to.",
              ], tags: [.today, .chat, .team, .fixes]),
        Build(builds: 153...153, date: "2026-12-25", headline: "No dead ends in a new company",
              changes: [
                  "Clients, goals, projects, pipelines, deliverables and the team view each have a button for the next step while they are empty.",
                  "Hiring says that your first agent leads the team, and ends with a button to say hello.",
                  "A link or an alert opens a chat that began a moment ago. It stopped at the list before.",
              ], tags: [.workspace, .team, .chat, .fixes]),
        Build(builds: 152...152, date: "2026-12-25", headline: "Every link goes to its own screen",
              changes: [
                  "The weekly report alert opens Your week. Alerts about your plan, a budget, a join request, an approval or a connector open that page. They all opened Today before.",
                  "Links in messages to connectors, mailboxes, routines, invites, your calendar or a chat open in the app, not the website.",
                  "Your week names your own companies when you have more than one, and a quiet week shows only the cards with something on them.",
              ], tags: [.alerts, .chat, .fixes]),
        Build(builds: 151...151, date: "2026-12-25", headline: "Alerts that open the right place",
              changes: [
                  "Turn on \u{201C}Remind me when a meeting ends\u{201D} in Settings, Appearance, or on a write-up. The alert asks what was agreed, and you can answer in the alert itself.",
                  "If an answer does not send, your words wait in that meeting\u{2019}s write-up.",
                  "Fixed: tapping an alert, or answering one, could close GSAM.",
                  "Fixed: an alert or a widget tapped while something else was open hid its screen behind it. Anything you were typing stays.",
                  "An alert about a message opens that chat, not the list of chats.",
              ], tags: [.alerts, .fixes]),
        Build(builds: 150...150, date: "2026-12-25", headline: "Meetings that turn into tasks",
              changes: [
                  "For three hours after a meeting with other people, Today offers to write it up. Type or dictate what was agreed, and ask your lead agent to make the follow-up tasks.",
                  "Open a finished meeting in Calendar to write it up later.",
              ], tags: [.today], tryIt: .today),
        Build(builds: 149...149, date: "2026-12-25", headline: "Know who is calling",
              changes: [
                  "On a client\u{2019}s page, tap a person\u{2019}s name to save them to your own contacts, so their name shows when they ring.",
                  "The same menu sends them a text.",
              ], tags: [.workspace]),
        Build(builds: 148...148, date: "2026-12-25", headline: "See the work behind your plan",
              changes: [
                  "On Plan and billing, tap Tasks finished to see what each agent finished in the last 30 days.",
                  "Share a short summary with whoever approves the bill. It has the counts and leaves out the task names.",
              ], tags: [.settings]),
        Build(builds: 147...147, date: "2026-12-25", headline: "Ready for your next client call",
              changes: [
                  "A client\u{2019}s page can ask your lead agent to catch you up before you speak to them: open deals, what was last agreed and a good next step. You check the message before it goes.",
                  "A client\u{2019}s page has \u{201C}Add a contact\u{201D}: scan a business card or type the details.",
              ], tags: [.workspace]),
        Build(builds: 146...146, date: "2026-12-25", headline: "Scan a business card",
              changes: [
                  "Clients, then +, can read a business card: take a photo and GSAM fills in the company, the person, their job title, email and phone for you to check.",
                  "The card is read on your device. The photo is not sent or kept.",
                  "You can add a contact while you add a client.",
              ], tags: [.workspace]),
        Build(builds: 145...145, date: "2026-12-25", headline: "A better start for someone new",
              changes: [
                  "On a phone that has never signed in, \u{201C}New to GSAM?\u{201D} and \u{201C}Look around first\u{201D} now come before the address box.",
                  "Someone new who starts asking for their own GSAM can close the form and come back to it: their answers stay on the phone until they send or delete them.",
                  "Asking about a plan no longer checks before closing when nothing was typed.",
              ], tags: [.settings, .fixes]),
        Build(builds: 144...144, date: "2026-12-25", headline: "See what your plan gets you",
              changes: [
                  "Plan and billing now shows what your agents did in the last 30 days: the tasks they finished, how many agents did the work, and the busiest one.",
              ], tags: [.settings]),
        Build(builds: 143...143, date: "2026-12-25", headline: "Meet the team you could have",
              changes: [
                  "New to GSAM? Pick the work you want off your hands, and see the agents that would do it: what each one does in its first week, and when it stops to ask you.",
                  "Fixed: on a slow day, opening the app could ask your server for the same list of agents twice.",
              ], tags: [.workspace, .speed]),
        Build(builds: 142...142, date: "2026-12-25", headline: "Search finds the news",
              changes: [
                  "Search now looks in Intelligence too: names on the rankings, today's stories, the ones you saved and past headlines.",
                  "Tap one to open it without leaving Search, and ask your lead about it from there.",
              ], tags: [.workspace], tryIt: .intelligence),
        Build(builds: 141...141, date: "2026-12-25", headline: "Follow a name on the rankings",
              changes: [
                  "Intelligence, Rankings: tap a name to see its score over time and what your agents say about it. Touch the line to read a day.",
                  "Follow a name and it shows on For you, with its place today and how far it moved.",
                  "Ask your lead about it from the same page.",
              ], tags: [.workspace], tryIt: .intelligence),
        Build(builds: 140...140, date: "2026-12-25", headline: "Catch up on the news",
              changes: [
                  "Been away? Intelligence lists the days you missed by headline. Tap one to read it, then go back to the latest.",
                  "The calendar menu shows each day's headline too.",
                  "With more than one company, choose whose Intelligence you see.",
                  "Fixed: coming back from a story on an earlier day no longer jumps to today.",
              ], tags: [.today, .workspace], tryIt: .intelligence),
        Build(builds: 139...139, date: "2026-12-25", headline: "Your plan speaks up",
              changes: [
                  "Today tells owners and admins when an invoice is overdue, or when the plan is about to end. Tap it to open your plan, or hide it.",
                  "On your Desk, the cards about your plan, a budget or someone asking to join now open the right page in the app, not the website.",
              ], tags: [.today, .settings], tryIt: nil),
        Build(builds: 138...138, date: "2026-12-25", headline: "Not sure what to ask for?",
              changes: [
                  "New Quick starts, in Workspace on Today: twelve jobs to hand your agents, such as following up quiet quotes or a plan each Monday.",
                  "Pick one and your lead's chat opens with the message written. Change it if you like, then send it.",
                  "New companies are offered them once set-up is done.",
              ], tags: [.workspace, .chat], tryIt: nil),
        Build(builds: 137...137, date: "2026-12-25", headline: "Choose what Intelligence follows",
              changes: [
                  "Intelligence, Topics: pick from ready-made topics or add your own. Put the ones that matter most first.",
                  "Say what to look for, where to look and which words to search for.",
                  "No reports yet? Choose your topics, then ask your lead to write one every morning. The message is written for you.",
              ], tags: [.workspace], tryIt: .intelligence),
        Build(builds: 136...136, date: "2026-12-25", headline: "Change your plan by picking parts",
              changes: [
                  "Plan and billing, Change my plan: pick the parts to add or take away, and read what Greatstone will get before you send it.",
                  "A request that is still with Greatstone shows on the plan page, with their latest answer.",
                  "Turn on a reminder two weeks before your plan renews.",
              ], tags: [.settings, .alerts], tryIt: .open("gsam://settings/billing")),
        Build(builds: 135...135, date: "2026-12-25", headline: "Easier to get started",
              changes: [
                  "Settings, Another device: a code that fills in your GSAM address. Scan it with the other device's camera, then sign in there.",
                  "You can type the address without https://.",
                  "Asked for your own GSAM? The sign-in screen remembers, and shows what happens next.",
                  "Settings shows Your keys again; only search could find it.",
                  "On iPad, the window buttons no longer cover the logo on the sign-in screen.",
              ], tags: [.settings, .workspace, .fixes], tryIt: nil),
        Build(builds: 134...134, date: "2026-12-25", headline: "News on your Home Screen",
              changes: [
                  "New News widget: the day's headline on your Home Screen or Lock Screen. Tap it to open Intelligence.",
                  "Ask Siri \"What's the news in GSAM\" to hear the headline.",
              ], tags: [.widgets, .siri], tryIt: nil),
        Build(builds: 133...133, date: "2026-12-25", headline: "Save stories for later",
              changes: [
                  "Intelligence: save a story with the bookmark, or hold its card. Your saved stories have their own tab, on this phone only.",
                  "Your morning briefing and its alert now include the day's headline.",
              ], tags: [.today, .alerts], tryIt: nil),
        Build(builds: 132...132, date: "2026-12-25", headline: "Listen to the news",
              changes: [
                  "Intelligence: tap Listen to hear the day in about two minutes. It carries on with the phone locked and in your AirPods.",
              ], tags: [.today, .voice], tryIt: nil),
        Build(builds: 131...131, date: "2026-12-25", headline: "Look around before you sign in",
              changes: [
                  "Look around first, on the sign-in screen: a sample company's morning. Approve something, ask the lead a question and meet the team. No sign-in needed.",
              ], tags: [.settings], tryIt: nil),
        Build(builds: 130...130, date: "2026-12-25", headline: "News for your company, and a way in for new ones",
              changes: [
                  "Intelligence: read the day's news, rankings, tools and ideas from your agents. Ask your lead about a story, or turn an idea into a task.",
                  "Today shows the day's headline, for companies that have Intelligence.",
                  "New to GSAM? on the sign-in screen: say what you want done and ask Greatstone for your own GSAM.",
                  "Plan and billing: see your plan, what it has and your invoices, ask for a change, or cancel.",
              ], tags: [.today, .workspace, .settings], tryIt: nil),
        Build(builds: 129...129, date: "2026-12-24", headline: "Today in glass",
              changes: [
                  "Today: the cards are clear Liquid Glass, so you can see the wave move behind them.",
                  "They stay solid if Reduce Transparency or Increase Contrast is on.",
              ], tags: [.today], tryIt: nil),
        Build(builds: 128...128, date: "2026-12-24", headline: "A cleaner Today",
              changes: [
                  "Decisions go by their name, with no task number in front, in the app and on widgets.",
                  "One logo on Today: the button at the top left, which opens Settings. The second one, above the greeting, is gone.",
                  "The Today title sits in the middle, with two buttons on each side.",
              ], tags: [.today, .decisions, .widgets], tryIt: nil),
        Build(builds: 127...127, date: "2026-12-23", headline: "A darker Today, with your logo",
              changes: [
                  "Today: a darker background at night, so the wave stands out.",
                  "Your company's logo sits above the greeting.",
              ], tags: [.today], tryIt: nil),
        Build(builds: 126...126, date: "2026-12-23", headline: "Email someone from any task",
              changes: [
                  "Any task: Email someone about this. It goes out from an agent's address and gets its own task for the answers.",
                  "Send files from the task with an email or a reply.",
                  "When GSAM cannot tell if an email was sent, say what happened to it.",
              ], tags: [.tasks], tryIt: nil),
        Build(builds: 125...125, date: "2026-12-23", headline: "See what a chat bot did",
              changes: [
                  "Connectors, a chat bot, What it did: its conversations and the task each one feeds.",
                  "A message that failed can be tried again, and one that may not have arrived can be settled.",
                  "Setting up and fixing chat bots no longer sends you to the website.",
              ], tags: [.settings], tryIt: nil),
        Build(builds: 124...124, date: "2026-12-23", headline: "Add your own keys",
              changes: [
                  "Settings, Your keys: add the keys agents use when they work for you.",
                  "Owners and admins: ask everyone for a key, and see how many people have added theirs.",
              ], tags: [.settings], tryIt: nil),
        Build(builds: 123...123, date: "2026-12-23", headline: "Set up routines, and start polls",
              changes: [
                  "Settings, Routines: give an agent the same work every day, week or month, and choose the time.",
                  "Change a routine, turn it off, or run it now.",
                  "Chats with people: start a poll from the paperclip.",
              ], tags: [.chat], tryIt: nil),
        Build(builds: 122...122, date: "2026-12-23", headline: "React, pin and vote in your chats",
              changes: [
                  "Chats with people: hold a message to react to it or pin it.",
                  "Pinned messages sit at the top of the chat. Tap to go to them.",
                  "Polls: tap an option to vote, and see who chose what.",
              ], tags: [.chat], tryIt: nil),
        Build(builds: 121...121, date: "2026-12-23", headline: "Run your group chats from the app",
              changes: [
                  "Tap the name at the top of a chat with people to see who is in it and to mute it.",
                  "Groups: add or remove people and agents, choose which agents join in by themselves, or leave.",
                  "Decisions: when an agent asks to use a tool, choose Always allow this so it does not ask again for that action.",
              ], tags: [.chat, .decisions], tryIt: nil),
        Build(builds: 120...120, date: "2026-12-23", headline: "Answer emails from a task",
              changes: [
                  "Tasks: when someone emails an agent, read it on the task and reply by email. You can start from the agent's last message.",
                  "Tasks: see when an email was not sent, and why.",
                  "Connectors: choose whether an agent may send email alone, without the website.",
                  "Steps for you: a warning when the steps involve money or a live system.",
              ], tags: [.tasks, .decisions, .settings], tryIt: nil),
        Build(builds: 119...119, date: "2026-12-23", headline: "Change an agent's draft before you approve it",
              changes: [
                  "Drafts: tap the text to change it, then send your edits back. The agent uses your words exactly.",
                  "Drafts: ask for a rewrite, with a note on what to change.",
                  "Steps for you: when a step needs a password or key, type it in the app. It goes straight to your server's encrypted secrets.",
              ], tags: [.decisions], tryIt: nil),
        Build(builds: 118...118, date: "2026-12-23", headline: "Google and Microsoft sign-ins finish in the app",
              changes: [
                  "Connecting Google, Microsoft and similar accounts comes back to the app and finishes there. You no longer sign in to the website first.",
                  "Mailboxes: sign in with Google or Microsoft.",
                  "Both need your GSAM server's next update. Until then, sign-ins work as before.",
              ], tags: [.settings], tryIt: nil),
        Build(builds: 117...117, date: "2026-12-23", headline: "Mailboxes, email addresses for agents, and the GitHub and iMessage bots",
              changes: [
                  "Mailboxes: add one, check it, and choose which agents may use it.",
                  "AgentMail: give an agent its own email address. It cannot send on its own until an owner lifts that rule.",
                  "GitHub: people can work with an agent from issues and pull requests, with your own review rules.",
                  "iMessage: people can text an agent. You need a Photon account.",
              ], tags: [.settings, .chat, .team], tryIt: nil),
        Build(builds: 116...116, date: "2026-12-23", headline: "Move, copy or delete a company from Settings",
              changes: [
                  "Export a company: choose the parts, see what the file holds, then share it. Passwords and secret values are taken out of the exported settings.",
                  "Import a company: see every change first. Keep both is the default, and nothing is overwritten unless you choose it.",
                  "Delete a company, if your server allows it: type its name and confirm it is you. This cannot be undone.",
              ], tags: [.settings, .security], tryIt: nil),
        Build(builds: 115...115, date: "2026-12-23", headline: "Talk to your agents from Telegram, Slack, Discord and Teams",
              changes: [
                  "Set up a chat bot in Connectors: choose the agent, follow the steps and paste the keys. An unfinished bot can be picked up later.",
                  "Manage each bot: pause it, replace its keys, choose who may write to it, and turn channels on or off.",
                  "Slack and Teams need a public address on your server. The setup says so, and shows the setting to add.",
                  "Your list of agents is no longer downloaded twice when the app opens.",
              ], tags: [.settings, .chat], tryIt: nil),
        Build(builds: 114...114, date: "2026-12-23", headline: "Run your server from Settings",
              changes: [
                  "Server: require two-step sign-in for everyone, choose who can open GSAM, and set how many agents run at once.",
                  "Environments, plugins and adapters: add, test, change, turn off or remove them. Only people who run the server see these.",
                  "Agents: set what each one may do, its timers and limits, and its environment variables.",
                  "Skills: see past versions, go back to one, and choose who can use a skill.",
                  "What needs a key: see which keys are missing. Key values are never shown.",
              ], tags: [.settings, .security, .team], tryIt: nil),
        Build(builds: 113...113, date: "2026-12-23", headline: "Run your company from Settings",
              changes: [
                  "People: invite someone, change what they can do, suspend them, or remove them and hand their work to someone else.",
                  "Agents: hire one, and change its instructions, model, manager and skills. The AI account is tested before anyone is hired.",
                  "Money: set budgets, start an agent again after it reaches its limit, and see costs, your plan and invoices.",
                  "You: change your photo and password, turn two-step sign-in on or off, and see where you have signed in.",
                  "Company: logo, details and agent hours, secrets, calendar and Slack or Teams links, pause or archive, and support tickets.",
              ], tags: [.settings, .security, .team], tryIt: nil),
        Build(builds: 112...112, date: "2026-12-23", headline: "Connect your apps from the app",
              changes: [
                  "Gmail, Google Drive and the other Google apps can be set up here. The app walks you through what Google needs, asks for your company\u{2019}s client ID and secret, opens the sign-in and tells you how it went.",
                  "Slack tools, Notion, Linear, Stripe, Supabase, Shopify and most other apps connect here too, by sign-in, key or address. Keys now go to the right place and setup finishes properly.",
                  "An unfinished connector says Finish setting up or Remove. One whose sign-in ran out says Sign in again.",
                  "Agents and actions: choose which agents use an app, and which actions are off, ask first or allowed.",
              ], tags: [.workspace, .settings, .fixes], tryIt: nil),
        Build(builds: 111...111, date: "2026-12-23", headline: "The Greatstone wave",
              changes: [
                  "The Greatstone wave of time flows behind Today, sign-in, the welcome tour and the lock screen. It stays still when Reduce Motion is on, and rests in Low Power Mode.",
                  "Open task, after you report a problem, has dark text on lime so you can read it. So does Try again when GSAM cannot be reached.",
                  "The glow behind Settings and other pages is a clean green, no longer brown.",
              ], tags: [.today, .accessibility, .fixes], tryIt: .today),
        Build(builds: 110...110, date: "2026-12-22", headline: "A brighter Today, and Clients in a moment",
              changes: [
                  "Today has a fresh green light behind it, and four numbers under your name: Decide, Unread, Updates and Blocked. Tap one to open it. The top decision card picks up the colour of its urgency.",
                  "Pipelines opens again. It could say GSAM sent an answer the app cannot read.",
                  "Clients opens on your clients, a page at a time, instead of loading every organisation first. Prospects, Targets and Former load when you tap them, and search looks through everything on the server.",
                  "A new deal has a searchable client picker in place of one very long menu.",
              ], tags: [.today, .workspace, .speed, .fixes], tryIt: .today),
        Build(builds: 109...109, date: "2026-12-22", headline: "Lists stop still at the top",
              changes: [
                  "Projects, Tasks, Updates, Messages, Desk and Calendar no longer shake when you scroll back to the top. The title now stays on the top row beside the buttons at one height, which also leaves more room for your list.",
              ], tags: [.tasks, .chat, .decisions, .fixes]),
        Build(builds: 108...108, date: "2026-12-22", headline: "Chats show the whole reply again",
              changes: [
                  "In a chat, a dark block could cover the newest messages above the reply suggestions, while text showed through behind them. The fade now stays behind the suggestions and the message box, and the same fix covers every screen with a bar at the bottom.",
              ], tags: [.chat, .today, .fixes]),
        Build(builds: 107...107, date: "2026-12-21", headline: "Nothing shows through the bottom bars",
              changes: [
                  "On Today, Messages, Desk, Calendar, Projects and in a chat, what you scroll now fades out just above the Ask box, the tab bar or the message box, and stays hidden behind them all the way to the bottom of the screen. No card text shows through the Ask box any more, and nothing is at full brightness around the tab bar.",
              ], tags: [.today, .chat, .decisions, .accessibility, .fixes]),
        Build(builds: 105...106, date: "2026-12-21", headline: "Cleaner screens, one row of controls",
              changes: [
                  "Projects has one picker under the title: Projects, Tasks and Updates. The filters sit just below as chips, and search stays at the top of Projects and Tasks.",
                  "A task or project you open no longer shows the picker above its own bar.",
                  "Desk\u{2019}s Decisions and Deliverables use the same picker, and each decision card is lighter: one line for the project, how long it has waited and what it is, then the title, one line of detail and a small Approve.",
                  "Search on Messages stays under the title as you scroll, and the list fades softly under the tab bar instead of stopping at a hard edge.",
                  "Today opens on what needs you now: the next decision, a focus session your lead is working on, or your briefing. Your team, your tasks and meetings share one card of short rows, and an empty one takes a single line with what to do next.",
                  "Calendar has the same header as the other tabs: the dates as the title, Day to List in one picker, and Today beside a menu for a new event, your calendars and your agents\u{2019} work. Week has a little more room for each event.",
                  "Settings, Connectors, Notifications, Security and the Update log line up their headers, margins and rows the same way, and a task, project, agent or chat lines up its cards to match.",
              ], tags: [.today, .tasks, .decisions, .chat, .settings, .accessibility], tryIt: .tasks),
        Build(builds: 104...104, date: "2026-12-21", headline: "More connectors show their logos",
              changes: [
                  "A connected app without a built-in logo now shows the one from Add a connector on Connectors and its own page. Its initials show until the logo arrives.",
              ], tags: [.settings]),
        Build(builds: 103...103, date: "2026-12-21", headline: "Every project chip shows its count",
              changes: [
                  "On Desk\u{2019}s Deliverables, every chip now shows how many deliverables it has before you open it, Not in a project included.",
                  "Not in a project asks the server for exactly those deliverables, so none are missed however many you have, and Load more works there too.",
                  "With a server that hasn\u{2019}t been updated yet, the chips work as before.",
              ], tags: [.decisions, .workspace, .speed]),
        Build(builds: 102...102, date: "2026-12-21", headline: "Connectors show their logos",
              changes: [
                  "Add a connector, the Connect sheet, Connectors and each connector\u{2019}s page now show the brand\u{2019}s logo, the same one as the website, by day and at night.",
                  "The logos are built in, so they show straight away and offline. An app without one keeps its initials.",
              ], tags: [.settings]),
        Build(builds: 101...101, date: "2026-12-20", headline: "Every project shows what it has made",
              changes: [
                  "A project now lists all its deliverables, finished work included, with the total. See all opens the full list, with search and Load more.",
                  "Desk\u{2019}s Deliverables has a chip for every project that has made something, pinned projects first, and loads more as you go.",
                  "A Not in a project chip lists deliverables that aren\u{2019}t linked to a project yet. Add to project puts each in the right one.",
                  "A web page sent in chat keeps its globe until the page is ready, then fades in, instead of showing an empty box for a few seconds. If the page can\u{2019}t load, the globe stays and a tap still opens it.",
              ], tags: [.workspace, .decisions, .chat, .fixes], tryIt: .projects),
        Build(builds: 100...100, date: "2026-12-20", headline: "Easier to read at large text sizes",
              changes: [
                  "The Calendar title no longer cuts off to \u{201C}Sun 20 D\u{2026}\u{201D} on a small phone or at large text. It shrinks to fit instead.",
                  "In Week view at the largest text sizes, event names no longer break in the middle of a word.",
                  "On Desk\u{2019}s Deliverables at large text, the time sits under the title and the project, agent and stage each get a line, so none is cut short.",
              ], tags: [.decisions], tryIt: .calendar),
        Build(builds: 99...99, date: "2026-12-20", headline: "Updates stay on the thread you\u{2019}re working on",
              changes: [
                  "When agents work on the sub-tasks of a task, their news now shows on the main task in Updates, with a line such as \u{201C}Updates in 2 sub-tasks\u{201D}, instead of a row of its own at the top.",
                  "The main task moves up with the newest news in it, and reads as unread if any of it is. Unread still shows it.",
                  "Archiving a task in Updates archives its sub-tasks\u{2019} news with it. Undo brings it all back.",
                  "\u{201C}Show sub-tasks\u{201D} in the Tasks view menu now sets both lists.",
              ], tags: [.tasks], tryIt: .inbox),
        Build(builds: 98...98, date: "2026-12-20", headline: "Tasks shows the work you asked for",
              changes: [
                  "The Tasks list now shows your main tasks. The sub-tasks agents create to get them done are folded in, with a line such as \u{201C}3 sub-tasks \u{00B7} 1 working\u{201D}.",
                  "Turn on \u{201C}Show sub-tasks\u{201D} in the view menu to see every task, as before.",
                  "Search still finds sub-tasks, and Mine still shows every task assigned to you.",
              ], tags: [.tasks], tryIt: .tasks),
        Build(builds: 97...97, date: "2026-12-20", headline: "Voice notes that play",
              changes: [
                  "An agent's voice note that won't load now reads the message aloud instead, in pieces so long ones aren't cut off.",
                  "Slow voice notes get more time to download.",
                  "If one still can't play, a \u{201C}Couldn't play \u{00B7} Retry\u{201D} line appears under the message instead of over it.",
              ], tags: [.voice, .chat], tryIt: .messages),
        Build(builds: 96...96, date: "2026-12-20", headline: "Follow-ups join the reply in progress",
              changes: [
                  "In an agent chat, messages you send while the agent is replying are answered together with that reply.",
                  "In focus sessions, where the agent supports it, a follow-up steers the reply it is writing now.",
                  "Hold Send to send it as a new message instead.",
              ], tags: [.chat], tryIt: .messages),
        Build(builds: 95...95, date: "2026-12-20", headline: "A calendar that's yours",
              changes: [
                  "The calendar shows only your own work by default. Turn on \u{201C}Show my agents' work\u{201D} to see theirs, labelled with each agent.",
                  "New Day, 3 Day, Week, Month and List views with a now line, side-by-side events and an all-day strip.",
                  "Pinch to zoom the hours in Day, 3 Day and Week. Tap a day in Month to open it.",
              ], tags: [.today], tryIt: .calendar),
        Build(builds: 94...94, date: "2026-12-19", headline: "Task maps you can read, and every screenshot in a review",
              changes: [
                  "Big task maps no longer squash cards into one row: rows wrap and the map opens on the main goal at a readable size.",
                  "Reviews show all the task's screenshots in a swipeable gallery, even when no single file was handed over.",
                  "Decision cards show their pictures as a gallery too.",
              ], tags: [.tasks, .decisions], tryIt: nil),
        Build(builds: 93...93, date: "2026-12-19", headline: "Tidier on small phones",
              changes: [
                  "A focus session's project and Deliverables fit on the smallest phones, even at larger text sizes.",
                  "Chat headers show the agent's full name on small phones.",
                  "Project names no longer break in the middle of a word at larger text sizes.",
              ], tags: [.accessibility, .chat], tryIt: nil),
        Build(builds: 92...92, date: "2026-12-19", headline: "Today puts your work first",
              changes: [
                  "Today opens on what needs you, the sessions to pick up and your meetings.",
                  "Your briefing is one row, and your agents' activity folds into a \u{201C}Your team today\u{201D} line you can open.",
                  "Decisions and sessions from pinned projects come first.",
              ], tags: [.today], tryIt: .today),
        Build(builds: 91...91, date: "2026-12-19", headline: "Pick up where you left off",
              changes: [
                  "Today shows your most recent open focus sessions, with what your lead said last.",
                  "Start a new session from Today or Search and pick its project, pinned ones first.",
                  "Links and notifications about a session open the conversation, not the task page.",
                  "Search finds your sessions by name.",
              ], tags: [.today, .tasks], tryIt: .today),
        Build(builds: 90...90, date: "2026-12-19", headline: "Focus sessions and your Desk",
              changes: [
                  "A project opens on its focus sessions: a back-and-forth with your lead about one thing you want done.",
                  "Start one from \u{201C}What do you want to get done?\u{201D}. Each session keeps its own deliverables, and you can bring other tasks into it.",
                  "Work the agents do in the background is folded away on the project page until you open it.",
                  "Decisions is now Desk. Each decision shows its project, and you can filter by project, pinned ones first.",
                  "Desk has a Deliverables view with everything your agents have made, by project.",
              ], tags: [.tasks, .decisions], tryIt: .projects),
        Build(builds: 89...89, date: "2026-12-19", headline: "Find in a chat",
              changes: [
                  "Tap the magnifying glass in any chat to search it. Matches are highlighted, with arrows to step through them.",
                  "It finds words in replies, links and file names, and opens long replies that hold a match.",
                  "Search older messages looks back through up to 500 messages.",
              ], tags: [.chat], tryIt: .messages),
        Build(builds: 88...88, date: "2026-12-19", headline: "Steadier and lighter",
              changes: [
                  "Checking for new decisions no longer rewrites the app's settings every minute, which caused needless redraws.",
                  "Opening Ask with a message ready no longer tells the agent you're typing until you do.",
                  "Chats set up voice dictation only when you first use it.",
                  "New checks guard against the app sticking on \u{201C}Signing in\u{201D} again.",
              ], tags: [.today, .chat], tryIt: nil),
        Build(builds: 87...87, date: "2026-12-19", headline: "See why a reply is slow",
              changes: [
                  "When an agent hasn't answered yet, the chat says whether your message is waiting for a free slot, starting, or what the agent is doing now.",
                  "Your agents share a limit on how many can work at once; the info button explains it.",
                  "After two minutes of waiting you can ask your lead instead, with your message ready to send.",
              ], tags: [.chat], tryIt: .messages),
        Build(builds: 86...86, date: "2026-12-19", headline: "Fixes the app sticking on \u{201C}Signing in\u{201D}",
              changes: [
                  "Since build 79 the app could stay on \u{201C}Signing in\u{201D} at launch. It now opens straight to Today.",
                  "Calendar and Projects load the first time you open them, so launch is lighter.",
              ], tags: [.today], tryIt: nil),
        Build(builds: 85...85, date: "2026-12-19", headline: "Task details fit large text",
              changes: [
                  "On a task, the status, priority and owner now stack neatly at the largest text sizes instead of squeezing together.",
              ], tags: [.accessibility, .tasks], tryIt: nil),
        Build(builds: 84...84, date: "2026-12-19", headline: "Accessibility on the new screens",
              changes: [
                  "Projects, the task map, Calendar, Settings and connectors fit the largest text sizes without cutting words off.",
                  "With large text, the task map opens as an outline you can read.",
                  "VoiceOver reads progress, task cards and calendar events in full, and you can move between days, weeks and months without swiping.",
                  "Status labels, blocked counts and the widget's blocker line have stronger contrast.",
              ], tags: [.accessibility], tryIt: nil),
        Build(builds: 83...83, date: "2026-12-19", headline: "Getting started for new companies",
              changes: [
                  "A new company sees a Get started card on Today: choose a lead agent, connect an app, start a project and turn on decision alerts.",
                  "Each step ticks itself off once it is done, and the card can be dismissed.",
                  "Empty Projects, Messages and Decisions screens now say what to do next, with one clear button.",
              ], tags: [.today, .workspace], tryIt: .today),
        Build(builds: 82...82, date: "2026-12-19", headline: "A Projects widget",
              changes: [
                  "Add the Projects widget to see your pinned projects with progress rings and how many tasks are done.",
                  "Each project shows what is holding it up, in red when it is waiting on you.",
                  "Lock Screen widgets show progress for your top project, with names hidden while the phone is locked.",
                  "Tap a project to open it, or tap the blocker to open that task.",
              ], tags: [.widgets, .tasks], tryIt: .projects),
        Build(builds: 81...81, date: "2026-12-19", headline: "An optional app lock",
              changes: [
                  "Lock GSAM with Face ID, Touch ID or your passcode from Settings, Sign-in and devices. It is off until you turn it on.",
                  "Choose how long the app can be away before it asks again: immediately, or after 1, 5 or 15 minutes.",
                  "The app switcher shows a Greatstone cover instead of your screen.",
                  "A link opened while the app is locked waits until you unlock.",
              ], tags: [.security, .settings], tryIt: nil),
        Build(builds: 80...80, date: "2026-12-19", headline: "Greatstone style on every sheet",
              changes: [
                  "New task, the new project, goal, client and deal sheets, and Edit task use the same glass cards as Settings.",
                  "Report a problem, Notifications, the Calendars sheet, New message, the deal page and sign-in match too.",
                  "Long project and goal names in Edit task wrap instead of being cut off.",
              ], tags: [.settings, .tasks], tryIt: nil),
        Build(builds: 79...79, date: "2026-12-19", headline: "Projects, Calendar, files and a full Settings",
              changes: [
                  "The bottom bar is now Today, Messages, Decisions, Calendar and Projects.",
                  "Projects shows each project's health, progress and next deliverable. My tasks and Updates (the old Inbox) live there too.",
                  "A project's page lists what's coming up, pinned tasks and tasks by status, and opens a task map that traces what holds it up.",
                  "Calendar shows every calendar on your phone with your agents' due dates and routines, by day, week, month or list.",
                  "Each task shows its deliverables and can be edited: title, status, owner, dates, labels and more.",
                  "Screenshots, PDFs, documents and web pages show in chats and decision cards. Web pages open safely with scripts off.",
                  "Report a problem asks what kind of problem it is and sends it to the right agent.",
                  "Settings now covers your company, connectors, budgets and security, with this update log.",
                  "Team live is now called Team view.",
              ], tags: [.tasks, .today, .chat, .settings], tryIt: .projects),
        Build(builds: 78...78, date: "2026-12-19", headline: "Pin your favourite chats and message people",
              changes: [
                  "Your lead's chat is pinned at the top.",
                  "Pin or unpin any chat with a swipe, a long press or VoiceOver, up to five.",
                  "Pins match the website's stars and sidebar.",
                  "Start a chat with a person, or make a new group, from New message.",
              ], tags: [.chat], tryIt: .messages),
        Build(builds: 77...77, date: "2026-12-19", headline: "Compact chat bubbles and one list to answer",
              changes: [
                  "Agent replies sit in compact bubbles with the time inside.",
                  "Long replies fold away until you tap Read more.",
                  "Copy and Share move to a long press.",
                  "Answer opens a checklist of everything an agent needs, to tick off one by one.",
                  "Chats and task cards show names and titles, not task IDs.",
              ], tags: [.chat, .decisions], tryIt: .decisions),
        Build(builds: 76...76, date: "2026-12-18", headline: "Team live reads well with big teams",
              changes: [
                  "Each crew shows as a badge with who is working and who needs you.",
                  "Tap a crew to glide in to it.",
                  "Disabled buttons stay readable.",
              ], tags: [.team, .accessibility]),
        Build(builds: 75...75, date: "2026-12-18", headline: "A visual check of every screen",
              changes: [
                  "Crew names sit next to their own agents.",
                  "Approve and Not now stack at large text on Today.",
                  "What's new no longer scrolls under its button.",
              ], tags: [.team, .fixes, .accessibility]),
        Build(builds: 74...74, date: "2026-12-18", headline: "Approval links open their card",
              changes: [
                  "An approval link in a chat opens its card, or shows it was already decided.",
                  "A link to the default lead opens the lead picker in the app.",
              ], tags: [.chat, .decisions], tryIt: .messages),
        Build(builds: 73...73, date: "2026-12-18", headline: "Voice calls keep flowing",
              changes: [
                  "Calls adapt to the noise in the room while you talk.",
                  "Talking over the agent stops only the current answer.",
                  "Earlier questions still get answered.",
              ], tags: [.voice, .fixes]),
        Build(builds: 72...72, date: "2026-12-18", headline: "Approve right in the chat",
              changes: [
                  "Agent replies read like a page, with headings, lists, tables and code you can copy.",
                  "Approvals and questions appear in the chat with Approve, Not now and Answer.",
                  "Links to tasks, deliverables and settings appear as cards that open in the app.",
                  "The chat header shows the task the agent is working on.",
                  "Dictation keeps every word across pauses.",
              ], tags: [.chat, .decisions, .voice], tryIt: .messages),
        Build(builds: 71...71, date: "2026-12-18", headline: "A tidier chat",
              changes: [
                  "Roomier bubbles, links that wrap and a quieter Seen line.",
                  "The message box grows to five lines, with one big mic or send button.",
              ], tags: [.chat], tryIt: .messages),
        Build(builds: 70...70, date: "2026-12-18", headline: "Team live fills a tall screen",
              changes: ["The team map uses most of the screen's height."], tags: [.team]),
        Build(builds: 69...69, date: "2026-12-18", headline: "Team live grouped into crews",
              changes: [
                  "Agents sit next to their manager or partner.",
                  "Lines between crews show only when you select one end.",
                  "Each crew has its own name and soft colour.",
              ], tags: [.team]),
        Build(builds: 68...68, date: "2026-12-18", headline: "Team live opens already fitted",
              changes: ["The map no longer zooms out when it opens."], tags: [.team, .fixes]),
        Build(builds: 67...67, date: "2026-12-18", headline: "Crews in Team live and tap to answer",
              changes: [
                  "Team live groups agents by the work they do, with readable names.",
                  "In One at a time, a question card opens its answers in one tap.",
                  "The question's task opens from Needs you and One at a time.",
              ], tags: [.team, .decisions], tryIt: .decisions),
        Build(builds: 66...66, date: "2026-12-18", headline: "A clearer way to answer questions",
              changes: [
                  "Choices show as cards, with the agent's recommendation marked.",
                  "Say it in your own words if no choice fits.",
                  "The agent's reasons are laid out step by step.",
              ], tags: [.decisions], tryIt: .decisions),
        Build(builds: 65...65, date: "2026-12-18", headline: "Report a problem with a shake",
              changes: [
                  "Shake your device, or use Settings, to send your lead a note with a screenshot.",
                  "Turn shake to report off in Settings.",
              ], tags: [.settings]),
        Build(builds: 64...64, date: "2026-12-18", headline: "Watch every run live",
              changes: ["See each step, tool and message as an agent works, on any runtime."], tags: [.team]),
        Build(builds: 63...63, date: "2026-12-18", headline: "Calmer with Reduce Motion",
              changes: [
                  "Slide-ins fade instead when Reduce Motion is on.",
                  "VoiceOver moves to each new question.",
              ], tags: [.accessibility]),
        Build(builds: 62...62, date: "2026-12-18", headline: "Better with VoiceOver",
              changes: [
                  "Decision cards read as one sentence.",
                  "Every swipe has a named action, and every bubble names its sender.",
              ], tags: [.accessibility, .decisions]),
        Build(builds: 61...61, date: "2026-12-18", headline: "A clean start after reinstalling",
              changes: ["Reinstalling the app forgets any old sign-in left on the device."], tags: [.security, .fixes]),
        Build(builds: 60...60, date: "2026-12-18", headline: "See what's new after each update",
              changes: [
                  "A short list of new things shows once after each update.",
                  "Find it any time in Settings.",
              ], tags: [.settings, .security]),
        Build(builds: 59...59, date: "2026-12-18", headline: "Big decisions always need Face ID",
              changes: [
                  "Siri hands high-stakes decisions back to the app.",
                  "Changes from Siri and widgets need your device unlocked.",
                  "Your sign-in only ever goes to your GSAM server.",
              ], tags: [.security, .siri, .decisions], tryIt: .decisions),
        Build(builds: 58...58, date: "2026-12-18", headline: "Easier on your battery",
              changes: ["Animations pause when hidden, in Low Power Mode and with Reduce Motion."], tags: [.speed]),
        Build(builds: 57...57, date: "2026-12-18", headline: "Faster everywhere",
              changes: ["The app asks the server far less often, so tabs open faster."], tags: [.speed]),
        Build(builds: 56...56, date: "2026-12-18", headline: "Watch an agent work",
              changes: [
                  "Follow an agent's run live from its profile or Team live.",
                  "Message it or stop it from the same screen.",
              ], tags: [.team]),
        Build(builds: 55...55, date: "2026-12-18", headline: "Polish from a full review",
              changes: [
                  "Buttons and tiles stack at large text.",
                  "Today no longer says All quiet when you are offline.",
                  "Plainer names, such as One at a time.",
              ], tags: [.fixes, .accessibility]),
        Build(builds: 54...54, date: "2026-12-18", headline: "Morning briefing alerts and Ask about this",
              changes: [
                  "Optional weekday alerts for your briefing and an evening wrap-up.",
                  "Long-press a task, project or decision, then choose Ask to ask your lead about it.",
              ], tags: [.alerts, .chat, .settings], tryIt: .tasks),
        Build(builds: 53...53, date: "2026-12-17", headline: "Smart replies and Explain",
              changes: [
                  "Three suggested replies fitted to the agent's last message.",
                  "Tap Explain on a decision to see what you are asked and what to watch out for.",
              ], tags: [.chat, .decisions], tryIt: .agent(DeepLink.lead)),
        Build(builds: 52...52, date: "2026-12-17", headline: "Catch up on long chats",
              changes: ["Apple Intelligence sums up a chat on your device. Nothing leaves it."], tags: [.chat], tryIt: .messages),
        Build(builds: 51...51, date: "2026-12-17", headline: "See your next meetings",
              changes: [
                  "Your next meetings on Today, with one-tap Join.",
                  "Ask your lead to prep you for a meeting.",
              ], tags: [.today], tryIt: .today),
        Build(builds: 50...50, date: "2026-12-17", headline: "Plan on a timeline",
              changes: [
                  "See which projects and goals are on track, at risk or late.",
                  "Review cards open the review screen everywhere.",
              ], tags: [.workspace, .decisions]),
        Build(builds: 49...49, date: "2026-12-17", headline: "Review work and drag tasks",
              changes: [
                  "Read a deliverable full screen, then approve it or ask for changes.",
                  "Drag tasks between columns on a board, with Undo.",
              ], tags: [.decisions, .tasks], tryIt: .tasks),
        Build(builds: 48...48, date: "2026-12-17", headline: "Ask your lead from Siri",
              changes: [
                  "Say \"Ask my lead in GSAM\" and hear the reply.",
                  "Dark and tinted app icons.",
              ], tags: [.siri, .voice]),
        Build(builds: 47...47, date: "2026-12-17", headline: "Widgets update in the background",
              changes: ["Widgets, the badge and the Live Activity refresh about every 15 minutes."], tags: [.widgets]),
        Build(builds: 46...46, date: "2026-12-17", headline: "See who is working from the Lock Screen",
              changes: ["Up to three working agents in the Live Activity, with live timers."], tags: [.widgets, .team]),
        Build(builds: 45...45, date: "2026-12-17", headline: "Send with no signal",
              changes: [
                  "Messages wait on your device and send when you are back online.",
                  "Tap the mic to dictate in any chat.",
              ], tags: [.chat, .voice], tryIt: .messages),
        Build(builds: 44...44, date: "2026-12-17", headline: "See who wrote from the alert",
              changes: ["Message alerts show the agent's face and group by chat."], tags: [.alerts, .chat]),
        Build(builds: 43...43, date: "2026-12-17", headline: "Voice calls fixed",
              changes: ["Calls are no longer silent, and a meter shows your mic is live."], tags: [.voice, .fixes]),
        Build(builds: 42...42, date: "2026-12-17", headline: "Face ID for big yeses and speak to your lead",
              changes: [
                  "High and critical approvals ask for Face ID first.",
                  "Hold the Ask bar on Today and talk.",
              ], tags: [.security, .decisions, .voice], tryIt: .decisions),
        Build(builds: 41...41, date: "2026-12-17", headline: "Search everything and play your week",
              changes: [
                  "Find tasks, agents, chats and clients from Today.",
                  "Play a recap of your week and share it as an image.",
              ], tags: [.today], tryIt: .week),
        Build(builds: 40...40, date: "2026-12-17", headline: "Send to GSAM and agent profiles",
              changes: [
                  "Share links, text, photos and files with an agent from any app.",
                  "Open an agent's profile to see its budget, its week and recent runs.",
              ], tags: [.team, .chat]),
        Build(builds: 39...39, date: "2026-12-17", headline: "Lock Screen widgets and quick actions",
              changes: [
                  "Lock Screen widgets for decisions and your lead.",
                  "Home Screen quick actions, and Play briefing in Control Center.",
              ], tags: [.widgets]),
        Build(builds: 38...38, date: "2026-12-17", headline: "Reply from the notification",
              changes: [
                  "Long-press an agent's message alert to reply.",
                  "Tapping a decision alert opens that card.",
                  "Colours and tap targets meet accessibility guidelines.",
              ], tags: [.alerts, .chat, .accessibility]),
        Build(builds: 37...37, date: "2026-12-17", headline: "Your briefing, Team live and a tour",
              changes: [
                  "Hear a one-minute briefing of your day in your lead's voice.",
                  "Team live: a live map of who is working and who needs you.",
                  "Answer from the Needs you widget, and find agents and tasks in Spotlight.",
                  "A first-run tour.",
              ], tags: [.today, .team, .widgets, .voice], tryIt: .briefing),
        Build(builds: 36...36, date: "2026-12-17", headline: "Answer questions and work offline",
              changes: [
                  "Question cards open the agent's questions one at a time.",
                  "See typing and Seen in chats.",
                  "The last loaded screens open offline.",
                  "Create tasks, projects, goals, clients and deals, and attach photos and files.",
              ], tags: [.decisions, .chat, .workspace]),
        Build(builds: 35...35, date: "2026-12-16", headline: "Org chart, voice notes and calls",
              changes: [
                  "See the org chart and pick your lead agent.",
                  "Play and record voice notes, and call an agent from the chat.",
              ], tags: [.team, .voice, .chat]),
        Build(builds: 34...34, date: "2026-12-16", headline: "Your day on Today",
              changes: [
                  "Where you left off, what is due and what finished overnight.",
                  "Siri: \"Tell an agent in GSAM\".",
              ], tags: [.today, .siri], tryIt: .today),
        Build(builds: 33...33, date: "2026-12-16", headline: "Task actions and Undo",
              changes: [
                  "Assign, set priority and nudge from a task.",
                  "Links in messages open in the app.",
                  "Undo a decision for five seconds.",
              ], tags: [.tasks, .decisions, .chat], tryIt: .tasks),
        Build(builds: 32...32, date: "2026-12-16", headline: "Deals in the app",
              changes: ["Open a deal to see every field, move its stage and read its history."], tags: [.workspace]),
        Build(builds: 31...31, date: "2026-12-16", headline: "More widgets and in-app links",
              changes: [
                  "Agent, Approvals, Today and Team widgets, and an Ask control.",
                  "GSAM links open screens in the app instead of the website.",
                  "Notification preferences, quiet hours and pause in Settings.",
              ], tags: [.widgets, .settings, .alerts]),
        Build(builds: 30...30, date: "2026-12-16", headline: "Instant alerts",
              changes: ["Alerts arrive the moment something needs you, through Apple push."], tags: [.alerts]),
        Build(builds: 29...29, date: "2026-12-16", headline: "One-tap replies",
              changes: ["Reply chips in agent chats: Go ahead, Why?, Make it shorter and more."], tags: [.chat], tryIt: .messages),
        Build(builds: 28...28, date: "2026-12-16", headline: "Fixes from a third review",
              changes: [
                  "Titles scale with text size.",
                  "New task keeps what you typed if sending fails.",
              ], tags: [.fixes, .accessibility]),
        Build(builds: 27...27, date: "2026-12-16", headline: "Workspace polish",
              changes: ["Clearer deal cards, goal reasons and project progress."], tags: [.workspace]),
        Build(builds: 26...26, date: "2026-12-16", headline: "Ask your lead from anywhere",
              changes: ["An Ask bar opens your lead's chat in a half sheet."], tags: [.chat, .today], tryIt: .agent(DeepLink.lead)),
        Build(builds: 25...25, date: "2026-12-16", headline: "Fixes from a second review",
              changes: [
                  "Undo in One at a time.",
                  "Alert buttons say what they do.",
              ], tags: [.fixes, .decisions]),
        Build(builds: 24...24, date: "2026-12-16", headline: "Live Activity",
              changes: ["See agents at work on the Lock Screen and in the Dynamic Island."], tags: [.widgets, .team]),
        Build(builds: 23...23, date: "2026-12-16", headline: "Decide one at a time",
              changes: [
                  "Swipe through decisions one at a time.",
                  "Swipe a card to decide.",
              ], tags: [.decisions, .accessibility], tryIt: .decisions),
        Build(builds: 22...22, date: "2026-12-16", headline: "Widgets",
              changes: ["Home Screen and Lock Screen widgets, with one-tap Approve."], tags: [.widgets]),
        Build(builds: 21...21, date: "2026-12-16", headline: "Siri",
              changes: ["Say \"Brief me in GSAM\" or \"Approve the top decision in GSAM\"."], tags: [.siri, .voice]),
        Build(builds: 20...20, date: "2026-12-16", headline: "Fixes from a first review",
              changes: [
                  "The Blocked tile opens what it counts.",
                  "Today fits at large text sizes.",
              ], tags: [.fixes, .today]),
        Build(builds: 19...19, date: "2026-12-16", headline: "Your workspace",
              changes: ["Clients, pipelines, projects, goals and deliverables from Today."], tags: [.workspace]),
        Build(builds: 18...18, date: "2026-12-16", headline: "Decision alerts and Settings",
              changes: [
                  "An alert for each new decision, with an Approve button.",
                  "Settings from the Greatstone mark: account, alerts and theme.",
              ], tags: [.alerts, .settings]),
        Build(builds: 17...17, date: "2026-12-16", headline: "Today and Inbox",
              changes: [
                  "Today: your brief, what to decide next, your team and spend.",
                  "Inbox: the tasks you are part of, grouped by day.",
                  "Liquid Glass on iOS 26.",
              ], tags: [.today, .tasks], tryIt: .today),
        Build(builds: 14...16, date: "2026-12-16", headline: "A design pass to match the website",
              changes: [
                  "Blocked tasks became a Tasks filter.",
                  "Swipe to finish a task or mark a chat read.",
                  "Lime chat bubbles and a floating message box.",
              ], tags: [.tasks, .chat]),
        Build(builds: 9...13, date: "2026-12-15", headline: "Decisions, Tasks and Agents",
              changes: [
                  "Approve, reject and answer decisions.",
                  "Tasks: filter, search, open a task and make a new one.",
                  "Agents: see your team's work, message, pause and resume.",
                  "The account button on every tab.",
              ], tags: [.decisions, .tasks, .team]),
        Build(builds: 1...8, date: "2026-12-15", headline: "The first TestFlight builds",
              changes: [
                  "Sign in to your GSAM server.",
                  "See what needs you and what is blocked.",
                  "Chat with your agents in Messages.",
                  "The Greatstone look: Montserrat, agents' gems and the stone mark.",
              ], tags: [.chat, .decisions], tryIt: .messages),
    ]
}
