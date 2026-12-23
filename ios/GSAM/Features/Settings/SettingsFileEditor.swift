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
            SettingsSection {
                SettingsSaveRow(editor: editor) { try await save($0, overwrite: false) }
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
            } footer: {
                if let note { Text(note) }
            }
            SettingsSection {
                TextField("File text", text: $editor.draft, axis: .vertical)
                    .font(.callout.monospaced())
                    .lineLimit(12...)
                    .focused($typing)
                    .autocorrectionDisabled()
            }
            .toolbar {
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("Done") { typing = false }
                }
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
