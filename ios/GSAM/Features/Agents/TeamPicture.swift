import SwiftUI

/// The whole team in one picture to share: the lead in front, the others below.
struct TeamPicture: Hashable {
    struct Member: Hashable, Identifiable {
        let id: String
        let name: String
        var job: String?
        var picture: String?
    }

    static let most = 25, longestTitle = 40
    var title = "Meet the team"
    var company: String
    /// The lead first.
    var members: [Member]
    var showsJobs = true
    var dark = true
    /// The company's own logo goes on top; the Greatstone mark then signs the picture.
    var logo: String?
    static let logoKey = "logo"

    static func members(_ rows: [AgentRow], companyId: String) -> [Member] {
        rows.filter { $0.company.id == companyId }
            .sorted { ($0.isLead ? 0 : 1, $0.agent.name.lowercased()) < ($1.isLead ? 0 : 1, $1.agent.name.lowercased()) }
            .map { Member(id: $0.id, name: $0.agent.name, job: $0.agent.title, picture: $0.agent.awakePath) }
    }

    /// How many stand in each row under the lead: rows as even as they can be, the longest last.
    static func lines(_ count: Int) -> [Int] {
        guard count > 0 else { return [] }
        let wide = count <= 3 ? 3 : count <= 8 ? 4 : count <= 15 ? 5 : 6
        let rows = (count + wide - 1) / wide
        return (0 ..< rows).map { (count + $0) / rows }
    }
}

struct TeamPictureCard: View {
    static let width: CGFloat = 390, height: CGFloat = 488, margin: CGFloat = 24
    let picture: TeamPicture
    let images: [String: UIImage]

    var body: some View {
        let shown = picture.members.prefix(TeamPicture.most), others = Array(shown.dropFirst())
        let lines = TeamPicture.lines(others.count), cell = (Self.width - Self.margin * 2) / CGFloat(lines.max() ?? 1)
        VStack(spacing: 18) {
            VStack(spacing: 6) {
                if let logo = images[TeamPicture.logoKey] { LogoPicture(image: logo, height: 44).padding(.bottom, 2) } else { GreatstoneMark(height: 22) }
                Text(picture.title).font(.custom(GS.Weight.bold.rawValue, fixedSize: 30)).foregroundStyle(GS.foreground)
                    .lineLimit(2).multilineTextAlignment(.center)
                if !picture.company.isEmpty { Text(picture.company).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.mutedForeground) }
            }
            .minimumScaleFactor(0.6)
            Spacer(minLength: 0)
            if let lead = shown.first { person(lead, size: others.isEmpty ? 170 : 112).frame(maxWidth: 240) }
            ForEach(lines.indices, id: \.self) { line in
                let start = lines.prefix(line).reduce(0, +)
                HStack(alignment: .top, spacing: 0) {
                    ForEach(others[start ..< start + lines[line]]) { person($0, size: min(84, cell * 0.78)).frame(width: cell) }
                }
            }
            if picture.members.count > shown.count {
                Text("and \(picture.members.count - shown.count) more").font(GS.font(.footnote, .semibold)).foregroundStyle(GS.mutedForeground)
            }
            Spacer(minLength: 0)
            HStack(spacing: 5) {
                if images[TeamPicture.logoKey] != nil { GreatstoneMark(height: 12) }
                Text("Made with GSAM").font(GS.font(.caption2, .semibold)).foregroundStyle(GS.mutedForeground)
            }
        }
        .lineLimit(1)
        .padding(Self.margin)
        .frame(width: Self.width)
        .frame(minHeight: Self.height)
        .background {
            ZStack {
                GS.background
                LinearGradient(colors: [Color(rgb: ThemeChoice.current.shade(dark: picture.dark).glow.0), GS.background], startPoint: .top, endPoint: .bottom)
            }
        }
        .environment(\.colorScheme, picture.dark ? .dark : .light)
        .dynamicTypeSize(.large)
    }

    private func person(_ member: TeamPicture.Member, size: CGFloat) -> some View {
        let isPhoto = member.picture?.hasPrefix("/api/assets/") == true
        return VStack(spacing: 2) {
            ZStack {
                Circle().fill(GS.avatarFill)
                if let image = images[member.id] {
                    Image(uiImage: image).resizable().aspectRatio(contentMode: isPhoto ? .fill : .fit).padding(isPhoto ? 0 : size * 0.05)
                } else {
                    Text(AvatarTint.initials(member.name)).font(.custom(GS.Weight.bold.rawValue, fixedSize: size * 0.34)).foregroundStyle(GS.foreground)
                }
            }
            .frame(width: size, height: size)
            .clipShape(.circle)
            .overlay(Circle().strokeBorder(GS.bubbleInBorder))
            .padding(.bottom, 4)
            Text(member.name).font(.custom(GS.Weight.bold.rawValue, fixedSize: size > 100 ? 17 : 12)).foregroundStyle(GS.foreground)
                .minimumScaleFactor(0.7).fixedSize(horizontal: false, vertical: true)
            if picture.showsJobs, let job = member.job, !job.isEmpty {
                Text(job).font(.custom(GS.Weight.medium.rawValue, fixedSize: size > 100 ? 12 : 9)).foregroundStyle(GS.mutedForeground)
                    .lineLimit(4).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, 2)
    }

    /// Three pixels to the point: 1,170 wide.
    @MainActor static func image(_ picture: TeamPicture, images: [String: UIImage]) -> UIImage? {
        let renderer = ImageRenderer(content: TeamPictureCard(picture: picture, images: images))
        renderer.scale = 3
        return renderer.uiImage
    }
}

