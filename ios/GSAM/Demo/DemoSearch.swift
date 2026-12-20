#if DEBUG
import Foundation

/// The company search's sample answer: a bit of everything for "deck".
enum DemoSearch {
    static func body(query: String) -> String {
        let q = URLComponents(string: "?\(query)")?.queryItems?.first { $0.name == "q" }?.value ?? ""
        guard SearchText.fold(q).contains("deck") else { return #"{"results":[]}"# }
        func result(_ id: String, _ type: String, _ title: String, _ href: String, _ snippet: String?, extra: String = "") -> String {
            let snippet = snippet.map { "\"\($0)\"" } ?? "null"
            return #"{"id":"\#(id)","type":"\#(type)","score":1,"title":"\#(title)","href":"\#(href)","matchedFields":[],"sourceLabel":null,"snippet":\#(snippet),"snippets":[],"updatedAt":null,"previewImageUrl":null\#(extra)}"#
        }
        let results = [
            result("tl1", "issue", "GRE-4230 Draft the Innovation Day deck", "/GRE/issues/GRE-4230", "Ten slides at most, pricing second.",
                   extra: #","issue":{"id":"tl1","identifier":"GRE-4230","title":"Draft the Innovation Day deck","status":"in_progress","priority":"medium"}"#),
            result("t9", "issue", "GRE-4188 Review the Northwind pitch deck", "/GRE/issues/GRE-4188", "Mica left notes on slides 3 and 7.",
                   extra: #","issue":{"id":"t9","identifier":"GRE-4188","title":"Review the Northwind pitch deck","status":"in_review","priority":"high"}"#),
            result("t8", "issue", "GRE-4102 Send the board deck to the investors", "/GRE/issues/GRE-4102", nil,
                   extra: #","issue":{"id":"t8","identifier":"GRE-4102","title":"Send the board deck to the investors","status":"done","priority":"low"}"#),
            result("p1", "project", "Innovation Day", "/GRE/projects/innovation-day", "The event, the deck and the follow-ups."),
            result("ag2", "agent", "Mica", "/GRE/agents/ag2", "Designs decks, pages and the design system."),
            result("w1", "artifact", "Innovation Day deck v3.pdf", "/GRE/issues/GRE-4230#work-product-w1", "From GRE-4230 · 12 pages"),
            result("organisation:o1", "record", "Northwind Traders", "/GRE/organisations/o1", "Pitch deck sent on Tuesday; they want a call next week.",
                   extra: #","record":{"kind":"organisation","subtitle":"Client in Sales"}"#),
            result("client:c7", "record", "Meridian phase 2", "/GRE/pipelines/pl1/items/c7", "Deck agreed, waiting on the signed scope.",
                   extra: #","record":{"kind":"client","subtitle":"Proposal in Sales"}"#),
        ]
        return #"{"query":"\#(q)","results":[\#(results.joined(separator: ","))],"hasMore":false}"#
    }
}
#endif
