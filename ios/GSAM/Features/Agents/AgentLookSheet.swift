import SwiftUI

/// Choose an agent's gem: its shape, colours and style and, where the server knows them, what is on its front.
struct AgentLookSheet: View {
    let agentId: String
    let name: String
    let client: GSAMClient
    let onSaved: () async -> Void
    /// The server's own picture address says which looks it can keep.
    private let knowsNewer: Bool
    private let first: GemLook?
    @State private var look: GemLook
    @State private var part = Part.shape
    @State private var saving = false
    @State private var failure: String?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var textSize

    init(agentId: String, name: String, picture: String?, client: GSAMClient, onSaved: @escaping () async -> Void) {
        self.agentId = agentId
        self.name = name
        self.client = client
        self.onSaved = onSaved
        knowsNewer = picture?.contains("/gem-v2/") == true
        first = picture.flatMap(GemLook.init(path:))
        // A flat gem is the server's drawing: start from the same gem in 3D.
        _look = State(initialValue: first ?? picture.flatMap { GemLook(path: $0.replacing("/flat.", with: "/refined.")) } ?? GemLook(palette: "gs-emerald"))
    }

    private enum Part: String, CaseIterable {
        case shape = "Shape", colour = "Colour", style = "Style", face = "Face", symbol = "Symbol"
        static let first: [Part] = [.shape, .colour, .style]
    }

    private var shapes: [GemLook.Shape] { knowsNewer ? GemLook.Shape.allCases : GemLook.Shape.first }

    var body: some View {
        CreateSheet(title: "\(name)'s look", problem: look == first ? "Choose another look first." : nil, failure: failure, saving: saving, unsaved: false, action: "Save") {
            await save()
        } fields: {
            VStack(spacing: GS.Space.m) {
                Avatar(name: name, imagePath: look.path, size: 168)
                    .shadow(color: GS.primary.opacity(0.25), radius: 24, y: 8)
                    .dynamicTypeSize(.large)
                Button { look = .random(shapes: shapes, not: look) } label: {
                    Label("Surprise me", systemImage: "shuffle")
                        .font(GS.font(.subheadline, .semibold))
                        .padding(.horizontal, GS.Space.l)
                        .frame(minHeight: GS.Size.control)
                        .gsGlass(cornerRadius: 999, interactive: true)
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
    }

    @ViewBuilder private var choices: some View {
        switch part {
        case .shape:
            grid { ForEach(shapes, id: \.self) { shape in tile(shape.title, \.shape, shape) } }
        case .colour:
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 60, maximum: 90), spacing: GS.Space.s)], spacing: GS.Space.s) {
                ForEach(GemLook.palettes) { palette in
                    Button { look.palette = palette.id } label: { Swatch(palette: palette, isOn: look.palette == palette.id) }
                        .buttonStyle(.plain)
                        .accessibilityLabel(palette.title)
                        .accessibilityAddTraits(look.palette == palette.id ? .isSelected : [])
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
        "\(GemLook.palettes.first { $0.id == look.palette }?.title ?? "") \(look.shape.title.lowercased()), \(look.style.title.lowercased())" + (look.front == .face(.smile) ? "" : ", \(look.front.title.lowercased())")
    }

    private func grid<Tiles: View>(@ViewBuilder _ tiles: () -> Tiles) -> some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: textSize.isAccessibilitySize ? 130 : 76, maximum: 170), spacing: GS.Space.s)], spacing: GS.Space.m, content: tiles)
    }

    private func front(_ front: GemLook.Front) -> some View { tile(front.title, \.front, front) }

    /// The present look with one thing changed.
    private func tile<Value: Hashable>(_ title: String, _ part: WritableKeyPath<GemLook, Value>, _ value: Value) -> some View {
        var other = look
        other[keyPath: part] = value
        return LookTile(name: title, isOn: look == other, height: 76) { look = other } picture: {
            Avatar(name: title, imagePath: other.path, size: 64)
                .dynamicTypeSize(.large)
                .frame(maxWidth: .infinity)
        }
    }

    private func save() async {
        saving = true
        defer { saving = false }
        do {
            try await client.updateAgent(id: agentId, ["appearance": look.saved])
            client.agentsStore.clear()
            NotificationRouter.shared.teamChanged += 1
            await onSaved()
            dismiss()
        } catch {
            failure = settingsReason(error)
        }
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