/// Makes the picture on this phone; it goes only where the person shares it.
struct TeamPictureSheet: View {
    let rows: [AgentRow]
    let client: GSAMClient?
    @State private var companyId: String
    @State private var picture: TeamPicture
    /// Nil while they load: the picture waits for them, so nobody shares letters.
    @State private var images: [String: UIImage]?
    @State private var made: UIImage?
    @Environment(\.dismiss) private var dismiss

    init(rows: [AgentRow], client: GSAMClient) {
        self.rows = rows
        self.client = client
        let first = rows.first?.company
        _companyId = State(initialValue: first?.id ?? "")
        _picture = State(initialValue: TeamPicture(company: first?.shownName ?? "", members: TeamPicture.members(rows, companyId: first?.id ?? ""), logo: Faces.shared.path(first?.id)))
    }

    /// A team that is only an example. The client is for a visitor's logo on the sample company.
    init(picture: TeamPicture, client: GSAMClient?) {
        rows = []
        self.client = client
        _companyId = State(initialValue: "")
        _picture = State(initialValue: picture)
    }

    private var companies: [Company] {
        rows.map(\.company).reduce(into: []) { found, company in if !found.contains(where: { $0.id == company.id }) { found.append(company) } }
    }

    private struct Drawing: Hashable { let picture: TeamPicture; let loaded: Set<String>? }

    var body: some View {
        NavigationStack {
            SettingsScroll {
                Group {
                    if let made {
                        Image(uiImage: made).resizable().scaledToFit()
                            .clipShape(.rect(cornerRadius: GS.Radius.card))
                            .shadow(color: GS.primary.opacity(0.2), radius: 20, y: 8)
                            .accessibilityLabel("\([picture.title, picture.company].filter { !$0.isEmpty }.joined(separator: ", ")): \(picture.members.map(\.name).formatted())")
                    } else {
                        ProgressView().frame(height: 320)
                    }
                }
                .frame(maxWidth: 420)
                .frame(maxWidth: .infinity)
                if let made {
                    let image = Image(uiImage: made)
                    ShareLink(item: image, preview: SharePreview(picture.title, image: image)) {
                        Label("Share", systemImage: "square.and.arrow.up").frame(maxWidth: .infinity)
                    }
                    .buttonStyle(GSPrimaryButtonStyle())
                }
                SettingsSection {
                    if companies.count > 1 {
                        SettingsPicker("Company", selection: $companyId) { ForEach(companies) { Text($0.shownName).tag($0.id) } }
                    }
                    SettingsField(title: "Title", text: $picture.title)
                    Toggle(rows.isEmpty ? "What they do" : "Job titles", isOn: $picture.showsJobs)
                    Toggle("Dark", isOn: $picture.dark)
                } footer: {
                    Text("Made on this device. It goes only where you share it.")
                }
            }
            .font(GS.font(.body))
            .tint(GS.primary)
            .navigationTitle("Team picture")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
        .onChange(of: picture.title) { _, title in
            if title.count > TeamPicture.longestTitle { picture.title = String(title.prefix(TeamPicture.longestTitle)) }
        }
        .onChange(of: companyId) { _, id in
            picture.company = companies.first { $0.id == id }?.shownName ?? ""
            picture.members = TeamPicture.members(rows, companyId: id)
            picture.logo = Faces.shared.path(id)
            images = nil
            made = nil
        }
        .task(id: companyId) {
            await withTaskGroup(of: (String, UIImage?).self) { group in
                group.addTask { [client, logo = picture.logo] in
                    // Straight from the first look, before there is a sample company to ask.
                    if client == nil { return (TeamPicture.logoKey, SampleCompany.logo.flatMap { UIImage(data: $0) }) }
                    return (TeamPicture.logoKey, await CompanyLogo.image(logo, client: client))
                }
                for member in picture.members.prefix(TeamPicture.most) {
                    guard let path = member.picture else { continue }
                    group.addTask { [client] in
                        if let look = GemLook(path: path) { return (member.id, await AvatarCache.shared.draw(look, pixels: 512)) }
                        guard let client else { return (member.id, nil) }
                        return (member.id, await AvatarCache.shared.image(path: path, client: client))
                    }
                }
                var found: [String: UIImage] = [:]
                for await (id, image) in group { found[id] = image }
                images = found
            }
        }
        .task(id: Drawing(picture: picture, loaded: images.map { Set($0.keys) })) {
            if let images { made = TeamPictureCard.image(picture, images: images) }
        }
    }
}
