#if DEBUG
import Foundation

/// A made-up day of Intelligence. `intelligence` opens it; add
/// `-GSAMIntelPart News|Rankings|Tools|Ideas` for a part, or `-GSAMIntelNew YES`
/// for a company that has not chosen its topics. `-gsam.intelligence.read 2026-12-20`
/// shows Catch up.
enum DemoIntelligence {
    static func body(path: String, query: String, method: String) -> String? {
        if method != "GET", path.hasPrefix("/api/intelligence/recommendations/") {
            let id = path.split(separator: "/")[3]
            return path.hasSuffix("/task")
                ? #"{"id":"\#(id)","title":"Add a weekly client digest","status":"accepted","issueId":"t1","issueIdentifier":"GRE-4231"}"#
                : #"{"id":"\#(id)","title":"Add a weekly client digest","status":"dismissed"}"#
        }
        let day = { (back: Double) in WSDayStamp.string(Date.now.addingTimeInterval(-back * 86400)) }
        let new = UserDefaults.standard.bool(forKey: "GSAMIntelNew")
        // The second company (`-GSAMTwoCompanies YES`) reads the same day.
        let path = path.replacingOccurrences(of: "/companies/c2/", with: "/companies/c1/")
        switch path {
        case "/api/companies/c1/intelligence/settings":
            return new ? #"{"configured":false,"topics":[],"sectionTitles":{}}"# : topics
        case "/api/companies/c1/intelligence/reports" where new: return #"{"reports":[]}"#
        case "/api/companies/c1/intelligence/boards" where new: return #"{"boards":[]}"#
        case "/api/companies/c1/intelligence/recommendations" where new: return #"{"recommendations":[]}"#
        case "/api/companies/c1/intelligence/reports":
            return #"{"reports":[\#((0 ..< 5).map { #"{"reportDate":"\#(day(Double($0)))","kind":"daily_pulse","status":"published","headline":"\#(headlines[$0])"}"# }.joined(separator: ","))]}"#
        case let p where p.hasPrefix("/api/companies/c1/intelligence/reports/"):
            let date = String(p.split(separator: "/").last ?? "")
            return #"{"reportDate":"\#(date)","headline":"\#((0 ..< 5).first { day(Double($0)) == date }.map { headlines[$0] } ?? headlines[0])","sections":\#(query.contains("ai_briefing") ? briefing : pulse)}"#
        case "/api/companies/c1/intelligence/boards": return boards.replacingOccurrences(of: "COMPARED", with: day(7))
        case "/api/companies/c1/intelligence/boards/history":
            // A month of scores that ends on today's; Fernwood is new today.
            let last = [("northstar", 94.0, 0.35), ("harbour", 92.5, -0.05), ("lantern", 88, 0.02), ("quarry", 81, 0.2), ("willow", 79, -0.25)]
            let points = (0 ..< 30).reversed().map { back in
                let scores = last.map { name, score, step in "\"\(name)\":\(score - step * Double(back) + (back == 0 ? 0 : sin(Double(back) * 1.3)))" }
                return #"{"snapshotDate":"\#(day(Double(back)))","scores":{\#((scores + (back == 0 ? [#""fernwood":85"#] : [])).joined(separator: ","))}}"#
            }
            return #"{"history":[{"board":"assistants","points":[\#(points.joined(separator: ","))]}]}"#
        case "/api/companies/c1/intelligence/recommendations": return ideas
        default: return nil
        }
    }

    private static let headlines = [
        "Small teams win back a day a week with shared agents", "A new price for the tools you use most",
        "Three rivals changed how they quote", "What the new data rules ask of small firms", "Voice agents pass a million calls a day",
    ]

    private static let topics = #"{"configured":true,"topics":[{"key":"ai_and_automation","label":"AI and automation","covers":"AI tools and agents worth using at work, and what has changed since yesterday.","sources":["Example Weekly"],"keywords":["AI agent"],"leaderboard":true,"scoreLabel":"Score"},{"key":"competitors","label":"Competitors","covers":"What our competitors launch, charge and say, and what it means for us.","sources":[],"keywords":[],"leaderboard":false}],"sectionTitles":{}}"#

