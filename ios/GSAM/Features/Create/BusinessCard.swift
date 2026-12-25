import PhotosUI
import SwiftUI
import Vision

/// What a business card says. It is read on the phone: the photo is not sent or kept.
struct BusinessCard: Equatable, Sendable {
    var company = ""
    var website = ""
    var name = ""
    var role = ""
    var email = ""
    var phone = ""

    var isEmpty: Bool { self == BusinessCard() }

    /// Without the company's own details.
    var person: BusinessCard {
        var card = self
        (card.company, card.website) = ("", "")
        return card
    }

    static func read(_ photo: Data) async throws -> BusinessCard {
        var request = RecognizeTextRequest()
        request.recognitionLevel = .accurate
        // Names and web addresses are not dictionary words.
        request.usesLanguageCorrection = false
        request.automaticallyDetectsLanguage = true
        return BusinessCard(lines: try await request.perform(on: photo).compactMap { $0.topCandidates(1).first?.string })
    }

    init() {}

    /// Sorts the card's lines into fields. What it cannot place stays blank, and the
    /// person checks the rest before anything is saved.
    init(lines: [String]) {
        let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue | NSTextCheckingResult.CheckingType.phoneNumber.rawValue)
        var rest: [String] = []
        for line in lines.map({ $0.trimmingCharacters(in: .whitespacesAndNewlines) }) where !line.isEmpty {
            let found = detector?.matches(in: line, range: NSRange(line.startIndex..., in: line)) ?? []
            if found.isEmpty { rest.append(line) }
            for match in found {
                if let url = match.url {
                    if url.scheme == "mailto" {
                        if email.isEmpty { email = url.absoluteString.dropFirst("mailto:".count).lowercased() }
                    } else if website.isEmpty, let host = url.host() { website = host.lowercased() }
                } else if let number = match.phoneNumber, !line.lowercased().hasPrefix("f") {
                    // A mobile reaches the person; an office line may not.
                    if phone.isEmpty || line.lowercased().hasPrefix("m") { phone = number }
                }
            }
        }
        let domain = email.split(separator: "@").last.map(String.init) ?? ""
        if website.isEmpty, !Self.sharedMail.contains(where: domain.hasPrefix) { website = domain }

        let label = website.replacingOccurrences(of: "www.", with: "").split(separator: ".").first.map(String.init) ?? ""
        let brand = Self.squash(label)
        company = rest.first { !brand.isEmpty && Self.squash($0) == brand }
            ?? rest.first { !Self.words($0).isDisjoint(with: Self.companyWords) }
            ?? rest.first { brand.count >= 4 && Self.squash($0).contains(brand) } ?? ""
        rest.removeAll { $0 == company }

        role = rest.first { !Self.words($0).isDisjoint(with: Self.roleWords) && !$0.contains(where: \.isNumber) } ?? ""
        rest.removeAll { $0 == role }

        let mailbox = email.split(separator: "@").first.map(String.init) ?? ""
        let people = rest.filter { line in
            (2...4).contains(line.split(separator: " ").count) && line.first?.isUppercase == true
                && line.allSatisfy { $0.isLetter || " .'\u{2019}-".contains($0) }
        }
        name = people.first { Self.words($0).contains { $0.count > 2 && mailbox.contains($0) } } ?? people.first ?? ""
        if name == name.uppercased() { name = name.capitalized }
    }

    private static func squash(_ text: String) -> String { text.lowercased().filter { $0.isLetter || $0.isNumber } }
    private static func words(_ text: String) -> Set<String> { Set(text.lowercased().split { !$0.isLetter }.map(String.init)) }

    /// Mail that says nothing about where someone works.
    private static let sharedMail = ["gmail.", "googlemail.", "outlook.", "hotmail.", "yahoo.", "icloud.", "me.com", "live.", "aol.", "proton"]
    private static let companyWords: Set = ["ltd", "limited", "llp", "plc", "inc", "llc", "gmbh", "pty", "corp", "corporation"]
    private static let roleWords: Set = [
        "director", "manager", "head", "founder", "cofounder", "owner", "partner", "officer", "lead", "president", "chief", "chair", "ceo", "cto", "cfo", "coo", "cmo",
        "engineer", "designer", "consultant", "developer", "architect", "analyst", "assistant", "associate", "executive", "adviser", "advisor", "accountant",
        "solicitor", "producer", "editor", "specialist", "coordinator", "administrator", "sales", "marketing",
    ]
}

/// "Scan a business card": the camera or a photo, read into the form below it.
struct ScanCardButton: View {
    let onCard: (BusinessCard) -> Void
    @State private var showingCamera = false
    @State private var showingPhotos = false
    @State private var picked: PhotosPickerItem?
    @State private var reading = false
    @State private var problem: String?

    var body: some View {
        Menu {
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                Button { showingCamera = true } label: { Label("Take Photo", systemImage: "camera") }
            }
            Button { showingPhotos = true } label: { Label("Photo Library", systemImage: "photo.on.rectangle") }
        } label: {
            HStack {
                SettingsLabel(title: "Scan a business card", symbol: "person.text.rectangle", subtitle: problem ?? "Read on this device. The photo is not kept.")
                Spacer(minLength: 0)
                if reading { ProgressView() }
            }
            .frame(minHeight: GS.Size.control)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(reading)
        .photosPicker(isPresented: $showingPhotos, selection: $picked, matching: .images)
        .onChange(of: picked) { _, item in
            guard let item else { return }
            picked = nil
            Task { await read { try await item.loadTransferable(type: Data.self) } }
        }
        .fullScreenCover(isPresented: $showingCamera) {
            CameraPicker { photo in Task { await read { photo } } }.ignoresSafeArea()
        }
        .sensoryFeedback(.warning, trigger: problem) { _, new in new != nil }
    }

    private func read(_ photo: () async throws -> Data?) async {
        reading = true
        defer { reading = false }
        problem = nil
        guard let data = try? await photo(), let card = try? await BusinessCard.read(data), !card.isEmpty else {
            problem = "No details found. Try again in better light, or type them."
            AccessibilityNotification.Announcement(problem ?? "").post()
            return
        }
        onCard(card)
        AccessibilityNotification.Announcement("Card read. Check the details.").post()
    }
}
