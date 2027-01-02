import PhotosUI
import SwiftUI

/// Choose a picture: a gem with its shape, colours and style, its front and what it wears, or a photo.
struct LookSheet: View {
    private let name: String
    private let title: String
    /// Every shape and front, not only the ones that every server can keep.
    private let knowsNewer: Bool
    private let takesPhotos: Bool
    /// A person's gem is kept as a picture, so it brings its own ground.
    private let isPerson: Bool
    /// The gem under the photo, to go back to.
    private let gem: () async -> GemLook?
    private let keep: (GemLook, UIImage?) async throws -> Void
    private let first: GemLook?
    @State private var look: GemLook
    /// The address of the photo the agent has now.
    private let photo: String?
    /// A photo chosen here, sent on Save.
    @State private var chosen: UIImage?
    @State private var picked: PhotosPickerItem?
    /// A choice about the gem puts the gem in place of the agent's photo.
    @State private var wantsGem = false
    @State private var part: Part
    @State private var saving = false
    @State private var failure: String?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var textSize
    @Environment(\.verticalSizeClass) private var tall

    /// `start` is a look to begin with that nobody has yet, so it can be kept as it is.
    init(name: String, title: String, picture: String? = nil, start: GemLook? = nil, knowsNewer: Bool, takesPhotos: Bool = false, isPerson: Bool = false,
         gem: @escaping () async -> GemLook? = { nil }, keep: @escaping (GemLook, UIImage?) async throws -> Void) {
        self.name = name
        self.title = title
        self.knowsNewer = knowsNewer
        self.takesPhotos = takesPhotos
        self.isPerson = isPerson
        self.gem = gem
        self.keep = keep
        photo = picture.flatMap { $0.hasPrefix("/api/assets/") ? $0 : nil }
        first = picture.flatMap(GemLook.init(path:))
        _look = State(initialValue: start ?? GemLook(picture: picture) ?? GemLook(palette: "gs-emerald"))
        // Nobody wears it yet: start from a whole look.
        _part = State(initialValue: knowsNewer && first == nil && photo == nil ? .readyMade : .shape)
    }

    private enum Part: String, CaseIterable {
        case readyMade = "Ready-made", shape = "Shape", colour = "Colour", style = "Style", face = "Face", wear = "Wear", symbol = "Symbol"
        static let first: [Part] = [.shape, .colour, .style]
    }

    private var showsPhoto: Bool { chosen != nil || (photo != nil && !wantsGem) }
    private var changed: Bool { chosen != nil || (photo == nil ? look != first : wantsGem) }

    private var shapes: [GemLook.Shape] { knowsNewer ? GemLook.Shape.allCases : GemLook.Shape.first }

