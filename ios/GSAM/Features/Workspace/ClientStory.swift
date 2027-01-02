import SwiftUI

// What GSAM knows about a client beyond who they are: the work linked to
// their deals, and the calls, notes, emails and files their CRM brought in.
// A client's page shows all of it, a deal's page its own part.

/// A client's history, or one deal's (which has no `cases` and no `lastContactAt`).
struct WSClientHistory: Decodable, Equatable, Sendable {
    var cases: [WSClientDeal]?
    var lastContactAt: Date?
    var timeline: [WSContactEntry]?
    var files: [WSContactFile]?

    /// What was said and done, newest first. A stage or a field that changed is the deal's own history.
    var contact: [WSContactEntry] { (timeline ?? []).filter { !["stage_change", "field_change"].contains($0.kind) } }

    /// The work linked to any of the deals, each once.
    var work: WSLinkedWork {
        var seen: Set<String> = []
        return WSLinkedWork(projects: (cases ?? []).flatMap { $0.projects ?? [] }.filter { seen.insert($0.id).inserted },
                            tasks: (cases ?? []).flatMap { $0.tasks ?? [] }.filter { seen.insert($0.id).inserted })
    }
}

struct WSContactEntry: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    var source: String?
    let kind: String
    var activityType: String?
    var subject: String?
    var body: String?
    var occurredAt: Date?
    var durationMinutes: Int?
    var done: Bool?
    var ownerName: String?
    var contactName: String?
    var caseId: String?

    /// "call" for a call, and for an activity that was one.
    private var type: String { (kind == "activity" ? activityType.flatMap(CreateCheck.optional) ?? kind : kind).lowercased() }
    var typeLabel: String { WSDealDetailView.humanize(type) }
    var title: String { subject.flatMap(CreateCheck.optional) ?? typeLabel }
    /// Written in GSAM, so it can be removed here; a CRM owns what it brought in.
    var isOurs: Bool { source == "gsam" }
    var isPlanned: Bool { kind == "activity" && done != true }

    var symbol: String { Self.symbol(type) }

    static func symbol(_ type: String) -> String {
        switch type {
        case "call": "phone"
        case "email": "envelope"
        case "note": "note.text"
        case "meeting", "lunch": "person.2"
        case "task", "deadline": "checklist"
        default: "calendar"
        }
    }

    /// "Call · 12 Dec 2026 · 15 min · Ben with Dana Ellis"
    var detail: String {
        let people = [ownerName, contactName.map { "with \($0)" }].compactMap { $0 }.joined(separator: " ")
        return [title == typeLabel ? nil : typeLabel, isPlanned ? "Planned" : nil, occurredAt?.formatted(date: .abbreviated, time: isPlanned ? .shortened : .omitted),
                durationMinutes.flatMap { $0 > 0 ? "\($0) min" : nil }, CreateCheck.optional(people)]
            .compactMap { $0 }.joined(separator: " · ")
    }

    /// What a task made from it starts with: where it comes from, then what was said.
    func brief(client: String) -> String {
        let who = contactName.map { type == "note" ? " about \($0)" : " with \($0)" } ?? ""
        let from = ["From: \(type)\(who)", client, occurredAt?.formatted(date: .abbreviated, time: .omitted)].compactMap { $0 }.joined(separator: ", ")
        return [from, [subject, body].compactMap { $0.flatMap(CreateCheck.optional) }.joined(separator: "\n")].filter { !$0.isEmpty }.joined(separator: "\n\n")
    }

    func matches(_ words: String) -> Bool {
        words.isEmpty || [title, detail, body ?? ""].contains { $0.localizedStandardContains(words) }
    }
}

struct WSContactFile: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let name: String
    var contentType: String?
    var byteSize: Int?
    var addedAt: Date?
    /// GSAM's own copy; without one, `remoteUrl` is where the CRM keeps it.
    var contentPath: String?
    var remoteUrl: String?

    var attachment: ChatAttachment? {
        contentPath.map { ChatAttachment(id: id, issueCommentId: nil, contentType: contentType ?? "", byteSize: byteSize, originalFilename: name, contentPath: $0) }
    }

    var webURL: URL? { remoteUrl.flatMap(URL.init(string:)).flatMap { ["https", "http"].contains($0.scheme?.lowercased()) ? $0 : nil } }

    var detail: String {
        [addedAt?.formatted(date: .abbreviated, time: .omitted), byteSize.map { Int64($0).formatted(.byteCount(style: .file)) },
         contentPath == nil ? (webURL == nil ? "Not copied into GSAM" : "Opens on the web") : nil].compactMap { $0 }.joined(separator: " · ")
    }
}

