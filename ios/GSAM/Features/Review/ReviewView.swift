import PDFKit
import QuickLook
import SwiftUI

/// Reviewing a deliverable, full screen: the work itself, who made it and
/// what they say about it, then Approve or Request changes as the website
/// sends them. `onDone` hears the toast to show once the screen is gone.
struct ReviewView: View {
    @State var model: ReviewModel
    var onDone: (String) -> Void = { _ in }
    @Environment(\.dismiss) private var dismiss
    @State private var gate = DecisionGate()
    @State private var asksChanges = false
    @State private var quickLook: URL?
    @State private var link: AppLink?
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    header
                    note
                    // Pictures alone need no empty box above them.
                    if model.deliverable != nil || model.isLoading || model.workProduct != nil || model.screenshots.isEmpty {
                        preview
                    }
                    screenshots
                }
                .padding(16)
                .padding(.bottom, 24)
            }
            // A page, not a banner, on iPad: the document stays centred and readable.
            .gsReadableWidth(Adaptive.documentWidth)
            .background(GS.background)
            .navigationTitle("Review")
            .pageLink(model.title, model.deliverable.map { "deliverables?open=\($0.id)" }, company: model.company, shares: false)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close") { dismiss() }
                }
                if let file = model.file {
                    ToolbarItem(placement: .primaryAction) {
                        Button { quickLook = file } label: {
                            Label("Open full screen", systemImage: "arrow.up.left.and.arrow.down.right")
                        }
                    }
                }
            }
            .safeAreaInset(edge: .bottom) {
                verdictBar.frame(maxWidth: Adaptive.documentWidth)
            }
        }
        .environment(\.gsamClient, model.session.client)
        .task { await model.load() }
        .quickLookPreview($quickLook)
        .appLink($link, session: model.session, onSessionEnded: model.onSessionEnded)
        .decisionGate(gate)
        .sheet(isPresented: $asksChanges) {
            RequestChangesSheet(
                label: model.card?.requestChangesAction?.input?.label ?? "What must change",
                description: model.card?.requestChangesAction?.description ?? "",
                isSending: model.working
            ) { note in
                Task {
                    if await model.requestChanges(note: note) {
                        asksChanges = false
                        finish("Changes requested. \(model.agentName ?? "The agent") is woken.")
                    }
                }
            }
        }
        .alert("Not done", isPresented: Binding(get: { model.actionError != nil }, set: { if !$0 { model.actionError = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(model.actionError ?? "")
        }
        .sensoryFeedback(.warning, trigger: model.actionError) { _, new in new != nil }
    }

    // MARK: Parts

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            if let task = model.taskTitle {
                Button { link = model.taskHref.map { AppLink(href: $0, server: model.session.client.baseURL) } } label: {
                    Label(task, systemImage: "checkmark.circle")
                        .font(GS.font(.footnote, .semibold))
                        .foregroundStyle(GS.primary)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                }
                .buttonStyle(.plain)
                .accessibilityHint("Opens the task")
            }
            Text(model.title)
                .font(GS.font(size: 22, .bold, relativeTo: .title2))
                .foregroundStyle(GS.foreground)
            HStack(spacing: 8) {
                if let agent = model.agentName {
                    Label(agent, systemImage: "person.crop.circle")
                }
                if let version = model.versionLabel {
                    Text(version)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 2)
                        .background(Capsule().fill(GS.limeWash))
                }
                if let kind = model.deliverable?.kind {
                    Text(WSDeliverable.kindLabel(kind))
                }
            }
            .font(GS.font(.caption, .medium))
            .foregroundStyle(GS.mutedForeground)
        }
    }

    /// What the agent says about it; with nothing said, a warning before Approve (as the website).
    @ViewBuilder
    private var note: some View {
        if let text = model.agentNote {
            VStack(alignment: .leading, spacing: 4) {
                Text("\(model.agentName ?? "The agent") says")
                    .font(GS.font(.caption2, .bold))
                    .textCase(.uppercase)
                    .tracking(0.8)
                    .foregroundStyle(GS.mutedForeground)
                Text(text)
                    .font(GS.font(.subheadline))
                    .foregroundStyle(GS.foreground)
                    .textSelection(.enabled)
            }
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(GS.card))
            .overlay(alignment: .leading) { Rectangle().fill(GS.primary).frame(width: 3) }
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        } else if model.canDecide, !model.isLoading {
            Label("No summary from the agent. Check the work before you approve.", systemImage: "exclamationmark.circle")
                .font(GS.font(.subheadline))
                .foregroundStyle(GS.foreground)
                .padding(12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(GS.muted))
        }
    }

    @ViewBuilder
    private var preview: some View {
        let frame = RoundedRectangle(cornerRadius: 14, style: .continuous)
        Group {
            if let error = model.previewError {
                placeholder("Could not load the file", symbol: "exclamationmark.triangle", detail: error)
            } else if let item = model.deliverable {
                switch item.previewKind {
                case .link:
                    openButton("Open the site", symbol: "safari") { link = item.url.map { .web($0) } }
                case .pdf:
                    if let file = model.file { PDFPreview(url: file).frame(height: 560) } else { loading }
                case .image:
                    if let file = model.file, let image = UIImage(contentsOfFile: file.path()) {
                        Image(uiImage: image).resizable().scaledToFit().accessibilityLabel(item.title)
                    } else { loading }
                case .markdown:
                    if let text = model.fileText { MarkdownDocument(text: text).padding(16) } else { loading }
                case .text:
                    if let text = model.fileText {
                        Text(text)
                            .font(.system(.footnote, design: .monospaced))
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(16)
                    } else { loading }
                case .other:
                    if let file = model.file {
                        openButton("Open \(item.originalFilename ?? item.title)", symbol: item.fileSymbol) { quickLook = file }
                    } else if item.openPath == nil {
                        placeholder("No file to show", symbol: "doc", detail: "Open the task to see the work.")
                    } else { loading }
                }
            } else if model.isLoading {
                loading
            } else if let product = model.workProduct {
                openButton(product.type == "pull_request" ? "Pull request: \(product.title)" : "Result: \(product.title)", symbol: "link") {
                    link = AppLink(href: product.url, server: model.session.client.baseURL)
                }
            } else {
                placeholder("No file was handed over", symbol: "doc", detail: "Open the task to see the work.")
            }
        }
        .frame(maxWidth: .infinity)
        .background(frame.fill(GS.card))
        .overlay(frame.strokeBorder(GS.border))
        .clipShape(frame)
    }

    /// The task's screenshots, for context on the decision; a tap opens one full screen.
    @ViewBuilder
    private var screenshots: some View {
        if !model.screenshots.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text(model.screenshots.count == 1 ? "Screenshot" : "\(model.screenshots.count) screenshots")
                    .font(GS.font(.caption2, .bold))
                    .textCase(.uppercase)
                    .tracking(0.8)
                    .foregroundStyle(GS.mutedForeground)
                FileGallery(files: model.screenshots)
            }
        }
    }

    private var loading: some View {
        ProgressView().frame(maxWidth: .infinity, minHeight: 240)
    }

    private func placeholder(_ title: String, symbol: String, detail: String) -> some View {
        VStack(spacing: 8) {
            Image(systemName: symbol).font(.largeTitle).foregroundStyle(GS.mutedForeground)
            Text(title).font(GS.font(.headline)).foregroundStyle(GS.foreground)
            Text(detail).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground).multilineTextAlignment(.center)
        }
        .padding(24)
        .frame(maxWidth: .infinity, minHeight: 240)
    }

    private func openButton(_ title: String, symbol: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 10) {
                Image(systemName: symbol).font(.system(size: 40)).foregroundStyle(GS.primary)
                Text(title).font(GS.font(.headline)).foregroundStyle(GS.foreground).multilineTextAlignment(.center)
            }
            .padding(24)
            .frame(maxWidth: .infinity, minHeight: 240)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    /// Request changes and Approve, on glass at the bottom; a note when nothing waits on John.
    @ViewBuilder
    private var verdictBar: some View {
        if let card = model.card, model.canDecide {
            // Stacked at accessibility sizes, so neither label breaks mid-word.
            let row = typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(spacing: 10)) : AnyLayout(HStackLayout(spacing: 10))
            row {
                if card.requestChangesAction != nil {
                    Button { asksChanges = true } label: {
                        Text("Request changes")
                            .font(GS.font(.subheadline, .semibold))
                            .foregroundStyle(GS.foreground)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GS.border))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                }
                if card.approveAction != nil {
                    Button(action: approve) {
                        HStack(spacing: 6) {
                            if model.working { ProgressView().tint(GS.primaryForeground) }
                            Text(card.approveAction?.label ?? "Approve")
                        }
                        .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(GSPrimaryButtonStyle())
                    .accessibilityHint(card.approveAction?.description ?? "")
                }
            }
            .disabled(model.working)
            .padding(12)
            .gsGlass(cornerRadius: 24)
            .padding(.horizontal, 16)
            .padding(.bottom, 4)
        } else if !model.isLoading {
            Text(model.card == nil ? "Nothing waits on your review here." : "This review waits on someone else.")
                .font(GS.font(.footnote))
                .foregroundStyle(GS.mutedForeground)
                .frame(maxWidth: .infinity)
                .padding(12)
                .gsGlass(cornerRadius: 24)
                .padding(.horizontal, 16)
                .padding(.bottom, 4)
        }
    }

    /// High and critical approvals ask for Face ID first, as on the card.
    private func approve() {
        guard let decision = model.decision, let action = decision.card.approveAction else { return }
        gate.ask(action, on: decision) {
            Task { if await model.approve() { finish("Approved: \(model.title)") } }
        }
    }

    private func finish(_ message: String) {
        onDone(message)
        dismiss()
    }
}

