import SwiftUI

/// New gems for the whole team at once.
struct TeamLooks: Hashable {
    /// Off keeps the gem each has, for only a new hat or face.
    var newGems = true
    /// One for everybody; nil mixes them.
    var style: GemLook.Style?
    var allColours = false
    var newFaces = true
    var clothes = Clothes.asNow

    enum Clothes: Hashable { case asNow, mixed, all(GemLook.Wear?) }

    /// Who it dresses: a photo stays.
    static func team(_ rows: [AgentRow], companyId: String) -> [AgentRow] {
        rows.filter { $0.company.id == companyId && GemLook(picture: $0.agent.avatarUrl) != nil }
    }

    /// One each, dealt like cards: a shape, a colour or a face comes back only
    /// after all the others. Once the same pairs of shape and colour would come
    /// round again the colours move on by one, so every pair is used first.
    func looks(for team: [AgentRow], newer: Bool) -> [String: GemLook] {
        let shapes = (newer ? GemLook.Shape.allCases : GemLook.Shape.first).shuffled()
        let palettes = GemLook.palettes.filter { allColours || $0.isBrand }.shuffled()
        let styles = style.map { [$0] } ?? (newer ? GemLook.Style.allCases : GemLook.Style.first).shuffled()
        let faces = GemLook.surprises.shuffled(), wardrobe = GemLook.Wear.allCases.shuffled()
        var lap = shapes.count
        while lap % palettes.count != 0 { lap += shapes.count }
        var looks: [String: GemLook] = [:]
        for (index, row) in team.enumerated() {
            let now = GemLook(picture: row.agent.avatarUrl), old = now?.front ?? .face(.smile)
            let wears = switch clothes {
            case .asNow: now?.wears
            case .mixed: wardrobe[index % wardrobe.count]
            case let .all(one): one
            }
            let new = GemLook(palette: palettes[(index + index / lap) % palettes.count].id, style: styles[index % styles.count], shape: shapes[index % shapes.count])
            var look = newGems ? new : now ?? new
            look.front = newFaces ? GemLook.front(instead: old, newer: newer, face: faces[index % faces.count]) : old
            look.wears = newer ? wears : nil
            looks[row.id] = look
        }
        return looks
    }

    /// Whether "Surprise me" has anything to deal again.
    var surprises: Bool { newGems || newFaces || clothes == .mixed }
}

struct TeamLooksSheet: View {
    let rows: [AgentRow]
    let client: GSAMClient
    @State private var companyId: String
    @State private var choice = TeamLooks()
    /// What each has now on the server, had when this opened, and would get.
    @State private var worn: [String: GemLook]
    @State private var before: [String: GemLook]
    @State private var looks: [String: GemLook] = [:]
    @State private var asks = false
    @State private var saving = false
    @State private var saved = false
    @State private var failure: String?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var textSize

    init(rows: [AgentRow], client: GSAMClient) {
        self.rows = rows
        self.client = client
        let now = Dictionary(rows.compactMap { row in GemLook(picture: row.agent.avatarUrl).map { (row.id, $0) } }) { first, _ in first }
        _companyId = State(initialValue: rows.first?.company.id ?? "")
        _worn = State(initialValue: now)
        _before = State(initialValue: now)
    }

    private var team: [AgentRow] { TeamLooks.team(rows, companyId: companyId) }
    private var newer: Bool { team.contains { LookSheet.knowsNewer($0.agent.avatarUrl) } }
    private var changes: [AgentRow] { team.filter { looks[$0.id] != nil && looks[$0.id] != worn[$0.id] } }
    private var companies: [Company] {
        rows.map(\.company).reduce(into: []) { found, company in if !found.contains(where: { $0.id == company.id }) { found.append(company) } }
    }

    private struct Ask: Hashable { let companyId: String; let choice: TeamLooks }