struct WSLinkedWork: Equatable, Sendable {
    struct Project: Decodable, Equatable, Identifiable, Sendable {
        let id: String
        let name: String
        var status: String?
    }

    struct Task: Decodable, Equatable, Identifiable, Sendable {
        let id: String
        var identifier: String?
        let title: String
        let status: String

        var isOpen: Bool { !["done", "cancelled"].contains(status) }
    }

    var projects: [Project] = []
    var tasks: [Task] = []

    var isEmpty: Bool { projects.isEmpty && tasks.isEmpty }
}

extension GSAMClient {
    /// A client's deals, finished ones too, with the work and the contact around them.
    func wsClientHistory(companyId: String, id: String) async throws -> WSClientHistory {
        try await send("GET", "/api/companies/\(companyId)/organisations/\(id)/history")
    }

    /// The calls, notes and files on one deal. An older server has none to give.
    func wsDealHistory(id: String) async throws -> WSClientHistory {
        do {
            return try await send("GET", "/api/cases/\(id)/crm-history")
        } catch GSAMError.server(status: 404, _) {
            return WSClientHistory()
        }
    }

    func wsDealWork(id: String) async throws -> WSLinkedWork {
        struct TaskLink: Decodable { let issue: WSLinkedWork.Task }
        struct ProjectLink: Decodable { let project: WSLinkedWork.Project }
        async let tasks: [TaskLink] = send("GET", "/api/cases/\(id)/issue-links")
        async let projects: [ProjectLink] = send("GET", "/api/cases/\(id)/project-links")
        return try await WSLinkedWork(projects: projects.map(\.project), tasks: tasks.map(\.issue))
    }
}

// MARK: Rows

/// Projects, then tasks, open ones first.
struct WSWorkRows: View {
    let work: WSLinkedWork
    let prefix: String?
    let open: (AppLink) -> Void
    @State private var showsAll = false

    var body: some View {
        ForEach(work.projects) { project in
            let parts = WSProject.parts(of: project.status)
            row(project.name, "Project · \(parts.label)", "folder", GS.primary) { open(.project(prefix: prefix, id: project.id)) }
        }
        let tasks = work.tasks.filter(\.isOpen) + work.tasks.filter { !$0.isOpen }
        ForEach(showsAll ? tasks : Array(tasks.prefix(5))) { task in
            row(task.title, [task.identifier, TaskItem.statusLabel(task.status)].compactMap { $0 }.joined(separator: " · "),
                TaskItem.statusSymbol(task.status), GS.status(task.status)) { open(.task(prefix: prefix, id: task.identifier ?? task.id)) }
        }
        if !showsAll, tasks.count > 5 { WSMoreRow(title: "All \(tasks.count) tasks") { showsAll = true } }
    }

    private func row(_ title: String, _ detail: String, _ symbol: String, _ color: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            SettingsChevron { WSStoryLabel(title: title, detail: detail, symbol: symbol, color: color) }
        }
        .buttonStyle(.plain)
    }
}

/// The newest three, and the way to the rest.
struct WSContactRows: View {
    let name: String
    let entries: [WSContactEntry]
    /// Nil on a deal with no client: they can only be read.
    let place: WSContactPlace?
    @Binding var taskFrom: WSContactEntry?

    var body: some View {
        ForEach(entries.prefix(3)) { WSContactEntryRow(entry: $0, place: place, taskFrom: $taskFrom) }
        if entries.count > 3 {
            NavigationLink { WSContactPage(name: name, entries: entries, place: place) } label: { WSMoreRow.label("See all \(entries.count)") }.buttonStyle(.plain)
        }
    }
}

struct WSContactFileRows: View {
    let files: [WSContactFile]
    /// The page's own, with its `.filePreview`: one for all the rows.
    @Binding var opening: ChatAttachment?
    @State private var showsAll = false
    @Environment(\.openURL) private var openURL

    var body: some View {
        ForEach(showsAll ? files : Array(files.prefix(3))) { file in
            Button {
                if let copy = file.attachment { opening = copy } else if let url = file.webURL { openURL(url) }
            } label: {
                WSStoryLabel(title: file.name, detail: file.detail, symbol: file.attachment?.fileSymbol ?? "link", color: GS.primary)
            }
            .buttonStyle(.plain)
            .disabled(file.attachment == nil && file.webURL == nil)
        }
        if !showsAll, files.count > 3 { WSMoreRow(title: "All \(files.count) files") { showsAll = true } }
    }
}

/// A long note shows its start; a tap opens the rest.
struct WSContactEntryRow: View {
    let entry: WSContactEntry
    let place: WSContactPlace?
    @Binding var taskFrom: WSContactEntry?
    @State private var isOpen = false
    @State private var asks = false
    @State private var isRemoving = false
    @State private var failure: String?