/// What must change, typed or dictated, then sent with the card's request.
struct RequestChangesSheet: View {
    let label: String
    let description: String
    let isSending: Bool
    let onSend: (String) -> Void
    @State private var note = ""
    @State private var dictation = Dictation()
    @FocusState private var focused: Bool

    private var canSend: Bool { !note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !isSending }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                if !description.isEmpty {
                    Text(description).font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground)
                }
                ZStack(alignment: .bottomTrailing) {
                    TextField(label, text: $note, axis: .vertical)
                        .lineLimit(5 ... 12)
                        .font(GS.font(size: 16, relativeTo: .body))
                        .focused($focused)
                        .padding(12)
                        .padding(.trailing, 44)
                        .frame(maxWidth: .infinity, minHeight: 140, alignment: .topLeading)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(GS.card))
                        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GS.border))
                    Button { dictation.isListening ? dictation.stop() : dictate() } label: {
                        Image(systemName: dictation.isListening ? "stop.circle.fill" : "mic.fill")
                            .font(.system(size: 18, weight: .semibold))
                            .foregroundStyle(dictation.isListening ? GS.destructive : GS.primary)
                            .symbolEffect(.pulse, isActive: dictation.isListening)
                            .frame(width: 44, height: 44)
                    }
                    .accessibilityLabel(dictation.isListening ? "Stop dictating" : "Dictate")
                }
                Spacer(minLength: 0)
            }
            .padding(16)
            .background(GS.background)
            .navigationTitle("Request changes")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { CancelButton(unsaved: CancelButton.typed(note)) }
                ToolbarItem(placement: .confirmationAction) {
                    if isSending {
                        ProgressView()
                    } else {
                        Button("Send") {
                            dictation.stop()
                            onSend(note)
                        }
                        .disabled(!canSend)
                    }
                }
            }
            .sensoryFeedback(.warning, trigger: dictation.error) { _, new in new != nil }
            .alert("Dictation", isPresented: Binding(get: { dictation.error != nil }, set: { if !$0 { dictation.error = nil } })) {
                Button("OK", role: .cancel) {}
            } message: {
                Text(dictation.error ?? "")
            }
            .onAppear { focused = true }
            .onDisappear { dictation.stop() }
            // Typing takes over from the voice.
            .onChange(of: focused) { _, isFocused in if isFocused { dictation.stop() } }
        }
        .presentationDetents([.medium, .large])
        .interactiveDismissDisabled(isSending || CancelButton.typed(note))
    }

    private func dictate() {
        focused = false
        Task { await dictation.start(after: note) { note = $0 } }
    }
}

