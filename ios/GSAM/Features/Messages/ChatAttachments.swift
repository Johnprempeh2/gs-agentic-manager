import PhotosUI
import QuickLook
import SwiftUI
import UniformTypeIdentifiers

/// A photo or file waiting to go with a message (or a voice note's audio).
struct ChatUpload: Equatable, Identifiable, Sendable {
    let id = UUID()
    let data: Data
    let filename: String
    let contentType: String

    var isImage: Bool { contentType.hasPrefix("image/") }
    var isAudio: Bool { contentType.hasPrefix("audio/") }

    /// Photos go as JPEG, 2048 px on the long edge at most. Nil when the
    /// bytes are not a picture.
    static func photo(_ data: Data, name: String = "photo") -> ChatUpload? {
        guard let jpeg = ChatPhoto.jpeg(data) else { return nil }
        return ChatUpload(data: jpeg, filename: "\(name).jpg", contentType: "image/jpeg")
    }

    /// A file from Files. Pictures are shrunk like photos; the rest go as they are.
    static func file(at url: URL) throws -> ChatUpload {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let data = try Data(contentsOf: url)
        let type = UTType(filenameExtension: url.pathExtension)
        if type?.conforms(to: .image) == true, type != .svg, type != .gif,
           let photo = photo(data, name: url.deletingPathExtension().lastPathComponent) {
            return photo
        }
        return ChatUpload(data: data, filename: url.lastPathComponent, contentType: type?.preferredMIMEType ?? "application/octet-stream")
    }
}

// ChatPhoto (JPEG, 2048 px) lives in GSAMShare/ShareCore.swift, shared with the share extension.

// MARK: Composer

/// The composer's paperclip: a photo, the camera, or a file, added to `model.pending`.
struct ChatAttachButton: View {
    let model: ChatModel
    /// Records a voice note; offered in the menu when set.
    var onVoiceNote: (() -> Void)? = nil
    /// Starts a poll; offered in chats with people.
    var onPoll: (() -> Void)? = nil
    @State private var showingPhotos = false
    @State private var showingCamera = false
    @State private var showingFiles = false
    @State private var picked: [PhotosPickerItem] = []
    @State private var error: String?

    var body: some View {
        Menu {
            Button { showingPhotos = true } label: { Label("Photo Library", systemImage: "photo.on.rectangle") }
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                Button { showingCamera = true } label: { Label("Take Photo", systemImage: "camera") }
            }
            Button { showingFiles = true } label: { Label("Choose File", systemImage: "doc") }
            if let onVoiceNote {
                Button(action: onVoiceNote) { Label("Voice Note", systemImage: "waveform") }
            }
            if let onPoll {
                Button(action: onPoll) { Label("Poll", systemImage: "chart.bar") }
            }
        } label: {
            Image(systemName: "paperclip")
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(GS.mutedForeground)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .accessibilityLabel("Attach a photo, file or voice note")
        .photosPicker(isPresented: $showingPhotos, selection: $picked, maxSelectionCount: 6, matching: .images)
        .onChange(of: picked) { _, items in
            guard !items.isEmpty else { return }
            picked = []
            Task { await add(items) }
        }
        .fileImporter(isPresented: $showingFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            do {
                for url in try result.get() { model.pending.append(try ChatUpload.file(at: url)) }
            } catch {
                self.error = "Could not read that file. \(error.localizedDescription)"
            }
        }
        .fullScreenCover(isPresented: $showingCamera) {
            CameraPicker { data in
                if let photo = ChatUpload.photo(data) { model.pending.append(photo) }
            }
            .ignoresSafeArea()
        }
        .sensoryFeedback(.warning, trigger: error) { _, new in new != nil }
        .alert("Not attached", isPresented: Binding(get: { error != nil }, set: { if !$0 { error = nil } })) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(error ?? "")
        }
    }

    private func add(_ items: [PhotosPickerItem]) async {
        for item in items {
            guard let data = try? await item.loadTransferable(type: Data.self), let photo = ChatUpload.photo(data) else {
                error = "One photo could not be read."
                continue
            }
            model.pending.append(photo)
        }
    }
}

/// What will go with the next message, each with a remove button.
struct PendingAttachmentsRow: View {
    let model: ChatModel

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                ForEach(model.pending) { file in
                    ZStack(alignment: .topTrailing) {
                        preview(file)
                            .frame(width: 64, height: 64)
                            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(GS.border))
                            .padding(6)
                        Button {
                            model.pending.removeAll { $0.id == file.id }
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .font(.system(size: 20))
                                .symbolRenderingMode(.palette)
                                .foregroundStyle(.white, .black.opacity(0.7))
                                // A 44pt target; the glyph stays where it was.
                                .frame(width: 44, height: 44)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .offset(x: 14, y: -14)
                        .accessibilityLabel("Remove \(file.filename)")
                    }
                }
            }
            .padding(.horizontal, 12)
            .padding(.top, 8)
        }
        .scrollIndicators(.hidden)
    }

    @ViewBuilder
    private func preview(_ file: ChatUpload) -> some View {
        if file.isImage, let image = UIImage(data: file.data) {
            Image(uiImage: image).resizable().scaledToFill()
                .accessibilityLabel(file.filename)
        } else {
            VStack(spacing: 4) {
                Image(systemName: "doc.fill").font(.system(size: 20)).foregroundStyle(GS.primary)
                Text(file.filename)
                    .font(GS.font(size: 10, relativeTo: .caption2))
                    .lineLimit(2)
                    .multilineTextAlignment(.center)
                    .foregroundStyle(GS.foreground)
            }
            .padding(4)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(GS.muted)
        }
    }
}

// MARK: In a message

/// A message's files: pictures first, filling the bubble, then the rest as
/// cards (`FilePreviewCard`); a tap opens one.
struct MessageAttachments: View {
    let files: [ChatAttachment]
    let fromMe: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(files.filter(\.isImage) + files.filter { !$0.isImage }) { file in
                FilePreviewCard(file: file, fromMe: fromMe, fullWidth: !fromMe)
            }
        }
    }
}

/// The system camera, for one photo.
struct CameraPicker: UIViewControllerRepresentable {
    let onPhoto: (Data) -> Void
    @Environment(\.dismiss) private var dismiss

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let parent: CameraPicker
        init(_ parent: CameraPicker) { self.parent = parent }

        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            if let image = info[.originalImage] as? UIImage, let data = image.jpegData(compressionQuality: 0.95) {
                parent.onPhoto(data)
            }
            parent.dismiss()
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
            parent.dismiss()
        }
    }
}
