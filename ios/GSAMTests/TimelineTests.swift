import Foundation
import Testing
@testable import GSAM

@MainActor
@Suite struct TimelineTests {
    var calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Europe/London")!
        return calendar
    }()

    func date(_ year: Int, _ month: Int, _ day: Int, hour: Int = 12) -> Date {
        calendar.date(from: DateComponents(year: year, month: month, day: day, hour: hour))!
    }

    /// 15 December 2026, midday.
    var now: Date { date(2026, 12, 15) }

    func item(start: Date, due: Date?, progress: Double?, done: Bool = false, title: String = "Innovation Day") -> TimelineItem {
        TimelineItem(id: title, title: title, start: start, due: due, progress: progress, isDone: done)
    }

    // MARK: Geometry

    @Test func dateToXAndClamping() {
        let scale = TimelineScale(origin: date(2026, 12, 1, hour: 0), days: 70, pointsPerDay: 6)
        #expect(scale.width == 420)
        #expect(scale.x(date(2026, 12, 1, hour: 0)) == 0)
        #expect(scale.x(date(2026, 12, 11, hour: 0)) == 60)
        #expect(scale.x(date(2026, 12, 1, hour: 12)) == 3)
        #expect(scale.x(date(2026, 11, 1)) == 0)
        #expect(scale.x(date(2027, 6, 1)) == 420)
        #expect(abs(scale.date(atX: 60).timeIntervalSince(date(2026, 12, 11, hour: 0))) < 1)
    }

    @Test func barsSpanStartToDueAndStayInBounds() {
        let scale = TimelineScale(origin: date(2026, 12, 1, hour: 0), days: 70, pointsPerDay: 6)
        let normal = scale.bar(item(start: date(2026, 12, 11, hour: 0), due: date(2026, 12, 21, hour: 0), progress: 0.5))
        #expect(normal.x == 60 && normal.width == 60)
        // Too short to hold the avatar: widened to the minimum.
        let short = scale.bar(item(start: date(2026, 12, 11, hour: 0), due: date(2026, 12, 12, hour: 0), progress: 0.5), minWidth: 30)
        #expect(short.x == 60 && short.width == 30)
        // At the far edge, the widened bar moves left rather than overflow.
        let edge = scale.bar(item(start: date(2027, 2, 8, hour: 0), due: date(2027, 2, 9, hour: 0), progress: 0.5), minWidth: 30)
        #expect(edge.x == 390 && edge.width == 30)
        // No target date: open to the end.
        let ongoing = scale.bar(item(start: date(2026, 12, 11, hour: 0), due: nil, progress: 0.5))
        #expect(ongoing.x == 60 && ongoing.width == 360)
        // A target date before the start does not draw backwards.
        let backwards = item(start: date(2026, 12, 21), due: date(2026, 12, 11), progress: 0.5)
        #expect(backwards.start == backwards.due)
    }

    @Test func scaleCoversItemsAndToday() {
        let items = [item(start: date(2026, 11, 2), due: date(2027, 3, 1), progress: nil)]
        let scale = TimelineScale.covering(items, now: now, pointsPerDay: 6, calendar: calendar)
        #expect(scale.origin <= date(2026, 10, 12))
        #expect(scale.x(date(2027, 3, 1)) < scale.width)
        #expect(scale.weeks.count == Int((Double(scale.days) / 7).rounded(.up)))
        #expect(scale.months(calendar: calendar).first == calendar.date(from: DateComponents(year: 2026, month: 11, day: 1)))
    }

    @Test func zoomPresetsAndNearest() {
        #expect(TimelineZoom.nearest(22) == .week)
        #expect(TimelineZoom.nearest(7) == .month)
        #expect(TimelineZoom.nearest(1.5) == .quarter)
        #expect(TimelineZoom.nearest(40) == .week)
    }

    // MARK: Status

    @Test func statuses() {
        let start = date(2026, 11, 15)
        // 60% done, a month left of two: on track.
        #expect(item(start: start, due: date(2027, 1, 15), progress: 0.6).status(now: now, calendar: calendar) == .onTrack)
        // 40% done, 5 of 35 days left (14%): at risk.
        #expect(item(start: start, due: date(2026, 12, 20), progress: 0.4).status(now: now, calendar: calendar) == .atRisk)
        // 60% done near the end: not at risk; nearly half time left at 10%: not at risk.
        #expect(item(start: start, due: date(2026, 12, 20), progress: 0.6).status(now: now, calendar: calendar) == .onTrack)
        #expect(item(start: start, due: date(2027, 1, 15), progress: 0.1).status(now: now, calendar: calendar) == .onTrack)
        // No tasks counts as nothing done.
        #expect(item(start: start, due: date(2026, 12, 20), progress: nil).status(now: now, calendar: calendar) == .atRisk)
        // Due 11 December, today the 15th: late by 4 days. Due today is not late.
        #expect(item(start: start, due: date(2026, 12, 11, hour: 0), progress: 0.9).status(now: now, calendar: calendar) == .late(days: 4))
        #expect(item(start: start, due: date(2026, 12, 15, hour: 0), progress: 0.9).status(now: now, calendar: calendar) == .onTrack)
        // Done wins, even past the date; so does all tasks done.
        #expect(item(start: start, due: date(2026, 12, 1), progress: 0.5, done: true).status(now: now, calendar: calendar) == .done)
        #expect(item(start: start, due: date(2026, 12, 1), progress: 1).status(now: now, calendar: calendar) == .done)
        // No target date can't be late.
        #expect(item(start: start, due: nil, progress: 0).status(now: now, calendar: calendar) == .onTrack)
        #expect(TimelineItem.Status.late(days: 1).label == "Late by 1 day")
        #expect(TimelineItem.Status.late(days: 4).label == "Late by 4 days")
    }

    @Test func buildsFromProjectsAndGoals() throws {
        let decoder = GSAMClient.decoder
        let projects = try decoder.decode([WSProject].self, from: Data(#"""
        [{"id":"p1","name":"App","status":"completed","targetDate":"2027-01-22","createdAt":"2026-11-01T10:00:00.000Z","taskCount":4,"doneTaskCount":4,"leadAgentId":"ag1","color":"#6366f1"},
         {"id":"p2","name":"Gone","status":"cancelled"}]
        """#.utf8))
        let built = try #require(TimelineItem(project: projects[0]))
        #expect(built.isDone && built.agentId == "ag1" && built.colorHex == "#6366f1" && built.progress == 1)
        #expect(built.start == ISO8601.parse("2026-11-01T10:00:00.000Z"))
        #expect(TimelineItem(project: projects[1]) == nil)

        let goals = try decoder.decode([WSGoal].self, from: Data(#"""
        [{"id":"g1","title":"Win","status":"active","baselineDate":"2026-10-01","createdAt":"2026-11-01T10:00:00.000Z","ownerAgentId":"ag2","progress":{"percent":40}}]
        """#.utf8))
        let goal = try #require(TimelineItem(goal: goals[0]))
        #expect(goal.start == WSDay.date("2026-10-01") && goal.agentId == "ag2" && goal.due == nil && goal.progress == 0.4)
    }

    // MARK: Summary

    @Test func summaryCounts() {
        let start = date(2026, 11, 15)
        let items = [
            item(start: start, due: date(2027, 1, 15), progress: 0.6),
            item(start: start, due: nil, progress: 0.2),
            item(start: start, due: date(2026, 12, 20), progress: 0.4),
            item(start: start, due: date(2026, 12, 11), progress: 0.9),
            item(start: start, due: date(2026, 12, 1), progress: 0.2),
            item(start: start, due: date(2026, 12, 1), progress: 1, done: true),
        ]
        #expect(TimelineSummary(items, now: now, calendar: calendar) == TimelineSummary(onTrack: 2, atRisk: 1, late: 2, done: 1))
        #expect(TimelineSummary([], now: now) == TimelineSummary())
    }

    // MARK: Accessibility

    @Test func accessibilityLabels() {
        let uk = Locale(identifier: "en_GB")
        let start = date(2026, 11, 15)
        #expect(item(start: start, due: date(2026, 12, 30), progress: 0.6).accessibilityLabel(now: now, locale: uk, calendar: calendar)
            == "Innovation Day, 60% done, due 30 December, on track")
        #expect(item(start: start, due: date(2027, 1, 15), progress: 0.6).accessibilityLabel(now: now, locale: uk, calendar: calendar)
            == "Innovation Day, 60% done, due 15 January 2027, on track")
        #expect(item(start: start, due: date(2026, 12, 11), progress: 0.9).accessibilityLabel(now: now, locale: uk, calendar: calendar)
            == "Innovation Day, 90% done, due 11 December, late by 4 days")
        #expect(item(start: start, due: date(2026, 12, 20), progress: nil).accessibilityLabel(now: now, locale: uk, calendar: calendar)
            == "Innovation Day, no tasks yet, due 20 December, at risk")
        #expect(item(start: start, due: nil, progress: 0.25, title: "Ops").accessibilityLabel(now: now, locale: uk, calendar: calendar)
            == "Ops, 25% done, no target date")
        #expect(item(start: start, due: nil, progress: 1, done: true, title: "Ops").accessibilityLabel(now: now, locale: uk, calendar: calendar)
            == "Ops, 100% done, no target date, done")
    }
}
