import Foundation

/// "What's new in GSAM": what each TestFlight build added, shown once after
/// an update, on the first Today after sign-in, and in full in Settings.
enum WhatsNew {
    /// Where "Try it" goes.
    enum Try: Equatable {
        case link(DeepLink)
        case settings
    }

    struct Entry: Identifiable, Equatable {
        let build: Int
        let symbol: String
        let title: String
        let detail: String
        let link: Try?

        var id: String { "\(build)-\(title)" }
    }

    static let lastSeenKey = "gsam.whatsNew.lastSeenBuild"
    /// The most the sheet lists; Settings has the rest.
    static let sheetLimit = 6

    static var currentBuild: Int {
        Int(Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "") ?? 0
    }

    /// What to show now, newest first. Stores `current` as seen either way, so
    /// it shows once. A fresh install (no record, tour not done) shows nothing;
    /// someone who used the app before this list existed sees this build's items.
    static func toShow(current: Int, defaults: UserDefaults = .standard, entries: [Entry] = all) -> [Entry] {
        // This list stood still from 97 to 186, so "seen" there meant nothing was shown.
        let stored = (defaults.object(forKey: lastSeenKey) as? Int).map { (97...186).contains($0) ? 96 : $0 }
        defaults.set(max(current, stored ?? 0), forKey: lastSeenKey)
        guard let last = stored ?? (defaults.bool(forKey: Tour.seenKey) ? current - 1 : nil), current > last else { return [] }
        return Array(since(last, upTo: current, in: entries).prefix(sheetLimit))
    }

    /// Entries after `last`, up to `current`, newest first.
    static func since(_ last: Int, upTo current: Int, in entries: [Entry] = all) -> [Entry] {
        entries.enumerated()
            .filter { $0.element.build > last && $0.element.build <= current }
            .sorted { $0.element.build != $1.element.build ? $0.element.build > $1.element.build : $0.offset < $1.offset }
            .map(\.element)
    }

    /// Every build in the list, newest first, for Settings.
    static func byBuild(upTo current: Int = currentBuild, in entries: [Entry] = all) -> [(build: Int, entries: [Entry])] {
        var groups: [(build: Int, entries: [Entry])] = []
        for entry in since(0, upTo: current, in: entries) {
            if groups.last?.build == entry.build { groups[groups.count - 1].entries.append(entry) } else { groups.append((entry.build, [entry])) }
        }
        return groups
    }

