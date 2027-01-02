import SwiftUI

/// One company's open deals that lack something the sales numbers need.
struct DealGaps: Identifiable {
    let company: Company
    let deals: [OpenSales.Missing.Deal]
    /// What the company's other deals are in, for one that has no currency of its own.
    let currency: String?
    var id: String { company.id }

    /// The words for the lead: which deals, and what each lacks. Five at most, so the message stays readable.
    static func request(_ gaps: [(deal: OpenSales.Missing.Deal, text: String)]) -> String {
        let lines = gaps.prefix(5).map { "- \($0.deal.title): \($0.text.prefix(1).lowercased() + $0.text.dropFirst())" }
        return "Some of our open deals lack details. Please look for them in our emails, notes and files, and tell me what you find before you change anything:\n"
            + lines.joined(separator: "\n") + (gaps.count > 5 ? "\nand \(gaps.count - 5) more" : "")
    }
}

/// "Fill them in": the deals one after another, asking only for what each lacks.
struct DealGapsSheet: View {
    let session: Session
    let gaps: DealGaps
    /// After each deal that was saved.
    let onSaved: () -> Void
    @State private var index = 0
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            DealGapForm(session: session, gaps: gaps, index: index) { saved in
                if saved { onSaved() }
                guard index + 1 < gaps.deals.count else { return dismiss() }
                index += 1
                AccessibilityNotification.Announcement("\(saved ? "Saved. " : "")Next: \(gaps.deals[index].title)").post()
            }
            .id(index)
        }
        .presentationDetents([.large])
    }
}

/// What the form holds for one deal, on top of `DealDraft`.
struct DealGapDraft: Equatable {
    static let fields = [WSPipelineField.closingDate]
    let deal: WSCaseRow
    let opened: DealDraft
    var draft: DealDraft
    /// What it still lacks now, which may be less than when the list was made.
    let asksValue, asksDate, asksClient: Bool

    init(_ deal: WSCaseRow, missing: [String]) {
        self.deal = deal
        var draft = DealDraft(deal.case, fields: Self.fields)
        asksValue = missing.contains("value") && draft.value.isEmpty
        // As the server reads it: a day written another way counts as missing.
        asksDate = missing.contains("closeDate") && draft.closingDay.wholeMatch(of: /\d{4}-\d{2}-\d{2}/) == nil
        asksClient = missing.contains("organisation") && draft.clientId.isEmpty
        if asksDate { draft.closingDay = "" }
        opened = draft
        self.draft = draft
    }

    var isComplete: Bool { !asksValue && !asksDate && !asksClient }
    var isTouched: Bool { draft != opened }

    /// The same words over the deal's newest version, after somebody else changed it.
    func onto(_ latest: WSCaseRow, missing: [String]) -> DealGapDraft {
        var next = DealGapDraft(latest, missing: missing)
        if next.asksValue { next.draft.value = draft.value }
        if next.asksDate { next.draft.closingDay = draft.closingDay }
        if next.asksClient { next.draft.clientId = draft.clientId }
        return next
    }

    func changes(currency: String?) -> [String: JSONValue] {
        draft.changes(from: opened, onto: deal.case, fields: Self.fields, currency: currency)
    }

    /// The next three month ends that are at least a week away: where most deals are expected to close.
    static func monthEnds(now: Date, calendar: Calendar = .current) -> [(day: String, label: String)] {
        guard let month = calendar.dateInterval(of: .month, for: now)?.start,
              let earliest = calendar.date(byAdding: .day, value: 7, to: now) else { return [] }
        return (1 ... 4).compactMap { calendar.date(byAdding: DateComponents(month: $0, day: -1), to: month) }
            .filter { $0 >= earliest }.prefix(3)
            .map { (WeekRecap.isoDay($0, calendar: calendar), "End of " + $0.formatted(.dateTime.month(.abbreviated))) }
    }
}

extension DealDraft {
    var closingDay: String {
        get { fields[WSPipelineField.closingDate.key] ?? "" }
        set { fields[WSPipelineField.closingDate.key] = newValue }
    }
}

private struct DealGapForm: View {
    let session: Session
    let gaps: DealGaps
    let index: Int
    let next: (_ saved: Bool) -> Void
    @State private var state: LoadState<DealGapDraft> = .loading
    @State private var clientName: String?
    @State private var choosing = false
    @State private var saving = false
    @State private var failure: String?

    private var gap: OpenSales.Missing.Deal { gaps.deals[index] }
    private var isLast: Bool { index + 1 == gaps.deals.count }
    private var form: DealGapDraft? { if case let .loaded(form) = state { form } else { nil } }
    private var currency: String? { form?.deal.case.currency ?? gaps.currency }

