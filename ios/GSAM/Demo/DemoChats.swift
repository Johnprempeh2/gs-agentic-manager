#if DEBUG
import Foundation

/// Messages' pins and people (APP-19): Everest pinned as the lead, Ops room
/// pinned by the reader, and the team for New message.
enum DemoChats {
    static func body(path: String, method: String, empty: Bool) -> String? {
        if path.hasSuffix("/resource-memberships/me") { return #"{"starredAgentIds":[]}"# }
        if path == "/api/sidebar-preferences/me/layout" {
            return method == "GET" && !empty ? #"{"layout":{"pinnedChats":["chat:tc1"]}}"# : #"{"layout":{}}"#
        }
        if path.hasSuffix("/user-directory") { return empty ? #"{"users":[]}"# : people }
        if path.hasSuffix("/team-chats/direct"), method == "POST" { return direct }
        if path.hasPrefix("/api/team-chats/") {
            if path.hasSuffix("/reactions") { return #"[{"commentId":"m4","reactions":[{"emoji":"👍","by":[{"name":"John"},{"name":"Ben Carter"}],"mine":true},{"emoji":"🎉","by":[{"name":"Ridge"}],"mine":false}]}]"# }
            if path.hasSuffix("/open-items") || path.hasSuffix("/pin") { return #"{"pinned":[{"commentId":"m1","text":"Good morning John. Three tasks finished overnight.","author":"Everest"},{"commentId":"m4","text":"The deck is ready.","author":"Everest"}]}"# }
            if path.contains("/polls") { return #"[{"commentId":"m3","question":"When shall we deploy?","multiple":false,"options":[{"id":"a","label":"Tonight, after six","voters":[{"name":"Ben Carter"}]},{"id":"b","label":"Monday morning","voters":[]}],"mine":[],"voted":1,"people":2}]"# }
        }
        if path.hasPrefix("/api/team-chats/tc2") { return direct }
        if path.hasPrefix("/api/team-chats/") { return group }
        return nil
    }

    private static let people = """
    {"users":[
     {"principalId":"u1","status":"active","membershipRole":"owner","user":{"id":"u1","name":"John","email":"john@example.com","image":null}},
     {"principalId":"u2","status":"active","membershipRole":"member","user":{"id":"u2","name":"Ben Carter","email":"ben@example.com","image":"/api/assets/ben/content"}},
     {"principalId":"u3","status":"active","membershipRole":"member","user":{"id":"u3","name":"Ama Mensah","email":"ama@example.com","image":null}},
     {"principalId":"u4","status":"active","membershipRole":"member","user":{"id":"u4","name":null,"email":"priya@example.com","image":null}},
     {"principalId":"u5","status":"suspended","membershipRole":null,"user":{"id":"u5","name":"Old board","email":null,"image":null}}
    ]}
    """

    private static let group = """
    {"id":"tc1","identifier":"GRE-9001","kind":"group","title":"Ops room","members":[{"type":"user","id":"u1","name":"John"},{"type":"user","id":"u2","name":"Ben Carter"},
     {"type":"agent","id":"ag1","name":"Everest","listening":true},{"type":"agent","id":"ag3","name":"Ridge","listening":false}],"unreadCount":0,"muted":false}
    """

    private static var direct: String {
        """
        {"id":"tc2","identifier":"GRE-9002","kind":"direct","title":"Direct message","members":[{"type":"user","id":"u1","name":"John"},{"type":"user","id":"u2","name":"Ben Carter"}],
         "lastMessageAt":"\(DemoExtra.ago(172_800))","lastMessagePreview":"Thanks, I will look at the deck tomorrow.","lastMessageFromMe":false,"unreadCount":0,"muted":true}
        """
    }
}
#endif
