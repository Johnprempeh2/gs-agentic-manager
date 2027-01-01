import PhotosUI
import SwiftUI

/// Choose an agent's picture: a photo, or a gem with its shape, colours and style and, where the server knows them, what is on its front.
struct AgentLookSheet: View {
    let agentId: String
    let companyId: String
    let name: String
    let client: GSAMClient
    let onSaved: () async -> Void
    /// The server's own picture address says which looks it can keep.
    private let knowsNewer: Bool
    private let first: GemLook?
    @State private var look: GemLook
    /// The address of the photo the agent has now.
    private let photo: String?
    /// A photo chosen here, sent on Save.
    @State private var chosen: UIImage?
    @State private var picked: PhotosPickerItem?
    /// A choice about the gem puts the gem in place of the agent's photo.
    @State private var wantsGem = false
    @State private var part = Part.shape
    @State private var saving = false
    @State private var failure: String?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var textSize

    init(agentId: String, companyId: String, name: String, picture: String?, client: GSAMClient, onSaved: @escaping () async -> Void) {
        self.agentId = agentId
        self.companyId = companyId
        self.name = name
        self.client = client
        self.onSaved = onSaved
        photo = picture.flatMap { $0.hasPrefix("/api/assets/") ? $0 : nil }
        knowsNewer = photo != nil || picture?.contains("/gem-v2/") == true
        first = picture.flatMap(GemLook.init(path:))
        // A flat gem is the server's drawing: start from the same gem in 3D.
        _look = State(initialValue: first ?? picture.flatMap { GemLook(path: $0.replacing("/flat.", with: "/refined.")) } ?? GemLook(palette: "gs-emerald"))
    }

    private enum Part: String, CaseIterable {
        case shape = "Shape", colour = "Colour", style = "Style", face = "Face", symbol = "Symbol"
        static let first: [Part] = [.shape, .colour, .style]
    }

    private var showsPhoto: Bool { chosen != nil || (photo != nil && !wantsGem) }
    private var changed: Bool { chosen != nil || (photo == nil ? look != first : wantsGem) }

    private var shapes: [GemLook.Shape] { knowsNewer ? GemLook.Shape.allCases : GemLook.Shape.first }

    var body: some View {
        CreateSheet(title: "\(name)'s look", problem: changed ? nil : "Choose another look first.", failure: failure, saving: saving, unsaved: false, action: "Save") {
            await save()
        } fields: {
            VStack(spacing: GS.Space.m) {
                Group {
                    if let chosen {
                        Image(uiImage: chosen).resizable().frame(width: 168, height: 168).clipShape(.circle)
                    } else {
                        Avatar(name: name, imagePath: showsPhoto ? photo : look.path, size: 168, turns: true)
                    }
                }
                .shadow(color: GS.primary.opacity(0.25), radius: 24, y: 8)
                .dynamicTypeSize(.large)
                ViewThatFits {
                    HStack(spacing: GS.Space.s) { shortcuts }
                    VStack(spacing: GS.Space.s) { shortcuts }
                }
                .buttonStyle(.plain)
            }
            .frame(maxWidth: .infinity)
            .accessibilityElement(children: .contain)
            .accessibilityLabel("\(name)'s look: \(summary)")

            Picker("What to change", selection: $part) {
                ForEach(knowsNewer ? Part.allCases : Part.first, id: \.self) { Text($0.rawValue).tag($0) }
            }
            .pickerStyle(.segmented)
            SettingsSection { choices } header: { EmptyView() } footer: { EmptyView() }
        }
        .sensoryFeedback(.selection, trigger: look)
        .onChange(of: picked) { _, item in
            guard let item else { return }
            picked = nil
            Task {
                if let data = try? await item.loadTransferable(type: Data.self), let square = Self.square(data) {
                    chosen = square
                    failure = nil
                } else {
                    failure = "That photo could not be read. Choose another."
                }
            }
        }
        .task {
            // The gem under the photo, to go back to.
            if photo != nil, !wantsGem, let under = try? await client.gem(agentId: agentId, companyId: companyId), !wantsGem { look = under }
        }
    }

    @ViewBuilder private var shortcuts: some View {
        if showsPhoto {
            Button { choose(look) } label: { shortcut("Use the gem", "diamond") }
        } else {
            Button { choose(.random(shapes: shapes, not: look)) } label: { shortcut("Surprise me", "shuffle") }
        }
        if knowsNewer {
            PhotosPicker(selection: $picked, matching: .images) { shortcut(showsPhoto ? "Change photo" : "Your photo", "photo") }
        }
    }

    private func shortcut(_ title: String, _ symbol: String) -> some View {
        Label(title, systemImage: symbol)
            .font(GS.font(.subheadline, .semibold))
            .padding(.horizontal, GS.Space.l)
            .frame(minHeight: GS.Size.control)
            .gsGlass(cornerRadius: 999, interactive: true)
    }

    private func choose(_ gem: GemLook) {
        look = gem
        chosen = nil
        wantsGem = true
    }