/// A PDF, scrolling page after page.
private struct PDFPreview: UIViewRepresentable {
    let url: URL

    func makeUIView(context: Context) -> PDFView {
        let view = PDFView()
        view.autoScales = true
        view.displayMode = .singlePageContinuous
        view.backgroundColor = .clear
        view.document = PDFDocument(url: url)
        return view
    }

    func updateUIView(_ view: PDFView, context: Context) {
        if view.document?.documentURL != url { view.document = PDFDocument(url: url) }
    }
}

/// Markdown, block by block: headings, bullets and paragraphs with their inline styles.
struct MarkdownDocument: View {
    let text: String

    enum Block: Equatable {
        case heading(level: Int, String)
        case bullet(String)
        case paragraph(String)
        case code(String)
    }

    static func blocks(_ text: String) -> [Block] {
        var blocks: [Block] = []
        var paragraph: [String] = []
        var code: [String]?
        func flush() {
            if !paragraph.isEmpty { blocks.append(.paragraph(paragraph.joined(separator: " "))) }
            paragraph = []
        }
        for raw in text.components(separatedBy: .newlines) {
            let line = raw.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("```") {
                if let lines = code { blocks.append(.code(lines.joined(separator: "\n"))); code = nil } else { flush(); code = [] }
            } else if code != nil {
                code?.append(raw)
            } else if line.isEmpty {
                flush()
            } else if let hashes = line.firstIndex(where: { $0 != "#" }), line.hasPrefix("#"), line[hashes] == " " {
                flush()
                blocks.append(.heading(level: line.distance(from: line.startIndex, to: hashes), String(line[hashes...]).trimmingCharacters(in: .whitespaces)))
            } else if line.hasPrefix("- ") || line.hasPrefix("* ") {
                flush()
                blocks.append(.bullet(String(line.dropFirst(2))))
            } else {
                paragraph.append(line)
            }
        }
        if let code { blocks.append(.code(code.joined(separator: "\n"))) }
        flush()
        return blocks
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(Array(Self.blocks(text).enumerated()), id: \.offset) { _, block in
                switch block {
                case let .heading(level, text):
                    Text(inline(text))
                        .font(GS.font(level == 1 ? .title2 : level == 2 ? .title3 : .headline, .bold))
                        .padding(.top, level == 1 ? 4 : 2)
                case let .bullet(text):
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text("•")
                        Text(inline(text))
                    }
                    .font(GS.font(.body))
                case let .paragraph(text):
                    Text(inline(text)).font(GS.font(.body))
                case let .code(text):
                    Text(text)
                        .font(.system(.footnote, design: .monospaced))
                        .padding(10)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(RoundedRectangle(cornerRadius: 8).fill(GS.muted))
                }
            }
        }
        .foregroundStyle(GS.foreground)
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func inline(_ text: String) -> AttributedString {
        (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(text)
    }
}

