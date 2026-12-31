import AppIntents
import Foundation

/// The client that best matches a name, as `CompanyClientBrief` in packages/shared/src/types/search.ts.
struct ClientBrief: Decodable, Equatable, Sendable {
    struct Answer: Decodable, Sendable { let brief: ClientBrief? }
    struct Organisation: Decodable, Equatable, Sendable { let name: String; let status: String }
    struct Person: Decodable, Equatable, Sendable { let name: String; let role: String? }
    struct Deal: Decodable, Equatable, Sendable {
        let title: String
        let stageName: String
        let value: Double?
        let currency: String?
        /// "2026-12-31"
        let expectedCloseDate: String?
    }
    struct Touch: Decodable, Equatable, Sendable { let at: String; let label: String }

    let organisation: Organisation
    let people: [Person]
    /// The newest, five at most.
    let openDeals: [Deal]
    let lastTouch: Touch?

    /// What Siri says: who they are, their deals, the last contact, who to ask for.
    func spoken(now: Date, calendar: Calendar = .current) -> String {
        let kind: String? = switch organisation.status {
        case "client": "a client"
        case "prospect": "a prospect"
        case "target": "a target"
        case "former": "a former client"
        default: nil
        }
        let intro = kind.map { "\(organisation.name) is \($0)." } ?? "\(organisation.name)."
        return ([intro, deals(now: now, calendar: calendar), contact(now: now, calendar: calendar)] + [person].compactMap { $0 }).joined(separator: " ")
    }

    private func deals(now: Date, calendar: Calendar) -> String {
        let listed = openDeals.prefix(3).map { deal in
            let money = [SalesMoney(currency: deal.currency, value: deal.value ?? 0)].text
            let date = deal.expectedCloseDate.flatMap { WeekRecap.day($0, calendar: calendar) }.map { day in
                "\(day < calendar.startOfDay(for: now) ? "was due" : "due") \(YearRecap.day(day, calendar: calendar))"
            }
            return [deal.title, money, "at \(deal.stageName)", date].compactMap { $0 }.joined(separator: ", ")
        }.joined(separator: "; ")
        return switch openDeals.count {
        case 0: "No open deals."
        case 1: "One open deal: \(listed)."
        case 2, 3: "\(openDeals.count) open deals: \(listed)."
        case 4: "4 open deals. The newest are \(listed)."
        default: "5 or more open deals. The newest are \(listed)."
        }
    }

    private func contact(now: Date, calendar: Calendar) -> String {
        guard let lastTouch, let at = ISO8601.parse(lastTouch.at) else { return "No contact is written down yet." }
        let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: at), to: calendar.startOfDay(for: now)).day ?? 0
        let when = days <= 0 ? "today" : days == 1 ? "yesterday" : "\(days) days ago"
        return "Last contact \(when). \(SiriCommands.sentence(lastTouch.label))"
    }

    private var person: String? {
        people.first.map { "Your contact there is \([$0.name, $0.role].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: ", "))." }
    }
}

extension GSAMClient {
    func clientBrief(companyId: String, name: String) async throws -> ClientBrief? {
        let answer: ClientBrief.Answer = try await send("GET", "/api/companies/\(companyId)/search/client-brief", query: ["q": name])
        return answer.brief
    }
}

extension SiriCommands {
    // MARK: "Look up a client in GSAM"

    func lookUp(clientNamed name: String) async throws -> String {
        let name = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(200))
        guard !name.isEmpty else { throw SiriError(message: "Say the client's name.") }
        let client = client
        let briefs: [ClientBrief]
        do {
            briefs = try await forEachCompany { try await client.clientBrief(companyId: $0.id, name: name) }.compactMap(\.result)
        } catch let error as GSAMError where error.isFeatureOff {
            throw SiriError(message: "Your GSAM server needs an update before it can look up clients.")
        }
        // The exact name first, when two companies each know one that fits.
        let exact = briefs.first { $0.organisation.name.localizedCaseInsensitiveCompare(name) == .orderedSame }
        return (exact ?? briefs.first)?.spoken(now: now()) ?? "I found no client called \(name)."
    }
}

struct LookUpClientIntent: AppIntent {
    static let title: LocalizedStringResource = "Look up a client"
    static let description = IntentDescription("Says a client's open deals, your last contact with them and who to ask for.")
    /// Names and deal values: never from a locked iPhone.
    static let authenticationPolicy = IntentAuthenticationPolicy.requiresAuthentication

    @Parameter(title: "Client", requestValueDialog: "Which client?")
    var name: String

    static var parameterSummary: some ParameterSummary {
        Summary("Look up \(\.$name)")
    }

    func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
        let name = name
        let reply = try await SiriCommands.spoken { try await SiriCommands.live().lookUp(clientNamed: name) }
        return .result(value: reply, dialog: "\(reply)")
    }
}
