import SwiftUI

/// Cancel for a sheet people type in: once something would be lost, it asks first.
/// Pair it with `.interactiveDismissDisabled(unsaved)` on the sheet, so that a swipe
/// down does not throw it away either.
struct CancelButton: View {
    var title = "Cancel"
    var question = "Discard what you typed?"
    let unsaved: Bool
    /// For a sheet that SwiftUI did not present.
    var close: (() -> Void)?
    @State private var asking = false
    @Environment(\.dismiss) private var dismiss

    /// Whether any of these holds more than spaces.
    static func typed(_ texts: String...) -> Bool {
        texts.contains { CreateCheck.optional($0) != nil }
    }

    var body: some View {
        Button(title) { if unsaved { asking = true } else { leave() } }
            .keyboardShortcut(.cancelAction)
            .confirmationDialog(question, isPresented: $asking, titleVisibility: .visible) {
                Button("Discard", role: .destructive, action: leave)
                Button("Keep editing", role: .cancel) {}
            }
    }

    private func leave() {
        if let close { close() } else { dismiss() }
    }
}
