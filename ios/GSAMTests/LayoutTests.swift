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

    /// Catch me up at the largest text size: never more than its share of the chat. A short one stays as tall as its words.
    @Test func catchMeUpLeavesRoomForTheChat() {
        func height(_ items: Int, _ size: DynamicTypeSize) -> CGFloat {
            // All different: the card leaves out what it has said already.
            let said = ["The deck stays at ten slides.", "Lunch is booked for forty people.", "Priya opens the workshop at noon.", "Nobody has tested the projector yet.", "A survey goes out on Friday."]
            let summary = ChatSummary(decided: Array(said.prefix(items)))
            let card = GSMaxHeight(limit: 420) { ChatCatchUpCard(phase: .ready(summary), onDismiss: {}) }.dynamicTypeSize(size)
            return UIHostingController(rootView: card).sizeThatFits(in: CGSize(width: 402, height: 874)).height
        }
        #expect(height(5, .accessibility5) == 420)
        #expect(height(1, .large) < 200)
        #expect(height(2, .large) > height(1, .large))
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

    /// At the largest text two choices stack; the row would run off the edge.
    @Test func twoChoicesStackWhenTheyDoNotFit() {
        func height(_ size: DynamicTypeSize) -> CGFloat {
            let picker = GSPicker("Who", selection: .constant(1), options: [.init(1, "The company's"), .init(2, "Only mine")]).environment(\.dynamicTypeSize, size)
            return UIHostingController(rootView: picker).sizeThatFits(in: CGSize(width: 340, height: 2000)).height
        }
        #expect(height(.accessibility5) > height(.large) * 2)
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
            == "Innovation Day\u{00A0}· Waiting 2 hrs\u{00A0}· Approval")
        #expect(DecisionCardView.metaLine(project: nil, company: "Greatstone", waiting: "Waiting 1 hr", kind: "Budget")
            == "Greatstone\u{00A0}· Waiting 1 hr\u{00A0}· Budget")
    }

    /// APP-53 and APP-54, checked on the pixels: what scrolls is readable right
    /// down to the ramp above the bars and hidden behind them to the bottom of
    /// the screen, also after the bars grow (reply chips over a message box).
    @Test func scrollEdgeFadeHidesOnlyWhatIsBehindTheBars() async throws {
        struct Screen: View {
            let bars: CGFloat
            var body: some View {
                ScrollView { Color(red: 1, green: 0, blue: 0).frame(height: 4000) }
                    .gsScrollEdgeFade()
                    .safeAreaInset(edge: .bottom, spacing: 0) { Color.clear.frame(height: bars) }
            }
        }
        let host = UIHostingController(rootView: Screen(bars: 60))
        let window = UIWindow(windowScene: try await PerfHarnessTests().windowScene())
        window.rootViewController = host
        window.makeKeyAndVisible()
        defer { window.isHidden = true; window.rootViewController = nil }

        /// Whether the scrolled red shows at full strength, `y` points down.
        func showsContent(_ y: CGFloat) -> Bool {
            var pixel = [UInt8](repeating: 0, count: 4)
            let context = CGContext(
                data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
            )
            let image = UIGraphicsImageRenderer(size: window.bounds.size).image { _ in
                window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
            }
            guard let context, let point = image.cgImage?.cropping(to: CGRect(x: 100 * image.scale, y: y * image.scale, width: 1, height: 1)) else { return false }
            context.draw(point, in: CGRect(x: 0, y: 0, width: 1, height: 1))
            return pixel[0] > 200 && pixel[1] < 60 && pixel[2] < 60
        }

        for height: CGFloat in [60, 154] {
            host.rootView = Screen(bars: height)
            let bottom = window.bounds.height
            let top = bottom - window.safeAreaInsets.bottom - height
            await eventually { showsContent(top - GS.Space.xl - 4) && !showsContent(top + 2) && !showsContent(bottom - 4) }
            #expect(showsContent(top - 120), "covered well above \(height) pt bars")
            #expect(showsContent(top - GS.Space.xl - 4), "covered above the ramp, \(height) pt bars")
            #expect(!showsContent(top + 2), "shows at the top of \(height) pt bars")
            #expect(!showsContent(top + height / 2), "shows behind \(height) pt bars")
            #expect(!showsContent(bottom - 4), "shows at the bottom of the screen, \(height) pt bars")
        }
    }

    /// APP-55: with a pinned row, the header is one height wherever the list
    /// is, so nothing at the top can move the list back and forth.
    /// The system's prominent button writes white on our lime in dark mode
    /// (TestFlight, 22 Dec 2026). Use `GSPrimaryButtonStyle`, or set the text colour.
    @Test func noSystemProminentButtonWithoutItsOwnTextColour() throws {
        let app = URL(filePath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appending(path: "GSAM")
        let files = try #require(FileManager.default.enumerator(at: app, includingPropertiesForKeys: nil))
        var swift = 0
        for case let file as URL in files where file.pathExtension == "swift" {
            swift += 1
            let lines = try String(contentsOf: file, encoding: .utf8).components(separatedBy: "\n")
            for (n, line) in lines.enumerated() where line.contains(".borderedProminent") || line.contains(".glassProminent") {
                let after = lines[n ..< min(n + 4, lines.count)].joined()
                #expect(after.contains("primaryForeground"), "\(file.lastPathComponent):\(n + 1)")
            }
        }
        #expect(swift > 50, "The app's source was not found")
    }

    /// The tide only moves outward, keeps its brightness in range and never
    /// jumps where an arc is recycled.
    @Test func theTideFlowsOutwardWithoutPopping() {
        #expect(TideField.arcs(at: nil) == TideField.arcs(at: nil))
        #expect(TideField.arcs(at: nil).contains { $0.crest > 0.5 }, "The still picture shows the crest")
        for step in 0 ..< 400 {
            let t = 820_000_000 + Double(step) / 20
            let now = TideField.arcs(at: t), next = TideField.arcs(at: t + 0.05)
            #expect(now.allSatisfy { (0 ... 1).contains($0.opacity) && (0 ... 1).contains($0.crest) })
            for arc in now where arc.reach < 0.98 {
                #expect(next.contains { $0.reach > arc.reach && $0.reach - arc.reach < 0.001 && abs($0.opacity - arc.opacity) < 0.08 })
            }
        }
    }

    @Test func aPinnedRowsHeaderKeepsOneHeightWhileScrolling() async throws {
        struct Screen: View {
            var body: some View {
                NavigationStack {
                    List(0 ..< 40, id: \.self) { Text("Row \($0)").frame(height: 60) }
                        .listStyle(.plain)
                        .gsScrollEdgeFade()
                        .gsScreen("Projects", subtitle: "3 unread", controls: {
                            GSPicker("Show", selection: .constant(0), options: [.init(0, "One"), .init(1, "Two")])
                        })
                }
            }
        }
        func list(in view: UIView) -> UICollectionView? {
            (view as? UICollectionView) ?? view.subviews.lazy.compactMap { list(in: $0) }.first
        }
        let window = UIWindow(windowScene: try await PerfHarnessTests().windowScene())
        window.rootViewController = UIHostingController(rootView: Screen())
        window.makeKeyAndVisible()
        defer { window.isHidden = true; window.rootViewController = nil }
        await eventually { list(in: window).map { $0.adjustedContentInset.top > 60 && $0.contentSize.height > 1000 } ?? false }
        let scroll = try #require(list(in: window))
        try await Task.sleep(for: .milliseconds(300))
        let atRest = scroll.adjustedContentInset.top
        for y in [400.0, 60, 0, -atRest / 2, -atRest, 200, -atRest] {
            scroll.setContentOffset(CGPoint(x: 0, y: y), animated: false)
            // Long enough for a title to collapse or grow, if it could.
            try await Task.sleep(for: .milliseconds(120))
            #expect(scroll.adjustedContentInset.top == atRest, "the header changed height with the list at \(y)")
            #expect(abs(scroll.contentOffset.y - y) < 1, "the list moved by itself at \(y)")
        }
    }

    /// A button that now does something else takes no tap for a moment, so a double tap cannot answer twice.
    @Test @MainActor func aChangedButtonWaitsForItsTap() async throws {
        final class Target: UIView {}
        struct Button: UIViewRepresentable {
            func makeUIView(context: Context) -> Target { Target() }
            func updateUIView(_ view: Target, context: Context) {}
        }
        struct Screen: View {
            let decision: String
            var body: some View { Button().frame(width: 200, height: 200).settles(on: decision) }
        }
        let host = UIHostingController(rootView: Screen(decision: "first"))
        let window = UIWindow(windowScene: try await PerfHarnessTests().windowScene())
        window.rootViewController = host
        window.makeKeyAndVisible()
        defer { window.isHidden = true; window.rootViewController = nil }
        var takesTap: Bool { window.hitTest(CGPoint(x: window.bounds.midX, y: window.safeAreaLayoutGuide.layoutFrame.midY), with: nil) is Target }

        await eventually { takesTap }
        #expect(takesTap)
        host.rootView = Screen(decision: "second")
        await eventually { !takesTap }
        #expect(!takesTap, "the second decision took a tap at once")
        await eventually { takesTap }
        #expect(takesTap, "the second decision never took a tap")
        // Drawn again with nothing changed, it stays ready.
        host.rootView = Screen(decision: "second")
        try await Task.sleep(for: .milliseconds(60))
        #expect(takesTap)
    }

    /// A big title shrinks for a long word, and only as far as it must.
    @Test @MainActor func aLongWordFitsTheLine() {
        #expect(GSBigTitle.fitting("Your week at Acme", size: 44, width: 350) == 44)
        #expect(GSBigTitle.fitting("Your week at\nInternational", size: 80, width: 0) == 80)
        let size = GSBigTitle.fitting("Your week at\nInternational", size: 80, width: 350)
        #expect(size < 80)
        #expect(size > 40)
        #expect(GSBigTitle.fitting("Your week at\nInternational", size: size, width: 350) == size)
    }
}
