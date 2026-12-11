import AppKit
import CryptoKit
import ImageIO
import UniformTypeIdentifiers

enum VideoDraftPlatform: String, CaseIterable, Sendable {
    case x, xiaohongshu, douyin, bilibili
    case tiktok, instagram, youtube, facebook

    var name: String {
        switch self {
        case .x: "X"
        case .xiaohongshu: "小红书"
        case .douyin: "抖音"
        case .bilibili: "B站"
        case .tiktok: "TikTok"
        case .instagram: "Instagram"
        case .youtube: "YouTube"
        case .facebook: "Facebook"
        }
    }

    static let overseas: [Self] = [.tiktok, .youtube, .instagram, .facebook]

    var isOverseas: Bool { Self.overseas.contains(self) }
    var usesNewYorkSchedule: Bool { isOverseas || self == .x }

    func copyLengthWarning(title: String, body: String) -> String? {
        let limits: (title: Int?, body: Int?)
        switch self {
        case .douyin: limits = (30, 1000)
        case .xiaohongshu: limits = (20, nil)
        case .bilibili: limits = (80, 2000)
        case .youtube: limits = (100, 5000)
        case .instagram: limits = (nil, 2200)
        default: return nil
        }
        let warnings = [("标题", title.utf16.count, limits.title), ("正文", body.utf16.count, limits.body)].compactMap { label, count, limit -> String? in
            guard let limit, count > limit else { return nil }
            return "\(label) \(count)/\(limit) 字"
        }
        return warnings.isEmpty ? nil : warnings.joined(separator: " · ") + "，仍可填稿。"
    }

    var minimumScheduleLead: TimeInterval {
        switch self {
        case .douyin: 120 * 60
        case .bilibili: 5 * 60
        case .xiaohongshu: 60 * 60
        case .tiktok: 15 * 60
        default: 0
        }
    }

    var accountKey: String { "distribution." + rawValue + ".profile" }
    var coverSlots: [VideoCoverRatio] {
        switch self {
        case .x, .tiktok, .instagram, .youtube, .facebook: []
        case .xiaohongshu: [.portrait]
        case .douyin: [.portrait, .landscape]
        case .bilibili: [.landscape, .wide]
        }
    }

    var optionalCoverPreferences: [VideoCoverRatio] {
        switch self {
        case .tiktok, .youtube: [.vertical, .portrait]
        case .instagram, .facebook: [.vertical]
        default: []
        }
    }

    func coverRatios(in covers: [VideoCoverRatio: URL]) -> [VideoCoverRatio] {
        if let ratio = optionalCoverPreferences.first(where: { covers[$0] != nil }) {
            return [ratio]
        }
        return coverSlots
    }

}

enum VideoCoverRatio: String, CaseIterable, Sendable {
    case portrait = "3:4"
    case vertical = "9:16"
    case landscape = "4:3"
    case wide = "16:9"