    /// The best of each build, in a line; the update log has everything. A test
    /// fails once this falls ten builds behind.
    static let all: [Entry] = [
        Entry(build: 253, symbol: "arrow.clockwise.icloud", title: "Pages come back by themselves",
              detail: "When GSAM has been away, the page you have open loads again. No need to press Try again.", link: nil),
        Entry(build: 252, symbol: "circle.hexagongrid", title: "Metal, marble and agate look real",
              detail: "Metal gems mirror the light around them. Marble and agate are solid, polished stone.", link: .link(.open("gsam://settings/profile"))),
        Entry(build: 251, symbol: "crown", title: "Hats and headphones for gems",
              detail: "A hard hat, a crown, headphones and five more, in 3D. Turn your gem to see them all round.", link: .link(.open("gsam://settings/profile"))),
        Entry(build: 250, symbol: "checkmark.icloud", title: "Your pages stay when GSAM restarts",
              detail: "During an update you keep what was on screen, and your messages wait and then send.", link: nil),
        Entry(build: 249, symbol: "cat", title: "Five new gem shapes",
              detail: "A cat, a cloud, a flower, a mountain and a shield, in every stone. Try one on.", link: .link(.open("gsam://settings/profile"))),
        Entry(build: 248, symbol: "sparkles", title: "Two new stones: agate and galaxy",
              detail: "Rings like a cut geode, or a night sky with stars. Try them on a gem of your own.", link: .link(.open("gsam://settings/profile"))),
        Entry(build: 247, symbol: "party.popper", title: "Good news gets its moment",
              detail: "Win a deal or reach a goal, and your lead agent celebrates with you.", link: .link(.open("gsam://page/pipelines"))),
        Entry(build: 240, symbol: "exclamationmark.bubble", title: "See who is stuck, and why",
              detail: "An agent with a problem looks worried. Its page says what happened, with Try again.", link: .link(.open("gsam://page/agents"))),
        Entry(build: 237, symbol: "building.2", title: "Your company's own logo",
              detail: "Add it under Company, and it shows in Settings and on the pictures you share.", link: .link(.open("gsam://settings/company"))),
        Entry(build: 236, symbol: "paintbrush", title: "Dress the whole team at once",
              detail: "A new look for every agent, mixed or in one style. It is under your list of agents.", link: .link(.open("gsam://page/agents"))),
        Entry(build: 235, symbol: "face.smiling", title: "Seven more faces, and a blink",
              detail: "Heart eyes, a monocle, a visor and more. Open an agent, tap its picture, then Face.", link: .link(.open("gsam://page/agents"))),
        Entry(build: 234, symbol: "diamond", title: "Gems in metal, marble and opal",
              detail: "Open an agent, tap its picture, then Style. Or make one for yourself.", link: .link(.open("gsam://page/agents"))),
        Entry(build: 232, symbol: "person.2.crop.square.stack", title: "Pictures instead of letters",
              detail: "People and agents show their own picture in chats, tasks and updates. Add yours.", link: .link(.open("gsam://settings/profile"))),
        Entry(build: 230, symbol: "photo.on.rectangle.angled", title: "A picture of your whole team",
              detail: "At the end of Agents, tap Make a team picture. Give it a title, then share it.", link: .link(.open("gsam://page/agents"))),
        Entry(build: 230, symbol: "moon.zzz", title: "A paused agent falls asleep",
              detail: "Its gem closes its eyes until you resume it. Its look stays as you chose it.", link: .link(.open("gsam://page/agents"))),
        Entry(build: 229, symbol: "person.crop.circle", title: "A gem of your own",
              detail: "Your profile has Make a gem: pick any shape, colour and face, and your team sees it.", link: .link(.open("gsam://settings/profile"))),
        Entry(build: 229, symbol: "person.badge.plus", title: "Dress a new agent before it starts",
              detail: "Choose its look while you hire it, or tap Surprise me until you like it.", link: .link(.open("gsam://settings/hire"))),
        Entry(build: 228, symbol: "rotate.3d", title: "Turn a gem with your finger",
              detail: "Open an agent and drag its gem to the side. The light in the stone moves as it turns.", link: .link(.open("gsam://page/agents"))),
        Entry(build: 228, symbol: "photo", title: "An agent with your own photo",
              detail: "Open an agent, tap its picture, then Your photo. Its gem stays safe underneath.", link: .link(.open("gsam://page/agents"))),
        Entry(build: 227, symbol: "sparkles", title: "Agents in 3D, your way",
              detail: "Every gem is now a real stone. Open an agent and tap its gem to pick a shape, colour and style.", link: .link(.open("gsam://page/agents"))),
        Entry(build: 226, symbol: "calendar.badge.plus", title: "Move a date before it slips",
              detail: "Deals and goals due soon have New date too, counting on from the date they have.", link: .link(.open("gsam://page/dealWatch"))),
        Entry(build: 225, symbol: "wifi.slash", title: "Widgets keep their numbers",
              detail: "No connection? Your Home Screen widgets show the last numbers, and the time they are from.", link: .link(.open("gsam://settings/widgets"))),
        Entry(build: 224, symbol: "switch.2", title: "Any page from Control Centre",
              detail: "Add Open a page and choose where it goes: New task, Clients, Your sales and more.", link: .link(.open("gsam://settings/widgets"))),
        Entry(build: 223, symbol: "calendar.badge.clock", title: "Move a late deal in one tap",
              detail: "Give it a new closing date from the list. For a quiet one, write down the call there.", link: .link(.open("gsam://page/dealWatch"))),
        Entry(build: 222, symbol: "checkmark.circle", title: "Settle a late goal in one tap",
              detail: "Mark it as achieved or give it a new date from the list. Undo if you change your mind.", link: .link(.open("gsam://page/goalWatch"))),
        Entry(build: 221, symbol: "target", title: "Goals to look after",
              detail: "Which goals are late, behind plan or due soon, and what to do about each one.", link: .link(.open("gsam://page/goalWatch"))),
        Entry(build: 220, symbol: "checklist", title: "Turn a story into a task",
              detail: "In Intelligence, tap Make it a task. Your lead is chosen and the words are filled in.", link: .link(.intelligence)),
        Entry(build: 219, symbol: "chart.bar", title: "Your sales on your Home Screen",
              detail: "A new widget: what you won in the last 30 days, and what is still open.", link: .link(.open("gsam://settings/widgets"))),
        Entry(build: 218, symbol: "iphone", title: "Find a client from your Home Screen",
              detail: "Swipe down and type their name, or a main contact\u{2019}s. Tap it and their page opens.", link: .link(.open("gsam://page/clients"))),
        Entry(build: 217, symbol: "magnifyingglass", title: "Search finds pages and settings",
              detail: "Type clients, sales, theme or notifications and that page comes first.", link: .link(.search)),
        Entry(build: 216, symbol: "translate", title: "Translate a chat message",
              detail: "Hold a message to read it in another language. Apple does the translating.", link: .link(.today)),
        Entry(build: 215, symbol: "bubble.left.and.bubble.right", title: "Recent contact with every client",
              detail: "Every call, meeting, email and note, day by day. It is at the top of Clients.", link: .link(.open("gsam://page/recentContact"))),
        Entry(build: 214, symbol: "square.and.pencil", title: "Fill in deal details, one by one",
              detail: "Your sales asks only for what each deal lacks: its value, closing date or client.", link: .link(.today)),
        Entry(build: 213, symbol: "waveform.circle", title: "Look up a client with Siri",
              detail: "Hear their open deals, your last contact and who to ask for. See all you can say.", link: .link(.open("gsam://settings/siri"))),
        Entry(build: 212, symbol: "party.popper", title: "Your year with your agents",
              detail: "What they finished, your biggest month, the deals you won. On Today through January.", link: .link(.today)),
        Entry(build: 211, symbol: "chart.bar", title: "Your sales in one place",
              detail: "What is open, what you won and lost and why, and which deals lack a value or a date.", link: .link(.today)),
        Entry(build: 210, symbol: "clock.arrow.circlepath", title: "Since you were last here",
              detail: "Come back to one list of what your agents finished, asked and got stuck on.", link: .link(.today)),
        Entry(build: 209, symbol: "briefcase", title: "Deals to look after",
              detail: "Today shows deals past their date, closing soon or gone quiet. One tap asks for a follow-up.", link: .link(.today)),
        Entry(build: 208, symbol: "building.2", title: "Know who you are meeting",
              detail: "Today and Calendar name the client a meeting is with. Tap for their page.", link: .link(.today)),
        Entry(build: 207, symbol: "person.2.wave.2", title: "Write up a meeting once",
              detail: "What you agreed goes to your lead for the tasks, and on the client\u{2019}s page too.", link: .link(.today)),
        Entry(build: 206, symbol: "checklist", title: "From a call to a task",
              detail: "Turn a call, note or email into a task. The words are in, and your lead gets it.", link: .link(.today)),
        Entry(build: 205, symbol: "phone.arrow.up.right", title: "How did the call go?",
              detail: "Call a client from GSAM, come back, and write down what was said.", link: .link(.today)),
        Entry(build: 204, symbol: "text.book.closed", title: "A client\u{2019}s whole story on one page",
              detail: "Their work, calls, notes and files, with what is planned next at the top.", link: .link(.today)),
        Entry(build: 203, symbol: "person.2", title: "The people on a deal",
              detail: "Call or email them from the deal, or add one of the client\u{2019}s contacts.", link: .link(.today)),
        Entry(build: 202, symbol: "briefcase", title: "Change a deal from its page",
              detail: "Its value, its client and every field your pipeline asks for.", link: .link(.today)),
        Entry(build: 201, symbol: "archivebox", title: "Archive clients and projects",
              detail: "Edit, then Archive. Nothing is deleted, and search finds it again.", link: .link(.today)),
        Entry(build: 200, symbol: "target", title: "Check in on a goal",
              detail: "Change its number, say how it is going, and list what is in the way.", link: .link(.today)),
        Entry(build: 199, symbol: "square.and.pencil", title: "Edit clients, projects and goals",
              detail: "Fix a phone number, move a date, change who leads. Edit is at the top of each page.", link: .link(.today)),
        Entry(build: 197, symbol: "clock.arrow.circlepath", title: "Put it off, and bring it back",
              detail: "Not now asks until when. Your Desk keeps those tasks under Put off, with Bring back.", link: .link(.decisions)),
        Entry(build: 193, symbol: "checkmark.circle", title: "Change several tasks at once",
              detail: "Hold a task and tap Select. Then finish them, give them to someone or set a priority.", link: .link(.tasks)),
        Entry(build: 192, symbol: "square.and.arrow.up", title: "Share a page, or carry on elsewhere",
              detail: "Tap Share on a task or project. With Handoff, it opens on your computer too.", link: .link(.tasks)),
        Entry(build: 190, symbol: "flag", title: "See what to move first",
              detail: "On Today, Blocked starts with the task that holds up the most others, and its next step.", link: .link(.today)),
        Entry(build: 182, symbol: "qrcode", title: "Share your look with your team",
              detail: "A code or a link puts your theme, colour and background on a colleague's GSAM.", link: .link(.open("gsam://settings/appearance"))),
        Entry(build: 176, symbol: "bell.badge", title: "Updates that say what happened",
              detail: "Who wrote, finished, asked or delivered something, in their own words, newest first.", link: .link(.inbox)),
        Entry(build: 175, symbol: "paintpalette", title: "Make GSAM yours",
              detail: "Pick a theme, any colour, a moving background or your own photo, and an app icon.", link: .link(.open("gsam://settings/appearance"))),
        Entry(build: 170, symbol: "play.circle", title: "Keep listening on every tab",
              detail: "A small player stays with you while your briefing or the news plays (iOS 26.1 or later).", link: .link(.briefing)),
        Entry(build: 165, symbol: "square.grid.2x2", title: "Find your widgets",
              detail: "Settings shows every widget, how to add one, and which are already on your screens.", link: .link(.open("gsam://settings/widgets"))),
        Entry(build: 159, symbol: "lock.iphone", title: "Your plan on the Lock Screen",
              detail: "See how far your plan is, and who is working on it, without opening GSAM.", link: nil),
        Entry(build: 150, symbol: "person.2.wave.2", title: "Meetings that turn into tasks",
              detail: "After a meeting, say what was agreed and your lead agent makes the follow-up tasks.", link: .link(.today)),
        Entry(build: 146, symbol: "person.text.rectangle", title: "Scan a business card",
              detail: "In Clients, tap + and take a photo. GSAM fills in the details for you to check.", link: nil),
        Entry(build: 141, symbol: "chart.line.uptrend.xyaxis", title: "Follow a name on the rankings",
              detail: "See its score over time, and its place today in your Intelligence.", link: .link(.intelligence)),
        Entry(build: 136, symbol: "creditcard", title: "Change your plan by picking parts",
              detail: "Add or take away parts, and read what is sent before you ask.", link: .link(.open("gsam://settings/billing"))),
        Entry(build: 132, symbol: "headphones", title: "Listen to the news",
              detail: "Hear the day in about two minutes. It carries on with your screen locked.", link: .link(.intelligence)),
        Entry(build: 130, symbol: "newspaper", title: "News for your company",
              detail: "The day's news, rankings, tools and ideas from your agents. Turn an idea into a task.", link: .link(.intelligence)),
        Entry(build: 126, symbol: "envelope", title: "Email someone from any task",
              detail: "It goes out from an agent's address, and the answers come back to their own task.", link: .link(.tasks)),
        Entry(build: 122, symbol: "face.smiling", title: "React, pin and vote in chats",
              detail: "Hold a message in a chat with people to react to it or pin it.", link: .link(.messages)),
        Entry(build: 115, symbol: "paperplane", title: "Chat bots for your agents",
              detail: "Talk to your agents from Telegram, Slack, Discord or Teams.", link: .link(.open("gsam://settings/connectors"))),
        Entry(build: 112, symbol: "app.connected.to.app.below.fill", title: "Connect your apps from here",
              detail: "Set up Gmail, Drive, Slack, Notion and more, and choose what your agents may do.", link: .link(.open("gsam://settings/connectors"))),
        Entry(build: 101, symbol: "shippingbox", title: "See what every project has made",
              detail: "A project lists all its deliverables, finished work included.", link: .link(.projects)),
        Entry(build: 96, symbol: "arrow.triangle.merge", title: "Add to what your agent is doing",
              detail: "Send a follow-up while an agent is replying and it's answered with that reply.", link: .link(.messages)),
        Entry(build: 95, symbol: "calendar.day.timeline.left", title: "A calendar that's yours",
              detail: "Day, 3 Day, Week and Month views with pinch to zoom. Agents' work stays hidden unless you ask.", link: .link(.calendar)),
        Entry(build: 92, symbol: "sun.max", title: "Today puts your work first",
              detail: "Decisions, sessions and meetings lead. Your team's activity folds into one line.", link: .link(.today)),
        Entry(build: 91, symbol: "arrow.uturn.forward.circle", title: "Pick up where you left off",
              detail: "Today shows your latest focus sessions, and you can start a new one from Today or Search.", link: .link(.today)),
        Entry(build: 90, symbol: "scope", title: "Focus sessions in your projects",
              detail: "Start a session on what you want done and work it through with your lead, deliverables included.", link: .link(.projects)),
        Entry(build: 90, symbol: "tray.full", title: "Decisions is now your Desk",
              detail: "Filter by project, pinned ones first, and see every deliverable in one place.", link: .link(.decisions)),
        Entry(build: 89, symbol: "text.magnifyingglass", title: "Find in a chat",
              detail: "Search any conversation and jump straight to the message, even older ones.", link: .link(.messages)),
        Entry(build: 87, symbol: "hourglass", title: "See why a reply is slow",
              detail: "Chats say when your message is waiting for a free slot, and offer to ask your lead instead.", link: .link(.messages)),
        Entry(build: 84, symbol: "accessibility", title: "Easier to read and hear",
              detail: "New screens work better with large text, VoiceOver and Voice Control, with stronger contrast.", link: nil),
        Entry(build: 83, symbol: "checklist", title: "Set up a new company in four steps",
              detail: "New companies get a Get started card on Today, and empty screens show what to do next.", link: .link(.today)),
        Entry(build: 82, symbol: "square.grid.2x2.fill", title: "A Projects widget",
              detail: "See your pinned projects and what holds them up on your Home and Lock Screen.", link: .link(.projects)),
        Entry(build: 81, symbol: "faceid", title: "Lock GSAM with Face ID",
              detail: "Turn it on in Settings, Sign-in and devices. The app switcher now hides your screen.", link: nil),
        Entry(build: 80, symbol: "paintbrush.fill", title: "Greatstone style everywhere",
              detail: "New task, Edit task, Report a problem, calendars and sign-in now match Settings.", link: nil),
        Entry(build: 79, symbol: "folder.fill", title: "Projects, with a task map",
              detail: "See every project's progress and what's coming up, then open its task map to find what holds it up.", link: .link(.projects)),
        Entry(build: 79, symbol: "calendar", title: "Your calendar, in the app",
              detail: "All your calendars with your agents' due dates, by day, week, month or list.", link: .link(.calendar)),
        Entry(build: 79, symbol: "doc.richtext", title: "Files in chats and decisions",
              detail: "Screenshots, PDFs, documents and web pages open right where your agents share them.", link: .link(.messages)),
        Entry(build: 79, symbol: "gearshape.2.fill", title: "Everything in Settings",
              detail: "Company, connectors, budgets and security, plus an update log of every build.", link: nil),
        Entry(build: 78, symbol: "pin.fill", title: "Pin the chats you use most",
              detail: "Your lead is pinned at the top. Swipe any chat to pin it, or message a person.", link: .link(.messages)),
        Entry(build: 77, symbol: "bubble.left.and.bubble.right.fill", title: "A neater chat",
              detail: "Replies sit in tidy bubbles, and long ones fold away until you tap Read more.", link: .link(.messages)),
        Entry(build: 77, symbol: "checklist.checked", title: "Answer everything in one list",
              detail: "Tap Answer to see what your agent needs, then tick each one off.", link: .link(.decisions)),
        Entry(build: 76, symbol: "person.3.sequence.fill", title: "See your whole team at a glance",
              detail: "Team view shows each crew with who is working. Tap a crew to zoom in.", link: nil),
        Entry(build: 72, symbol: "checkmark.bubble", title: "Approve right in the chat",
              detail: "Approvals, questions and links to tasks or settings appear in the conversation.", link: .link(.messages)),
        Entry(build: 72, symbol: "text.alignleft", title: "Replies that read like a page",
              detail: "Agents can answer with headings, lists, tables and code you can copy.", link: .link(.messages)),
        Entry(build: 72, symbol: "person.crop.circle.badge.clock", title: "See what an agent is doing",
              detail: "The chat header shows the task it is working on. Tap to open it.", link: .link(.messages)),
        Entry(build: 71, symbol: "bubble.left.and.bubble.right", title: "A tidier chat",
              detail: "Roomier bubbles, links that wrap, and one big mic or send button.", link: .link(.messages)),
        Entry(build: 67, symbol: "person.3.sequence", title: "See your team in crews",
              detail: "Team view groups agents by the work they do, with names you can read.", link: nil),
        Entry(build: 67, symbol: "hand.tap", title: "Tap a question to answer it",
              detail: "In Triage, a question card opens its answers in one tap.", link: .link(.decisions)),
        Entry(build: 66, symbol: "checklist", title: "Answer questions more easily",
              detail: "Clear choices, your lead's pick marked, and the reasons laid out step by step.", link: .link(.decisions)),
        Entry(build: 65, symbol: "exclamationmark.bubble", title: "Report a problem with a shake",
              detail: "Shake your device to send your lead a note and a screenshot. Turn it off in Settings.", link: .settings),
        Entry(build: 64, symbol: "waveform.path.ecg.rectangle", title: "Watch every run live",
              detail: "See each step, tool and message as an agent works, on any runtime.", link: nil),
        Entry(build: 62, symbol: "accessibility", title: "Better with VoiceOver",
              detail: "Cards read in one sentence, and every swipe has a named action.", link: nil),
        Entry(build: 60, symbol: "sparkles", title: "See what's new after each update",
              detail: "A short list, once per update. Find it any time in Settings.", link: .settings),
        Entry(build: 59, symbol: "faceid", title: "Big decisions always need Face ID",
              detail: "Siri hands high-stakes cards back to the app, and changes need your device unlocked.", link: .link(.decisions)),
        Entry(build: 56, symbol: "waveform.path.ecg", title: "Watch an agent work",
              detail: "Follow a run live from an agent's profile or Team view, and stop it if you need to.", link: nil),
        Entry(build: 54, symbol: "sunrise", title: "Get a morning briefing alert",
              detail: "Optional weekday alerts for your briefing and an evening wrap-up. Pick the times in Settings.", link: .settings),
        Entry(build: 54, symbol: "bubble.left.and.text.bubble.right", title: "Ask your lead about anything",
              detail: "Long-press a task, deliverable, project or decision, then choose Ask.", link: .link(.tasks)),
        Entry(build: 53, symbol: "text.bubble", title: "Reply with smart suggestions",
              detail: "Three replies fitted to the agent's last message. Tap one to edit it first.", link: .link(.agent(DeepLink.lead))),
        Entry(build: 53, symbol: "questionmark.bubble", title: "Explain a decision",
              detail: "Tap Explain on a card to see what you are asked and what to watch out for.", link: .link(.decisions)),
        Entry(build: 52, symbol: "text.quote", title: "Catch up on long chats",
              detail: "Apple Intelligence sums up a chat on your device. Nothing leaves it.", link: .link(.messages)),
        Entry(build: 51, symbol: "calendar", title: "See your next meetings",
              detail: "Join with one tap from Today, and ask your lead to prep you.", link: .link(.today)),
        Entry(build: 50, symbol: "chart.bar.xaxis", title: "Plan on a timeline",
              detail: "See which projects and goals are on track, at risk or late.", link: nil),
        Entry(build: 49, symbol: "doc.text.magnifyingglass", title: "Review deliverables full screen",
              detail: "Read the work, then approve it or ask for changes.", link: .link(.decisions)),
        Entry(build: 49, symbol: "rectangle.split.3x1", title: "Drag tasks on a board",
              detail: "Move tasks between columns, with Undo.", link: .link(.tasks)),
        Entry(build: 48, symbol: "waveform", title: "Ask your lead from Siri",
              detail: "Say \"Ask my lead in GSAM\" and hear the reply.", link: nil),
        Entry(build: 48, symbol: "app.badge", title: "Match the icon to your Home Screen",
              detail: "GSAM now has dark and tinted icons.", link: nil),
        Entry(build: 47, symbol: "arrow.clockwise", title: "Widgets update in the background",
              detail: "Widgets, the badge and the Live Activity refresh about every 15 minutes.", link: nil),
        Entry(build: 46, symbol: "person.3", title: "See who is working from the Lock Screen",
              detail: "Up to three agents in the Live Activity, with live timers.", link: nil),
        Entry(build: 45, symbol: "tray.and.arrow.up", title: "Send with no signal",
              detail: "Messages wait on your device and go when you are back online.", link: .link(.messages)),
        Entry(build: 45, symbol: "mic", title: "Dictate in any chat",
              detail: "Tap the mic and speak your message.", link: .link(.messages)),
        Entry(build: 44, symbol: "bell.badge", title: "See who wrote from the alert",
              detail: "Message alerts show the agent's face and group by chat.", link: nil),
        Entry(build: 43, symbol: "phone", title: "Call an agent",
              detail: "Call from the chat header and hear the agent answer.", link: .link(.agent(DeepLink.lead))),
        Entry(build: 42, symbol: "lock.shield", title: "Confirm big yeses with Face ID",
              detail: "High and critical approvals ask for Face ID first.", link: .link(.decisions)),
        Entry(build: 42, symbol: "mic.fill", title: "Speak to your lead",
              detail: "Hold the Ask bar on Today and talk.", link: .link(.today)),
        Entry(build: 41, symbol: "magnifyingglass", title: "Search everything",
              detail: "Find tasks, agents, chats and clients from Today.", link: .link(.today)),
        Entry(build: 41, symbol: "sparkles.rectangle.stack", title: "Play your week",
              detail: "A recap of what shipped, who shone and what is next. Share it as an image.", link: .link(.week)),
        Entry(build: 40, symbol: "square.and.arrow.up", title: "Send to GSAM from any app",
              detail: "Share links, text, photos and files with an agent, with a note.", link: nil),
        Entry(build: 40, symbol: "person.crop.circle", title: "Open an agent's profile",
              detail: "See its budget, this week's work and recent runs.", link: nil),
    ]
}
