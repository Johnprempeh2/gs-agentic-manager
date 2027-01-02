import SwiftUI

/// Setting up a chat bot, step by step, from new, unfinished or broken.
struct ChatBotSetup: View {
    @State var model: ChatBotModel
    let agents: [Agent]
    /// Started before and not finished; carried on rather than made twice.
    var unfinished: [ChatBot] = []
    let close: () -> Void
    @State private var runtimes: [String: AgentRuntime] = [:]
    @Environment(\.openURL) private var openURL

    private var guide: ChatGuide { .of(model.provider) }

    var body: some View {
        Group {
            switch model.stage {
            case .agent: agent
            case .connect: if model.provider == "github", !model.keepsKeys, model.blocked == nil { GitHubAppForm(model: model) } else { connect }
            case .install: install
            case .repositories: repositories
            case .check: check
            case .verify: verify
            case .test: test
            case .done: done
            }
            if let error = model.error {
                SettingsSection { Label { Text(error) } icon: { Image(systemName: "exclamationmark.triangle.fill") }.foregroundStyle(GS.destructive) }
            }
        }
        .task(id: model.stage) { await model.watch() }
    }

    // MARK: Which agent

    @ViewBuilder
    private var agent: some View {
        if !unfinished.isEmpty {
            SettingsSection("Not finished") {
                ForEach(unfinished) { bot in
                    Button { model.use(bot) } label: {
                        SettingsChevron { SettingsLabel(title: bot.agentName, symbol: "arrow.uturn.forward.circle", subtitle: "Carry on where you stopped") }
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        // Only agents that can take work; the server refuses the rest.
        let ready = agents.filter { ["active", "idle", "running", "error"].contains($0.status ?? "") }
        SettingsSection {
            if ready.isEmpty { Text("No agent is ready for work. Hire one or resume one first.").foregroundStyle(GS.mutedForeground) }
            ForEach(ready) { agent in
                let fits = model.provider != "github" || runtimes[agent.id]?.worksOnGitHub != false
                ChoiceRow(title: agent.name, subtitle: fits ? agent.title : "Needs the GSAM Runner or Codex to work on GitHub", chosen: model.agentId == agent.id) { model.agentId = agent.id }
                    .disabled(!fits)
            }
        } header: { Text("Who answers in \(model.appName)?") } footer: {
            Text("One bot speaks for one agent, and that cannot be changed later. Add another bot for another agent.")
        }
        if let chosen = model.agentId.flatMap({ runtimes[$0] }), model.provider == "github", !chosen.isGuarded { UnguardedAgent() }
        SettingsSection { main("Continue", enabled: model.agentId != nil) { await model.create() } }
            .task {
                guard model.provider == "github", let all = try? await model.client.agentRuntimes(companyId: model.companyId) else { return }
                runtimes = Dictionary(all.map { ($0.id, $0) }) { first, _ in first }
            }
    }

    // MARK: Keys

    @ViewBuilder
    private var connect: some View {
        if let blocked = model.blocked {
            SettingsSection {
                Label("Your server needs a public address", systemImage: "network.slash").font(GS.font(.body, .semibold))
                Text(blocked).foregroundStyle(GS.mutedForeground)
                Text("If you run the server: give the setting below its public address, such as `https://gsam.example.com`, then restart it.")
                CopyRow(title: "Server setting", value: "GSAM_CHAT_WEBHOOK_PUBLIC_URL")
                Text("Then come back here to carry on.").foregroundStyle(GS.mutedForeground)
            }
        } else {
            if model.keepsKeys {
                SettingsSection {
                    if let error = model.bot?.lastError, model.error == nil { Text(error).foregroundStyle(GS.destructive) }
                    Text("This checks the same bot again. Leave a field blank to keep what the server has. After it, send one test message before \(model.bot?.agentName ?? "the agent") answers again.")
                }
            }
            if model.provider == "slack", model.bot?.status == "draft" { slackApp }
            SettingsSection {
                // The steps make a new app; a bot that exists only needs its keys.
                if !model.keepsKeys { StepList(steps: guide.steps) }
                ForEach(model.keepsKeys ? Array(guide.links.prefix(1)) : guide.links, id: \.address) { ProviderLink(title: $0.title, address: $0.address) }
                if model.provider == "microsoft-teams" {
                    if let address = model.bot?.setup?.messagingEndpoint { CopyRow(title: "Messaging address", value: address) }
                    if !model.keepsKeys {
                        Text("You need a work or school Microsoft 365 account that may add apps. Microsoft's pages are easier on a computer; everything here waits for you.")
                            .font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                    }
                }
            } header: { Text(model.keepsKeys ? "Where its keys are" : model.provider == "slack" ? "Then, in Slack" : "In \(model.appName)") }
            if let photon = model.photon {
                SettingsSection {
                    ForEach(photon.lines) { line in
                        Button { Task { await model.usePhoton(line) } } label: {
                            SettingsLabel(title: line.phoneNumber, symbol: "phone", subtitle: line.eligible ? "Use this number" : line.unavailableReason ?? "Cannot be used")
                        }
                        .buttonStyle(.plain)
                        .disabled(!line.eligible || model.working)
                    }
                    Button("Use another project") { Task { await model.usePhoton(nil) } }
                } header: { Text("Which number is \(model.bot?.agentName ?? "the agent")'s?") } footer: { Text("Each number speaks for one agent.") }
            } else {
                SettingsSection {
                    ForEach(model.fields.filter { !(model.keepsKeys && $0.key == "projectId") }, id: \.key) { field in
                        if field.key == "privateKey" { KeyFileField(text: $model.values[text: field.key], saved: model.keepsKeys) }
                        else { ConnectorField(field: field, text: $model.values[text: field.key], saved: model.keepsKeys) }
                    }
                    if model.provider == "discord",
                       let address = ChatGuide.discordInstall(applicationId: model.values[text: "applicationId"].tidy, guildId: model.values[text: "guildId"].tidy) {
                        ProviderLink(title: "Add the bot to your server", address: address)
                    }
                    if model.provider == "microsoft-teams", let settings = ChatGuide.teamsSettings(clientId: model.values[text: "clientId"].tidy) {
                        CopyRow(title: "Settings for the Teams app", value: settings)
                        Text("With these, the bot receives every message in a team or group chat it is installed in. GSAM keeps only what its rules here let in. Tell the people who install it.")
                            .font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                    }
                } header: { Text(model.keepsKeys ? "New keys" : "Paste what it gives you") } footer: {
                    Text("Sent once to your GSAM server, which keeps it in its vault. Never saved on this device.")
                }
                connectButton
            }
        }
    }

    private var connectButton: some View {
        SettingsSection {
            main(model.keepsKeys ? "Save and check" : "Connect", busy: "Checking with \(model.appName)…", enabled: model.problem == nil) { await model.connect() }
        } footer: {
            if model.error == nil, let problem = model.problem { Text(problem) }
        }
    }

    // MARK: GitHub

    private var install: some View {
        SettingsSection {
            Text("\(model.bot?.mention ?? "The App") is made. Install it where people will use it, and choose the repositories it may see.")
            if let address = model.bot?.setup?.github?.installationUrl { ProviderLink(title: "Install it on GitHub", address: address) }
            main("I installed it", busy: "Asking GitHub…", enabled: true) { await model.readRepositories() }
        } header: { Text("Install the App") }
    }

    @ViewBuilder
    private var repositories: some View {
        if model.rooms.isEmpty {
            SettingsSection { Text("GitHub shows no repositories for this App yet. Give it some, then look again.").foregroundStyle(GS.mutedForeground) }
        }
        ChatRooms(model: model, canChange: true)
        SettingsSection {
            ProviderLink(title: "Change what it may see on GitHub", address: model.bot?.setup?.github?.managementUrl ?? "https://github.com/settings/installations")
            Button("Look again") { Task { await model.readRepositories() } }.disabled(model.working)
            main("Continue", busy: "Checking with GitHub…", enabled: model.rooms.contains(where: \.enabled)) { await model.useRepositories() }
        } footer: { Text("Turn on at least one. The bot answers only there.") }
    }

    @ViewBuilder
    private var check: some View {
        SettingsSection {
            if model.checks == nil { waiting("Looking at the App…") }
            ForEach(model.checks?.checks ?? []) { item in
                Label {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.label)
                        if !item.ok { Text(item.detail).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground) }
                    }
                } icon: {
                    Image(systemName: item.ok ? "checkmark.circle.fill" : "exclamationmark.triangle.fill").foregroundStyle(item.ok ? GS.primary : GS.status("todo"))
                }
                .accessibilityElement(children: .combine)
                .accessibilityValue(item.ok ? "Works" : "Needs a look")
            }
        } header: { Text("What still needs a look") }
        SettingsSection {
            if model.checks?.checks.contains(where: { $0.key == "tools" && !$0.ok }) == true {
                Button { Task { await model.allowGitHubTools() } } label: {
                    SettingsLabel(title: "Let \(model.bot?.agentName ?? "the agent") use GitHub", symbol: "wrench.and.screwdriver", subtitle: "They can read code and write comments and reviews there, as this App")
                }
                .buttonStyle(.plain)
                .disabled(model.working)
            }
            ProviderLink(title: "Open the App on GitHub", address: "https://github.com/settings/apps")
            main("Check again", busy: "Checking…", enabled: true) { await model.check() }
        } footer: { Text("Once everything works, the last step opens.") }
    }

    private var slackApp: some View {
        SettingsSection {
            named("App name", $model.slackApp.appName)
            named("Bot name", $model.slackApp.botName)
            named("Command", $model.slackApp.command)
            Button {
                Task { if let page = await model.slackCreationPage() { openURL(page) } }
            } label: {
                SettingsLabel(title: "Create the Slack app", symbol: "plus.app", subtitle: "Slack opens with everything filled in. Tap Create, then come back.")
            }
            .buttonStyle(.plain)
            .disabled(model.slackAppProblem != nil || model.working)
        } header: { Text("First, create the app") } footer: {
            if let problem = model.slackAppProblem { Text(problem) }
        }
    }

    private func named(_ label: String, _ text: Binding<String>) -> some View {
        NamedField(label: label) { TextField(label, text: text) }
    }

    // MARK: Checks

    private var verify: some View {
        SettingsSection {
            StepList(steps: ["Open your Slack app and choose **Event Subscriptions**.", "Beside **Request URL**, tap **Retry** if it is not verified, then save."])
            ProviderLink(title: "Open your Slack apps", address: "https://api.slack.com/apps")
            if let address = model.bot?.setup?.webhookUrl { CopyRow(title: "Request URL", value: address) }
            waiting("Waiting for Slack to reach your server…")
        } header: { Text("Let Slack reach your server") } footer: {
            Text("The keys were accepted. This moves on by itself as soon as Slack has checked the address.")
        }
    }

    /// These go live on your linked account; the rest on a real answer.
    private var needsOnlyMe: Bool { ["slack", "github"].contains(model.provider) }

    @ViewBuilder
    private var test: some View {
        if model.bot?.status == "attention" {
            SettingsSection {
                Text(model.bot?.lastError ?? model.bot?.healthMessage ?? "\(model.appName) is not reachable right now.").foregroundStyle(GS.destructive)
                Button("Change the keys") { model.changeKeys() }
            } footer: { Text("If it says it is retrying, wait a moment. Otherwise check the keys.") }
        }
        SettingsSection {
            StepList(steps: guide.test.map { $0.replacingOccurrences(of: "{bot}", with: model.bot?.mention ?? "the bot") })
            if model.provider == "slack", let command = model.bot?.setup?.command { CopyRow(title: "Command", value: "\(command) connect") }
            if model.provider == "imessage-photon" {
                if model.bot?.photonAllocation == "shared" {
                    Text("A shared project knows only the people you add. Add your own number on Photon's Users page first; Photon then shows which number to write to.").font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                    ProviderLink(title: "Open Photon", address: "https://app.photon.codes/")
                } else if let number = model.bot?.botExternalId { CopyRow(title: "The bot's number", value: number) }
            } else if let address = model.bot?.setup?.providerUrl { ProviderLink(title: "Open \(model.appName)", address: address) }
        } header: { Text("Try it") } footer: { Text("The keys were accepted. The bot goes live once this works.") }
        if !["telegram", "imessage-photon"].contains(model.provider) { ChatRooms(model: model, canChange: true) }
        ChatPeople(model: model, people: model.candidates, title: "Your account", canChange: true)
        SettingsSection {
            main(needsOnlyMe ? "Finish" : "It answered, finish", busy: "Checking…", enabled: !needsOnlyMe || model.isLinkedToMe) { await model.finish() }
        } footer: {
            if needsOnlyMe {
                Text(model.isLinkedToMe ? "Your account is linked, so the bot can go live." : "Choose your \(model.appName) account first.")
            } else { Text("GSAM checks that the answer really arrived. You can also close this and come back later.") }
        }
    }

    private var done: some View {
        SettingsSection {
            Label("\(model.bot?.agentName ?? "The agent") answers in \(model.appName)", systemImage: "checkmark.circle.fill")
                .font(GS.font(.body, .semibold)).foregroundStyle(GS.primary)
            if let note = guide.note { Text(LocalizedStringKey(note.replacingOccurrences(of: "{bot}", with: model.bot?.mention ?? "the bot"))) }
            Button("Done", action: close).font(GS.font(.body, .semibold)).foregroundStyle(GS.primary)
        }
        .accessibilityElement(children: .contain)
    }

    private func waiting(_ words: String) -> some View {
        HStack(spacing: GS.Space.m) {
            ProgressView()
            Text(words).foregroundStyle(GS.mutedForeground)
        }
        .accessibilityElement(children: .combine)
    }

    private func main(_ title: String, busy: String? = nil, enabled: Bool, _ action: @escaping () async -> Void) -> some View {
        Button { Task { await action() } } label: {
            HStack(spacing: GS.Space.s) {
                if model.working { ProgressView().tint(GS.primaryForeground) }
                Text(model.working ? busy ?? title : title)
            }
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(GSPrimaryButtonStyle())
        .disabled(!enabled || model.working)
    }
}

/// A working bot's page: pause it, where it works, who may talk to it.
struct ChatBotSettings: View {
    @State var model: ChatBotModel
    let canChange: Bool
    /// Nil when its setup is not known here.
    let replaceKey: (() -> Void)?
    /// Something the page around it shows has changed.
    let changed: () -> Void
    @State private var instructions = ""

    private var bot: ChatBot? { model.bot }

    var body: some View {
        Group {
            SettingsSection {
                Label("\(bot?.agentName ?? "An agent") answers as \(bot?.mention ?? "a bot")", systemImage: "bubble.left.and.bubble.right")
                if ["attention", "revoked"].contains(bot?.status), let why = bot?.lastError ?? bot?.healthMessage { Text(why).foregroundStyle(GS.destructive) }
                if let note = ChatGuide.of(model.provider).note {
                    Text(LocalizedStringKey(note.replacingOccurrences(of: "{bot}", with: bot?.mention ?? "the bot"))).font(GS.font(.footnote)).foregroundStyle(GS.mutedForeground)
                }
                if let bot {
                    NavigationLink {
                        BotActivityView(client: model.client, botId: bot.id, appName: model.appName, canChange: canChange)
                    } label: {
                        SettingsChevron { SettingsLabel(title: "What it did", symbol: "list.bullet.rectangle", subtitle: "Its conversations, and any message that failed") }
                    }
                }
                if canChange {
                    if bot?.isFinished == true {
                        Toggle(isOn: Binding(get: { bot?.status == "active" }, set: { on in Task { await model.setPaused(!on); changed() } })) {
                            SettingsLabel(title: "It answers", symbol: "power", subtitle: "Turn off to pause it. Messages sent meanwhile are not answered later.")
                        }
                    }
                    if let replaceKey {
                        Button(action: replaceKey) { SettingsLabel(title: "Replace the keys", symbol: "key", subtitle: "Or check the same ones again") }
                    }
                }
            } footer: {
                if let error = model.error { Text(error).foregroundStyle(GS.destructive) }
            }
            .disabled(model.working)
            ChatRooms(model: model, canChange: canChange)
            if model.provider == "github" { GitHubRules(model: model, canChange: canChange) }
            // GitHub has no private messages, and its guests are named one by one.
            if model.provider != "github" { SettingsSection {
                toggle("Direct messages", "People may write to the bot privately.", bot?.allowDirectMessages, "allowDirectMessages")
                if model.provider == "imessage-photon", bot?.photonAllocation != "shared" { toggle("Group chats", "Each group also has its own switch, once the bot is in it. Everyone there sees its answers.", bot?.allowGroupChats, "allowGroupChats") }
                if model.provider == "microsoft-teams" { toggle("Group chats", "In group chats where the app is installed.", bot?.allowGroupChats, "allowGroupChats") }
                toggle("People GSAM does not know", "Guests. Their work runs in a sandbox, a separate place, and nowhere else. With none set up, the bot turns them away.", bot?.allowUnlinkedPeople, "allowUnlinkedPeople")
            } header: { Text("Who may write to it") } footer: {
                if bot?.photonAllocation == "shared" { Text("A shared Photon project takes private messages only, from people you added on its Users page.") }
            } }
            ChatPeople(model: model, people: model.people, title: "People", canChange: canChange)
            if model.provider == "slack", canChange {
                SettingsSection {
                    TextField("For example: keep it short", text: $instructions, axis: .vertical).lineLimit(2 ... 8)
                    let ready = instructions.tidy != (bot?.communicationInstructions ?? "") && instructions.count <= 4000 && !model.working
                    Button("Save") { Task { await model.set("communicationInstructions", .string(instructions.tidy)) } }
                        .foregroundStyle(ready ? GS.primary : GS.mutedForeground)
                        .disabled(!ready)
                } header: { Text("How it writes in Slack") }
            }
        }
        .foregroundStyle(GS.foreground)
        .task {
            instructions = bot?.communicationInstructions ?? ""
            await model.loadAround()
        }
    }

    private func toggle(_ title: String, _ words: String, _ on: Bool?, _ field: String) -> some View {
        Toggle(isOn: Binding(get: { on ?? false }, set: { value in Task { await model.set(field, .bool(value)) } })) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                Text(words).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
            }
        }
        .disabled(!canChange || model.working)
    }
}