    var body: some View {
        SettingsScroll {
            VStack(alignment: .leading, spacing: GS.Space.s) {
                ProgressView(value: Double(index), total: Double(gaps.deals.count)).tint(GS.primary).accessibilityHidden(true)
                Text("\(index + 1) of \(gaps.deals.count)").font(GS.font(.footnote, .medium)).foregroundStyle(GS.mutedForeground)
                Text(gap.title).font(GS.font(.title2, .bold)).foregroundStyle(GS.foreground).accessibilityAddTraits(.isHeader)
                if let form {
                    if let stage = form.deal.stage?.name { Text(stage).font(GS.font(.subheadline)).foregroundStyle(GS.mutedForeground) }
                    if let summary = CreateCheck.optional(form.deal.case.summary ?? "") {
                        Text(CatchUp.plainText(summary)).font(GS.font(.subheadline)).foregroundStyle(GS.foreground).gsLineLimit(4)
                    }
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            switch state {
            case .loading: ProgressView().frame(maxWidth: .infinity, minHeight: 120)
            case let .failed(message):
                GSEmptyState(title: "Could not open this deal", symbol: "briefcase", message: message) {
                    TryAgainButton { await load() }.buttonStyle(GSPrimaryButtonStyle())
                }
            case let .loaded(form): fields(form)
            }
        }
        .gsBottomBar { buttons.settles(on: index) }
        .navigationTitle("Details to fill in")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { CancelButton(title: "Close", unsaved: form?.isTouched == true) }
        }
        .interactiveDismissDisabled(form?.isTouched == true || saving)
        .sheet(isPresented: $choosing) {
            ClientPickerSheet(session: session, company: gaps.company) { client in
                edit { $0.draft.clientId = client.id }
                clientName = client.name
            }
        }
        .task { await load() }
    }

    @ViewBuilder
    private func fields(_ form: DealGapDraft) -> some View {
        if form.isComplete {
            SettingsSection {
                SettingsLabel(title: "Nothing is missing any more", symbol: "checkmark.circle", subtitle: "Somebody filled this one in already.")
            }
        } else {
            SettingsSection {
                if form.asksValue {
                    SettingsField(title: currency.map { "Value in \($0)" } ?? "Value", text: binding(\.draft.value)).keyboardType(.decimalPad)
                }
                if form.asksClient {
                    Button { choosing = true } label: { LabeledContent("Client") { Text(clientName ?? "Choose").multilineTextAlignment(.trailing) } }
                        .foregroundStyle(GS.foreground)
                }
                if form.asksDate {
                    DayRows(toggle: "Closing date", label: "Day", day: binding(\.draft.closingDay))
                    WSChips(chips: DealGapDraft.monthEnds(now: session.client.now()).map { .init(id: $0.day, label: $0.label) },
                            selection: binding(\.draft.closingDay))
                        .padding(.horizontal, -GS.Space.margin)
                }
            } footer: { MissingHint(problem: form.draft.valueProblem) }
        }
        if let failure {
            SettingsSection {
                Label(failure, systemImage: "exclamationmark.triangle.fill").font(GS.font(.subheadline, .medium)).foregroundStyle(GS.destructive)
            }
        }
    }

    private var buttons: some View {
        GSAdaptiveStack(spacing: GS.Space.m) {
            if form?.isComplete != true {
                Button(isLast ? "Skip" : "Skip this one") { next(false) }
                    .font(GS.font(.body, .semibold)).foregroundStyle(GS.foreground).buttonStyle(.gsTap)
                    .disabled(saving)
            }
            Button {
                if form?.isComplete == true { next(false) } else { Task { await save() } }
            } label: {
                Group {
                    if saving { ProgressView() } else {
                        Text(form?.isComplete == true ? (isLast ? "Done" : "Next") : isLast ? "Save" : "Save and next")
                    }
                }
                .frame(maxWidth: .infinity)
            }
            .buttonStyle(GSPrimaryButtonStyle())
            .disabled(saving || form.map { !$0.isComplete && (!$0.isTouched || $0.draft.valueProblem != nil) } ?? true)
        }
        .padding(.horizontal, GS.Space.margin)
        .padding(.vertical, GS.Space.m)
    }

    private func edit(_ change: (inout DealGapDraft) -> Void) {
        guard var form else { return }
        change(&form)
        state = .loaded(form)
    }

    private func binding(_ path: WritableKeyPath<DealGapDraft, String>) -> Binding<String> {
        Binding(get: { form?[keyPath: path] ?? "" }, set: { text in edit { $0[keyPath: path] = text } })
    }

    private func load() async {
        state = .loading
        do {
            state = .loaded(DealGapDraft(try await session.client.wsDeal(id: gap.caseId), missing: gap.missing))
        } catch is CancellationError {
            return
        } catch {
            state = .failed(message: error.localizedDescription)
        }
    }

    private func save() async {
        guard let form else { return }
        let saved: WSCase? = await attempt($saving, $failure) {
            do {
                return try await session.client.editDeal(form.deal.case, form.changes(currency: currency))
            } catch let error as GSAMError {
                if case .server(409, _) = error, let latest = try? await session.client.wsDeal(id: gap.caseId) {
                    state = .loaded(form.onto(latest, missing: gap.missing))
                }
                throw error
            }
        }
        if saved != nil { next(true) }
    }
}
