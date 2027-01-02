import Foundation

enum LoadState<Value: Equatable>: Equatable {
    case loading
    case loaded(Value)
    case failed(message: String)
}

/// One company's rows in a list.
struct CompanySection<Item: Equatable & Identifiable>: Equatable, Identifiable {
    let company: Company
    let items: [Item]

    var id: String { company.id }
}

extension CompanySection: Sendable where Item: Sendable {}
