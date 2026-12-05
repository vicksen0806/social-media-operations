import AppKit
import CryptoKit
import ImageIO
import UniformTypeIdentifiers

enum VideoDraftPlatform: String, CaseIterable, Sendable {
    case x, xiaohongshu, douyin, bilibili

    var name: String {
        switch self {
        case .x: "X"
        case .xiaohongshu: "小红书"
        case .douyin: "抖音"
        case .bilibili: "B站"
        }
    }

    var accountKey: String { "distribution." + rawValue + ".profile" }
    var coverSlots: [VideoCoverRatio] {
        switch self {
        case .x: []
        case .xiaohongshu: [.portrait]
        case .douyin: [.portrait, .landscape]
        case .bilibili: [.landscape, .wide]
        }
    }

}

enum VideoCoverRatio: String, CaseIterable, Sendable {
    case portrait = "3:4"
    case landscape = "4:3"
    case wide = "16:9"

    var value: Double {
        switch self {
        case .portrait: 3.0 / 4
        case .landscape: 4.0 / 3
        case .wide: 16.0 / 9
        }
    }

    static func detect(_ url: URL) -> Self? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int, width > 0, height > 0 else { return nil }
        let orientation = properties[kCGImagePropertyOrientation] as? Int ?? 1
        let ratio = (5...8).contains(orientation) ? Double(height) / Double(width) : Double(width) / Double(height)
        return allCases.first { abs(ratio / $0.value - 1) <= 0.005 }
    }
}

struct VideoMaterials {
    var project: URL?
    var video: URL?
    var markdown: URL?
    var covers: [VideoCoverRatio: URL] = [:]

    static func loadProject(_ folder: URL) throws -> Self {
        let keys: Set<URLResourceKey> = [.isRegularFileKey]
        let files = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: Array(keys),
                                                               options: .skipsHiddenFiles)
            .filter { (try? $0.resourceValues(forKeys: keys).isRegularFile) == true }
        let movies = files.filter { isVideo($0) }
        let exports = movies.filter { file in
            let words = file.deletingPathExtension().lastPathComponent.lowercased()
                .split(whereSeparator: { "-_ .".contains($0) })
            return words.contains("master") || words.contains("final")
        }
        let markdowns = files.filter { ["md", "markdown"].contains($0.pathExtension.lowercased()) }
        let copy = markdowns.filter { file in
            guard let text = try? String(contentsOf: file, encoding: .utf8) else { return false }
            return VideoDraftPlatform.allCases.contains {
                (try? PublicationPacket.videoPost(text, key: $0.rawValue, name: $0.name)) != nil
            }
        }
        let projectCopy = copy.first { $0.lastPathComponent.lowercased() == "project.md" }
        let namedCovers = files.filter { file in
            file.deletingPathExtension().lastPathComponent.lowercased()
                .split(whereSeparator: { "-_ .".contains($0) }).contains("cover")
        }
        let coverGroups = Dictionary(grouping: namedCovers.compactMap { url in VideoCoverRatio.detect(url).map { ($0, url) } },
                                     by: { $0.0 })
        let covers = coverGroups.compactMapValues { $0.count == 1 ? $0.first?.1 : nil }
        return Self(project: folder, video: single(exports.isEmpty ? movies : exports),
                    markdown: projectCopy ?? single(copy.isEmpty ? markdowns : copy), covers: covers)
    }

    static func isVideo(_ url: URL) -> Bool {
        let type = UTType(filenameExtension: url.pathExtension)
        return type?.conforms(to: .movie) == true || type?.conforms(to: .video) == true
    }

    private static func single<T>(_ candidates: [T]) -> T? {
        candidates.count == 1 ? candidates.first : nil
    }
}

struct VideoDraft: Encodable, Sendable {
    let platform: String
    let videoPath: String
    let fileName: String
    let size: Int
    let mimeType: String
    let title: String
    let body: String
    let covers: [Cover]
    let topics: [String]?

    struct Cover: Encodable, Sendable {
        let ratio: String
        let fileName: String
        let mimeType: String
        let bytes: Data
    }

