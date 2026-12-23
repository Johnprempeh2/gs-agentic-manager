import SwiftUI

extension GSAMClient {
    func deleteCompany(id: String) async throws {
        try await change("DELETE", "/api/companies/\(id)", timeout: 120)
        // Its saved lists would otherwise still show when the server is out of reach.
        cache?.clear()
        agentsStore.clear()
    }
}

/// Only on a server that allows it (the row is hidden otherwise), for the
/// company's owners: type its name, then Face ID.
struct DeleteCompanyView: View {
    let context: SettingsContext
    @State private var typed = ""
    @State private var runner = SettingsRunner()

    var body: some View {
        SettingsScroll {
            if let client = context.client, let id = context.companyId, context.access.owns(id) {
                SettingsLoad { try await client.companyDetail(id: id) } content: { company, _ in
                    form(client, company)
                }
            } else {
                SettingsSection { Text("Only an owner can delete this company.").foregroundStyle(GS.mutedForeground) }
            }
        }
        .settingsErrors(runner)
        .settingsPage("Delete the company")
    }

    /// The whole name, as it is written.
    static func matches(_ typed: String, _ name: String) -> Bool {
        typed.trimmingCharacters(in: .whitespacesAndNewlines) == name.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    @ViewBuilder
    private func form(_ client: GSAMClient, _ company: CompanyDetail) -> some View {
        SettingsSection {
            Text("Every agent, task, comment, document, project, routine and skill in \(company.name).")
            Text("Its secrets, connected apps, budgets, costs and history.")
            Text("Everyone's access to it. People keep their own sign-in.")
        } header: {
            Text("What is deleted, for everyone")
        } footer: {
            Text("This cannot be undone. Backups the server already made keep their copy, and files in agents' folders on the server stay, until someone clears them.")
        }

        if company.status != "paused", company.status != "archived" {
            SettingsSection {
                Text("Agents may be working right now. Pause the company first, so nothing is cut off halfway.")
                SettingsLink(value: SettingsRoute.stopCompany) { SettingsLabel(title: "Pause or archive instead", symbol: "pause.circle") }
            }
        }

        SettingsSection {
            SettingsExactField(title: "Type \(company.name) to delete it", text: $typed)
            SettingsActionButton(title: "Delete \(company.name)", runner: runner, role: .destructive, question: "Delete \(company.name) for good?",
                                 message: "Everything in it is lost, for everyone. This cannot be undone.", sensitive: true) {
                try await client.deleteCompany(id: company.id)
                await context.companiesChanged(nil)
            }
            .disabled(!Self.matches(typed, company.name))
            if runner.busy { ProgressView("Deleting").frame(maxWidth: .infinity) }
        }
    }
}
