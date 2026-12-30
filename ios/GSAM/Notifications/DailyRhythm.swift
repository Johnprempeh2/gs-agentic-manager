import Foundation
import UserNotifications

/// The few notification-centre calls the daily rhythm makes, so tests can fake them.
protocol RhythmNotificationCenter: AnyObject {
    func add(_ request: UNNotificationRequest) async throws
    func removePendingNotificationRequests(withIdentifiers identifiers: [String])
}

extension UNUserNotificationCenter: RhythmNotificationCenter {}

/// "Your briefing is ready" on weekday mornings and an optional evening wrap:
/// local notifications on this phone, set in Notifications settings. They have
/// their own identifiers (`gsam.rhythm.…`) and thread, apart from the
/// server's pushes, and each weekday has one stable identifier, so
/// rescheduling replaces and never adds a second.
enum DailyRhythm {
    enum Slot: String, CaseIterable, Sendable {
        case morning, evening

        var defaultMinutes: Int { self == .morning ? 8 * 60 : 18 * 60 }
        var onKey: String { "gsam.rhythm.\(rawValue).on" }
        var minutesKey: String { "gsam.rhythm.\(rawValue).minutes" }
        /// The briefing plays; the wrap opens Today.
        var link: DeepLink { self == .morning ? .briefing : .today }
        var title: String { self == .morning ? "Your briefing is ready" : "Your evening wrap" }
    }

    struct Setting: Equatable, Sendable {
        var on = false
        /// Minutes after midnight.
        var minutes: Int
    }

    /// What the teasers count, saved by the background refresh.
    struct Counts: Codable, Equatable, Sendable {
        var decisions = 0
        var working = 0
        var late = 0
        var finished = 0
        /// Today's Intelligence headline, when the company has it.
        var headline: String?
        var at: Date
    }

    static let threadId = "gsam.rhythm"
    static let countsKey = "gsam.rhythm.counts"
    /// Monday to Friday (Calendar weekday numbers).
    static let weekdays = 2 ... 6
    /// Counts older than this before a notification fires are not shown.
    static let freshFor: TimeInterval = 24 * 3600

    static func identifier(_ slot: Slot, weekday: Int) -> String { "gsam.rhythm.\(slot.rawValue).\(weekday)" }

    static var allIdentifiers: [String] {
        Slot.allCases.flatMap { slot in weekdays.map { identifier(slot, weekday: $0) } }
    }

    static func setting(_ slot: Slot, defaults: UserDefaults = .standard) -> Setting {
        Setting(on: defaults.bool(forKey: slot.onKey),
                minutes: defaults.object(forKey: slot.minutesKey) as? Int ?? slot.defaultMinutes)
    }

    // MARK: Teasers

    private static func count(_ n: Int, _ one: String, _ many: String) -> String { n == 1 ? "1 \(one)" : "\(n) \(many)" }

    /// "3 decisions wait, 2 agents working, 1 late task"; nil counts mean no data yet.
    static func morningBody(_ counts: Counts?) -> String {
        guard let counts else { return "Tap to hear your day" }
        let parts = [
            counts.decisions > 0 ? count(counts.decisions, "decision waits", "decisions wait") : nil,
            counts.working > 0 ? count(counts.working, "agent working", "agents working") : nil,
            counts.late > 0 ? count(counts.late, "late task", "late tasks") : nil,
        ].compactMap { $0 }
        if let headline = counts.headline {
            return "\(parts.isEmpty ? "Nothing waits on you" : parts.joined(separator: ", ")). In the news: \(headline)"
        }
        return parts.isEmpty ? "Nothing waits on you. Tap to hear your day" : parts.joined(separator: ", ")
    }

    /// "Today: 5 tasks finished, 2 decisions waiting."
    static func eveningBody(_ counts: Counts?) -> String {
        guard let counts else { return "Tap to see what got done today" }
        func n(_ value: Int, _ one: String, _ many: String) -> String { value == 0 ? "no \(many)" : count(value, one, many) }
        return "Today: \(n(counts.finished, "task finished", "tasks finished")), \(n(counts.decisions, "decision waiting", "decisions waiting"))."
    }

    // MARK: Scheduling

    /// One request per weekday for each slot that is on. A weekday's teaser
    /// uses `counts` only when they are fresh at its next fire time, so a
    /// Monday alert never reads out Friday's numbers.
    static func requests(
        morning: Setting, evening: Setting, counts: Counts?,
        now: Date = Date(), calendar: Calendar = .current
    ) -> [UNNotificationRequest] {
        var requests: [UNNotificationRequest] = []
        for (slot, setting) in [(Slot.morning, morning), (.evening, evening)] where setting.on {
            for weekday in weekdays {
                var parts = DateComponents()
                parts.weekday = weekday
                parts.hour = setting.minutes / 60
                parts.minute = setting.minutes % 60
                let trigger = UNCalendarNotificationTrigger(dateMatching: parts, repeats: true)
                let fires = calendar.nextDate(after: now, matching: parts, matchingPolicy: .nextTime) ?? now
                let fresh = counts.flatMap { fires.timeIntervalSince($0.at) <= freshFor ? $0 : nil }
                let content = UNMutableNotificationContent()
                content.title = slot.title
                content.body = slot == .morning ? morningBody(fresh) : eveningBody(fresh)
                content.sound = .default
                content.threadIdentifier = threadId
                content.userInfo = ["link": slot.link.url.absoluteString]
                content.kind = .update
                requests.append(UNNotificationRequest(identifier: identifier(slot, weekday: weekday), content: content, trigger: trigger))
            }
        }
        return requests
    }

    /// Clears every rhythm alert, then adds the ones that are on.
    static func reschedule(
        center: RhythmNotificationCenter = UNUserNotificationCenter.current(),
        defaults: UserDefaults = .standard, now: Date = Date(), calendar: Calendar = .current
    ) async {
        center.removePendingNotificationRequests(withIdentifiers: allIdentifiers)
        let saved = defaults.data(forKey: countsKey).flatMap { try? JSONDecoder().decode(Counts.self, from: $0) }
        for request in requests(morning: setting(.morning, defaults: defaults), evening: setting(.evening, defaults: defaults),
                                counts: saved, now: now, calendar: calendar) {
            try? await center.add(request)
        }
    }

    static func save(_ counts: Counts, defaults: UserDefaults = .standard) {
        defaults.set(try? JSONEncoder().encode(counts), forKey: countsKey)
    }

    /// After a background refresh: the late and finished tasks from each
    /// company's morning summary, saved with the decisions and workers, then
    /// the alerts rebuilt. A summary that fails counts nothing.
    static func refresh(client: GSAMClient, decisions: Int, working: Int, now: Date = Date()) async {
        var counts = Counts(decisions: decisions, working: working, at: now)
        let today = YourDayModel.isoDay(now)
        if let companies = try? await client.companies() {
            for company in companies {
                if counts.headline == nil, setting(.morning).on { counts.headline = await client.latestHeadline(companyId: company.id, now: now) }
                guard let summary = try? await client.morningSummary(companyId: company.id) else { continue }
                counts.late += summary.dueToday.items.filter { ($0.dueDate ?? today) < today }.count
                counts.finished += summary.finished.count
            }
        }
        save(counts)
        await reschedule(now: now)
    }
}
