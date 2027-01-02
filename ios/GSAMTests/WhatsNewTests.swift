import Foundation
import Testing
@testable import GSAM

@Suite struct WhatsNewTests {
    func entry(_ build: Int, _ title: String = "") -> WhatsNew.Entry {
        WhatsNew.Entry(build: build, symbol: "star", title: title.isEmpty ? "B\(build)" : title, detail: "d", link: nil)
    }

    @Test func theCopySaysDeviceNotIPhone() {
        // The app also runs on iPad: no entry should name one device.
        for entry in WhatsNew.all {
            #expect(!entry.title.contains("iPhone"), "\(entry.id)")
            #expect(!entry.detail.contains("iPhone"), "\(entry.id)")
        }
    }

    @Test func anUpdateShowsOnceThenNothing() {
        let defaults = UserDefaults.fresh
        defaults.set(57, forKey: WhatsNew.lastSeenKey)
        let entries = [entry(59), entry(58), entry(57), entry(56)]

        #expect(WhatsNew.toShow(current: 59, defaults: defaults, entries: entries).map(\.build) == [59, 58])
        #expect(defaults.integer(forKey: WhatsNew.lastSeenKey) == 59)
        #expect(WhatsNew.toShow(current: 59, defaults: defaults, entries: entries).isEmpty)
    }

    @Test func aFreshInstallShowsNothingAndStoresTheBuild() {
        let defaults = UserDefaults.fresh
        #expect(WhatsNew.toShow(current: 59, defaults: defaults, entries: [entry(59)]).isEmpty)
        #expect(defaults.integer(forKey: WhatsNew.lastSeenKey) == 59)
    }

    @Test func theSameBuildOrAnOlderOneShowsNothing() {
        let defaults = UserDefaults.fresh
        defaults.set(59, forKey: WhatsNew.lastSeenKey)
        #expect(WhatsNew.toShow(current: 59, defaults: defaults, entries: [entry(59)]).isEmpty)
        #expect(WhatsNew.toShow(current: 58, defaults: defaults, entries: [entry(58)]).isEmpty)
        #expect(defaults.integer(forKey: WhatsNew.lastSeenKey) == 59)
    }

    @Test func someoneWhoUsedAnOlderBuildSeesThisBuild() {
        // No record yet, but the tour is done: an update, not a fresh install.
        let defaults = UserDefaults.fresh
        defaults.set(true, forKey: Tour.seenKey)
        #expect(WhatsNew.toShow(current: 60, defaults: defaults, entries: [entry(60), entry(59)]).map(\.build) == [60])
    }

    @Test func onlyAfterTheLastSeenNewestFirstAtMostSix() {
        let defaults = UserDefaults.fresh
        defaults.set(40, forKey: WhatsNew.lastSeenKey)
        // Out of order on purpose; two in build 50 keep their written order.
        let entries = [entry(41), entry(50, "first"), entry(39), entry(45), entry(50, "second"), entry(48), entry(44), entry(61), entry(43)]

        let shown = WhatsNew.toShow(current: 60, defaults: defaults, entries: entries)

        #expect(shown.map(\.title) == ["first", "second", "B48", "B45", "B44", "B43"])
    }

    /// The list once stood still for 90 builds, and nobody was told a thing.
    @Test func theRealListKeepsUpWithTheApp() {
        #expect(UpdateLog.all[0].id - WhatsNew.all[0].build <= 10, "Add the best of the latest builds to What's new")
        let defaults = UserDefaults.fresh
        defaults.set(186, forKey: WhatsNew.lastSeenKey)
        #expect(WhatsNew.toShow(current: 187, defaults: defaults).map(\.build) == [182, 176, 175, 170, 165, 159])
        #expect(WhatsNew.toShow(current: 188, defaults: defaults).isEmpty)
    }

    @Test func theRealListIsNewestFirstWithShortCopy() {
        let builds = WhatsNew.all.map(\.build)
        #expect(builds == builds.sorted(by: >))
        #expect(builds.allSatisfy { (40...UpdateLog.all[0].id).contains($0) })
        #expect(Set(WhatsNew.all.map(\.id)).count == WhatsNew.all.count)
        for entry in WhatsNew.all {
            #expect(entry.title.count <= 40, "\(entry.title)")
            #expect(entry.detail.count <= 100, "\(entry.detail)")
        }
        // Every link in this list and in the update log opens a page.
        let news = WhatsNew.all.map { entry -> (String, DeepLink?) in
            guard case let .link(link) = entry.link else { return (entry.title, nil) }
            return (entry.title, link)
        }
        let log = UpdateLog.all.map { ($0.headline, $0.tryIt) }
        let pages = SettingsCatalog.all.map { "gsam://settings/\($0.id)" } + AppPage.allCases.map { "gsam://page/\($0.rawValue)" }
        for case let (title, .open(href)?) in news + log { #expect(pages.contains(href), "\(title) opens no page: \(href)") }
        let groups = WhatsNew.byBuild(upTo: UpdateLog.all[0].id)
        #expect(groups.map(\.build) == groups.map(\.build).sorted(by: >))
        #expect(groups.flatMap(\.entries).count == WhatsNew.all.count)
    }
}
