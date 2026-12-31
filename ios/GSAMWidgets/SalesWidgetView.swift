import SwiftUI
import WidgetKit

// The Sales widget's numbers and views. Also built into the app (see the
// GSAMWidgets folder's membership exceptions), so its tests can render every size.

/// Deal values in one currency, as the server adds them up.
struct SalesMoney: Codable, Equatable, Sendable {
    let currency: String?
    let value: Double

    static func text(_ value: Double, _ currency: String?) -> String {
        guard let code = currency?.uppercased(), code.count == 3 else { return value.formatted(.number.precision(.fractionLength(0 ... 2))) }
        return value.formatted(.currency(code: code).precision(.fractionLength(0)))
    }
}

extension [SalesMoney] {
    /// "£63,700", "£63,700 + €2,000": never added across currencies. Nil when no deal has a value.
    var text: String? {
        let sums = filter { $0.value > 0 }.map { SalesMoney.text($0.value, $0.currency) }
        return sums.isEmpty ? nil : sums.joined(separator: " + ")
    }
}

/// Every company's deals together: won and lost in the last 30 days, and open now.
struct SalesTotals: Equatable, Sendable {
    static let days = 30

    struct Group: Decodable, Equatable, Sendable {
        var count = 0
        var valueByCurrency: [SalesMoney] = []

        /// Nil without a value, and in more currencies than fit: an amount cut short would mislead.
        var money: String? { currencies > 2 ? nil : valueByCurrency.text }
        private var currencies: Int { valueByCurrency.filter { $0.value > 0 }.count }

        /// The value, or how many deals.
        var headline: String { money ?? "\(count)" }
        var detail: String {
            let word = count == 1 ? "deal" : "deals"
            if money != nil { return "\(count) \(word)" }
            return currencies > 2 ? "\(word), \(currencies) currencies" : word
        }

        mutating func add(_ more: [SalesMoney], count: Int) {
            self.count += count
            for money in more {
                if let index = valueByCurrency.firstIndex(where: { $0.currency == money.currency }) {
                    valueByCurrency[index] = SalesMoney(currency: money.currency, value: valueByCurrency[index].value + money.value)
                } else {
                    valueByCurrency.append(money)
                }
            }
        }
    }

    /// `GET …/search/pipeline-summary` and `…/search/won-lost`, the parts a widget shows.
    struct Open: Decodable, Sendable { let total: Int; let valueByCurrency: [SalesMoney] }
    struct Closed: Decodable, Sendable { let won: Group; let lost: Group }

    var won = Group(), lost = Group(), open = Group()
    var isEmpty: Bool { won.count + lost.count + open.count == 0 }

    mutating func add(open more: Open, closed: Closed) {
        open.add(more.valueByCurrency, count: more.total)
        won.add(closed.won.valueByCurrency, count: closed.won.count)
        lost.add(closed.lost.valueByCurrency, count: closed.lost.count)
    }
}

struct SalesEntry: WidgetKit.TimelineEntry {
    enum State: Equatable, Sendable {
        case totals(SalesTotals), signedOut, failed
        /// No company's server answers this login with deal totals.
        case notOffered
    }

    let date: Date
    let state: State

    static let sample = SalesEntry(date: .now, state: .totals(SalesTotals(
        won: .init(count: 2, valueByCurrency: [.init(currency: "GBP", value: 31_000)]),
        lost: .init(count: 1, valueByCurrency: [.init(currency: "GBP", value: 9_000)]),
        open: .init(count: 7, valueByCurrency: [.init(currency: "GBP", value: 60_500)]))))
}

struct SalesWidgetView: View {
    let entry: SalesEntry
    /// Set by the tests' renders; a widget reads its family from the environment.
    var family: WidgetFamily? = nil
    @Environment(\.widgetFamily) private var environmentFamily

    private var message: String? {
        switch entry.state {
        case .signedOut: "Open GSAM to sign in."
        case .failed: "Can't reach GSAM right now."
        case .notOffered: "Your GSAM can't add up deals yet."
        case let .totals(totals): totals.isEmpty ? "No deals yet. They add up here." : nil
        }
    }
    private var totals: SalesTotals {
        if case let .totals(totals) = entry.state { return totals }
        return SalesTotals()
    }

