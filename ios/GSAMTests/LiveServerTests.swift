import CryptoKit
import Foundation
import Testing
import UIKit
@testable import GSAM

/// The settings pages' own client code against a real server: each change is
/// sent, then read back. Skipped unless GSAM_TEST_SERVER names a throwaway
/// server on this Mac (`ios/scripts/live-test-server.sh` makes one).
@MainActor
@Suite("Settings against a real server", .serialized, .enabled(if: LiveServer.address != nil))
struct LiveServerTests {
    // MARK: Password and two-step

    @Test func passwordChanges() async throws {
        let person = try await LiveServer.shared.newPerson("Wren Password")
        func change(from current: String, to new: String) async -> PasswordFlow {
            let flow = person.flow(.changePassword)
            flow.password = current
            flow.newPassword = new
            flow.newPasswordAgain = new
            await LiveServer.pace()
            await flow.next()
            return flow
        }
        let next = LiveServer.invented()

        let wrong = await change(from: "not the password", to: next)
        #expect(wrong.step == .password)
        #expect(wrong.error == "Invalid email or password")
        #expect(wrong.password.isEmpty && wrong.newPassword.isEmpty)

        // Too short never leaves the phone, and the server holds the same line.
        let short = await change(from: person.password, to: "short")
        #expect(!short.ready && short.step == .password)
        await LiveServer.pace()
        let session = PasswordSession(person.client)
        _ = try await session.signIn(email: person.email, password: person.password)
        await #expect(throws: PasswordRefusal.self) { try await session.changePassword(from: person.password, to: "short", signOutOthers: false) }
        await #expect(throws: PasswordRefusal.self) { try await session.changePassword(from: person.password, to: "password1234", signOutOthers: false) }
        await session.signOut()

        let right = await change(from: person.password, to: next)
        #expect(right.error == nil)
        #expect(right.step == .done)

        // The new one works, the old one does not, and the app stays signed in.
        await LiveServer.pace()
        #expect(try await PasswordSession(person.client).signIn(email: person.email, password: next) == false)
        await #expect(throws: PasswordRefusal.self) { try await PasswordSession(person.client).signIn(email: person.email, password: person.password) }
        #expect(try await person.client.profile().email == person.email)
        #expect(try await person.client.signInHistory().contains { $0.outcome == "wrong_password" })
    }

    @Test func twoStepOnInAndOff() async throws {
        let person = try await LiveServer.shared.newPerson("Rowan Twostep")

        let on = person.flow(.turnOnTwoStep)
        on.password = person.password
        await LiveServer.pace()
        await on.next()
        guard case let .setUp(key) = on.step else { Issue.record("no key: \(on.error ?? "")"); return }
        let secret = try #require(key.secret)
        #expect(key.backupCodes.count == 10)
        on.code = "000000"
        await on.next()
        #expect(on.error != nil && on.step == .setUp(key))
        on.code = LiveServer.code(secret)
        await on.next()
        #expect(on.error == nil && on.step == .done)
        #expect(on.backupCodes == key.backupCodes)

        // A code, then a backup code, each get in; a used backup code does not.
        await LiveServer.pace()
        let withCode = PasswordSession(person.client)
        #expect(try await withCode.signIn(email: person.email, password: person.password))
        try await withCode.check(code: LiveServer.code(secret), backup: false)
        await withCode.signOut()
        let withBackup = PasswordSession(person.client)
        #expect(try await withBackup.signIn(email: person.email, password: person.password))
        try await withBackup.check(code: key.backupCodes[0], backup: true)
        await withBackup.signOut()
        await LiveServer.pace()
        let again = PasswordSession(person.client)
        #expect(try await again.signIn(email: person.email, password: person.password))
        await #expect(throws: PasswordRefusal.self) { try await again.check(code: key.backupCodes[0], backup: true) }

        // Changing the password now asks for a code first.
        let change = person.flow(.changePassword)
        let next = LiveServer.invented()
        change.password = person.password
        change.newPassword = next
        change.newPasswordAgain = next
        await change.next()
        #expect(change.step == .code)
        change.usesBackupCode = true
        change.code = key.backupCodes[1]
        await change.next()
        #expect(change.error == nil && change.step == .done)

        let off = person.flow(.turnOffTwoStep)
        off.password = next
        await LiveServer.pace()
        await off.next()
        #expect(off.step == .code)
        off.code = LiveServer.code(secret)
        await off.next()
        #expect(off.error == nil && off.step == .done)
        #expect(try await PasswordSession(person.client).signIn(email: person.email, password: next) == false)
    }

    // MARK: Agents

    @Test func hiresAndEditsAnAgent() async throws {
        let (owner, company) = try await LiveServer.shared.newCompany("Agents")
        let client = owner.client
        await #expect(throws: (any Error).self, "no AI account: nobody is hired") {
            _ = try await client.hireAgent(companyId: company, HireDraft(name: "Nobody", account: AIBinding(provider: "anthropic", method: "subscription", mode: "responsible_user")), team: [])
        }
        try await owner.connectPretendClaude(company: company, name: "Pretend Claude", token: "works")
        let accounts = AIAccount.choices(try await client.aiAccounts(companyId: company))
        #expect(accounts.map(\.label) == ["Claude (personal)"])
        let models = try await client.models(companyId: company, harness: "claude_local", provider: "anthropic")
        let model = try #require(models.first?.id)

