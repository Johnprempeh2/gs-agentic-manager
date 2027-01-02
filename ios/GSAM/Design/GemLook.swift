import SwiftUI

/// How an agent looks: a gem's shape, colours and style, what is on its front and what it wears. Read from
/// the picture's address, so every place that shows an agent's picture can draw it here.
struct GemLook: Hashable, Sendable {
    var palette: String
    var style = Style.refined
    var shape = Shape.brilliant
    var front = Front.face(.smile)
    var wears: Wear?

    /// "Flat" stays the server's drawing: it is meant to be flat.
    enum Style: String, CaseIterable, Sendable {
        case refined, playful, candy, glass, metal, marble, opal, agate, galaxy, obsidian, lava, tiger, fizz, badge
        var title: String { self == .refined ? "Classic" : self == .tiger ? "Tiger's eye" : rawValue.capitalized }
        /// The ones every GSAM server knows.
        static let first: [Style] = [.refined, .playful, .glass, .obsidian, .badge]
        /// Seen by the light on their surface, not by light broken up inside. Glass too: it shows what is behind it.
        var isSolid: Bool { [.metal, .marble, .opal, .agate, .obsidian, .glass, .candy, .galaxy, .lava, .tiger, .fizz].contains(self) }
        /// Dark stones: the face is light.
        var glows: Bool { [.obsidian, .galaxy, .lava].contains(self) }
    }

    enum Shape: String, CaseIterable, Sendable {
        case brilliant, round, cushion, emerald, oval, heart, hexagon
        case pear, trillion, star, crystal, pebble, stack
        case cat, cloud, flower, mountain, shield
        var title: String {
            switch self {
            case .brilliant: "Diamond"
            case .emerald: "Square"
            case .trillion: "Triangle"
            case .stack: "Stacked stones"
            default: rawValue.capitalized
            }
        }
        /// The ones every GSAM server knows.
        static let first: [Shape] = [.brilliant, .round, .cushion, .emerald, .oval, .heart, .hexagon]
    }

    enum Face: String, CaseIterable, Sendable {
        case smile = "face", grin, laughing, wink, cheeky, calm, curious, wow, focused, shy, love, starry, glasses, monocle, shades, visor, moustache, sleepy, cat, happy, fangs, pirate, hero, goggles
        /// Only ever shown, on an agent that hit a problem; never picked, and no server knows it.
        case worried
        static let picks = allCases.filter { $0 != .worried }
        var title: String {
            switch self {
            case .smile: "Smile"
            case .shades: "Sunglasses"
            case .starry: "Star eyes"
            case .love: "Heart eyes"
            case .happy: "Delighted"
            default: rawValue.capitalized
            }
        }
    }

    enum Wear: String, CaseIterable, Sendable {
        case headphones, beanie, cap, hardhat, graduation, tophat, crown, party
        var title: String {
            switch self {
            case .beanie: "Woolly hat"
            case .hardhat: "Hard hat"
            case .graduation: "Graduation"
            case .tophat: "Top hat"
            case .party: "Party hat"
            default: rawValue.capitalized
            }
        }
    }

    enum Front: Hashable, Sendable {
        case face(Face), plain
        /// One of the server's agent icons.
        case symbol(String)

        init(mark: String) { self = Face(rawValue: mark).map(Front.face) ?? (mark == "none" ? .plain : .symbol(mark)) }
        var mark: String {
            switch self {
            case let .face(face): face.rawValue
            case .plain: "none"
            case let .symbol(name): name
            }
        }
        var title: String {
            switch self {
            case let .face(face): face.title
            case .plain: "No face"
            case .symbol("cpu"): "Chip"
            case .symbol("zap"): "Lightning"
            case .symbol("cog"): "Gear"
            case let .symbol(name): name.prefix(1).uppercased() + name.dropFirst().replacing("-", with: " ")
            }
        }
    }

    struct Palette: Identifiable, Sendable {
        let id: String
        let a: UInt32
        let b: UInt32
        var title: String {
            let words = id.replacing("gs-", with: "").replacing("-", with: " ")
            return words.prefix(1).uppercased() + words.dropFirst()
        }
        var isBrand: Bool { id.hasPrefix("gs-") }
    }

