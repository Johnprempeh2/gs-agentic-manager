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

enum ChatPhoto {
    static let maxEdge: CGFloat = 2048

    /// The picture as JPEG, scaled down so its long edge is at most `maxEdge`.
    static func jpeg(_ data: Data, maxEdge: CGFloat = maxEdge, quality: CGFloat = 0.8) -> Data? {
        guard let image = UIImage(data: data), image.size.width > 0, image.size.height > 0 else { return nil }
        let scale = min(1, maxEdge / max(image.size.width, image.size.height))
        let size = CGSize(width: (image.size.width * scale).rounded(), height: (image.size.height * scale).rounded())
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        // Drawing also turns a sideways camera photo upright.
        return UIGraphicsImageRenderer(size: size, format: format).jpegData(withCompressionQuality: quality) { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
    }
}

extension ChatAttachment {
    var isImage: Bool {
        if contentType.lowercased().hasPrefix("image/") { return true }
        let name = originalFilename?.lowercased() ?? ""
        return [".jpg", ".jpeg", ".png", ".heic", ".gif", ".webp"].contains { name.hasSuffix($0) }
    }

    var displayName: String { originalFilename ?? "Attachment" }
}

// MARK: Composer

/// The composer's paperclip: a photo, the camera, or a file, added to `model.pending`.
struct ChatAttachButton: View {
    let model: ChatModel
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
        } label: {
            Image(systemName: "paperclip")
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(GS.mutedForeground)
                .frame(width: 36, height: 44)
                .contentShape(Rectangle())
        }
        .accessibilityLabel("Attach a photo or file")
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

/// A message's photos as thumbnails and its other files as chips; a tap
/// opens one in Quick Look.
struct MessageAttachments: View {
    let files: [ChatAttachment]
    let fromMe: Bool
    @Environment(\.gsamClient) private var client
    @State private var preview: URL?
    @State private var opening: String?
    @State private var failed = false

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            ForEach(files.filter(\.isImage)) { file in
                Button { open(file) } label: { AttachmentThumbnail(attachment: file) }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Photo, \(file.displayName)")
                    .accessibilityHint("Opens it")
            }
            ForEach(files.filter { !$0.isImage }) { file in
                Button { open(file) } label: { chip(file) }
                    .buttonStyle(.plain)
                    .accessibilityHint("Opens it")
            }
        }
        .quickLookPreview($preview)
        .alert("Could not open it", isPresented: $failed) { Button("OK", role: .cancel) {} }
    }

    private func chip(_ file: ChatAttachment) -> some View {
        HStack(spacing: 8) {
            if opening == file.id {
                ProgressView().controlSize(.small)
            } else {
                Image(systemName: "doc.fill")
            }
            VStack(alignment: .leading, spacing: 1) {
                Text(file.displayName).font(GS.font(.subheadline, .semibold)).lineLimit(1)
                if let size = file.byteSize {
                    Text(size.formatted(.byteCount(style: .file))).font(GS.font(.caption2)).opacity(0.75)
                }
            }
        }
        .foregroundStyle(fromMe ? GS.bubbleOutText : GS.foreground)
        .padding(.horizontal, 10)
        .frame(minHeight: 44)
        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill((fromMe ? GS.bubbleOutText : GS.foreground).opacity(0.1)))
    }

    /// Fetches the file with the sign-in and shows it in Quick Look.
    private func open(_ file: ChatAttachment) {
        guard let client, opening == nil else { return }
        opening = file.id
        Task {
            defer { opening = nil }
            do {
                let data = try await client.imageData(path: file.contentPath)
                let folder = FileManager.default.temporaryDirectory.appending(path: "chat-files/\(file.id)")
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                let url = folder.appending(path: file.displayName.replacingOccurrences(of: "/", with: "-"))
                try data.write(to: url)
                preview = url
            } catch {
                failed = true
            }
        }
    }
}

private struct AttachmentThumbnail: View {
    let attachment: ChatAttachment
    @Environment(\.gsamClient) private var client
    @State private var image: UIImage?

    var body: some View {
        ZStack {
            if let image {
                Image(uiImage: image).resizable().scaledToFill()
            } else {
                Rectangle().fill(GS.muted)
                ProgressView()
            }
        }
        .frame(width: 220, height: 165)
        .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
        .task(id: attachment.id) {
            guard image == nil, let client, let data = try? await client.imageData(path: attachment.contentPath) else { return }
            image = await UIImage(data: data)?.byPreparingThumbnail(ofSize: CGSize(width: 660, height: 495))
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