        var draft = HireDraft(name: " Sage ", title: "Researcher", account: accounts[0].binding)
        let first = try await client.hireAgent(companyId: company, draft, team: [])
        #expect(!first.waits)
        // The first conversation, from the server: a greeting, one question the app can answer, and the same task when asked again.
        let talk = try #require(try await client.firstConversation(companyId: company, leadId: first.agent.id))
        #expect(talk.assigneeAgentId == first.agent.id && talk.projectId != nil && talk.executionRunId == nil)
        #expect(try await client.interactions(issueId: talk.id).filter(\.isAnswerableHere).count == 1)
        #expect(try await client.decisionsFeed(companyId: company).cards.contains { $0.kind == "question" && $0.questionRef?.issueId == talk.id })
        #expect(try await client.firstConversation(companyId: company, leadId: first.agent.id)?.id == talk.id)
        let told = try await client.instructionsFile(agentId: first.agent.id, path: try await client.instructionsBundle(agentId: first.agent.id).entryFile)
        #expect(told.contains("chief of staff"))
        let lead = try await client.agentSetup(id: first.agent.id)
        #expect(lead.name == "Sage" && lead.title == "Researcher" && lead.role == "ceo")
        #expect(lead.adapterType == "claude_local" && lead.aiBinding == accounts[0].binding)

        draft.name = "Fern"
        draft.model = model
        client.agentsStore.clear()
        let second = try await client.hireAgent(companyId: company, draft, team: try await client.agents(companyId: company))
        var fern = try await client.agentSetup(id: second.agent.id)
        #expect(fern.reportsTo == lead.id && fern.role == "general" && fern.config("model") == model)

        // An account that does not answer: a reason, and nobody new.
        try await owner.connectPretendClaude(company: company, name: "Refusing Claude", token: "refuse", shared: true)
        let refusing = try #require(AIAccount.choices(try await client.aiAccounts(companyId: company)).first { $0.label.contains("Refusing") })
        do {
            _ = try await client.hireAgent(companyId: company, HireDraft(name: "Ghost", account: refusing.binding), team: [])
            Issue.record("hired on an account that does not answer")
        } catch { #expect(error is ConnectionTest.Failure, "\(error)") }
        client.agentsStore.clear()
        #expect(try await client.agents(companyId: company).count == 2)

        try await client.updateAgent(id: fern.id, ["name": .string("Fern Vale"), "title": .null, "capabilities": .string("Writes briefs."), "reportsTo": .null])
        try await client.setAgentPermissions(fern, creates: false, assigns: false)
        #expect(try await client.agentSetup(id: fern.id).access?.canAssignTasks == false)
        // The page locks this switch: an agent that hires always gives tasks.
        try await client.setAgentPermissions(fern, creates: true, assigns: false)
        fern = try await client.agentSetup(id: fern.id)
        #expect(fern.name == "Fern Vale" && fern.title == nil && fern.capabilities == "Writes briefs." && fern.reportsTo == nil)
        #expect(fern.permissions?.canCreateAgents == true && fern.access?.canAssignTasks == true)

        // Model and effort change; what the page does not show stays.
        try await client.setAgentModel(fern, model: models.last!.id, effort: "high", account: fern.aiBinding)
        var changed = try await client.agentSetup(id: fern.id)
        #expect(changed.config("model") == models.last!.id && changed.config("effort") == "high")
        #expect(changed.adapterConfig?["maxTurnsPerRun"] == .number(1000) && changed.runtimeConfig?["heartbeat"] == fern.runtimeConfig?["heartbeat"])
        try await client.setAgentModel(changed, model: "", effort: "", account: changed.aiBinding)
        changed = try await client.agentSetup(id: fern.id)
        #expect(changed.config("model").isEmpty && changed.config("effort").isEmpty)

        let bundle = try await client.instructionsBundle(agentId: fern.id)
        let text = "# Fern\n\nWrite one page. \"Quotes\" and é stay.\n"
        let old = try await client.instructionsFile(agentId: fern.id, path: bundle.entryFile)
        try await client.saveInstructionsFile(agentId: fern.id, path: bundle.entryFile, content: text)
        #expect(try await client.instructionsFile(agentId: fern.id, path: bundle.entryFile) == text)
        await #expect(throws: FileConflict.self) {
            try await saveFile("mine", base: old) { try await client.instructionsFile(agentId: fern.id, path: bundle.entryFile) } write: { _ in Issue.record("wrote over it") }
        }

        try await client.terminateAgent(id: fern.id)
        #expect(try await client.agentSetup(id: fern.id).status == "terminated")

