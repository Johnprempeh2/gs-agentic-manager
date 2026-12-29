import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// The share extension's entry: reads what was shared and the app's sign-in,
/// then shows the "Send to GSAM" sheet.
final class ShareViewController: UIViewController {
    override func viewDidLoad() {
        super.viewDidLoad()
        ThemeChoice.readShared()
        overrideUserInterfaceStyle = UIUserInterfaceStyle(ThemeChoice.current.fixed)
        let api = WidgetCredential.read().map { credential in
            ShareAPI(server: credential.server, token: credential.token) { try await URLSession.shared.data(for: $0) }
        }
        let model = ShareModel(api: api)
        let sheet = ShareSheetView(
            model: model,
            done: { [weak self] in self?.extensionContext?.completeRequest(returningItems: nil) },
            cancel: { [weak self] in
                self?.extensionContext?.cancelRequest(withError: NSError(domain: NSCocoaErrorDomain, code: NSUserCancelledError))
            }
        )
        let host = UIHostingController(rootView: sheet)
        addChild(host)
        host.view.frame = view.bounds
        host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(host.view)
        host.didMove(toParent: self)

        let providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
        Task {
            model.items = await Self.items(from: providers)
            await model.load()
        }
    }

    /// Links, text, and up to 6 photos or files, in the order they were shared.
    static func items(from providers: [NSItemProvider]) async -> [SharedItem] {
        var items: [SharedItem] = []
        var files = 0
        for provider in providers {
            let types = provider.registeredContentTypes
            if let image = types.first(where: { $0.conforms(to: .image) }) {
                guard files < 6, let data = await data(provider, image) else { continue }
                files += 1
                items.append(.file(.make(data: data, filename: filename(provider, image), contentType: image.preferredMIMEType ?? "image/jpeg")))
            } else if types.contains(where: { $0.conforms(to: .url) }) {
                guard let url = await item(provider, .url) as? URL else { continue }
                if url.isFileURL {
                    guard files < 6, let data = try? Data(contentsOf: url) else { continue }
                    files += 1
                    let type = UTType(filenameExtension: url.pathExtension)
                    items.append(.file(.make(data: data, filename: url.lastPathComponent, contentType: type?.preferredMIMEType ?? "application/octet-stream")))
                } else {
                    items.append(.link(url))
                }
            } else if types.contains(where: { $0.conforms(to: .plainText) }) {
                if let text = await item(provider, .plainText) as? String { items.append(.text(text)) }
            } else if let type = types.first(where: { $0.conforms(to: .data) || $0.conforms(to: .content) }) {
                guard files < 6, let data = await data(provider, type) else { continue }
                files += 1
                items.append(.file(.make(data: data, filename: filename(provider, type), contentType: type.preferredMIMEType ?? "application/octet-stream")))
            }
        }
        return items
    }

    private static func filename(_ provider: NSItemProvider, _ type: UTType) -> String {
        let name = provider.suggestedName ?? (type.conforms(to: .image) ? "photo" : "file")
        guard (name as NSString).pathExtension.isEmpty, let ext = type.preferredFilenameExtension else { return name }
        return "\(name).\(ext)"
    }

    private static func data(_ provider: NSItemProvider, _ type: UTType) async -> Data? {
        await withCheckedContinuation { continuation in
            _ = provider.loadDataRepresentation(for: type) { data, _ in continuation.resume(returning: data) }
        }
    }

    private static func item(_ provider: NSItemProvider, _ type: UTType) async -> NSSecureCoding? {
        await withCheckedContinuation { continuation in
            provider.loadItem(forTypeIdentifier: type.identifier) { item, _ in continuation.resume(returning: item) }
        }
    }
}
