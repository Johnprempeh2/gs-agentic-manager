import Testing
@testable import GSAM

/// What VoiceOver reads on the Projects, Task map and Calendar screens.
@Suite struct ScreenAccessibilityTests {
    @Test func progressReadsDoneOfTotalThenEachPart() {
        let progress = TaskMap.Progress(done: 7, active: 5, blocked: 3, notStarted: 2)
        #expect(Spoken.progress(progress) == "7 of 17 done. 7 done, 5 in progress, 3 blocked, 2 not started")
    }

    @Test func progressLeavesOutEmptyPartsAndSaysWhenThereAreNoTasks() {
        #expect(Spoken.progress(TaskMap.Progress(done: 2, active: 0, blocked: 0, notStarted: 1)) == "2 of 3 done. 2 done, 1 not started")
        #expect(Spoken.progress(TaskMap.Progress()) == "No tasks yet")
    }

    @Test func countIsSingularForOne() {
        #expect(Spoken.count(1, "event") == "1 event")
        #expect(Spoken.count(3, "event") == "3 events")
        #expect(Spoken.count(0, "task") == "0 tasks")
    }

    @Test func taskCardReadsKeyTitleStatusOwnerAndWhatItWaitsOn() {
        var node = TaskMap.Node(id: "t1", identifier: "GRE-12", title: "Book the venue", status: "blocked")
        node.agentId = "ag1"
        node.blockedBy = ["t2", "t3"]
        #expect(node.spokenLabel(agent: "Everest", kids: 1, onPath: true, pinned: true)
            == "GRE-12, Book the venue, Blocked, Everest has it, waiting on 2 tasks, 1 sub-task, on the critical path, pinned")
    }

    @Test func taskCardSaysWhenAPersonOrNoOneHasIt() {
        var node = TaskMap.Node(id: "t1", identifier: nil, title: "Write the brief", status: "todo")
        #expect(node.spokenLabel(agent: nil) == "Write the brief, To do, no one has it yet")
        node.userId = "u1"
        #expect(node.spokenLabel(agent: nil) == "Write the brief, To do, a person has it")
    }

    @Test func finishedTaskDoesNotSayItWaits() {
        var node = TaskMap.Node(id: "t1", identifier: "GRE-1", title: "Old", status: "done")
        node.blockedBy = ["t2"]
        #expect(node.spokenLabel(agent: "Mica") == "GRE-1, Old, Done, Mica has it")
    }

    @Test func calendarEntryReadsTitleTimeAndCalendar() {
        #expect(EntryStyle.spoken(title: "Design review", kind: "Event", when: "Friday 18 December, 9:00 to 9:45", calendar: "Work", closed: false)
            == "Design review. Friday 18 December, 9:00 to 9:45. Work")
        #expect(EntryStyle.spoken(title: "Verify the deck", kind: "Task", when: "Due, Saturday 19 December", calendar: "Greatstone", closed: true)
            == "Verify the deck. Task. Done. Due, Saturday 19 December. Greatstone")
    }
}
