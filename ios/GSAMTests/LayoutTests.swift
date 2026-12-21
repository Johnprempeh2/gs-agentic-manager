import SwiftUI
import Testing
@testable import GSAM

/// The shared layout pieces: the picker, the section header, the Projects
/// tab's picker over its older states, and Desk's lighter card.
@MainActor @Suite struct LayoutTests {
    private enum Segment: Hashable { case one, two, three }

    /// A binding over a local value, as a screen's @State gives the picker.
    private final class Box<Value> {
        var value: Value
        init(_ value: Value) { self.value = value }
        var binding: Binding<Value> { Binding(get: { self.value }, set: { self.value = $0 }) }
    }

    private func picker(_ box: Box<Segment>) -> GSPicker<Segment> {
        GSPicker("Show", selection: box.binding, options: [.init(.one, "One"), .init(.two, "Two", count: 3), .init(.three, "Three")])
    }

    @Test func pickerSelectsTheTappedSegment() {
        let box = Box(Segment.one)
        let picker = picker(box)
        picker.select(.two)
        #expect(box.value == .two)
        picker.select(.three)
        #expect(box.value == .three)
    }

    @Test func pickingTheChosenSegmentAgainWritesNothing() {
        let box = Box(Segment.two)
        var writes = 0
        let picker = GSPicker("Show", selection: Binding(get: { box.value }, set: { box.value = $0; writes += 1 }),
                              options: [.init(.one, "One"), .init(.two, "Two")])
        picker.select(.two)
        #expect(writes == 0)
        picker.select(.one)
        #expect(writes == 1 && box.value == .one)
    }

    @Test func voiceOverReadsEachSegmentAsAButtonAndTheChosenOneSelected() {
        #expect(GSPicker<Segment>.traits(selected: true) == [.isButton, .isSelected])
        #expect(GSPicker<Segment>.traits(selected: false) == .isButton)
        #expect(!GSPicker<Segment>.traits(selected: false).contains(.isSelected))
        #expect(GSPicker<Segment>.spokenLabel(.init(.two, "Updates", count: 3)) == "Updates, 3")
        #expect(GSPicker<Segment>.spokenLabel(.init(.one, "Projects")) == "Projects")
    }

    @Test func sectionHeaderShowsItsCount() {
        #expect(GSSectionHeader.text("Deliverables", count: 6) == "Deliverables · 6")
        #expect(GSSectionHeader.text("Pinned", count: nil) == "Pinned")
    }

    @Test func spacingTokensFollowTheDirection() {
        #expect([GS.Space.xs, GS.Space.s, GS.Space.m, GS.Space.l, GS.Space.xl, GS.Space.xxl] == [4, 8, 12, 16, 24, 32])
        #expect(GS.Space.margin == 16 && GS.Space.section == 24 && GS.Radius.card == 20)
    }

    // MARK: Projects tab

    @Test func projectsPickerReadsTheOlderStates() {
        typealias Pick = ProjectsHome.Pick
        #expect(Pick(segment: .projects, section: .tasks) == .projects)
        #expect(Pick(segment: .projects, section: .updates) == .projects)
        #expect(Pick(segment: .myTasks, section: .tasks) == .tasks)
        #expect(Pick(segment: .myTasks, section: .updates) == .updates)
    }

    @Test func projectsPickerWritesTheOlderStates() {
        typealias Pick = ProjectsHome.Pick
        #expect(Pick.projects.segment == .projects && Pick.projects.section == nil)
        #expect(Pick.tasks.segment == .myTasks && Pick.tasks.section == .tasks)
        #expect(Pick.updates.segment == .myTasks && Pick.updates.section == .updates)
        // Every pick round-trips through the states a link sets.
        for pick in Pick.allCases {
            #expect(Pick(segment: pick.segment, section: pick.section ?? .tasks) == pick)
        }
        #expect(Pick.allCases.map(\.label) == ["Projects", "Tasks", "Updates"])
    }

    @Test func linksLandOnTheMatchingSegment() {
        func pick(_ link: DeepLink) -> ProjectsHome.Pick? {
            let route = HomeView.route(link, from: .today)
            guard let segment = route.projects else { return nil }
            return ProjectsHome.Pick(segment: segment, section: route.tasks ?? .tasks)
        }
        #expect(pick(.tasks) == .tasks)
        #expect(pick(.newTask) == .tasks)
        #expect(pick(.inbox) == .updates)
        #expect(pick(.projects) == .projects)
    }

    @Test func choosingProjectsKeepsWhereTasksWas() {
        typealias Pick = ProjectsHome.Pick
        #expect(Pick.projects.applied(segment: .myTasks, section: .updates) == (.projects, .updates))
        #expect(Pick.tasks.applied(segment: .projects, section: .updates) == (.myTasks, .tasks))
        #expect(Pick.updates.applied(segment: .projects, section: .tasks) == (.myTasks, .updates))
    }

    // MARK: Desk

    @Test func deskCardMetaIsOneLine() {
        #expect(DecisionCardView.metaLine(project: "Innovation Day", company: nil, waiting: "Waiting 2 hrs", kind: "Approval")
            == "Innovation Day · Waiting 2 hrs · Approval")
        #expect(DecisionCardView.metaLine(project: nil, company: "Greatstone", waiting: "Waiting 1 hr", kind: "Budget")
            == "Greatstone · Waiting 1 hr · Budget")
    }

    /// APP-53: the fade is solid from the top of the bars (Ask Everest, the
    /// tab bar, a composer) to the bottom, ramping in over the 24 pt above.
    @Test func scrollEdgeFadeIsSolidFromTheTopOfTheBars() {
        // 165 pt of bars under a 189 pt gradient: solid from 24 pt down.
        #expect(abs(ScrollEdgeFade.solidFrom(bars: 165) * (165 + GS.Space.xl) - GS.Space.xl) < 0.001)
        // No bars (a sheet with no home indicator): the ramp alone, solid only at the edge.
        #expect(ScrollEdgeFade.solidFrom(bars: 0) == 1)
        #expect(ScrollEdgeFade.solidFrom(bars: 0, ramp: 0) == 1)
    }
}