extension View {
    /// A review card's full-screen review. `onDone` hears the toast once a verdict went.
    func reviewCover(_ decision: Binding<CompanyDecision?>, session: Session,
                     onSessionEnded: @escaping @MainActor () -> Void, onDone: @escaping (String) -> Void) -> some View {
        fullScreenCover(item: decision) { decision in
            ReviewView(
                model: ReviewModel(company: decision.company, decision: decision, session: session, onSessionEnded: onSessionEnded),
                onDone: onDone
            )
        }
    }

    /// A short note at the bottom that goes away on its own, with the success tap
    /// (it only shows once a verdict went).
    func reviewToast(_ message: Binding<String?>) -> some View {
        overlay(alignment: .bottom) {
            if let text = message.wrappedValue {
                Label(text, systemImage: "checkmark.circle.fill")
                    .font(GS.font(.subheadline, .semibold))
                    .foregroundStyle(GS.foreground)
                    .lineLimit(2)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                    .gsGlass(cornerRadius: 24)
                    .padding(.horizontal, 16)
                    .padding(.bottom, 8)
                    .gsTransition(.move(edge: .bottom).combined(with: .opacity))
                    .task(id: text) {
                        try? await Task.sleep(for: .seconds(3))
                        withAnimation(.snappy) { message.wrappedValue = nil }
                    }
                    .accessibilityAddTraits(.isStaticText)
                    .onAppear { UIAccessibility.post(notification: .announcement, argument: text) }
            }
        }
        .animation(.snappy, value: message.wrappedValue)
        .sensoryFeedback(.success, trigger: message.wrappedValue) { _, new in new != nil }
    }
}