    private static let pulse = """
    {"quickWin":{"title":"Turn one weekly report into a template","action":"Take the report you write every Monday, mark the parts that change, and hand it to an agent.","timeNeeded":"20 minutes","outcome":"One report less to write each week.","url":"https://example.com/template"},
     "trends":[{"headline":"Shared agents replace personal assistants in small firms","whyItMatters":"Teams get more from one agent everyone can see than from ten private ones.","freshness":"today","sourceName":"Example Weekly","url":"https://example.com/shared"},
      {"headline":"Buyers ask for a record of what AI did","whyItMatters":"A clear history of each task is becoming part of the sale.","freshness":"emerging","sourceName":"Example Journal","url":"https://example.com/record"}],
     "tools":[{"name":"Paperlane","url":"https://example.com/paperlane","what":"Reads supplier invoices and files them by project.","pricing":"Free to start","quickTake":"Good for a team that still types invoices by hand.","clientRating":4},
      {"name":"Clipnote","url":"https://example.com/clipnote","what":"Turns a recorded call into decisions and next steps.","pricing":"From $12 a month","quickTake":"Short notes, few mistakes."}],
     "creators":[{"creator":"Ada Brook","platform":"YouTube","content":"How a five-person studio runs on two agents","url":"https://example.com/ada"}],
     "opportunities":[{"title":"A monthly reporting service","targetClients":"Firms of 10 to 50 people with one finance lead","revenuePotential":"medium","nextStep":"Offer it to two current clients this month."}]}
    """

    private static let briefing = """
    {"news":[{"headline":"New model cuts the cost of long documents by half","tag":"Models","sourceName":"Example News","url":"https://example.com/model","verdict":"Work with long contracts and reports becomes cheap enough to run every day.","points":["The price fell by half for long text.","Quality stayed level in open tests.","It is available today."],"action":"Try it on one long client report this week.","take":"The saving matters most where agents read the same long files again and again.","lens":"Our proposal and contract checks read long files daily.","lead":true},
      {"headline":"Calendar maker opens its booking tools to agents","tag":"Tools","sourceName":"Example Post","url":"https://example.com/calendar","verdict":"Agents can now book a meeting without a person copying times.","points":["Booking works from chat."],"rumoured":true}],
     "radar":{"movers":[{"name":"Voice agents","direction":"up","note":"More support teams start with calls."},{"name":"Prompt libraries","direction":"down","note":"Shared skills replace them."}],
      "emerging":[{"name":"Task receipts","what":"A signed record of each step."}],"watchlist":[{"name":"New EU guidance","note":"Expected early next year."}]}}
    """

    private static let boards = """
    {"boards":[{"board":"assistants","label":"AI assistants","scoreLabel":"Score","comparedTo":"COMPARED","entries":[
      {"name":"Northstar","rank":1,"score":94,"maker":"Example Labs","url":"https://example.com/1","verdict":"The best all-round choice for a small team. It reads long files well, and its new team plan costs less per person.","movement":{"rankDelta":1}},
      {"name":"Harbour","rank":2,"score":92.5,"maker":"Harbour AI","url":"https://example.com/2","verdict":"Stronger with numbers and spreadsheets. It costs more for each person, and a small team may not use all of it.","movement":{"rankDelta":-1}},
      {"name":"Lantern","rank":3,"score":88,"maker":"Lantern","movement":{"rankDelta":0}},
      {"name":"Fernwood","rank":4,"score":85,"maker":"Fernwood","movement":{"isNew":true}},
      {"name":"Quarry","rank":5,"score":81,"maker":"Quarry","movement":{"rankDelta":2}},
      {"name":"Willow","rank":6,"score":79,"maker":"Willow","movement":{"rankDelta":-3}}]}]}
    """

    private static let ideas = """
    {"recommendations":[{"id":"idea1","title":"Add a weekly client digest","why":"Clients open a short digest more than a long report. An agent can draft it from the week's finished tasks.","effort":"quick","status":"new"},
      {"id":"idea2","title":"Teach an agent to check contracts","why":"The new model makes long files cheap to read.","effort":"medium","status":"new"}]}
    """
}

private enum WSDayStamp {
    static func string(_ date: Date) -> String { date.formatted(.iso8601.year().month().day()) }
}
#endif