    var value: Double {
        switch self {
        case .portrait: 3.0 / 4
        case .vertical: 9.0 / 16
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

enum DistributionMedia: Sendable {
    case video(URL)
    case images([URL])

    var video: URL? {
        if case let .video(file) = self { return file }
        return nil
    }

    var images: [URL] {
        if case let .images(files) = self { return files }
        return []
    }

    static func selection(_ files: [URL]) throws -> Self {
        if files.count == 1, let file = files.first, VideoMaterials.isVideo(file) { return .video(file) }
        if !files.isEmpty, files.allSatisfy(VideoMaterials.isImage) { return .images(files) }
        throw DistributionError.message("请一次选择一个视频，或选择一张以上的图片。")
    }
}

struct VideoMaterials {
    var project: URL?
    var media: DistributionMedia?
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
        let projectDocument = markdowns.first { $0.lastPathComponent.lowercased() == "project.md" }
        let linkedVideo = projectDocument.flatMap { try? String(contentsOf: $0, encoding: .utf8) }.flatMap {
            finalVideoLinked(in: $0, among: movies)
        }
        let copy = markdowns.filter { file in
            guard let text = try? String(contentsOf: file, encoding: .utf8) else { return false }
            return VideoDraftPlatform.allCases.contains {
                (try? PublicationPacket.videoPost(text, key: $0.rawValue, name: $0.name)) != nil
            }
        }
        let projectCopy = copy.first { $0.lastPathComponent.lowercased() == "project.md" }
        let images = files.filter(isImage)
        let namedCovers = images.filter(isNamedCover)
        let pictures = images.filter { !isNamedCover($0) }.sorted {
            $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending
        }
        let coverGroups = Dictionary(grouping: namedCovers.compactMap { url in VideoCoverRatio.detect(url).map { ($0, url) } },
                                     by: { $0.0 })
        let covers = coverGroups.compactMapValues { $0.count == 1 ? $0.first?.1 : nil }
        let media: DistributionMedia?
        if let export = linkedVideo ?? single(exports) {
            media = .video(export)
        } else if movies.isEmpty && !pictures.isEmpty {
            media = .images(pictures)
        } else if pictures.isEmpty, let movie = single(movies) {
            media = .video(movie)
        } else {
            media = nil
        }
        return Self(project: folder, media: media,
                    markdown: projectCopy ?? single(copy.isEmpty ? markdowns : copy), covers: covers)
    }

    private static func finalVideoLinked(in text: String, among movies: [URL]) -> URL? {
        guard !movies.isEmpty else { return nil }
        let headings = ["final video", "final video and cover", "final video and covers", "成片", "成片与封面"]
        let link = #/\[([^\]\r\n]+)\]\((?:<([^>\r\n]+)>|([^)\r\n]+))\)/#
        let localMovies = Dictionary(uniqueKeysWithValues: movies.map { ($0.lastPathComponent, $0) })
        var inFinalVideoSection = false
        var linkedMovies = Set<URL>()
        var explicitlyNamed = Set<URL>()
        for rawLine in text.split(whereSeparator: \.isNewline) {
            let line = rawLine.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("## ") || line.hasPrefix("# ") {
                let heading = line.drop(while: { $0 == "#" }).trimmingCharacters(in: .whitespaces)
                inFinalVideoSection = headings.contains(heading.lowercased())
                continue
            }
            guard inFinalVideoSection else { continue }
            for match in line.matches(of: link) {
                let path = String(match.2 ?? match.3 ?? "").trimmingCharacters(in: .whitespaces)
                let filename = path.hasPrefix("./") ? String(path.dropFirst(2)) : path
                guard let movie = localMovies[filename.removingPercentEncoding ?? filename] else { continue }
                linkedMovies.insert(movie)
                if ["final video", "成片"].contains(match.1.lowercased()) { explicitlyNamed.insert(movie) }
            }
        }
        let candidates = explicitlyNamed.isEmpty ? linkedMovies : explicitlyNamed
        return candidates.count == 1 ? candidates.first : nil
    }

    static func isVideo(_ url: URL) -> Bool {
        let type = UTType(filenameExtension: url.pathExtension)
        return type?.conforms(to: .movie) == true || type?.conforms(to: .video) == true
    }

    static func isImage(_ url: URL) -> Bool {
        guard UTType(filenameExtension: url.pathExtension)?.conforms(to: .image) == true,
              let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return false }
        return CGImageSourceGetCount(source) > 0
    }

    private static func isNamedCover(_ url: URL) -> Bool {
        let name = url.deletingPathExtension().lastPathComponent.lowercased()
        return name.split(whereSeparator: { "-_ .".contains($0) }).contains("cover") || name.hasPrefix("封面")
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
    var schedule: DistributionSchedule? = nil
    var youtubeMadeForKids: Bool? = nil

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
        let nativeTopics = platform == .douyin || platform == .xiaohongshu || platform == .bilibili
        let copyBody = topics.map {
            PublicationTopics.body(post.body, replacingTailWith: nativeTopics ? [] : $0)
        } ?? post.body
        let body = platform == .x && !post.title.isEmpty ? post.title + "\n\n" + copyBody
            : PublicationTopics.formattedCaption(copyBody, for: platform)
        guard !body.isEmpty else { throw DistributionError.message("请提供" + platform.name + "正文。") }
        if platform == .youtube {
            try PublicationTopics.validateYouTubeHashtagCount(PublicationTopics.hashtagNames(in: post.title + "\n" + body).count)
        }
        let images = try platform.coverRatios(in: covers).map { ratio in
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
            if platform == .youtube && ratio == .portrait {
                return try youtubeVerticalCover(from: source, named: url.deletingPathExtension().lastPathComponent)
            }
            return Cover(ratio: ratio.rawValue, fileName: url.lastPathComponent, mimeType: mime, bytes: bytes)
        }
        let editorTopics: [String]?
        if !nativeTopics {
            let names = PublicationTopics.hashtagNames(in: body)
            editorTopics = names.isEmpty ? nil : names
        } else {
            editorTopics = platform == .bilibili ? (topics ?? []) : nativeTopics && topics?.isEmpty == false ? topics : nil
        }
        var draft = Self(platform: platform.rawValue, videoPath: video.path, fileName: video.lastPathComponent,
                         size: size, mimeType: type?.preferredMIMEType ?? "application/octet-stream",
                         title: post.title, body: body, covers: images,
                         topics: editorTopics)
        if platform == .youtube {
            draft.youtubeMadeForKids = false
            let lines = copy.components(separatedBy: .newlines)
            if let heading = lines.firstIndex(where: {
                $0.trimmingCharacters(in: .whitespaces).caseInsensitiveCompare("## YouTube Audience") == .orderedSame
            }) {
                let audience = lines.dropFirst(heading + 1)
                    .prefix { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("#") }
                    .joined(separator: " ").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                switch audience {
                case "not made for kids": draft.youtubeMadeForKids = false
                case "made for kids": draft.youtubeMadeForKids = true
                default: throw DistributionError.message("请在 YouTube Audience 下填写 Made for kids 或 Not made for kids。")
                }
            }
        }
        let encoder = JSONEncoder()
        encoder.outputFormatting = .sortedKeys
        var hash = SHA256()
        hash.update(data: try encoder.encode(draft))
        if editorTopics?.isEmpty == false {
            hash.update(data: Data("existing-topic-recommendations-lowercase".utf8))
        }
        if let beta = Bundle.main.object(forInfoDictionaryKey: "StudioBetaNumber") as? String {
            hash.update(data: Data(("safari-video-beta-" + beta).utf8))
        }
        hash.update(data: Data(String(values.contentModificationDate?.timeIntervalSince1970 ?? 0).utf8))
        return (draft, hash.finalize().map { String(format: "%02x", $0) }.joined())
    }

    private static func youtubeVerticalCover(from source: CGImageSource, named name: String) throws -> Cover {
        let width = 1080
        let height = 1920
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 1440
        ]
        let failure = DistributionError.message("无法从 3:4 原图生成 YouTube 9:16 封面，请检查封面文件。")
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let canvas = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
                                     space: colorSpace,
                                     bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { throw failure }
        // YouTube fills a Shorts thumbnail by cropping. Fit the whole design before upload.
        canvas.setFillColor(gray: 0, alpha: 1)
        canvas.fill(CGRect(x: 0, y: 0, width: width, height: height))
        let scale = min(CGFloat(width) / CGFloat(image.width), CGFloat(height) / CGFloat(image.height))
        let imageWidth = CGFloat(image.width) * scale
        let imageHeight = CGFloat(image.height) * scale
        canvas.interpolationQuality = .high
        canvas.draw(image, in: CGRect(x: (CGFloat(width) - imageWidth) / 2, y: (CGFloat(height) - imageHeight) / 2,
                                      width: imageWidth, height: imageHeight))

        let data = NSMutableData()
        guard let fitted = canvas.makeImage(),
              let jpeg = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else { throw failure }
        CGImageDestinationAddImage(jpeg, fitted, [kCGImageDestinationLossyCompressionQuality: 0.92] as CFDictionary)
        guard CGImageDestinationFinalize(jpeg) else { throw failure }
        return Cover(ratio: VideoCoverRatio.vertical.rawValue, fileName: name + "-youtube.jpg",
                     mimeType: "image/jpeg", bytes: data as Data)
    }

    func open(in profile: SafariTarget, token: String, batch: VideoDraftBatch? = nil, showInSafari: Bool,
              schedule: DistributionSchedule? = nil, progress: @escaping @MainActor @Sendable (String) -> Void) async throws -> SafariDraftResult {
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
        var draft = self
        draft.schedule = schedule
        try JSONEncoder().encode(draft).write(to: payload, options: .atomic)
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
                return try await DistributionJob.fillSafari(profile: profile, driver: driver, editor: editor, material: payload, token: token,
                                                           timeout: 1_200, stopFile: stopFile, foregroundLock: batch?.lock, showInSafari: showInSafari)
            } catch is SafariProfileWindowMissing {
                try Task.checkCancellation()
                if let batch { try await batch.openProfile(profile) }
                else { try await SafariProfileWindow.open(profile) }
                try Task.checkCancellation()
                do {
                    return try await DistributionJob.fillSafari(profile: profile, driver: driver, editor: editor, material: payload, token: token,
                                                               opened: true, timeout: 1_200, stopFile: stopFile, foregroundLock: batch?.lock, showInSafari: showInSafari)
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