        // With "Board approves new hires" on, a hire waits.
        _ = try await client.updateCompany(id: company, ["requireBoardApprovalForNewAgents": .bool(true)])
        draft.name = "Moss"
        #expect(try await client.hireAgent(companyId: company, draft, team: []).waits)
    }

    // MARK: People

    @Test func peopleComeChangeAndGo() async throws {
        let (owner, company) = try await LiveServer.shared.newCompany("People")
        let client = owner.client
        let kai = try await LiveServer.shared.newPerson("Kai Joiner")
        // A person's link lets them straight in.
        let invite = try await client.createInvite(companyId: company, role: .operator)
        #expect(try await client.invites(companyId: company).contains { $0.state == "active" && $0.humanRole == "operator" })
        try await kai.accept(invite)
        #expect(try await client.joinRequests(companyId: company).isEmpty)

        // An outside agent asks to join and waits for an answer; it joins under a lead.
        try await client.change("POST", "/api/companies/\(company)/agent-hires", ["name": .string("Lead"), "role": .string("ceo"), "adapterType": .string("process"), "adapterConfig": .object(["command": .string("true")])])
        for (name, approve) in [("Welcome Bot", true), ("Unwanted Bot", false)] {
            let link: NewInvite = try await client.change("POST", "/api/companies/\(company)/invites", ["allowedJoinTypes": .string("agent")])
            try await kai.accept(link, asAgent: name)
            let request = try #require(try await client.joinRequests(companyId: company).first { $0.name == name })
            try await client.answerJoinRequest(companyId: company, id: request.id, approve: approve)
        }
        #expect(try await client.joinRequests(companyId: company).isEmpty)
        #expect(try await Set(client.agents(companyId: company).map(\.name)) == ["Lead", "Welcome Bot"])

        let unused = try await client.createInvite(companyId: company, role: .viewer)
        let open = try #require(try await client.invites(companyId: company).first { $0.state == "active" })
        try await client.revokeInvite(id: open.id)
        #expect(try await !client.invites(companyId: company).contains { $0.state == "active" })
        await #expect(throws: (any Error).self) { try await kai.accept(unused) }

        func member() async throws -> CompanyMember {
            try #require(try await client.members(companyId: company, archived: true).members.first { $0.principalId == kai.id })
        }
        var kaiMember = try await member()
        #expect(kaiMember.role == .operator && kaiMember.status == "active")
        // Someone who may not change people gets a plain no.
        await #expect(throws: GSAMError.forbidden) { _ = try await kai.client.members(companyId: company) }

        try await client.updateMember(companyId: company, id: kaiMember.id, role: .viewer, status: "active")
        try await client.setMemberGrants(companyId: company, id: kaiMember.id, kaiMember.grants(reviewsForOthers: true, agentLimit: []))
        kaiMember = try await member()
        #expect(kaiMember.role == .viewer && kaiMember.reviewsForOthers && kaiMember.agentLimit == [])
        await #expect(throws: GSAMError.self, "a viewer reads only") { _ = try await kai.client.updateCompany(id: company, ["name": .string("Mine now")]) }
        try await client.updateMember(companyId: company, id: kaiMember.id, role: .viewer, status: "suspended")
        #expect(try await member().status == "suspended")
        #expect(try await !kai.client.companies().contains { $0.id == company })
        try await client.updateMember(companyId: company, id: kaiMember.id, role: .operator, status: "active")

        // The plan changes nothing; the handover removes; restoring brings back.
        struct Work: Decodable { let id: String; var assigneeUserId: String? }
        let work: Work = try await client.change("POST", "/api/companies/\(company)/issues", ["title": .string("Order paper"), "assigneeUserId": .string(kai.id)])
        let plan = try await client.handOver(companyId: company, memberId: kaiMember.id, to: owner.id, dryRun: true)
        #expect(plan.blockers.isEmpty && !plan.items.isEmpty)
        #expect(try await member().status == "active")
        _ = try await client.handOver(companyId: company, memberId: kaiMember.id, to: owner.id, dryRun: false)
        kaiMember = try await member()
        #expect(kaiMember.status == "archived" && kaiMember.handover?.canRestore == true)
        let moved: Work = try await client.send("GET", "/api/issues/\(work.id)")
        #expect(moved.assigneeUserId == owner.id)
        try await client.restoreMember(companyId: company, id: kaiMember.id)
        #expect(try await member().status == "active")
    }

    // MARK: Secrets

    @Test func secrets() async throws {
        let (owner, company) = try await LiveServer.shared.newCompany("Secrets")
        let client = owner.client
        func secret() async throws -> CompanySecret? { try await client.secrets(companyId: company).first { $0.name == "Weather API key" && $0.status != "deleted" } }

        try await client.addSecret(companyId: company, SecretDraft(name: " Weather API key ", value: "invented-1", about: "Used by Mica"))
        let made = try #require(try await secret())
        #expect(made.status == "active" && made.description == "Used by Mica" && made.latestVersion == 1)
        try await client.replaceSecret(id: made.id, value: "invented-2")
        #expect(try await secret()?.latestVersion == 2)
        try await client.updateSecret(id: made.id, ["status": .string("disabled")])
        #expect(try await secret()?.status == "disabled")
        try await client.updateSecret(id: made.id, ["status": .string("active")])
        #expect(try await secret()?.status == "active")
        try await client.deleteSecret(id: made.id)
        #expect(try await secret() == nil)
    }

    /// An admin asks for a key; each person adds, replaces and removes their own.
    @Test func everyoneAddsTheirOwnKey() async throws {
        let (owner, company) = try await LiveServer.shared.newCompany("Own keys")
        let client = owner.client
        func mine() async throws -> PersonalKey { try #require(try await client.personalKeys(companyId: company).first) }

        try await client.askForPersonalKey(companyId: company, PersonalKeyDraft(name: "Design tool key", about: "Drafts", help: "Ask Kai"))
        var entry = try await mine()
        #expect(entry.definition.key == "DESIGN_TOOL_KEY" && entry.definition.usageGuidance == "Ask Kai" && entry.missing)
        #expect(try await client.personalKeyCount(companyId: company, id: entry.id) == PersonalKeyCount(configuredCount: 0, missingCount: 1))

        try await client.savePersonalKey(companyId: company, entry, value: "invented-1")
        entry = try await mine()
        #expect(entry.state == "Added")
        #expect(try await client.personalKeyCount(companyId: company, id: entry.id).configuredCount == 1)
        try await client.savePersonalKey(companyId: company, entry, value: "invented-2")

        try await client.setPersonalKeyKind(companyId: company, id: entry.id, on: false)
        #expect(try await mine().state == "Not in use")
        try await client.setPersonalKeyKind(companyId: company, id: entry.id, on: true)
        try await client.removePersonalKey(companyId: company, id: try #require(entry.secret).id)
        #expect(try await mine().missing)
        try await client.deletePersonalKeyKind(companyId: company, id: entry.id)
        #expect(try await client.personalKeys(companyId: company).isEmpty)
    }

    // MARK: Drafts and steps

    @Test func anEditedDraftAndATypedSecretArrive() async throws {
        struct Made: Decodable { let id: String }
        struct Closed: Decodable {
            struct Result: Decodable {
                struct Draft: Decodable { let finalBody: String; let edited: Bool; let learnFromEdits: Bool }
                struct Secret: Decodable { let secretName: String }
                var draft: Draft?
                var secret: Secret?
            }
            let id: String, status: String
            var result: Result?
        }
        let (owner, company) = try await LiveServer.shared.newCompany("Drafts")
        let issue = try JSONDecoder().decode(Made.self, from: try await owner.post("/api/companies/\(company)/issues", ["title": .string("Write to the clients")])).id
        func ask(_ kind: String, _ payload: [String: JSONValue]) async throws -> QuestionRef {
            let made = try await owner.post("/api/issues/\(issue)/interactions", ["kind": .string(kind), "payload": .object(payload)])
            return QuestionRef(issueId: issue, interactionId: try JSONDecoder().decode(Made.self, from: made).id)
        }
        let draft = try await ask("request_draft_review", ["version": .number(1), "purpose": .string("Email to clients"), "body": .string("Hello,\n\nWe open Monday.")])
        let steps = try await ask("request_steps", [
            "version": .number(1), "title": .string("Make a key"), "why": .string("To send it"), "minutes": .number(2), "risk": .string("safe"),
            "steps": .array([.object(["text": .string("Make the key")])]),
            "secret": .object(["secretName": .string("MAIL_KEY"), "description": .string("Sends the email"), "expectedPrefix": .string("em_")]),
        ])
        let open = try await owner.client.interactions(issueId: issue)
        #expect(open.filter(\.isAnswerableHere).count == 2)
        #expect(open.first { $0.id == steps.interactionId }?.payload?.secret?.secretName == "MAIL_KEY")

        try await owner.client.answer(draft, with: .accept(editedBody: "Hello all,\n\nWe open Tuesday.", learnFromEdits: false))
        await #expect(throws: (any Error).self) { try await owner.client.answer(steps, with: .accept()) }
        try await owner.client.answer(steps, with: .accept(secretValue: "em_invented"))

        let closed: [Closed] = try await owner.client.send("GET", "/api/issues/\(issue)/interactions")
        let sent = try #require(closed.first { $0.id == draft.interactionId })
        #expect(sent.status == "accepted" && sent.result?.draft?.finalBody == "Hello all,\n\nWe open Tuesday.")
        #expect(sent.result?.draft?.edited == true && sent.result?.draft?.learnFromEdits == false)
        #expect(closed.first { $0.id == steps.interactionId }?.result?.secret?.secretName == "MAIL_KEY")
        #expect(try await owner.client.secrets(companyId: company).contains { $0.name == "MAIL_KEY" && $0.status == "active" })
        // The app reads the answered cards too.
        #expect(try await owner.client.interactions(issueId: issue).first { $0.id == draft.interactionId }?.result?.draft?.finalBody == sent.result?.draft?.finalBody)
    }

    // MARK: Company and money

    /// A routine from the app: made, moved to another time, run, turned off and archived.
    @Test func aRoutineIsSetUpFromTheApp() async throws {
        let (owner, company) = try await LiveServer.shared.newCompany("Repeats")
        struct Made: Decodable { let id: String }
        let agent: Made = try await owner.client.change("POST", "/api/companies/\(company)/agents", ["name": .string("Sage"), "adapterType": .string("process")])
        var draft = RoutineDraft()
        draft.title = "Morning brief"
        draft.agent = agent.id
        draft.times[0].timezone = "Europe/London"
        let maker = RoutineSaver(client: owner.client, companyId: company, saved: nil, draft: draft)
        try await maker.save(draft)
        let id = try #require(maker.id)
        var saved = try await owner.client.routine(id: id)
        #expect(saved.status == "active" && saved.schedules.map(\.cronExpression) == ["0 9 * * *"] && saved.schedules[0].nextRunAt != nil)

        var edited = RoutineDraft(saved)
        let changer = RoutineSaver(client: owner.client, companyId: company, saved: saved, draft: edited)
        edited.details = "Five lines."
        edited.times[0].schedule.repeats = .weekdays
        edited.times.append(RoutineDraft.Time())
        try await changer.save(edited)
        // Saved again with nothing new: nothing is added twice.
        try await changer.save(edited)
        saved = try await owner.client.routine(id: id)
        #expect(saved.description == "Five lines." && Set(saved.schedules.compactMap(\.cronExpression)) == ["0 9 * * 1-5", "0 9 * * *"])

        // Someone who opened it before that change is told, not allowed to undo it.
        var stale = RoutineDraft(saved)
        let old = RoutineSaver(client: owner.client, companyId: company, saved: saved, draft: stale)
        edited.title = "Morning five"
        try await changer.save(edited)
        stale.title = "Mine"
        await #expect(throws: (any Error).self) { try await old.save(stale) }

        let run = try await owner.client.runRoutine(id: id, variables: [:])
        #expect(run.status != "failed", "\(run.failureReason ?? run.status)")
        edited.on = false
        edited.times.removeLast()
        try await changer.save(edited)
        let listed = try #require(try await owner.client.routines(companyId: company).first { $0.id == id })
        #expect(listed.status == "paused" && listed.title == "Morning five" && listed.schedules.count == 1)
        #expect(try await owner.client.routine(id: id).recentRuns?.isEmpty == false)
        try await owner.client.change("PATCH", "/api/routines/\(id)", ["status": .string("archived")])
        #expect(try await owner.client.routine(id: id).status == "archived")
    }

    /// A group chat from the app: members, mute, when the agent joins in, and leaving.
    @Test func aGroupChatIsRunFromTheApp() async throws {
        let (owner, company) = try await LiveServer.shared.newCompany("Rooms")
        let ama = try await LiveServer.shared.newPerson("Ama Member")
        try await ama.accept(try await owner.client.createInvite(companyId: company, role: .operator))
        struct Made: Decodable { let id: String }
        let agent: Made = try await owner.client.change("POST", "/api/companies/\(company)/agents", ["name": .string("Sage"), "adapterType": .string("process")])
        let me = try #require(try await owner.client.account().userId), them = try #require(try await ama.client.account().userId)
        let chat = try await owner.client.createGroupChat(companyId: company, title: "Ops", userIds: [], agentIds: [agent.id])

        func details(_ client: GSAMClient, _ id: String?) -> ChatDetailsModel { ChatDetailsModel(client: client, chatId: chat.id, companyId: company, me: id) }
        let mine = details(owner.client, me)
        await mine.load()
        #expect(mine.error == nil && mine.addablePeople.map(\.id) == [them])
        #expect(await mine.add(people: [them], agents: []))
        await mine.mute(true)
        let sage = try #require(mine.members("agent").first)
        await mine.listen(sage, true)
        #expect(mine.error == nil && mine.chat?.muted == true && mine.members("agent").first?.listening == true)

        // A message is reacted to and pinned, and Ama votes in a poll.
        let said: Made = try await owner.client.change("POST", "/api/issues/\(chat.id)/comments", ["body": .string("Ready to go?")])
        let social = ChatSocial(client: ama.client, chatId: chat.id)
        try await social.startPoll(question: "When?", options: ["Now", "Later"], multiple: false)
        let poll = try #require(social.polls.values.first)
        await social.react(said.id, "🎉")
        await social.pin(said.id)
        await social.load()
        #expect(social.error == nil && social.reactions[said.id]?.first?.mine == true && social.pins.map(\.id) == [said.id])
        let open = try #require(social.polls[poll.commentId])
        await social.vote(open, open.options[1].id)
        #expect(social.error == nil && social.polls[poll.commentId]?.options[1].voters.count == 1)
        await social.react(said.id, "🎉")
        await social.pin(said.id)
        #expect(social.reactions.isEmpty && social.pins.isEmpty)

        // Ama sees it, unmuted for her, and leaves; the agent is taken out.
        let theirs = details(ama.client, them)
        await theirs.load()
        #expect(theirs.chat?.muted == false && theirs.members("user").count == 2)
        #expect(await theirs.leave())
        #expect(try await ama.client.teamChats(companyId: company).isEmpty)
        await mine.remove(sage)
        #expect(mine.error == nil && mine.chat?.members.map(\.id) == [me])
    }

    @Test func company() async throws {
        let (owner, id) = try await LiveServer.shared.newCompany("Company")
        let client = owner.client
        let rules = AnswerRule.applying([:], kind: "ask_user_questions", field: "cap", value: "human_only")
        _ = try await client.updateCompany(id: id, [
            "name": .string("Birch & Co"), "description": .string("Makes paper."), "minimumWageHourlyCents": .number(1250),
            "requireBoardApprovalForNewAgents": .bool(true),
            "interactionResolverGovernance": .object(rules.mapValues(JSONValue.object)),
        ])
        var detail = try await client.companyDetail(id: id)
        #expect(detail.name == "Birch & Co" && detail.description == "Makes paper." && detail.minimumWageHourlyCents == 1250)
        #expect(detail.requireBoardApprovalForNewAgents == true && detail.interactionResolverGovernance == rules)
        _ = try await client.updateCompany(id: id, ["minimumWageHourlyCents": .null, "description": .null])
        detail = try await client.companyDetail(id: id)
        #expect(detail.minimumWageHourlyCents == nil && detail.description == nil)

        let photo = try #require(ChatUpload.photo(LiveServer.picture))
        try await client.setCompanyLogo(id: id, photo)
        let logo = try #require(try await client.companyDetail(id: id).logoUrl)
        #expect(logo.hasPrefix("/api/"))
        _ = try await client.updateCompany(id: id, ["logoAssetId": .null])
        #expect(try await client.companyDetail(id: id).logoUrl == nil)
        try await client.setProfilePhoto(try await client.profile(), companyId: id, photo)
        #expect(try await client.profile().image != nil)

        try await client.pauseCompany(id: id, reason: "Stock take")
        #expect(try await client.companyDetail(id: id).status == "paused")
        try await client.resumeCompany(id: id, person: "Pat", reason: "Done")
        #expect(try await client.companyDetail(id: id).status == "active")

        // A session finds the tasks under it, all the way down, and nothing else.
        var line: [String] = []
        for title in ["Session", "Child", "Grandchild", "Other"] {
            line.append(try await client.createTask(companyId: id, title: title, description: nil, assigneeAgentId: nil, projectId: nil).id)
        }
        for index in [1, 2] { try await client.updateTask(id: line[index], fields: ["parentId": .string(line[index - 1])]) }
        #expect(Set(try await client.tasksUnder(line[0], companyId: id).map(\.id)) == [line[1], line[2]])

        let policy = InboxTidyPolicy(mode: "disabled", allowedAgentIds: [])
        try await client.setInboxTidyPolicy(companyId: id, policy)
        #expect(try await client.inboxTidyPolicy(companyId: id) == policy)

        try await client.archiveCompany(id: id)
        #expect(try await client.companyDetail(id: id).status == "archived")
    }

    @Test func budgets() async throws {
        let (owner, company) = try await LiveServer.shared.newCompany("Budgets")
        let client = owner.client
        try await client.setBudget(companyId: company, scopeType: "company", scopeId: company, windowKind: "calendar_month_utc",
                                   BudgetDraft(amount: "250,50", warnPercent: 70, hardStop: true, notify: false))
        let policy = try #require(try await client.budgetOverview(companyId: company).policies.first { $0.scopeType == "company" })
        #expect(policy.amount == 25050 && policy.warnPercent == 70 && policy.hardStopEnabled && !policy.notifyEnabled)
        try await client.setCompanyBudget(id: company, cents: 30000)
        #expect(try await client.companyDetail(id: company).budgetMonthlyCents == 30000)
        #expect(try await client.budgetOverview(companyId: company).policies.first { $0.scopeType == "company" }?.amount == 30000)

        // Spend over an agent's limit stops it, until someone raises the limit.
        struct Hired: Decodable { struct Made: Decodable { let id: String }; let agent: Made }
        for raise in [1000, nil] {
            let hired: Hired = try await client.change("POST", "/api/companies/\(company)/agent-hires", ["name": .string(raise == nil ? "Stays stopped" : "Starts again"), "adapterType": .string("process"), "adapterConfig": .object(["command": .string("true")])])
            let agent = hired.agent.id
            try await client.setBudget(companyId: company, scopeType: "agent", scopeId: agent, windowKind: "calendar_month_utc", BudgetDraft(amount: "3"))
            try await client.change("POST", "/api/companies/\(company)/cost-events", [
                "agentId": .string(agent), "provider": .string("openai"), "model": .string("pretend"), "costCents": .number(500), "occurredAt": .string(Date.now.formatted(.iso8601)),
            ])
            let incident = try #require(try await client.budgetOverview(companyId: company).activeIncidents.first { $0.scopeType == "agent" })
            #expect(try await client.agentSetup(id: agent).status == "paused")
            try await client.resolveBudgetIncident(companyId: company, id: incident.id, raiseTo: raise)
            #expect(try await client.budgetOverview(companyId: company).activeIncidents.contains { $0.scopeType == "agent" } == false)
            #expect(try await (client.agentSetup(id: agent).status == "paused") == (raise == nil))
        }
        for range in CostRange.allCases { #expect(try await client.costs(companyId: company, range: range).summary.spendCents == 1000) }
        _ = try await client.billing()
    }

    // MARK: Skills, integrations, help

    @Test func skills() async throws {
        let (owner, company) = try await LiveServer.shared.newCompany("Skills")
        let client = owner.client
        let made = try await client.addSkill(companyId: company, SkillDraft(name: "Client brief", about: "When a client asks for a plan"))
        let read = try await client.skill(companyId: company, id: made.id)
        #expect(read.name == "Client brief" && read.description == "When a client asks for a plan" && read.editable == true)
        let text = try await client.skillText(companyId: company, id: made.id) + "\nKeep it to one page.\n"
        try await client.saveSkillText(companyId: company, id: made.id, text)
        #expect(try await client.skillText(companyId: company, id: made.id) == text)
        try await client.deleteSkill(companyId: company, id: made.id)
        #expect(try await !client.skills(companyId: company).contains { $0.id == made.id })
    }

    @Test func integrations() async throws {
        let (owner, company) = try await LiveServer.shared.newCompany("Links")
        let client = owner.client
        let feed = try await client.turnOnCalendarFeed(companyId: company)
        #expect(try await client.calendarFeed(companyId: company).enabled)
        let (calendar, _) = try await URLSession.shared.data(from: try #require(URL(string: feed)))
        #expect(String(decoding: calendar, as: UTF8.self).hasPrefix("BEGIN:VCALENDAR"))
        try await client.turnOffCalendarFeed(companyId: company)
        #expect(try await !client.calendarFeed(companyId: company).enabled)

        let inbound = try await client.addInboundHook(companyId: company, name: "Enquiries", agentId: nil)
        #expect(inbound.token?.isEmpty == false)
        try await client.setHook(companyId: company, kind: "inbound-task-hooks", id: inbound.id, enabled: false)
        #expect(try await client.inboundHooks(companyId: company).first?.enabled == false)
        try await client.deleteHook(companyId: company, kind: "inbound-task-hooks", id: inbound.id)
        #expect(try await client.inboundHooks(companyId: company).isEmpty)

        let outbound = try await client.addOutboundHook(companyId: company, OutboundDraft(name: "Updates", url: "https://hooks.test.example/a", events: ["task.done"]))
        #expect(outbound.signingSecret?.isEmpty == false && outbound.events == ["task.done"])
        // This server cannot reach the internet, so the test says it failed.
        #expect(try await !client.testOutboundHook(companyId: company, id: outbound.id))
        #expect(try await client.outboundHooks(companyId: company).first?.lastDeliveryOk == false)
        try await client.deleteHook(companyId: company, kind: "outbound-webhooks", id: outbound.id)
        #expect(try await client.outboundHooks(companyId: company).isEmpty)
    }

    @Test func supportTickets() async throws {
        let (owner, company) = try await LiveServer.shared.newCompany("Help")
        let client = owner.client
        let ticket = try await client.openSupportTicket(companyId: company, SupportDraft(title: " Late report ", summary: "It came on Tuesday.", priority: "P2"))
        #expect(ticket.title == "Late report" && ticket.priority == "P2" && !ticket.closed)
        try await client.editSupportTicket(companyId: company, id: ticket.id, title: "Late weekly report", summary: "Twice now.")
        try await client.attachToSupportTicket(companyId: company, id: ticket.id, file: ChatUpload(data: Data("log".utf8), filename: "log.txt", contentType: "text/plain"))
        let read = try #require(try await client.supportTickets(companyId: company).first)
        #expect(read.title == "Late weekly report" && read.summary == "Twice now." && read.attachments?.map(\.name) == ["log.txt"])
    }
}

// MARK: - The throwaway server

@MainActor
final class LiveServer {
    /// Loopback only, and never a port a real copy uses.
    nonisolated static let address: URL? = {
        guard let text = ProcessInfo.processInfo.environment["GSAM_TEST_SERVER"], let url = URL(string: text), url.host() == "127.0.0.1",
              let port = url.port, ![3100, 3300, 13300].contains(port) else { return nil }
        return url
    }()
    static let shared = LiveServer()
    private var owner: Task<LivePerson, Error>?

    /// The first person on a new server, who runs it.
    private func firstPerson() async throws -> LivePerson {
        if let owner { return try await owner.value }
        let task = Task {
            let person = try await self.signUp("Pat Owner")
            // A second run on the same server is refused here: start a new one.
            _ = try await person.post("/api/bootstrap/claim", [:])
            return try await person.withKey()
        }
        owner = task
        return try await task.value
    }

    func newPerson(_ name: String) async throws -> LivePerson {
        _ = try await firstPerson()
        return try await signUp(name).withKey()
    }

    func newCompany(_ name: String) async throws -> (LivePerson, String) {
        let owner = try await firstPerson()
        struct Made: Decodable { let id: String }
        let made: Made = try await owner.client.change("POST", "/api/companies", ["name": .string("Test \(name)")])
        return (owner, made.id)
    }

    private func signUp(_ name: String) async throws -> LivePerson {
        await Self.pace()
        let email = "\(UUID().uuidString.lowercased())@test.example"
        let person = LivePerson(email: email, password: Self.invented())
        struct Answer: Decodable { struct User: Decodable { let id: String }; let user: User }
        let answer = try await person.post("/api/auth/sign-up/email", ["name": .string(name), "email": .string(email), "password": .string(person.password)])
        person.id = try JSONDecoder().decode(Answer.self, from: answer).user.id
        return person
    }

    /// The server takes three sign-ins in ten seconds.
    static func pace() async { try? await Task.sleep(for: .seconds(11)) }

    static func invented() -> String { "made up \(UUID().uuidString)" }

    static var picture: Data {
        UIGraphicsImageRenderer(size: CGSize(width: 64, height: 64)).pngData { context in
            UIColor.systemGreen.setFill()
            context.fill(CGRect(x: 0, y: 0, width: 64, height: 64))
        }
    }

    /// What an authenticator app shows for this key now (RFC 6238).
    static func code(_ secret: String, at date: Date = .now) -> String {
        let alphabet = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567")
        var bits = 0, held = 0
        var key = Data()
        for letter in secret.uppercased() {
            guard let value = alphabet.firstIndex(of: letter) else { continue }
            bits = bits << 5 | value
            held += 5
            if held >= 8 { held -= 8; key.append(UInt8(bits >> held & 0xFF)); bits &= (1 << held) - 1 }
        }
        let step = withUnsafeBytes(of: UInt64(date.timeIntervalSince1970 / 30).bigEndian) { Data($0) }
        let hash = Array(HMAC<Insecure.SHA1>.authenticationCode(for: step, using: SymmetricKey(data: key)))
        let start = Int(hash[19] & 0xF)
        let number = hash[start ..< start + 4].reduce(0) { $0 << 8 | Int($1) } & 0x7FFF_FFFF
        return String(format: "%06d", number % 1_000_000)
    }
}

/// Someone invented for one run, with a website sign-in and an app key.
@MainActor
final class LivePerson {
    let email: String
    let password: String
    var id = ""
    private(set) var client = GSAMClient(baseURL: LiveServer.address!)
    private let web = URLSession(configuration: .ephemeral)

    init(email: String, password: String) {
        self.email = email
        self.password = password
    }

    func flow(_ purpose: PasswordFlow.Purpose) -> PasswordFlow {
        PasswordFlow(purpose: purpose, client: client, email: email, gate: SensitiveGate(authenticator: FakeAuthenticator(.approved)))
    }

    /// What only the website does: joining, and making the app's key.
    @discardableResult
    func post(_ path: String, _ fields: [String: JSONValue]) async throws -> Data {
        var request = URLRequest(url: LiveServer.address!.appending(path: path))
        request.httpMethod = "POST"
        request.httpBody = try JSONEncoder().encode(fields)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(PasswordSession.origin(LiveServer.address!), forHTTPHeaderField: "Origin")
        let (data, response) = try await web.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200 ..< 300).contains(status) else { throw GSAMError.server(status: status, message: String(decoding: data, as: UTF8.self)) }
        return data
    }

    func withKey() async throws -> LivePerson {
        struct Key: Decodable { let token: String }
        let key = try JSONDecoder().decode(Key.self, from: try await post("/api/board-api-keys", ["name": .string("Live test")]))
        client = client.withToken(key.token)
        return self
    }

    func accept(_ invite: NewInvite, asAgent agent: String? = nil) async throws {
        let token = try #require(URL(string: invite.inviteUrl)?.lastPathComponent)
        try await post("/api/invites/\(token)/accept", agent.map { ["requestType": .string("agent"), "agentName": .string($0), "adapterType": .string("process")] } ?? ["requestType": .string("human")])
    }

    /// An invented sign-in for the pretend Claude the test server runs.
    func connectPretendClaude(company: String, name: String, token: String, shared: Bool = false) async throws {
        try await client.change("POST", "/api/companies/\(company)/ai-connections", [
            "provider": .string("anthropic"), "method": .string("subscription"), "name": .string(name), "ownership": .string(shared ? "shared" : "personal"),
            // Invented, and the server has no way out to try it.
            "agentIds": .array([]), "allAgents": .bool(true), "setupToken": .string("sk-ant-oat01-invented-for-tests-\(token)"),
        ])
    }
}
