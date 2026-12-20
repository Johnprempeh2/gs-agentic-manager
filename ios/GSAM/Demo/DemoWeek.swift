#if DEBUG
import Foundation

/// The "Your week" recap's sample week: a busy team, Mica on top, nine
/// decisions, deals moving and a full week ahead.
enum DemoWeek {
    static func body(path: String, query: String) -> String? {
        if path.hasSuffix("/agents") { return agents }
        if path.hasSuffix("/issues"), query.contains("status=done") { return finished }
        if path.hasSuffix("/issues"), query.contains("dueBefore=") { return due }
        if path.hasSuffix("/approvals") { return approvals }
        if path.hasSuffix("/weekly-report") {
            return #"{"costs":{"totalCents":9640},"pipeline":{"added":3,"moved":7,"won":2,"lost":1}}"#
        }
        return nil
    }

    private static let agents = """
    [{"id":"ag1","name":"Everest","title":"Lead agent","role":"ceo","status":"running","reportsTo":null,"budgetMonthlyCents":50000,"spentMonthlyCents":27450},
     {"id":"ag2","name":"Mica","title":"Designer","role":"designer","status":"running","reportsTo":"ag1","budgetMonthlyCents":20000,"spentMonthlyCents":11800},
     {"id":"ag3","name":"Ridge","title":"Operations","role":"engineer","status":"idle","reportsTo":"ag1","budgetMonthlyCents":15000,"spentMonthlyCents":4300},
     {"id":"ag4","name":"Summit","title":"Finance","role":"cfo","status":"idle","reportsTo":"ag1","budgetMonthlyCents":10000,"spentMonthlyCents":2950},
     {"id":"ag5","name":"Quill","title":"Writer","role":"general","status":"idle","reportsTo":"ag2","budgetMonthlyCents":5000,"spentMonthlyCents":1600}]
    """

    private static func task(_ id: String, _ title: String, status: String, agent: String?, priority: String = "medium",
                             completed: Date? = nil, due: String? = nil) -> String {
        let when = (completed ?? Date.now.addingTimeInterval(-3_600)).formatted(.iso8601)
        let done = completed.map { "\"\($0.formatted(.iso8601))\"" } ?? "null"
        let assignee = agent.map { "\"\($0)\"" } ?? "null"
        let dueDate = due.map { "\"\($0)\"" } ?? "null"
        return #"{"id":"\#(id)","companyId":"c1","identifier":"GRE-\#(id.dropFirst(2))","title":"\#(title)","description":null,"status":"\#(status)","priority":"\#(priority)","assigneeAgentId":\#(assignee),"assigneeUserId":null,"executionRunId":null,"updatedAt":"\#(when)","lastActivityAt":"\#(when)","isUnreadForMe":false,"completedAt":\#(done),"dueDate":\#(dueDate)}"#
    }

    private static var finished: String {
        let calendar = Calendar.current
        let today = calendar.startOfDay(for: .now)
        let work: [(String, String, String)] = [
            ("ag2", "Ship the new board header", "critical"), ("ag1", "Release v2026.12.2 to live", "high"),
            ("ag4", "Close the Meridian phase 1 deal", "high"), ("ag2", "Design the Innovation Day invite", "medium"),
            ("ag2", "Refresh the pricing page", "medium"), ("ag1", "Send the November board pack", "medium"),
            ("ag3", "Move the backups to the new disk", "medium"), ("ag2", "Draw the onboarding illustrations", "low"),
            ("ag5", "Write the launch post", "medium"), ("ag1", "Answer the Northwind RFP", "medium"),
            ("ag2", "Tidy the design system tokens", "low"), ("ag4", "Reconcile the Stripe payouts", "medium"),
            ("ag3", "Rotate the GitHub tokens", "medium"), ("ag2", "Mock up the client portal", "medium"),
            ("ag1", "Plan the December release", "medium"), ("ag5", "Edit the case study", "low"),
            ("ag2", "Export the brand kit", "low"), ("ag1", "Brief Mica on the header", "low"),
            ("ag4", "Chase the overdue invoices", "medium"), ("ag3", "Check the Pipedrive export", "low"),
            ("ag2", "Polish the deck covers", "low"), ("ag1", "Summarise the team's week", "low"),
            ("ag5", "Draft the newsletter", "low"),
        ]
        let rows = work.enumerated().map { i, item in
            var when = calendar.date(byAdding: .day, value: -(i % 7), to: today)!.addingTimeInterval(TimeInterval(9 + i % 8) * 3_600)
            if when > .now { when = Date.now.addingTimeInterval(-TimeInterval(i + 1) * 900) }
            return task("wk\(4300 + i)", item.1, status: "done", agent: item.0, priority: item.2, completed: when)
        }
        return "[" + rows.joined(separator: ",") + "]"
    }

    private static var due: String {
        let calendar = Calendar.current
        guard let week = WeekRecap.nextWeek(now: .now, calendar: calendar) else { return "[]" }
        func day(_ offset: Int) -> String { WeekRecap.isoDay(calendar.date(byAdding: .day, value: offset, to: week.start)!, calendar: calendar) }
        return "[" + [
            task("wk4401", "Run Innovation Day", status: "todo", agent: "ag1", due: day(1)),
            task("wk4402", "Send the Q1 proposal to Harbour", status: "in_progress", agent: "ag4", due: day(0)),
            task("wk4403", "Launch the client portal beta", status: "todo", agent: "ag2", due: day(3)),
            task("wk4404", "Review the January budget", status: "todo", agent: "ag4", due: day(4)),
            task("wk4405", "Hire the support agent", status: "backlog", agent: nil, due: day(2)),
        ].joined(separator: ",") + "]"
    }

    private static var approvals: String {
        // Asked, then answered minutes or hours later: a median near 40 minutes, fastest 3.
        let waits: [TimeInterval] = [180, 900, 1_500, 2_100, 2_400, 3_000, 5_400, 14_400, 30_000]
        let rows = waits.enumerated().map { i, wait in
            let decided = Date.now.addingTimeInterval(-TimeInterval(i) * 50_000 - 600)
            let asked = decided.addingTimeInterval(-wait)
            return #"{"id":"apw\#(i)","companyId":"c1","type":"approve_ceo_strategy","status":"approved","createdAt":"\#(asked.formatted(.iso8601))","decidedAt":"\#(decided.formatted(.iso8601))","decidedByUserId":"u1"}"#
        }
        return "[" + rows.joined(separator: ",") + "]"
    }
}
#endif
