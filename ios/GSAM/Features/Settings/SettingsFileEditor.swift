import SwiftUI

/// Why a file was not saved: it is different on the server from what this
/// edit started with.
struct FileConflict: LocalizedError, Equatable {
    var errorDescription: String? { "This file changed on the server while you were editing. Your text is still here." }
}

/// Saves `text` unless the file moved on from `base` since it was opened.
/// The endpoints have no version to check, so this reads again first.
func saveFile(_ text: String, base: String, overwrite: Bool = false, read: () async throws -> String, write: (String) async throws -> Void) async throws {
    if !overwrite {
        let now = try await read()
        if now != base, now != text { throw FileConflict() }
    }
    try await write(text)
}

/// A page that edits one text file: an agent's instructions or a skill.
struct SettingsFileEditor: View {
    let title: String
    let canEdit: Bool
    var note: String?
    let read: () async throws -> String
    let write: (String) async throws -> Void

    var body: some View {
        SettingsScroll {
            SettingsLoad(load: read) { text, _ in
                FileForm(text: text, canEdit: canEdit, note: note, read: read, write: write)
            }
        }
        .settingsPage(title)
    }
}

private struct FileForm: View {
    let canEdit: Bool
    let note: String?
    let read: () async throws -> String
    let write: (String) async throws -> Void
    @State private var editor: SettingsEditor<String>
    @State private var conflicted = false
    @State private var leaving = false
    @Environment(\.dismiss) private var dismiss
    @State private var typing = false

    init(text: String, canEdit: Bool, note: String?, read: @escaping () async throws -> String, write: @escaping (String) async throws -> Void) {
        self.canEdit = canEdit
        self.note = note
        self.read = read
        self.write = write
        _editor = State(initialValue: SettingsEditor(text))
    }

    var body: some View {
        if canEdit {
            if case let .failed(reason) = editor.phase {
                SettingsSection {
                    Text(reason).foregroundStyle(GS.destructive)
                    if conflicted {
                        Button("Save mine over it", role: .destructive) { Task { await editor.save { try await save($0, overwrite: true) } } }
                        Button("Drop mine and load the new one") {
                            Task {
                                do {
                                    editor.reset(to: try await read())
                                    conflicted = false
                                } catch { editor.fail(error) }
                            }
                        }
                    }
                }
            }
            SettingsSection {
                FileText(text: $editor.draft, typing: $typing)
            } footer: {
                if let note { Text(note) }
            }
            .announcesSaves(editor)
            // Unsaved text: the back button asks, and no swipe skips the question.
            .navigationBarBackButtonHidden(editor.dirty)
            .interactiveDismissDisabled(editor.dirty)
            .toolbar { bar }
        } else {
            SettingsSection {
                Text(editor.saved.isEmpty ? "This file is empty." : editor.saved)
                    .font(.callout.monospaced())
                    .textSelection(.enabled)
            } footer: {
                Text(note ?? "You can read this but not change it.")
            }
        }
    }

    @ToolbarContentBuilder
    private var bar: some ToolbarContent {
        if editor.dirty {
            ToolbarItem(placement: .topBarLeading) {
                Button("Back", systemImage: "chevron.backward") {
                    typing = false
                    leaving = true
                }
                .confirmationDialog("Leave without saving?", isPresented: $leaving, titleVisibility: .visible) {
                    Button("Leave without saving", role: .destructive) { dismiss() }
                    Button("Keep editing", role: .cancel) {}
                } message: {
                    Text("What you typed in this file will be lost.")
                }
            }
        }
        ToolbarItem(placement: .confirmationAction) {
            if editor.phase == .saving {
                ProgressView().accessibilityLabel("Saving")
            } else {
                Button(editor.phase == .saved ? "Saved" : "Save") { Task { await editor.save { try await save($0, overwrite: false) } } }
                    .disabled(!editor.dirty)
            }
        }
    }

    private func save(_ text: String, overwrite: Bool) async throws {
        conflicted = false
        do {
            try await saveFile(text, base: editor.saved, overwrite: overwrite, read: read, write: write)
        } catch let error as FileConflict {
            conflicted = true
            throw error
        }
    }
}

/// Plain text exactly as typed. A SwiftUI field turns "--" and straight quotes
/// into typographic ones, which breaks a file's header and commands, and it has
/// no switch for that.
struct FileText: UIViewRepresentable {
    @Binding var text: String
    @Binding var typing: Bool
    var label = "File text"
    var minLines: CGFloat = 12

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.delegate = context.coordinator
        view.font = UIFontMetrics(forTextStyle: .callout).scaledFont(for: .monospacedSystemFont(ofSize: 16, weight: .regular))
        view.adjustsFontForContentSizeCategory = true
        view.textColor = UIColor(GS.foreground)
        view.backgroundColor = .clear
        view.isScrollEnabled = false
        view.textContainerInset = .zero
        view.textContainer.lineFragmentPadding = 0
        view.smartQuotesType = .no
        view.smartDashesType = .no
        view.smartInsertDeleteType = .no
        view.autocorrectionType = .no
        view.accessibilityLabel = label
        let bar = UIToolbar()
        bar.items = [.flexibleSpace(), UIBarButtonItem(title: "Done", primaryAction: UIAction { [weak view] _ in view?.resignFirstResponder() })]
        bar.sizeToFit()
        view.inputAccessoryView = bar
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        context.coordinator.parent = self
        if view.text != text { view.text = text }
        if !typing, view.isFirstResponder { view.resignFirstResponder() }
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
        guard let width = proposal.width, width.isFinite, width > 0 else { return nil }
        let height = uiView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
        return CGSize(width: width, height: max(height, minLines * (uiView.font?.lineHeight ?? 20)))
    }

    func makeCoordinator() -> Coordinator { Coordinator(parent: self) }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: FileText
        init(parent: FileText) { self.parent = parent }
        func textViewDidChange(_ view: UITextView) { parent.text = view.text }
        func textViewDidBeginEditing(_ view: UITextView) { parent.typing = true }
        func textViewDidEndEditing(_ view: UITextView) { parent.typing = false }
    }
}

/// A key, value or JSON typed exactly as it is, inside a form.
struct SettingsExactField: View {
    let title: String
    @Binding var text: String
    var minLines: CGFloat = 1
    @State private var typing = false

    var body: some View {
        VStack(alignment: .leading, spacing: GS.Space.xs) {
            Text(title).font(GS.font(.caption, .medium)).foregroundStyle(GS.mutedForeground).accessibilityHidden(true)
            FileText(text: $text, typing: $typing, label: title, minLines: minLines)
        }
    }
}
