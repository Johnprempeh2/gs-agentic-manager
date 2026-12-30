import SwiftUI

extension GSAMClient {
    /// The clients a meeting can be matched with, on this device: nothing about the meeting is sent. Nil when they cannot be read.
    // ponytail: the first 200 clients; more need a match on the server.
    func meetingClients(of company: Company) async -> [WSOrganisation]? {
        try? await wsOrganisationPage(companyId: company.id, status: "", search: "", archived: false, limit: 200).items
    }
}

extension WSOrganisation {
    /// "Negotiation": the stage of the first deal that is still open.
    var openStage: String? { pipelines?.first { $0.terminalKind == nil && $0.stageName != nil }?.stageName }

    /// Their page, for a link from outside the clients' own lists.
    func href(in company: Company) -> String? { company.issuePrefix.map { "/\($0)/clients/\(id)" } }
}

/// The client a meeting is with, on the event's sheet: where they stand and when anyone last spoke to them. Opens their page.
struct MeetingClientCard: View {
    let client: WSOrganisation
    let company: Company
    let session: Session
    let open: () -> Void
    @State private var last: Date?

    var body: some View {
        Button(action: open) {
            SettingsChevron {
                SettingsLabel(title: client.name, symbol: "building.2", subtitle: Self.facts(client, last: last))
            }
            .font(GS.font(.body))
            .frame(minHeight: GS.Size.control)
            .padding(14)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(GS.card))
            .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(GS.border))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint("Opens the client\u{2019}s page")
        .task { last = try? await session.client.wsClientHistory(companyId: company.id, id: client.id).lastContactAt }
    }

    /// "Client · Negotiation · Last activity 2 days ago".
    static func facts(_ client: WSOrganisation, last: Date?) -> String {
        [client.statusLabel, client.openStage, last.map { "Last activity \($0.formatted(.relative(presentation: .named)))" }]
            .compactMap { $0 }.joined(separator: " \u{00B7} ")
    }
}

/// The same on Today, in one line under the meeting.
struct MeetingClientLine: View {
    let client: WSOrganisation
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Image(systemName: "building.2").accessibilityHidden(true)
                Text([client.name, client.openStage].compactMap { $0 }.joined(separator: " \u{00B7} ")).gsLineLimit(2).multilineTextAlignment(.leading)
                Image(systemName: "chevron.forward").font(GS.font(.caption2, .bold)).foregroundStyle(GS.mutedForeground).accessibilityHidden(true)
            }
            .font(GS.font(.footnote, .semibold))
            .foregroundStyle(GS.foreground)
        }
        .buttonStyle(.gsTap)
        .accessibilityHint("Opens the client\u{2019}s page")
    }
}