    /// The middle of a photo, small. Drawing it again leaves out what the camera wrote in the file, such as the place.
    static func square(_ data: Data, side: CGFloat = 512) -> UIImage? {
        guard let image = UIImage(data: data), min(image.size.width, image.size.height) > 0 else { return nil }
        let scale = side / min(image.size.width, image.size.height)
        let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(x: 0, y: 0, width: side, height: side))
            image.draw(in: CGRect(origin: CGPoint(x: (side - size.width) / 2, y: (side - size.height) / 2), size: size))
        }
    }

    @ViewBuilder private var choices: some View {
        switch part {
        case .shape:
            grid { ForEach(shapes, id: \.self) { shape in tile(shape.title, \.shape, shape) } }
        case .colour:
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 60, maximum: 90), spacing: GS.Space.s)], spacing: GS.Space.s) {
                ForEach(GemLook.palettes) { palette in
                    let isOn = !showsPhoto && look.palette == palette.id
                    Button {
                        var other = look
                        other.palette = palette.id
                        choose(other)
                    } label: { Swatch(palette: palette, isOn: isOn) }
                        .buttonStyle(.plain)
                        .accessibilityLabel(palette.title)
                        .accessibilityAddTraits(isOn ? .isSelected : [])
                }
            }
        case .style:
            grid { ForEach(GemLook.Style.allCases, id: \.self) { style in tile(style.title, \.style, style) } }
        case .face:
            grid {
                ForEach(GemLook.Face.allCases, id: \.self) { face in front(.face(face)) }
                front(.plain)
            }
        case .symbol:
            grid {
                ForEach(GemLook.symbols, id: \.self) { symbol in front(.symbol(symbol)) }
            }
        }
    }

    private var summary: String {
        showsPhoto ? "a photo" : "\(GemLook.palettes.first { $0.id == look.palette }?.title ?? "") \(look.shape.title.lowercased()), \(look.style.title.lowercased())" + (look.front == .face(.smile) ? "" : ", \(look.front.title.lowercased())")
    }

    private func grid<Tiles: View>(@ViewBuilder _ tiles: () -> Tiles) -> some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: textSize.isAccessibilitySize ? 130 : 76, maximum: 170), spacing: GS.Space.s)], spacing: GS.Space.m, content: tiles)
    }

    private func front(_ front: GemLook.Front) -> some View { tile(front.title, \.front, front) }

    /// The present look with one thing changed.
    private func tile<Value: Hashable>(_ title: String, _ part: WritableKeyPath<GemLook, Value>, _ value: Value) -> some View {
        var other = look
        other[keyPath: part] = value
        return LookTile(name: title, isOn: !showsPhoto && look == other, height: 76) { choose(other) } picture: {
            Avatar(name: title, imagePath: other.path, size: 64)
                .dynamicTypeSize(.large)
                .frame(maxWidth: .infinity)
        }
    }

    private func save() async {
        saving = true
        defer { saving = false }
        do {
            var sent: String?
            if let chosen { sent = try await client.keepPhoto(chosen, companyId: companyId) }
            try await client.updateAgent(id: agentId, ["appearance": look.saved(photo: sent)])
            client.agentsStore.clear()
            NotificationRouter.shared.teamChanged += 1
            await onSaved()
            dismiss()
        } catch {
            failure = settingsReason(error)
        }
    }
}

extension GSAMClient {
    /// Puts a photo in the company's files and gives back its id.
    func keepPhoto(_ photo: UIImage, companyId: String) async throws -> String {
        struct Asset: Decodable { let assetId: String }
        let file = ChatUpload(data: photo.jpegData(compressionQuality: 0.85) ?? Data(), filename: "photo.jpg", contentType: "image/jpeg")
        let asset: Asset = try await upload("/api/companies/\(companyId)/assets/images", file: file, fields: ["namespace": "agent-photos"])
        return asset.assetId
    }

    /// The gem an agent has, also when a photo is in front of it.
    func gem(agentId: String, companyId: String) async throws -> GemLook? {
        struct Agent: Decodable {
            struct Look: Decodable { let paletteId: String, gemStyle: String?, gemCut: String?, mark: String? }
            let id: String
            let appearance: Look?
        }
        let team: [Agent] = try await send("GET", "/api/companies/\(companyId)/agents")
        return team.first { $0.id == agentId }?.appearance.flatMap { GemLook(path: "/api/agent-avatars/gem-v2/\($0.paletteId)/\($0.gemStyle ?? "").\($0.gemCut ?? "").\($0.mark ?? "face").rest.png") }
    }
}

private struct Swatch: View {
    let palette: GemLook.Palette
    let isOn: Bool

    var body: some View {
        Circle()
            .fill(LinearGradient(colors: [Color(rgb: palette.a), Color(rgb: palette.b)], startPoint: .topLeading, endPoint: .bottomTrailing))
            .strokeBorder(GS.border)
            .padding(5)
            .overlay { if isOn { Circle().strokeBorder(GS.primary, lineWidth: 2.5) } }
            .frame(width: 56, height: 56)
            .contentShape(.circle)
    }
}
