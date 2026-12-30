import Foundation

struct CodexSkill: Decodable, Identifiable, Sendable {
    struct Interface: Decodable, Sendable {
        let displayName: String?
        let shortDescription: String?
    }
    let name: String
    let path: String
    let description: String
    let enabled: Bool
    let interface: Interface?
    var id: String { path }
    var title: String {
        let label = interface?.displayName ?? ""
        if !label.isEmpty { return label }
        return Self.labels[name] ?? name
    }
    var summary: String {
        let brief = interface?.shortDescription ?? ""
        return brief.isEmpty ? description : brief
    }
    func matches(_ query: String) -> Bool {
        let text = [title, Self.labels[name] ?? "", name, interface?.displayName ?? "", summary, description].joined(separator: " ")
        return query.split(whereSeparator: \.isWhitespace).allSatisfy { text.localizedStandardContains(String($0)) }
    }

    // Keep optional search aliases in the local profile, outside the application and releases.
    private static let labels: [String: String] = {
        let file = PersonalSkillLibrary.file.deletingLastPathComponent().appendingPathComponent("SkillAliases.json")
        guard let data = try? Data(contentsOf: file) else { return [:] }
        return (try? JSONDecoder().decode([String: String].self, from: data)) ?? [:]
    }()
}

enum CodexSkills {
    static let bundleID = "com.openai.codex"
    enum Failure: Error { case unavailable, invalidResponse }
    private struct Response: Decodable {
        struct Result: Decodable {
            struct Entry: Decodable { let skills: [CodexSkill] }
            let data: [Entry]
        }
        let result: Result
    }

    static func decode(_ data: Data) throws -> [CodexSkill] {
        let entries = try JSONDecoder().decode(Response.self, from: data).result.data
        guard let entry = entries.first else { throw Failure.invalidResponse }
        var paths = Set<String>()
        return entry.skills.filter {
            $0.enabled && !$0.name.isEmpty && $0.path.hasPrefix("/") && $0.path.hasSuffix("/SKILL.md")
                && $0.name.rangeOfCharacter(from: .whitespacesAndNewlines) == nil
                && paths.insert($0.path).inserted
        }
    }

    // Use Codex's enabled inventory, including plugin versions. Never start a thread or turn.
    static func load(app: URL) async throws -> [CodexSkill] {
        let home = FileManager.default.homeDirectoryForCurrentUser
        let binaries = ["codex-cli/CodexCLI.app/Contents/MacOS/codex", "codex"]
            .map { app.appendingPathComponent("Contents/Resources/" + $0) }
        guard let cli = binaries.first(where: { FileManager.default.isExecutableFile(atPath: $0.path) })
        else { throw Failure.unavailable }
        let server = Process(), input = Pipe(), output = Pipe()
        server.executableURL = cli
        server.arguments = ["app-server"]
        server.currentDirectoryURL = home
        server.standardInput = input
        server.standardOutput = output
        server.standardError = FileHandle.nullDevice
        try server.run()
        let timeout = Task {
            try await Task.sleep(for: .seconds(20))
            if server.isRunning { server.terminate() }
        }
        defer {
            timeout.cancel()
            try? input.fileHandleForWriting.close()
            if server.isRunning { server.terminate() }
        }
        func send(_ message: [String: Any]) throws {
            let data = try JSONSerialization.data(withJSONObject: message)
            try input.fileHandleForWriting.write(contentsOf: data + Data([10]))
        }
        let client = ["name":"studio_skills", "version":"1.0"]
        try send(["method":"initialize", "id":1, "params":["clientInfo":client]])
        for try await line in output.fileHandleForReading.bytes.lines {
            try Task.checkCancellation()
            let data = Data(line.utf8)
            guard let object = try JSONSerialization.jsonObject(with: data) as? [String:Any],
                  let id = object["id"] as? Int else { continue }
            guard object["error"] == nil else { throw Failure.invalidResponse }
            if id == 1 {
                try send(["method":"initialized"])
                try send(["method":"skills/list", "id":2, "params":["cwds":[home.path], "forceReload":true]])
            } else if id == 2 { return try decode(data) }
        }
        throw Failure.unavailable
    }
}

// Metadata only: stat follows the path afresh, including after an editor swaps files.
// Ignore unrelated downloads, plugin updates and generated artifacts.
struct SkillSourceSnapshot: Equatable, Sendable {
    private struct Stamp: Equatable, Sendable {
        let inode: UInt64
        let seconds: Int
        let nanoseconds: Int
        let size: Int64
    }
    private var files: [String: Stamp] = [:]

    static func capture(_ members: Set<String>) async -> Self {
        var snapshot = Self()
        for path in members {
            let folder = URL(fileURLWithPath: path).deletingLastPathComponent()
            for relative in ["SKILL.md", "SKILL.json", "agents/openai.yaml"] {
                let file = folder.appendingPathComponent(relative).path
                var info = stat()
                if stat(file, &info) == 0 {
                    snapshot.files[file] = Stamp(inode: info.st_ino, seconds: info.st_mtimespec.tv_sec,
                                                 nanoseconds: info.st_mtimespec.tv_nsec, size: info.st_size)
                }
            }
        }
        return snapshot
    }
}