    static let palettes: [Palette] = [
        .init(id: "gs-lime", a: 0xC8FF00, b: 0x26724F),
        .init(id: "gs-emerald", a: 0x1B5039, b: 0x8FE8BC),
        .init(id: "gs-void", a: 0x3A4A40, b: 0xC8FF00),
        .init(id: "gs-tide", a: 0x1F6F78, b: 0x6FF0E4),
        .init(id: "gs-lagoon", a: 0xC8FF00, b: 0x4ECDC4),
        .init(id: "gs-paper", a: 0xF7F8F4, b: 0x4ECDC4),
        .init(id: "gs-orchid", a: 0xB197FC, b: 0x4ECDC4),
        .init(id: "gs-sunrise", a: 0xFFC857, b: 0xC8FF00),
        .init(id: "bubblegum-sky", a: 0x8BD4FF, b: 0xFF51BF),
        .init(id: "pink-lemonade", a: 0xFF26A8, b: 0xFFF78A),
        .init(id: "orchid-peach", a: 0xE771FF, b: 0xFFD87C),
        .init(id: "coral-mint", a: 0xBEFFE8, b: 0xFF797B),
        .init(id: "lime-lagoon", a: 0xB4FFA4, b: 0x26DFFF),
        .init(id: "arctic-blue", a: 0x97FFF3, b: 0x0084FF),
        .init(id: "solar-flare", a: 0xECCA5C, b: 0xFE3C3F),
        .init(id: "violet-ember", a: 0xFF5C43, b: 0x6262FF),
        .init(id: "deep-tide", a: 0x003D60, b: 0x32FFFC),
        .init(id: "coral-current", a: 0x26E2FF, b: 0xFF6666),
        .init(id: "golden-hour", a: 0xFFCD4F, b: 0xFDE5BA),
        .init(id: "tangerine-cobalt", a: 0xFFAD32, b: 0x4169FF),
        .init(id: "electric-grove", a: 0xB4FF32, b: 0x008D58),
        .init(id: "flamingo-jade", a: 0xFF4F9A, b: 0x36EDAA),
        .init(id: "cherry-pop", a: 0xFF69DB, b: 0xD51C46),
        .init(id: "turquoise-cherry", a: 0x37F0DB, b: 0xFF4F64),
        .init(id: "ultraviolet-tide", a: 0x7516CF, b: 0x00E8D1),
    ]

    /// Names as the server keeps them, in its order. The drawings in GemSymbols come from there too: see scripts/gem-symbols.mjs.
    static let symbols = [
        "bot", "cpu", "brain", "zap", "rocket", "code", "terminal", "shield", "eye", "search", "wrench",
        "hammer", "lightbulb", "sparkles", "star", "heart", "flame", "bug", "cog", "database", "globe", "lock",
        "mail", "message-square", "file-code", "git-branch", "package", "puzzle", "target", "wand", "atom", "circuit-board", "radar",
        "swords", "telescope", "microscope", "crown", "gem", "hexagon", "pentagon", "fingerprint",
    ]
}

extension GemLook: Identifiable {
    var id: Self { self }

    /// Whole looks, for somebody who would rather pick one than build it. One of every shape.
    static let readyMade: [(title: String, look: GemLook)] = [
        ("Molten", GemLook(palette: "solar-flare", style: .lava, shape: .crystal, front: .face(.focused))),
        ("Night sky", GemLook(palette: "ultraviolet-tide", style: .galaxy, shape: .round, front: .face(.wow))),
        ("Captain", GemLook(palette: "deep-tide", shape: .round, front: .face(.pirate), wears: .tophat)),
        ("Black cat", GemLook(palette: "gs-void", style: .obsidian, shape: .cat, front: .face(.cat))),
        ("Tiger", GemLook(palette: "solar-flare", style: .tiger, shape: .cat, front: .face(.fangs))),
        ("DJ", GemLook(palette: "violet-ember", style: .opal, shape: .oval, front: .face(.shades), wears: .headphones)),
        ("Royal", GemLook(palette: "cherry-pop", shape: .cushion, front: .face(.wink), wears: .crown)),
        ("Hero", GemLook(palette: "cherry-pop", style: .candy, shape: .shield, front: .face(.hero))),
        ("Banker", GemLook(palette: "golden-hour", style: .metal, front: .face(.monocle), wears: .tophat)),
        ("Ice cube", GemLook(palette: "arctic-blue", style: .glass, shape: .emerald, front: .face(.cheeky))),
        ("Sweetheart", GemLook(palette: "pink-lemonade", style: .candy, shape: .heart, front: .face(.love))),
        ("Builder", GemLook(palette: "tangerine-cobalt", style: .agate, shape: .hexagon, front: .face(.grin), wears: .hardhat)),
        ("Inventor", GemLook(palette: "golden-hour", style: .metal, shape: .hexagon, front: .face(.goggles), wears: .headphones)),
        ("Scholar", GemLook(palette: "gs-tide", style: .marble, shape: .shield, front: .face(.glasses), wears: .graduation)),
        ("Cloud nine", GemLook(palette: "bubblegum-sky", style: .opal, shape: .cloud, front: .face(.laughing))),
        ("In bloom", GemLook(palette: "gs-sunrise", style: .candy, shape: .flower, front: .face(.smile))),
        ("Summit", GemLook(palette: "gs-emerald", shape: .mountain, front: .face(.calm), wears: .beanie)),
        ("Party star", GemLook(palette: "orchid-peach", style: .fizz, shape: .star, front: .face(.starry), wears: .party)),
        ("Raindrop", GemLook(palette: "deep-tide", style: .glass, shape: .pear, front: .face(.curious))),
        ("Smooth", GemLook(palette: "gs-paper", style: .marble, shape: .pebble, front: .face(.shy))),
        ("Cairn", GemLook(palette: "gs-lime", shape: .stack, front: .face(.smile))),
        ("Pilot", GemLook(palette: "electric-grove", style: .metal, shape: .trillion, front: .face(.visor))),
    ]
}