    private var text: String { (entry.body ?? "").trimmed }
    private var isLong: Bool { text.count > 140 || text.filter(\.isNewline).count > 2 }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .top, spacing: 4) {
                if isLong {
                    Button { withAnimation(.snappy) { isOpen.toggle() } } label: { label }
                        .buttonStyle(.plain)
                        .accessibilityHint(isOpen ? "Shows less" : "Shows all of it")
                } else {
                    label
                }
                if let place { more(place) }
            }
            if let failure { Text(failure).font(GS.font(.footnote)).foregroundStyle(GS.destructive) }
        }
    }

    private func more(_ place: WSContactPlace) -> some View {
        Menu {
            Button("Make a task", systemImage: "checklist") { taskFrom = entry }
            if entry.isOurs { Button("Remove", systemImage: "trash", role: .destructive) { asks = true } }
        } label: {
            Image(systemName: "ellipsis").foregroundStyle(GS.mutedForeground)
                .frame(width: GS.Size.control, height: GS.Size.control)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(isRemoving)
        .accessibilityLabel("More for \(entry.title)")
        .confirmationDialog("Remove this \(entry.typeLabel.lowercased())?", isPresented: $asks, titleVisibility: .visible) {
            Button("Remove", role: .destructive) {
                Task { _ = await attempt($isRemoving, $failure) { try await place.remove(entry) } }
            }
        } message: { Text("It goes from the client\u{2019}s page for everyone. This cannot be undone.") }
    }

    private var label: some View {
        VStack(alignment: .leading, spacing: 4) {
            WSStoryLabel(title: entry.title, detail: entry.detail, symbol: entry.symbol, color: entry.isPlanned ? GS.primary : GS.mutedForeground)
            if !text.isEmpty {
                Group {
                    if isOpen { RichTextView(blocks: RichText.blocks(text)) } else { Text(CatchUp.plainText(text)).font(GS.font(.subheadline)).lineLimit(isLong ? 3 : nil) }
                }
                    .foregroundStyle(GS.foreground)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.leading, 34)
            }
            if isLong {
                Text(isOpen ? "Show less" : "Show more").font(GS.font(.footnote, .semibold)).foregroundStyle(GS.primary).padding(.leading, 34)
                    .accessibilityHidden(true)
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

private struct WSStoryLabel: View {
    let title: String
    let detail: String
    let symbol: String
    let color: Color

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: symbol).font(.subheadline).foregroundStyle(color).frame(minWidth: 24).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.foreground)
                if !detail.isEmpty { Text(detail).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground) }
            }
            .multilineTextAlignment(.leading)
            .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, minHeight: GS.Size.control, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}

private struct WSMoreRow: View {
    let title: String
    let action: () -> Void

    var body: some View { Button(action: action) { Self.label(title) }.buttonStyle(.plain) }

    static func label(_ title: String) -> some View {
        Text(title).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.primary)
            .frame(maxWidth: .infinity, minHeight: GS.Size.control, alignment: .leading)
            .contentShape(Rectangle())
    }
}

// MARK: All of it

/// Every call, note and email, with a search: "when did we last talk about the venue?"
private struct WSContactPage: View {
    let name: String
    let entries: [WSContactEntry]
    let place: WSContactPlace?
    /// Its own, not the page's below: a page that is covered cannot open a sheet.
    @State private var taskFrom: WSContactEntry?
    @State private var openLink: AppLink?
    @State private var search = ""
    @FocusState private var searchFocused: Bool

    var body: some View {
        if let place {
            // Over it, not pushed: this page is not on the stack's own path, so a pushed one would replace it.
            list.appLink($openLink, session: place.session, onSessionEnded: place.onSessionEnded)
        } else {
            list
        }
    }

    @ViewBuilder
    private var list: some View {
        let found = entries.filter { $0.matches(search.trimmed) }
        List {
            SearchField(text: $search, prompt: "Search calls, notes and emails", focused: $searchFocused)
                .padding(.horizontal, 16)
                .wsHeaderRow()
            if found.isEmpty { GSNoMatch(title: "Nothing matches", message: "Try another word.") }
            ForEach(found) { entry in
                WSContactEntryRow(entry: entry, place: place, taskFrom: $taskFrom)
                    .padding(16)
                    .background(RoundedRectangle(cornerRadius: 18, style: .continuous).fill(GS.card))
                    .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(GS.border))
                    .wsRow()
                    .listRowSeparator(.hidden)
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .scrollDismissesKeyboard(.immediately)
        .gsTopGlow(height: 420)
        .navigationTitle(name)
        .navigationBarTitleDisplayMode(.inline)
        .makesTask(from: $taskFrom, place: place, openLink: $openLink)
    }
}