/// The channels the provider let the bot see, each on or off.
private struct ChatRooms: View {
    let model: ChatBotModel
    let canChange: Bool

    var body: some View {
        if !model.rooms.isEmpty {
            SettingsSection {
                ForEach(model.rooms) { room in
                    let there = room.availability != "unavailable" && room.availability != "removed"
                    Toggle(isOn: Binding(get: { room.enabled }, set: { on in Task { await model.setRoom(room, on) } })) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(room.label)
                            if !there { Text("\(model.appName) no longer lets the bot in").font(GS.font(.caption)).foregroundStyle(GS.mutedForeground) }
                        }
                    }
                    .disabled(!canChange || model.working || !(there || room.enabled))
                }
            } header: { Text("Where it works") }
        }
    }
}

/// Who wrote to the bot, and which of them is you or a teammate.
private struct ChatPeople: View {
    let model: ChatBotModel
    let people: [ChatPerson]
    let title: String
    let canChange: Bool
    @State private var claiming: ChatPerson?
    @State private var unlinking: ChatPerson?
    @State private var link: (person: String, url: URL)?

    var body: some View {
        SettingsSection {
            if people.isEmpty {
                Text(model.stage == .test ? "Nobody has written to the bot yet. You appear here a moment after you do." : "People appear here once they have written to the bot.")
                    .foregroundStyle(GS.mutedForeground)
            }
            ForEach(people) { person in
                VStack(alignment: .leading, spacing: GS.Space.s) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(person.externalLabel).font(GS.font(.body, .semibold))
                        Text(who(person)).font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                    }
                    .accessibilityElement(children: .combine)
                    if canChange {
                        GSAdaptiveStack(spacing: GS.Space.l) {
                            if person.isLinked {
                                Button("Unlink", role: .destructive) { unlinking = person }.foregroundStyle(GS.destructive)
                            } else {
                                Button("This is me") { claiming = person }
                                if model.stage != .test {
                                    Button("Link a teammate") { Task { link = await model.link(for: person).map { (person.id, $0) } } }
                                }
                            }
                        }
                        .buttonStyle(.borderless)
                        .foregroundStyle(GS.primary)
                        .disabled(model.working)
                    }
                    if let link, link.person == person.id, !person.isLinked {
                        ShareLink("Send the private link", item: link.url).font(GS.font(.subheadline, .semibold)).foregroundStyle(GS.primary)
                        Text("Send it only to \(person.externalLabel). It works once, for 30 minutes, and ties their account to whoever opens it.")
                            .font(GS.font(.caption)).foregroundStyle(GS.mutedForeground)
                    }
                }
            }
        } header: { Text(title) }
        .confirmationDialog("Is \(claiming?.externalLabel ?? "this") your account?", isPresented: Binding(get: { claiming != nil }, set: { if !$0 { claiming = nil } }), titleVisibility: .visible, presenting: claiming) { person in
            Button("Yes, it is mine") { Task { await model.linkMe(person) } }
        } message: { _ in
            Text("What it writes to the bot then counts as you, with your permissions. Only say yes to your own account.")
        }
        .confirmationDialog("Unlink \(unlinking?.externalLabel ?? "this account")?", isPresented: Binding(get: { unlinking != nil }, set: { if !$0 { unlinking = nil } }), titleVisibility: .visible, presenting: unlinking) { person in
            Button("Unlink", role: .destructive) { Task { await model.unlink(person) } }
        } message: { _ in
            Text("They count as unknown to the bot until their account is linked again.")
        }
    }

    private func who(_ person: ChatPerson) -> String {
        guard person.isLinked else { return [person.externalDetail, "not linked"].compactMap(\.self).joined(separator: ", ") }
        return person.paperclipUserId == model.me && model.me != nil ? "Linked to you" : "Linked to \(person.paperclipUserLabel ?? "a teammate")"
    }
}
