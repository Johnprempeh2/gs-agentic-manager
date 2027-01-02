import Observation

/// Who people and agents are, by id, so a row that only knows an id can show
/// a name and a picture. Filled whenever the app reads a company's people or
/// its agents.
@MainActor
@Observable
final class Faces {
    struct Face: Equatable { let name: String?, path: String? }

    static let shared = Faces()
    private var faces: [String: Face] = [:]

    func path(_ id: String?) -> String? { id.flatMap { faces[$0]?.path } }
    func name(_ id: String?) -> String? { id.flatMap { faces[$0]?.name } }

    /// Only pictures on this GSAM. One that was taken away is forgotten.
    func keep(_ new: [(id: String, name: String?, path: String?)]) {
        var all = faces
        for one in new { all[one.id] = Face(name: one.name, path: one.path.flatMap { $0.hasPrefix("/api/") ? $0 : nil }) }
        if all != faces { faces = all }
    }
}

extension Company {
    /// The name as last read: the list a session started with is older than a rename.
    @MainActor var shownName: String { Faces.shared.name(id) ?? name }
}
