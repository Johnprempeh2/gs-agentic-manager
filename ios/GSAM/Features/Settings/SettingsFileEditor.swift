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
    @FocusState private var typing: Bool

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
                                guard let text = try? await read() else { return }
                                editor.reset(to: text)
                                conflicted = false
                            }
                        }
                    }
                }
            }
            SettingsSection {
                TextField("File text", text: $editor.draft, axis: .vertical)
                    .font(.callout.monospaced())
                    .lineLimit(12...)
                    .focused($typing)
                    .autocorrectionDisabled()
            } footer: {
                if let note { Text(note) }
            }
            .announcesSaves(editor)
            // Unsaved text: the back button asks, and no swipe skips the question.
            .navigationBarBackButtonHidden(editor.dirty)
            .interactiveDismissDisabled(editor.dirty)
            .toolbar { bar }
            .confirmationDialog("Leave without saving?", isPresented: $leaving, titleVisibility: .visible) {
                Button("Leave without saving", role: .destructive) { dismiss() }
                Button("Keep editing", role: .cancel) {}
            } message: {
                Text("What you typed in this file will be lost.")
            }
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
        ToolbarItemGroup(placement: .keyboard) {
            Spacer()
            Button("Done") { typing = false }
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
