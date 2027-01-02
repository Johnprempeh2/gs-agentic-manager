import SwiftUI
import UIKit

// The "Send to GSAM" sheet. Compiled into the app too, for its demo screenshot
// (`-GSAMDemo share`). System styles only, so the extension stays small.

@MainActor @Observable
final class ShareModel {
    enum Phase: Equatable { case loading, signedOut, ready, sending, sent(String) }

    var phase: Phase = .loading
    var items: [SharedItem] = []
    var targets: [ShareTarget] = []
    var selectedId: String?
    var note = ""
    var error: String?
    var faces: [String: UIImage] = [:]
    let api: ShareAPI?
    /// One per share: Send again after a lost answer never posts the message twice.
    let requestId = UUID().uuidString

    init(api: ShareAPI?) { self.api = api }

    var selected: ShareTarget? { targets.first { $0.id == selectedId } }
    var canSend: Bool { selected != nil && phase == .ready && !(items.isEmpty && note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) }

    func load() async {
        guard let api else { phase = .signedOut; return }
        do {
            targets = try await api.targets()
            selectedId = targets.first?.id
            phase = .ready
            if targets.isEmpty { error = "No agent can take messages yet." }
        } catch {
            self.error = error.localizedDescription
            phase = .ready
            return
        }
        // Gems for the first few only: the sheet shows about that many.
        for target in targets.prefix(8) {
            if let face = await api.face(target.agent) { faces[target.id] = face }
        }
    }

    /// True once everything went.
    func send() async -> Bool {
        guard let api, let target = selected, canSend else { return false }
        phase = .sending
        error = nil
        do {
            try await api.deliver(note: note, items: items, to: target, requestId: requestId)
            phase = .sent(target.agent.name)
            return true
        } catch {
            self.error = error.localizedDescription
            phase = .ready
            return false
        }
    }
}

extension ShareAPI {
    /// An agent's gem, shrunk to the sheet's size. Nil when it cannot be had cheaply.
    func face(_ agent: WAgent) async -> UIImage? {
        guard let path = agent.avatarPath, let url = SameServer.url(path, server: server) else { return nil }
        var request = URLRequest(url: url, timeoutInterval: 10)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        guard let (data, response) = try? await send(request), (response as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return await UIImage(data: data)?.byPreparingThumbnail(ofSize: CGSize(width: 120, height: 120))
    }
}

struct ShareSheetView: View {
    @Bindable var model: ShareModel
    let done: () -> Void
    let cancel: () -> Void
    @FocusState private var noteFocused: Bool
    @Environment(\.dynamicTypeSize) private var typeSize

    private static let accent = Color(uiColor: UIColor { UIColor(rgb: ThemeChoice.current.shade(dark: $0.userInterfaceStyle == .dark).accent) })

    var body: some View {
        NavigationStack {
            content
                .navigationTitle("Send to GSAM")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel", action: cancel) }
                    ToolbarItem(placement: .confirmationAction) {
                        if model.phase == .sending {
                            ProgressView()
                        } else if model.phase == .ready {
                            Button("Send") { Task { if await model.send() { finishSoon() } } }
                                .bold()
                                .disabled(!model.canSend)
                        }
                    }
                }
        }
        .tint(Self.accent)
    }

    @ViewBuilder private var content: some View {
        switch model.phase {
        case .loading:
            ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
        case .signedOut:
            ContentUnavailableView("Open GSAM and sign in first", systemImage: "person.crop.circle.badge.exclamationmark")
        case let .sent(name):
            Label("Sent to \(name) ✓", systemImage: "checkmark.circle.fill")
                .font(.title3.bold())
                .foregroundStyle(Self.accent)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .accessibilityLabel("Sent to \(name)")
        case .ready, .sending:
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    sharedPreview
                    agents
                    TextField("Add a note (optional)", text: $model.note, axis: .vertical)
                        .lineLimit(3 ... 6)
                        .focused($noteFocused)
                        .padding(12)
                        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).fill(Color(.secondarySystemBackground)))
                    if let error = model.error {
                        Label(error, systemImage: "exclamationmark.triangle.fill")
                            .font(.footnote)
                            .foregroundStyle(.red)
                    }
                }
                .padding()
            }
            .disabled(model.phase == .sending)
        }
    }

    /// What will go: the link or text, and how many photos and files.
    private var sharedPreview: some View {
        let files = model.items.filter { if case .file = $0 { true } else { false } }.count
        let words = ShareMessage.body(note: "", items: model.items.filter { if case .file = $0 { false } else { true } })
        return VStack(alignment: .leading, spacing: 4) {
            if !words.isEmpty {
                Text(words).font(.subheadline).lineLimit(3)
            }
            if files > 0 {
                Label(files == 1 ? "1 attachment" : "\(files) attachments", systemImage: "paperclip")
                    .font(.footnote).foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color(.separator)))
    }

    private var agents: some View {
        ScrollView(.horizontal) {
            HStack(alignment: .top, spacing: 14) {
                ForEach(model.targets) { target in
                    Button { model.selectedId = target.id } label: { chip(target) }
                        .buttonStyle(.plain)
                        .accessibilityLabel(target.isLead ? "\(target.agent.name), lead" : target.agent.name)
                        .accessibilityAddTraits(model.selectedId == target.id ? .isSelected : [])
                }
            }
            .padding(.vertical, 4)
        }
        .scrollIndicators(.hidden)
    }

    private func chip(_ target: ShareTarget) -> some View {
        let picked = model.selectedId == target.id
        return VStack(spacing: 6) {
            ZStack {
                Circle().fill(Color(.tertiarySystemFill))
                if let face = model.faces[target.id] {
                    Image(uiImage: face).resizable().scaledToFill().clipShape(Circle())
                } else {
                    Text(target.agent.name.prefix(1)).font(.title3.bold()).foregroundStyle(.secondary)
                }
            }
            .frame(width: 56, height: 56)
            .overlay(Circle().strokeBorder(picked ? Self.accent : .clear, lineWidth: 3))
            Text(target.agent.name).font(.caption.weight(picked ? .semibold : .regular)).lineLimit(1)
            if target.isLead {
                Text("Lead").font(.caption2).foregroundStyle(.secondary)
            }
        }
        // At the largest text sizes as wide as the name, which was cut to a letter.
        .frame(width: typeSize.isAccessibilitySize ? nil : 68)
        .contentShape(Rectangle())
    }

    private func finishSoon() {
        Task {
            try? await Task.sleep(for: .seconds(1))
            done()
        }
    }
}
