import SwiftUI
import UIKit

/// A company's own logo, by the company's id; its initials until there is one.
struct CompanyLogo: View {
    let id: String
    let name: String
    var height: CGFloat = 32
    @Environment(\.gsamClient) private var client
    @State private var image: UIImage?

    var body: some View {
        let path = Faces.shared.path(id)
        Group {
            if let image { LogoPicture(image: image, height: height) } else { Avatar(name: name, size: height) }
        }
        .task(id: path) { image = await Self.image(path, client: client) }
    }

    /// Asked for as a PNG, since iOS cannot draw an SVG. An older server answers with the file itself: an SVG then shows as initials.
    nonisolated static func picture(_ path: String?) -> String? { path.map { $0 + "?as=png" } }

    static func image(_ path: String?, client: GSAMClient?) async -> UIImage? {
        guard let path, let client else { return nil }
        return await AvatarCache.shared.image(path: path, client: client, maxSide: 600)
    }
}

/// The whole logo, never cropped, on a ground that shows it.
struct LogoPicture: View {
    let image: UIImage
    var height: CGFloat = 32

    enum Ground { case own, light, dark }

    /// A picture that fills its frame brings its own ground. One with a clear
    /// background needs paper under dark ink, and night under light ink.
    static func ground(_ image: UIImage) -> Ground {
        guard let bytes = image.pixels(side: 32, quality: .low) else { return .own }
        var clear = 0, ink = 0.0, light = 0.0
        for at in stride(from: 0, to: bytes.count, by: 4) {
            let alpha = Double(bytes[at + 3]) / 255
            guard alpha > 0.1 else { clear += 1; continue }
            // Already multiplied by alpha, so thin edges count for less.
            let red = Double(bytes[at]) * 0.2126, green = Double(bytes[at + 1]) * 0.7152, blue = Double(bytes[at + 2]) * 0.0722
            light += (red + green + blue) / 255
            ink += alpha
        }
        guard clear > 32 * 32 / 20, ink > 0 else { return .own }
        return light / ink > 0.7 ? .dark : .light
    }

    /// As high as asked for, and at most 3.4 times as wide.
    static func size(_ image: CGSize, height: CGFloat, inset: CGFloat) -> CGSize {
        let scale = min((height - inset * 2) / max(1, image.height), (height * 3.4 - inset * 2) / max(1, image.width))
        return CGSize(width: image.width * scale, height: image.height * scale)
    }

    var body: some View {
        let ground = Self.ground(image), inset = ground == .own ? 0 : height * 0.16
        let size = Self.size(image.size, height: height, inset: inset)
        let shape = RoundedRectangle(cornerRadius: height * 0.24, style: .continuous)
        Image(uiImage: image)
            .resizable()
            .frame(width: size.width, height: size.height)
            .padding(inset)
            .background(ground == .dark ? Color(rgb: 0x1A1A17) : ground == .light ? .white : .clear)
            .clipShape(shape)
            .overlay(shape.strokeBorder(GS.border))
            .accessibilityHidden(true)
    }
}

extension ChatUpload {
    /// A logo with a clear background keeps it; any other goes as a photo does.
    static func logo(_ data: Data, maxEdge: CGFloat = 1024) -> ChatUpload? {
        guard let image = UIImage(data: data), let alpha = image.cgImage?.alphaInfo, ![.none, .noneSkipFirst, .noneSkipLast].contains(alpha) else {
            return photo(data, name: "logo")
        }
        let scale = min(1, maxEdge / max(image.size.width, image.size.height))
        let size = CGSize(width: max(1, image.size.width * scale), height: max(1, image.size.height * scale))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = false
        let png = UIGraphicsImageRenderer(size: size, format: format).pngData { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
        return ChatUpload(data: png, filename: "logo.png", contentType: "image/png")
    }
}