    static func prepare(video: URL, markdown: URL, covers: [VideoCoverRatio: URL], platform: VideoDraftPlatform, topics: [String]? = nil) throws -> (Self, String) {
        let values = try video.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey, .contentModificationDateKey])
        guard values.isRegularFile == true, FileManager.default.isReadableFile(atPath: video.path),
              let size = values.fileSize, size > 0 else {
            throw DistributionError.message("视频已移动、为空或无法读取，请重新选择。")
        }
        let type = UTType(filenameExtension: video.pathExtension)
        guard VideoMaterials.isVideo(video) else {
            throw DistributionError.message("请选择可上传的视频，例如 MP4 或 MOV。")
        }
        let copy = try String(contentsOf: markdown, encoding: .utf8)
        let post = try PublicationPacket.videoPost(copy, key: platform.rawValue, name: platform.name)
        let copyBody = topics == nil ? post.body : PublicationTopics.body(post.body, replacingTailWith: [])
        let body = platform == .x && !post.title.isEmpty ? post.title + "\n\n" + copyBody : copyBody
        guard !body.isEmpty else { throw DistributionError.message("请提供" + platform.name + "正文。") }
        let images = try platform.coverSlots.map { ratio in
            guard let url = covers[ratio], VideoCoverRatio.detect(url) == ratio,
                  let source = CGImageSourceCreateWithURL(url as CFURL, nil),
                  let identifier = CGImageSourceGetType(source),
                  let mime = UTType(identifier as String)?.preferredMIMEType,
                  ["image/jpeg", "image/png"].contains(mime) else {
                throw DistributionError.message("请选择 " + ratio.rawValue + " 的 JPG 或 PNG 封面。")
            }
            let bytes = try Data(contentsOf: url)
            guard !bytes.isEmpty, bytes.count <= 5 * 1024 * 1024 else {
                throw DistributionError.message(url.lastPathComponent + " 需要小于或等于 5 MB。")
            }
            return Cover(ratio: ratio.rawValue, fileName: url.lastPathComponent, mimeType: mime, bytes: bytes)
        }
        let draft = Self(platform: platform.rawValue, videoPath: video.path, fileName: video.lastPathComponent,
                         size: size, mimeType: type?.preferredMIMEType ?? "application/octet-stream",
                         title: post.title, body: body, covers: images, topics: topics?.isEmpty == false ? topics : nil)
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        var hash = SHA256()
        hash.update(data: try encoder.encode(draft))
        hash.update(data: Data(String(values.contentModificationDate?.timeIntervalSince1970 ?? 0).utf8))
        return (draft, hash.finalize().map { String(format: "%02x", $0) }.joined())
    }

    func open(in profile: SafariTarget, token: String, batch: VideoDraftBatch? = nil,
              progress: @escaping @MainActor @Sendable (String) -> Void) async throws -> SafariDraftResult {
        let files = FileManager.default
        guard let driver = Bundle.main.url(forResource: "video-draft", withExtension: "js"),
              let editor = Bundle.main.url(forResource: "video-fill", withExtension: "js") else {
            throw DistributionError.message("缺少 Safari 视频填稿组件，请重新安装 Studio。")
        }
        try Task.checkCancellation()
        if batch == nil { try await DistributionJob.authorizeSafari() }
        try Task.checkCancellation()
        let scratch = files.temporaryDirectory.appendingPathComponent("studio-video-" + UUID().uuidString, isDirectory: true)
        try files.createDirectory(at: scratch, withIntermediateDirectories: false)
        defer { try? files.removeItem(at: scratch) }
        let payload = scratch.appendingPathComponent("draft.json")
        try JSONEncoder().encode(self).write(to: payload, options: .atomic)
        let stopFile = scratch.appendingPathComponent("stop")
        let progressFile = scratch.appendingPathComponent("stop.progress")
        let monitor = Task {
            var last = ""
            while !Task.isCancelled {
                if let stage = try? String(contentsOf: progressFile, encoding: .utf8), stage != last {
                    last = stage
                    await progress(stage)
                }
                try await Task.sleep(for: .milliseconds(350))
            }
        }
        defer { monitor.cancel() }
        return try await withTaskCancellationHandler {
            try Task.checkCancellation()
            do {
                return try await DistributionJob.fillSafari(profile: profile, driver: driver, editor: editor, material: payload, token: token, timeout: 1_200, stopFile: stopFile, foregroundLock: batch?.lock)
            } catch is SafariProfileWindowMissing {
                try Task.checkCancellation()
                if let batch { try await batch.openProfile(profile) }
                else { try await SafariProfileWindow.open(profile) }
                try Task.checkCancellation()
                do {
                    return try await DistributionJob.fillSafari(profile: profile, driver: driver, editor: editor, material: payload, token: token, opened: true, timeout: 1_200, stopFile: stopFile, foregroundLock: batch?.lock)
                } catch is SafariProfileWindowMissing {
                    throw DistributionError.message("未找到 " + profile.displayName + " 的 Safari 窗口，请打开对应账号窗口后重试。")
                }
            }
        } onCancel: {
            _ = FileManager.default.createFile(atPath: stopFile.path, contents: Data())
        }
    }
}

@MainActor final class VideoDraftBatch {
    let lock: URL
    private var openedProfiles = Set<SafariTarget>()

    init() throws {
        lock = FileManager.default.temporaryDirectory.appendingPathComponent("studio-video-foreground-" + UUID().uuidString)
        try Data().write(to: lock, options: .withoutOverwriting)
    }

    deinit { try? FileManager.default.removeItem(at: lock) }

    func openProfile(_ profile: SafariTarget) async throws {
        let file = try FileHandle(forUpdating: lock)
        defer { try? file.close() }
        while flock(file.fileDescriptor, LOCK_EX | LOCK_NB) != 0 {
            guard errno == EWOULDBLOCK || errno == EINTR else {
                throw DistributionError.message("无法协调 Safari 投稿窗口，请重试分发。")
            }
            try await Task.sleep(for: .milliseconds(150))
        }
        defer { _ = flock(file.fileDescriptor, LOCK_UN) }
        try Task.checkCancellation()
        guard !openedProfiles.contains(profile) else { return }
        try await SafariProfileWindow.open(profile)
        openedProfiles.insert(profile)
    }
}