    var body: some View {
        NavigationStack {
            SettingsScroll {
                if team.isEmpty {
                    GSEmptyState(title: "Nobody to dress", symbol: "diamond", message: "Every agent here has a photo, or this server has no gems yet.")
                } else {
                    grid
                    if let failure {
                        SettingsSection {
                            Label(failure, systemImage: "exclamationmark.triangle.fill").font(GS.font(.subheadline, .medium)).foregroundStyle(GS.destructive)
                        }
                    }
                    if worn != before { putBack }
                    if !saved { options }
                }
            }
            .font(GS.font(.body))
            .tint(GS.primary)
            .disabled(saving)
            .navigationTitle("Dress the team")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if !saved { ToolbarItem(placement: .cancellationAction) { CancelButton(unsaved: false) } }
                ToolbarItem(placement: .confirmationAction) {
                    if saving {
                        ProgressView()
                    } else if saved {
                        Button("Done") { dismiss() }
                    } else {
                        Button("Save") { asks = true }.disabled(changes.isEmpty)
                            .confirmationDialog("Give \(changes.count) \(changes.count == 1 ? "agent" : "agents") a new look?", isPresented: $asks, titleVisibility: .visible) {
                                Button("Change \(changes.count == 1 ? "the look" : "their looks")") { Task { await wear(looks) } }
                            } message: {
                                Text("Everybody in the company sees them. You can put the old ones back right after.")
                            }
                    }
                }
            }
        }
        .interactiveDismissDisabled(saving)
        .sensoryFeedback(.selection, trigger: looks)
        .sensoryFeedback(.success, trigger: saved) { _, now in now }
        .onChange(of: Ask(companyId: companyId, choice: choice), initial: true) { old, now in
            let shown = looks
            shuffle()
            // Another hat goes on the gems shown.
            guard old.companyId == now.companyId, old.choice.clothes != now.choice.clothes else { return }
            looks.merge(shown) { new, kept in
                var kept = kept
                kept.wears = new.wears
                return kept
            }
        }
    }

    private var grid: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: textSize.isAccessibilitySize ? 140 : 96, maximum: 180), spacing: GS.Space.s)], spacing: GS.Space.l) {
            ForEach(team) { row in
                Menu {
                    Button("Another look", systemImage: "shuffle") { looks.merge(choice.looks(for: [row], newer: newer)) { $1 } }
                        .disabled(!choice.surprises)
                    Button("The look it has now", systemImage: "arrow.uturn.backward") { looks[row.id] = worn[row.id] }
                } label: {
                    VStack(spacing: GS.Space.s) {
                        Avatar(name: row.agent.name, imagePath: (looks[row.id] ?? worn[row.id])?.path, size: 84).dynamicTypeSize(.large)
                        Text(row.agent.name).font(GS.font(.footnote, .semibold)).foregroundStyle(GS.foreground).lineLimit(1).minimumScaleFactor(0.7)
                    }
                    .frame(maxWidth: .infinity)
                    .contentShape(.rect)
                }
                .disabled(saved)
                .accessibilityLabel(row.agent.name)
                .accessibilityValue(looks[row.id].map(\.summary) ?? "")
            }
        }
    }

    @ViewBuilder private var options: some View {
        Button { shuffle() } label: { Label("Surprise me", systemImage: "shuffle").frame(maxWidth: .infinity) }
            .buttonStyle(GSPrimaryButtonStyle())
            .disabled(!choice.surprises)
        SettingsSection {
            if companies.count > 1 {
                SettingsPicker("Company", selection: $companyId) { ForEach(companies) { Text($0.name).tag($0.id) } }
            }
            if newer { Toggle("New gems", isOn: $choice.newGems) }
            if choice.newGems {
                SettingsPicker("Style", selection: $choice.style) {
                    Text("Mixed").tag(GemLook.Style?.none)
                    ForEach(newer ? GemLook.Style.allCases : GemLook.Style.first, id: \.self) { Text($0.title).tag(GemLook.Style?.some($0)) }
                }
                SettingsPicker("Colours", selection: $choice.allColours) {
                    Text("Brand").tag(false)
                    Text("All").tag(true)
                }
            }
            if newer {
                Toggle("New faces", isOn: $choice.newFaces)
                SettingsPicker("Hats", selection: $choice.clothes) {
                    Text("As they are").tag(TeamLooks.Clothes.asNow)
                    Text("Mixed").tag(TeamLooks.Clothes.mixed)
                    Text("None").tag(TeamLooks.Clothes.all(nil))
                    ForEach(GemLook.Wear.allCases, id: \.self) { Text($0.title).tag(TeamLooks.Clothes.all($0)) }
                }
            }
        } footer: {
            Text("Tap an agent to change only that one. A photo stays, and so does a symbol you chose.")
        }
    }

    private var putBack: some View {
        SettingsSection {
            if saved { Label("The team has its new looks.", systemImage: "checkmark.circle.fill").foregroundStyle(GS.primary) }
            Button("Put the old looks back", systemImage: "arrow.uturn.backward") {
                Task { if await wear(before) { looks = before; saved = false } }
            }
        }
    }

    private func shuffle() {
        guard !saving, !saved else { return }
        looks = choice.looks(for: team, newer: newer)
        failure = nil
    }

    /// One after the other, and it stops at the first refusal: what went through stays.
    @discardableResult private func wear(_ looks: [String: GemLook]) async -> Bool {
        let team = team.filter { looks[$0.id] != nil && looks[$0.id] != worn[$0.id] }
        saving = true
        failure = nil
        defer {
            saving = false
            client.agentsStore.clear()
            NotificationRouter.shared.teamChanged += 1
        }
        for (index, row) in team.enumerated() {
            guard let look = looks[row.id] else { continue }
            do {
                try await client.updateAgent(id: row.id, ["appearance": look.saved])
                worn[row.id] = look
            } catch {
                failure = (index > 0 ? "\(index) of \(team.count) changed. " : "") + LookSheet.reason(error, for: look)
                return false
            }
        }
        saved = true
        return true
    }
}
