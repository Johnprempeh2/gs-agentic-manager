import PhotosUI
import SwiftUI
import UIKit

/// The colours a company already uses, found in a picture of its logo.
enum LogoColours {
    /// Up to four, the most used first. Empty for a black and white logo, and
    /// nil when the picture cannot be opened.
    static func find(in data: Data) -> [UInt32]? {
        guard let bytes = UIImage(data: data)?.pixels(side: 128, quality: .none) else { return nil }
        // Shades that look the same share one of 4,096 boxes.
        var boxes: [Int: (sum: SIMD3<Double>, weight: Double)] = [:]
        for at in stride(from: 0, to: bytes.count, by: 4) where bytes[at + 3] > 200 {
            let red = Int(bytes[at]), green = Int(bytes[at + 1]), blue = Int(bytes[at + 2])
            let colour = UInt32(red << 16 | green << 8 | blue).parts
            // White paper, black words and greys are not the brand's colour.
            let strength: Double = colour.max() - colour.min()
            guard strength >= 0.15 else { continue }
            let box: Int = (red >> 4) << 8 | (green >> 4) << 4 | blue >> 4
            let old = boxes[box] ?? (.zero, 0)
            boxes[box] = (old.sum + colour * strength, old.weight + strength)
        }
        // The strongest box names a colour; edges and shading near it join it.
        var found: [(colour: SIMD3<Double>, weight: Double)] = []
        for (_, box) in boxes.sorted(by: { ($0.value.weight, $1.key) > ($1.value.weight, $0.key) }) {
            let colour = box.sum / box.weight
            if let near = found.firstIndex(where: { distance($0.colour, colour) < 0.3 }) {
                found[near].weight += box.weight
            } else {
                found.append((colour, box.weight))
            }
        }
        let all = found.reduce(0) { $0 + $1.weight }
        let used = found.filter { $0.weight >= all * 0.05 }.sorted { $0.weight > $1.weight }
        return used.prefix(4).map(\.colour.rgb)
    }

    private static func distance(_ a: SIMD3<Double>, _ b: SIMD3<Double>) -> Double {
        let gap = a - b
        return (gap * gap).sum().squareRoot()
    }
}

extension UIImage {
    /// The picture drawn as a small square of red, green, blue and alpha bytes.
    /// `.none` keeps its own colours; anything finer mixes thin letters with the paper.
    func pixels(side: Int, quality: CGInterpolationQuality) -> [UInt8]? {
        var bytes = [UInt8](repeating: 0, count: side * side * 4)
        guard let cgImage,
              let context = CGContext(data: &bytes, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
                                      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
        else { return nil }
        context.interpolationQuality = quality
        context.draw(cgImage, in: CGRect(x: 0, y: 0, width: side, height: side))
        return bytes
    }
}

/// "Take it from your logo": GSAM wears the logo's main colour at once, and
/// offers the others. A black and white logo gets Mono. A picture chosen here is not kept.
struct LogoColourRows: View {
    var title = "Take it from your logo"
    /// Its logo on the server saves choosing a picture.
    var company: Company?
    /// A picture that could be opened, for more than its colours.
    var onPicture: (Data) -> Void = { _ in }
    @AppStorage(ThemeChoice.key) private var theme = ThemeChoice.greatstone
    @AppStorage(ThemeChoice.colourKey) private var colour = Int(ThemeChoice.firstColour)
    @State private var found: [UInt32] = []
    @State private var picking = false
    @State private var picked: PhotosPickerItem?
    @State private var problem: String?
    @Environment(\.gsamClient) private var client

    var body: some View {
        let saved = Faces.shared.path(company?.id)
        if let company, let saved, let client {
            Button { Task { await wear(from: try? await client.imageData(path: saved)) } } label: {
                HStack {
                    SettingsLabel(title: "Take it from your logo", symbol: "building.2", subtitle: "It is already on GSAM.")
                    CompanyLogo(id: company.id, name: company.name)
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
        }
        Button { picking = true } label: {
            SettingsLabel(title: saved == nil ? title : "Take it from a picture", symbol: "photo", subtitle: problem ?? "Choose a picture of it. It stays on this device.")
        }
        .buttonStyle(.plain)
        .photosPicker(isPresented: $picking, selection: $picked, matching: .images)
        .onChange(of: picked) { _, item in
            guard let item else { return }
            picked = nil
            Task {
                let data = try? await item.loadTransferable(type: Data.self)
                await wear(from: data)
                if let data, UIImage(data: data) != nil { onPicture(data) }
            }
        }
        if found.count > 1 {
            HStack(spacing: GS.Space.xs) {
                Text("In your logo").foregroundStyle(GS.foreground)
                Spacer(minLength: GS.Space.s)
                ForEach(found, id: \.self, content: dot)
            }
            .sensoryFeedback(.selection, trigger: colour)
        }
    }

    private func dot(_ choice: UInt32) -> some View {
        let isWorn = theme == .own && colour == Int(choice)
        return Button { wear(choice) } label: {
            Circle().fill(Color(rgb: choice)).strokeBorder(GS.border)
                .frame(width: 28, height: 28)
                .padding(4)
                .overlay { if isWorn { Circle().strokeBorder(GS.primary, lineWidth: 2) } }
                .frame(width: GS.Size.control, height: GS.Size.control)
                .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(UIColor(Color(rgb: choice)).accessibilityName)
        .accessibilityAddTraits(isWorn ? .isSelected : [])
    }

    private func wear(_ choice: UInt32) {
        colour = Int(choice)
        theme = .own
    }

    private func wear(from data: Data?) async {
        let colours = await Task.detached { data.flatMap(LogoColours.find) }.value
        found = colours ?? []
        problem = colours == nil ? "That picture could not be opened. Try another one."
            : found.isEmpty ? "That picture is black and white, and now GSAM is too." : nil
        if let first = found.first { wear(first) } else if colours != nil { theme = .mono }
        AccessibilityNotification.Announcement(problem ?? "GSAM now wears your logo's colour").post()
    }
}