extension GemLook {
    /// `/api/agent-avatars/gem-v1/<palette>/<style>.<shape>.<pose>.png`; gem-v2 has the front before the pose, and what it wears after the front.
    init?(path: String) {
        let parts = path.prefix { $0 != "?" }.split(separator: "/").map(String.init)
        guard parts.count == 5, parts[0] == "api", parts[1] == "agent-avatars", ["gem-v1", "gem-v2"].contains(parts[2]),
              Self.colours(parts[3]) != nil else { return nil }
        let names = parts[4].split(separator: ".").map(String.init)
        let wears = parts[2] == "gem-v2" && names.count == 6 ? Wear(rawValue: names[3]) : nil
        guard names.count == (parts[2] == "gem-v1" ? 4 : wears == nil ? 5 : 6), let style = Style(rawValue: names[0]), let shape = Shape(rawValue: names[1]) else { return nil }
        self.init(palette: parts[3], style: style, shape: shape, front: parts[2] == "gem-v1" ? .face(.smile) : Front(mark: names[2]), wears: wears)
    }

    /// Whether its face has open eyes to shut.
    var canBlink: Bool {
        guard case let .face(face) = front else { return false }
        return ![.laughing, .happy, .calm, .shy, .love, .starry, .shades, .visor, .hero, .sleepy].contains(face)
    }

    /// Needs a server that knows the newer shapes and fronts, and things to wear.
    var isNew: Bool { front != .face(.smile) || wears != nil || !Shape.first.contains(shape) }

    /// What `PATCH /api/agents/:id` takes. The older form whenever it can say it, for older servers.
    var saved: JSONValue { saved(photo: nil) }

    /// With a photo from the company's files in front. The gem stays under it, for alerts and for when the photo goes.
    func saved(photo: String?) -> JSONValue {
        let newer = isNew || photo != nil
        var fields: [String: JSONValue] = [
            "schemaVersion": .number(1), "characterVersion": .string(newer ? "gem-v2" : "gem-v1"), "paletteId": .string(palette),
            "gemStyle": .string(style.rawValue), "gemCut": .string(shape.rawValue),
        ]
        if newer { fields["mark"] = .string(front.mark) }
        if let wears { fields["wears"] = .string(wears.rawValue) }
        if let photo { fields["photo"] = .string(photo) }
        return .object(fields)
    }

    var path: String {
        "/api/agent-avatars/gem-\(isNew ? "v2" : "v1")/\(palette)/\(style.rawValue).\(shape.rawValue)\(isNew ? ".\(front.mark)" : "")\(wears.map { ".\($0)" } ?? "").rest.png"
    }

    /// Greatstone's own colours, and only what the agent's server knows. A first look is a classic one; after that every style and face comes up. A chosen symbol stays.
    static func random(newer: Bool, not old: GemLook?) -> GemLook {
        let shapes = newer ? Shape.allCases : Shape.first, styles = old == nil ? [.refined] : newer ? Style.allCases : Style.first
        var look: GemLook
        repeat {
            look = GemLook(palette: palettes.filter(\.isBrand).randomElement()!.id, style: styles.randomElement()!, shape: shapes.randomElement()!, front: front(instead: old?.front, newer: newer), wears: newer && old != nil && .random(in: 0..<3) == 0 ? Wear.allCases.randomElement() : nil)
        } while look == old
        return look
    }

    /// A surprise never sleeps: that is how a paused agent looks.
    static let surprises = Face.picks.filter { $0 != .sleepy }

    static func front(instead old: Front?, newer: Bool, face: Face = surprises.randomElement()!) -> Front {
        guard let old else { return .face(.smile) }
        guard newer, case .face = old else { return old }
        return .face(face)
    }

    /// The gem in a picture's address. A flat one is the server's drawing: the same gem in 3D.
    init?(picture: String?) {
        guard let picture, let look = GemLook(path: picture) ?? GemLook(path: picture.replacing("/flat.", with: "/refined.")) else { return nil }
        self = look
    }

    /// In words, such as "Lime diamond, marble, grin".
    var summary: String {
        "\(Self.palettes.first { $0.id == palette }?.title ?? "") \(shape.title.lowercased()), \(style.title.lowercased())" + (front == .face(.smile) ? "" : ", \(front.title.lowercased())") + (wears.map { ", \($0.title.lowercased())" } ?? "")
    }

    static func colours(_ palette: String) -> (a: SIMD3<Float>, b: SIMD3<Float>)? {
        // The server's grey for an agent that has left.
        let found = palette == "muted-dream" ? Palette(id: palette, a: 0xA6AAAD, b: 0x44464A) : palettes.first { $0.id == palette }
        return found.map { (rgb($0.a), rgb($0.b)) }
    }

    fileprivate static func rgb(_ hex: UInt32) -> SIMD3<Float> {
        SIMD3(Float(hex >> 16 & 255), Float(hex >> 8 & 255), Float(hex & 255)) / 255
    }
}
