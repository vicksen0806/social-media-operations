import Foundation

struct CoverEntry: Identifiable {
    static let directory = URL.applicationSupportDirectory
        .appendingPathComponent(StudioPreferences.domain, isDirectory: true)
        .appendingPathComponent("CoverLibrary", isDirectory: true)

    let id: UUID
    let folder: URL
    let addedAt: Date

    static func load(from directory: URL) throws -> [Self] {
        let manager = FileManager.default
        guard manager.fileExists(atPath: directory.path) else { return [] }
        let folders = try manager.contentsOfDirectory(
            at: directory, includingPropertiesForKeys: [.creationDateKey, .isDirectoryKey], options: .skipsHiddenFiles
        )
        return try folders.compactMap { folder in
            guard let id = UUID(uuidString: folder.lastPathComponent) else { return nil }
            let info = try folder.resourceValues(forKeys: [.creationDateKey, .isDirectoryKey])
            guard info.isDirectory == true else { return nil }
            return Self(id: id, folder: folder, addedAt: info.creationDate ?? .distantPast)
        }.sorted { left, right in
            if left.addedAt == right.addedAt { return left.id.uuidString < right.id.uuidString }
            return left.addedAt > right.addedAt
        }
    }
}
