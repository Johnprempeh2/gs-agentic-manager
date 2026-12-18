import Foundation

/// Words VoiceOver reads, built from what the screen shows.
enum Spoken {
    /// "2 hours", "5 minutes": the largest unit, in full words.
    static func age(_ seconds: TimeInterval) -> String {
        Duration.seconds(max(60, seconds)).formatted(.units(allowed: [.days, .hours, .minutes], width: .wide, maximumUnitCount: 1))
    }

    /// "1 minute, 5 seconds" for a clock that runs, so it is read as a time and not "1 colon 05".
    static func clock(_ seconds: TimeInterval) -> String {
        Duration.seconds(max(0, seconds.rounded())).formatted(.units(allowed: [.hours, .minutes, .seconds], width: .wide))
    }
}

extension DecisionCard {
    /// One line for VoiceOver: what tapping yes does, to what, how risky,
    /// who asks and how long it has waited. The colour stripe's severity is
    /// otherwise not spoken. "Approve: Hire a designer, high risk, from Everest, waiting 2 hours".
    func spokenSummary(company: String? = nil, now: Date = .now) -> String {
        // A desk card cannot be decided here: name its kind, not a yes it has not got.
        let verb = atDesk == nil ? primaryAction?.label ?? kindLabel : kindLabel
        var parts = ["\(verb): \(title)", "\(severity.rawValue) risk"]
        if let by = waiting?.name ?? recommendation?.by?.name { parts.append("from \(by)") }
        if let company { parts.append("in \(company)") }
        parts.append("waiting \(Spoken.age(now.timeIntervalSince(waitingSinceOrActivity)))")
        return parts.joined(separator: ", ")
    }

    /// What is asked, why, and the agent's pick: read after the summary.
    var spokenDetail: String {
        var parts = [decision, "Why: \(why.text)"]
        if let recommendation, !recommendation.text.isEmpty {
            parts.append("\(recommendation.by?.name ?? "The agent") recommends: \(recommendation.text)")
        }
        return parts.joined(separator: ". ")
    }
}
