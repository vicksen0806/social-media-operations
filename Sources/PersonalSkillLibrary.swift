import Foundation

// The user installation directories also contain downloaded tools. Only explicitly
// enrolled paths belong to this library. A refresh never changes membership.
struct PersonalSkillLibrary: Codable, Equatable {
    static let file = URL.applicationSupportDirectory
        .appendingPathComponent("Social Media Operations", isDirectory: true)
        .appendingPathComponent("PersonalSkillTags.json")
    static let builtIns = ["全部"]
    var categories: [String] = []
    var members = Set<String>()
    // Each category's ordered list is also the source of truth for its assignments.
    var orders: [String: [String]] = [:]

    static func read(from file: URL = file) throws -> Self {
        // Keep the single-category file intact for Beta 3. First edit saves to the new file.
        let legacy = file.deletingLastPathComponent().appendingPathComponent("PersonalSkills.json")
        let source = file.lastPathComponent == "PersonalSkillTags.json" &&
            !FileManager.default.fileExists(atPath: file.path) ? legacy : file
        guard FileManager.default.fileExists(atPath: source.path) else { return Self() }
        return try JSONDecoder().decode(Self.self, from: Data(contentsOf: source))
    }

    func save(to file: URL = file) throws {
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        try encoder.encode(self).write(to: file, options: .atomic)
    }

    static func eligible(_ skill: CodexSkill, home: URL = FileManager.default.homeDirectoryForCurrentUser) -> Bool {
        guard skill.enabled, !skill.name.contains(":"), !skill.name.hasPrefix(".") else { return false }
        let url = URL(fileURLWithPath: skill.path)
        let directory = url.deletingLastPathComponent()
        guard url.lastPathComponent == "SKILL.md", !directory.lastPathComponent.hasPrefix("."),
              FileManager.default.isReadableFile(atPath: skill.path) else { return false }
        let roots = [".codex/skills", ".agents/skills"].map { home.appendingPathComponent($0) }
        return roots.contains { root in
            let canonicalRoot = root.resolvingSymlinksInPath().path
            return directory.deletingLastPathComponent().resolvingSymlinksInPath().path == canonicalRoot &&
                url.resolvingSymlinksInPath().deletingLastPathComponent().deletingLastPathComponent().path == canonicalRoot
        }
    }

    func includes(_ path: String, filter: String) -> Bool {
        guard members.contains(path) else { return false }
        return filter == "全部" || orders[filter]?.contains(path) == true
    }

    func tags(for path: String) -> [String] {
        categories.filter { orders[$0]?.contains(path) == true }
    }

    mutating func setTag(_ name: String, for path: String, enabled: Bool) {
        guard members.contains(path), categories.contains(name) else { return }
        if enabled {
            guard orders[name]?.contains(path) != true else { return }
            orders[name, default: []].append(path)
        } else {
            orders[name]?.removeAll { $0 == path }
        }
    }

    mutating func move(_ path: String, before target: String?, in category: String) {
        guard path != target, categories.contains(category), var paths = orders[category],
              let index = paths.firstIndex(of: path) else { return }
        paths.remove(at: index)
        if let target {
            guard let destination = paths.firstIndex(of: target) else { return }
            paths.insert(path, at: destination)
        } else {
            paths.append(path)
        }
        orders[category] = paths
    }

    func availableName(_ raw: String, replacing old: String? = nil) -> String? {
        let name = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, !(Self.builtIns + categories.filter { $0 != old }).contains(where: {
            $0.localizedCaseInsensitiveCompare(name) == .orderedSame
        }) else { return nil }
        return name
    }

    mutating func rename(_ old: String, to name: String) {
        guard let i = categories.firstIndex(of: old), let new = availableName(name, replacing: old) else { return }
        categories[i] = new
        if let paths = orders.removeValue(forKey: old) { orders[new] = paths }
    }

    mutating func deleteCategory(_ name: String) {
        categories.removeAll { $0 == name }
        orders.removeValue(forKey: name)
    }

    mutating func remove(_ path: String) {
        members.remove(path)
        for category in categories { orders[category]?.removeAll { $0 == path } }
    }
}

extension PersonalSkillLibrary {
    init(from decoder: Decoder) throws {
        let data = try decoder.container(keyedBy: CodingKeys.self)
        categories = try data.decode([String].self, forKey: .categories)
        if data.contains(.orders) {
            members = try data.decode(Set<String>.self, forKey: .members)
            let lists = try data.decode([String: [String]].self, forKey: .orders)
            for (category, paths) in lists where categories.contains(category) {
                var seen = Set<String>()
                orders[category] = paths.filter { members.contains($0) && seen.insert($0).inserted }
            }
        } else {
            // Beta 3 assigned at most one category per path and stored no manual order.
            let legacy = try data.decode([String: String].self, forKey: .members)
            members = Set(legacy.keys)
            for path in members.sorted() {
                if let name = legacy[path], !name.isEmpty { setTag(name, for: path, enabled: true) }
            }
        }
    }
}