    var body: some View {
        CreateSheet(title: title, problem: changed ? nil : "Choose another look first.", failure: failure, saving: saving, unsaved: false, action: "Save", scrolls: !hasRoom) {
            await save()
        } fields: {
            VStack(spacing: GS.Space.m) {
                Group {
                    if let chosen {
                        Image(uiImage: chosen).resizable().frame(width: 168, height: 168).clipShape(.circle)
                    } else {
                        Avatar(name: name, imagePath: showsPhoto ? photo : look.path, size: 168, turns: true, ground: isPerson ? GemArt.ground(look) : nil)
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
            .accessibilityLabel("\(title): \(summary)")

            WSChips(chips: (knowsNewer ? Part.allCases : Part.first).map { .init(id: $0.rawValue, label: $0.rawValue) },
                    selection: Binding(get: { part.rawValue }, set: { part = Part(rawValue: $0) ?? part }))
                .padding(.horizontal, -GS.Space.margin)
            if hasRoom {
                ViewThatFits(in: .vertical) {
                    choices.padding(GS.Space.l)
                    ScrollViewReader { page in
                        ScrollView { choices.padding(GS.Space.l) }
                            .onAppear { show(page) }
                    }
                    .id(part)
                }
                // No label here: on a scrolling card it hides every choice from VoiceOver.
                .gsGlass(cornerRadius: GS.Radius.card)
                .clipShape(.rect(cornerRadius: GS.Radius.card))
            } else {
                SettingsSection { choices } header: { EmptyView() } footer: { EmptyView() }
            }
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
            if photo != nil, !wantsGem, let under = await gem(), !wantsGem { look = under }
        }
    }

    /// The gem stays in view while the choices scroll under it. Very large text needs the whole page for that.
    private var hasRoom: Bool { !textSize.isAccessibilitySize && tall != .compact }

    /// A long list opens at the choice that is on.
    private func show(_ page: ScrollViewProxy) {
        switch part {
        case .readyMade: page.scrollTo(look, anchor: .center)
        case .shape: page.scrollTo(look.shape, anchor: .center)
        case .style: page.scrollTo(look.style, anchor: .center)
        case .colour: page.scrollTo(look.palette, anchor: .center)
        case .face: if case .face(let face) = look.front { page.scrollTo(face, anchor: .center) } else { page.scrollTo(look.front, anchor: .center) }
        case .wear: page.scrollTo(look.wears, anchor: .center)
        case .symbol: if case .symbol(let symbol) = look.front { page.scrollTo(symbol, anchor: .center) }
        }
    }

    @ViewBuilder private var shortcuts: some View {
        if showsPhoto {
            Button { choose(look) } label: { shortcut("Use the gem", "diamond") }
        } else {
            Button { choose(.random(newer: knowsNewer, not: look)) } label: { shortcut("Surprise me", "shuffle") }
        }
        if takesPhotos {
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
        case .readyMade:
            grid { ForEach(GemLook.readyMade, id: \.look) { ready in tile(ready.title, \.self, ready.look) } }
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
            grid { ForEach(knowsNewer ? GemLook.Style.allCases : GemLook.Style.first, id: \.self) { style in tile(style.title, \.style, style) } }
        case .face:
            grid {
                ForEach(GemLook.Face.picks, id: \.self) { face in front(.face(face)) }
                front(.plain).id(GemLook.Front.plain)
            }
        case .wear:
            grid { ForEach([nil] + GemLook.Wear.allCases, id: \.self) { item in tile(item?.title ?? "Nothing", \.wears, item) } }
        case .symbol:
            grid {
                ForEach(GemLook.symbols, id: \.self) { symbol in front(.symbol(symbol)) }
            }
        }
    }

    private var summary: String {
        showsPhoto ? "a photo" : look.summary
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
            try await keep(look, chosen)
            dismiss()
        } catch {
            failure = Self.reason(error, for: chosen == nil ? look : nil)
        }
    }

    /// A server from before a stone, shape or face only says that the request is not valid.
    static func reason(_ error: Error, for look: GemLook?) -> String {
        if case GSAMError.server(status: 400, _) = error, let look, look.isNew || !GemLook.Style.first.contains(look.style) {
            return "This GSAM server does not know this look yet. Choose another one, or ask whoever runs GSAM to update it."
        }
        return settingsReason(error)
    }
}

extension LookSheet {
    /// Whether the server that gave this picture address keeps the newer shapes, faces and symbols.
    static func knowsNewer(_ picture: String?) -> Bool { picture.map { $0.hasPrefix("/api/assets/") || $0.contains("/gem-v2/") } ?? false }

    /// An agent's look. The server's own picture address says which looks it can keep.
    init(agentId: String, companyId: String, name: String, picture: String?, client: GSAMClient, onSaved: @escaping () async -> Void) {
        let newer = Self.knowsNewer(picture)
        self.init(name: name, title: "\(name)'s look", picture: picture, knowsNewer: newer, takesPhotos: newer) {
            try? await client.gem(agentId: agentId, companyId: companyId)
        } keep: { look, chosen in
            var photo: String?
            if let chosen { photo = try await client.keepPhoto(chosen, companyId: companyId) }
            try await client.updateAgent(id: agentId, ["appearance": look.saved(photo: photo)])
            client.agentsStore.clear()
            NotificationRouter.shared.teamChanged += 1
            await onSaved()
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
            struct Look: Decodable { let paletteId: String, gemStyle: String?, gemCut: String?, mark: String?, wears: String? }
            let id: String
            let appearance: Look?
        }
        let team: [Agent] = try await send("GET", "/api/companies/\(companyId)/agents")
        return team.first { $0.id == agentId }?.appearance.flatMap { GemLook(path: "/api/agent-avatars/gem-v2/\($0.paletteId)/\($0.gemStyle ?? "").\($0.gemCut ?? "").\($0.mark ?? "face")\($0.wears.map { ".\($0)" } ?? "").rest.png") }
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