    var body: some View {
        content
            .frame(maxWidth: .infinity, alignment: .leading)
            .widgetURL(URL(string: "gsam://page/sales"))
    }

    @ViewBuilder private var content: some View {
        switch family ?? environmentFamily {
        case .accessoryRectangular:
            VStack(alignment: .leading, spacing: 1) {
                Label { Text("Sales, \(SalesTotals.days) days").font(W.font(13, "Montserrat-SemiBold")) } icon: { Image(systemName: "chart.bar") }
                    .widgetAccentable()
                if let message {
                    Text(message).font(W.font(12, "Montserrat-Medium")).lineLimit(2)
                } else {
                    line(totals.won, "won").font(W.font(14))
                    line(totals.open, "open").font(W.font(12, "Montserrat-Medium"))
                }
            }
            .accessibilityElement(children: .combine)
        case .systemMedium:
            VStack(alignment: .leading, spacing: 8) {
                header
                if let message {
                    note(message)
                } else {
                    Spacer(minLength: 0)
                    HStack(alignment: .top, spacing: 12) {
                        tile("Won", totals.won, size: 22, lines: 2)
                        tile("Lost", totals.lost, size: 22, lines: 2)
                        tile("Open now", totals.open, size: 22, lines: 2)
                    }
                    Spacer(minLength: 0)
                    Text("Won and lost in the last \(SalesTotals.days) days")
                        .font(W.font(11, "Montserrat-Medium")).foregroundStyle(.soft).lineLimit(1)
                }
            }
        default:
            VStack(alignment: .leading, spacing: 6) {
                header
                if let message {
                    note(message)
                } else {
                    Spacer(minLength: 0)
                    tile("Won in \(SalesTotals.days) days", totals.won, size: 24)
                    Spacer(minLength: 0)
                    // The count beside the title: what was won keeps the larger number.
                    VStack(alignment: .leading, spacing: 1) {
                        Text("Open now \u{00B7} \(totals.open.count) \(totals.open.count == 1 ? "deal" : "deals")")
                            .font(W.font(11, "Montserrat-Medium")).foregroundStyle(.soft).lineLimit(1)
                        if let money = totals.open.money {
                            Text(money).font(W.font(15)).lineLimit(1).minimumScaleFactor(0.5).privacySensitive()
                        }
                    }
                    .accessibilityElement(children: .combine)
                }
            }
        }
    }

    private var header: some View {
        HStack(spacing: 6) {
            Image("GreatstoneMark").renderingMode(.template).resizable().scaledToFit()
                .frame(height: 14).foregroundStyle(W.accent)
            Text("SALES").font(W.font(10, "Montserrat-SemiBold")).kerning(1).foregroundStyle(.soft)
            Spacer(minLength: 0)
        }
        .accessibilityHidden(true)
    }

    @ViewBuilder private func note(_ message: String) -> some View {
        Spacer(minLength: 0)
        Text(message).font(W.font(13, "Montserrat-SemiBold")).lineLimit(4)
        Spacer(minLength: 0)
    }

    /// "£31,000 won", "3 deals won".
    private func line(_ group: SalesTotals.Group, _ word: String) -> some View {
        Text(group.money.map { "\($0) \(word)" } ?? "\(group.count) \(group.count == 1 ? "deal" : "deals") \(word)")
            .lineLimit(1).minimumScaleFactor(0.7).privacySensitive()
    }

    private func tile(_ title: String, _ group: SalesTotals.Group, size: CGFloat, lines: Int = 1) -> some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(title).font(W.font(11, "Montserrat-Medium")).foregroundStyle(.soft).lineLimit(1)
            Text(group.headline).font(W.font(size)).lineLimit(lines).minimumScaleFactor(0.4).privacySensitive()
            Text(group.detail).font(W.font(11, "Montserrat-Medium")).foregroundStyle(.soft).lineLimit(1)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }
}
