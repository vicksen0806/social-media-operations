import Foundation
import CryptoKit
import ImageIO

struct PublicationTopics: Sendable {
    private static let hashtag = try! NSRegularExpression(pattern: #"(?<![\p{L}\p{M}\p{N}_/#＃])[#＃]([\p{L}\p{M}\p{N}_]+)"#)
    let names: [String]

    init(_ input: String) throws {
        let words = input.split { character in
            character.isWhitespace || "、，,".contains(character)
        }
        if words.isEmpty, input.contains(where: { !$0.isWhitespace }) {
            throw DistributionError.message("没有识别到话题。请输入话题名称，或清空话题框。")
        }
        var seen = Set<String>()
        var names: [String] = []
        for word in words {
            let hasHash = word.first == "#" || word.first == "＃"
            let name = hasHash ? word.dropFirst() : word
            guard !name.isEmpty,
                  name.allSatisfy({ $0.isLetter || $0.isNumber || $0 == "_" }) else {
                throw DistributionError.message("无法识别话题「\(word.prefix(24))」。话题可用文字、数字和下划线，话题之间可用顿号、逗号、空格或换行。")
            }
            let label = String(name)
            if seen.insert(label).inserted { names.append(label) }
        }
        self.names = names
    }

    static func routed(_ inputs: [VideoDraftPlatform: String], to platform: VideoDraftPlatform) throws -> [String]? {
        let names = try names(from: inputs[platform, default: ""], for: platform)
        if platform == .bilibili, names.count > 10 {
            throw DistributionError.message("B 站投稿最多允许 10 个标签，当前有 \(names.count) 个。")
        }
        if platform == .youtube { try validateYouTubeHashtagCount(names.count) }
        guard !names.isEmpty else { return platform == .bilibili ? [] : nil }
        return names
    }

    // Video CLI topics are explicitly scoped to a platform. Never scan prose or author comments.
    static func markdownInput(_ text: String, for platform: VideoDraftPlatform) throws -> String? {
        guard [.douyin, .xiaohongshu, .bilibili].contains(platform) else { return nil }
        let lines = text.components(separatedBy: .newlines).map { $0.trimmingCharacters(in: .whitespaces) }
        let headers = lines.indices.filter { lines[$0] == "## 话题" }
        guard let start = headers.first else { return nil }
        guard headers.count == 1 else { throw DistributionError.message("请只保留一个「## 话题」分区。") }
        let block = lines.dropFirst(start + 1).prefix { !$0.hasPrefix("## ") && !$0.hasPrefix("# ") }
        let heading = "### \(platform.name)版"
        let indexes = block.indices.filter { block[$0] == heading }
        guard indexes.count == 1, let index = indexes.first else {
            throw DistributionError.message("「## 话题」下需要一个「\(heading)」分区。")
        }
        let rows = block[(index + 1)...].prefix { !$0.hasPrefix("### ") }.filter { !$0.isEmpty }
        guard !rows.isEmpty, rows.allSatisfy({ platform == .bilibili || $0.hasPrefix("#") || $0.hasPrefix("＃") }) else {
            throw DistributionError.message("\(platform.name)话题为空或格式错误，请用 #话题 分隔。")
        }
        let input = rows.joined(separator: " ")
        let names = try self.names(from: input, for: platform)
        if platform == .douyin && names.count > 5 {
            throw DistributionError.message("抖音最多填写 5 个话题。")
        }
        return input
    }

    static func validateYouTubeHashtagCount(_ count: Int) throws {
        if count > 60 {
            throw DistributionError.message("YouTube 当前有 \(count) 个话题。标题和说明合计超过 60 个，平台会忽略全部话题。")
        }
    }

    static func names(from input: String, for platform: VideoDraftPlatform) throws -> [String] {
        let separated = input
            .replacingOccurrences(of: #"[#＃]\h+(?=[\p{L}\p{M}\p{N}_])"#, with: "#", options: .regularExpression)
            .replacingOccurrences(of: #"(?<=[\p{L}\p{M}\p{N}_])[#＃](?=[\p{L}\p{M}\p{N}_])"#,
                                  with: " #", options: .regularExpression)
        let names = try PublicationTopics(separated).names
        guard platform.isOverseas else { return names }
        var seen = Set<String>()
        return names.filter { seen.insert($0.lowercased()).inserted }
    }

    static func normalizedInput(_ input: String, for platform: VideoDraftPlatform) throws -> String {
        let prefix = platform == .bilibili ? "" : "#"
        return try names(from: input, for: platform).map { prefix + $0 }.joined(separator: " ")
    }

    static func formattedCaption(_ source: String, for platform: VideoDraftPlatform) -> String {
        guard platform.isOverseas else { return source }
        var seen = Set<String>()
        var result = ""
        var end = source.startIndex
        var afterTopic = false
        for (range, name) in hashtags(in: source) {
            let key = name.lowercased()
            let separator = source[end..<range.lowerBound]
            let adjacent = afterTopic && separator.allSatisfy { $0.isWhitespace || ",，、".contains($0) }
            if !adjacent {
                result += separator
                afterTopic = false
            }
            if seen.insert(key).inserted {
                if adjacent { result += " " }
                result += "#" + name
                afterTopic = true
            }
            end = range.upperBound
        }
        result += source[end...]
        return result.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    // Allow for every prefix plus the full spelling and its original-case retry.
    // This is an outer watchdog, not a delay between individual lookups.
    static func searchTimeout(base: TimeInterval, names: [String]) -> TimeInterval {
        names.reduce(base) { $0 + 20 + 6 * TimeInterval($1.unicodeScalars.count) }
    }

    static func hashtagNames(in source: String) -> [String] {
        hashtags(in: source).map { $0.name }
    }

    private static func hashtags(in source: String) -> [(range: Range<String.Index>, name: String)] {
        hashtag.matches(in: source, range: NSRange(source.startIndex..., in: source)).compactMap { match in
            guard let range = Range(match.range, in: source), let nameRange = Range(match.range(at: 1), in: source) else { return nil }
            return (range, String(source[nameRange]))
        }
    }

    static func body(_ source: String, replacingTailWith topics: [String]) -> String {
        let pattern = #"(?:^|\s)(?:[#＃][\p{L}\p{M}\p{N}_]+\s*)+$"#
        let text = source.replacingOccurrences(of: pattern, with: "", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let tags = topics.map { "#" + $0 }.joined(separator: " ")
        return [text, tags].filter { !$0.isEmpty }.joined(separator: "\n\n")
    }
}

struct PublicationPacket {
    typealias Post = DistributionJob.Copy.Post

    private static let domesticCopy = Section(key: "shared", name: "发布文案")
    private static let overseasCopy = Section(key: "overseas", name: "Publication Copy", usesEnglishFields: true,
                                              alternateNames: ["Publishing Copy"])
    private static let legacyOverseasHeading = "Caption"

    struct MarkdownSelection: Equatable {
        private let id = UUID()
        let url: URL
        private let issues: [DraftPlatform: String]

        init(url: URL) throws {
            self.url = url
            let text = try String(contentsOf: url, encoding: .utf8)
            var issues: [DraftPlatform: String] = [:]
            for platform in DraftPlatform.allCases {
                do { _ = try PublicationPacket.parse(text, for: platform) }
                catch { issues[platform] = error.localizedDescription }
            }
            self.issues = issues
        }

        func issue(for platform: DraftPlatform) -> String? { issues[platform] }
    }

    private struct Section: Equatable {
        let key: String
        let name: String
        var usesEnglishFields = false
        var alternateNames: [String] = []
        var bodyOnly: Bool { key == "x" }

        func matches(_ heading: String) -> Bool {
            if usesEnglishFields {
                return ([name] + alternateNames).contains { $0.caseInsensitiveCompare(heading) == .orderedSame }
            }
            if key == "bilibili" {
                return ["b站", "哔哩哔哩", "bilibili"].contains(heading.filter { !$0.isWhitespace }.lowercased())
            }
            return name == heading
        }
    }

    private static func section(_ platform: DraftPlatform) -> Section {
        Section(key: platform.rawValue, name: platform.name)
    }

    static func parse(_ text: String, for requested: DraftPlatform? = nil) throws -> [String:Post] {
        try parseSections(text, sections: DraftPlatform.allCases.map(section), requested: requested.map(section))
    }

    static func schedulePreset(for text: String) -> DistributionSchedulePreset? {
        let headings = text.components(separatedBy: .newlines).compactMap(sectionHeading)
        let domestic = headings.contains(where: domesticCopy.matches)
        let overseas = headings.contains { overseasCopy.matches($0) || isLegacyOverseasHeading($0) }
        guard domestic != overseas else { return nil }
        return overseas ? .overseas : .domestic
    }

    private static func isLegacyOverseasHeading(_ heading: String) -> Bool {
        heading.caseInsensitiveCompare(legacyOverseasHeading) == .orderedSame
    }

    static func videoPost(_ text: String, key: String, name: String, allowSharedCopy: Bool = true) throws -> Post {
        try distributionPost(text, key: key, name: name, allowSharedCopy: allowSharedCopy, requireDedicatedCopy: true)
    }

    private static func distributionPost(_ text: String, key: String, name: String, allowSharedCopy: Bool = true,
                                         requireDedicatedCopy: Bool = false) throws -> Post {
        let requested = Section(key: key, name: name)
        let shared = domesticCopy
        let lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        let titleOverride = key == "bilibili" ? try bilibiliTitle(lines) : nil
        let sections = lines.indices.compactMap { index -> (heading: String, index: Int)? in
            sectionHeading(lines[index]).map { ($0, index) }
        }
        let useShared = allowSharedCopy && !sections.contains { requested.matches($0.heading) }
        if useShared, VideoDraftPlatform(rawValue: key)?.isOverseas == true {
            if sections.contains(where: { overseasCopy.matches($0.heading) }),
               let post = try parseSections(text, sections: [overseasCopy], requested: overseasCopy)[overseasCopy.key] {
                return try overseasPost(title: post.title, body: post.body, key: key)
            }
            if let index = sections.firstIndex(where: { isLegacyOverseasHeading($0.heading) }) {
                let end = index + 1 < sections.count ? sections[index + 1].index : lines.count
                let body = lines[(sections[index].index + 1)..<end].joined(separator: "\n")
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                guard !body.isEmpty else { throw DistributionError.message("Caption 小节为空。") }
                let heading = lines.first(where: { $0.hasPrefix("# ") }).map { String($0.dropFirst(2)) }
                let title = (heading ?? body.components(separatedBy: "\n")[0]).trimmingCharacters(in: .whitespaces)
                return try overseasPost(title: title, body: body, key: key)
            }
        }
        if useShared {
            let sharedSections = sections.enumerated().compactMap { offset, section -> ArraySlice<String>? in
                guard shared.matches(section.heading) else { return nil }
                let end = offset + 1 < sections.count ? sections[offset + 1].index : lines.count
                return lines[(section.index + 1)..<end]
            }
            if requireDedicatedCopy, ["douyin", "xiaohongshu", "bilibili"].contains(key),
               sharedSections.count == 1, let section = sharedSections.first {
                let content = section.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
                if content.isEmpty || content == "待定" || content == "待定。" {
                    let problem = content.isEmpty ? "为空" : "只有占位文字「待定」"
                    let instruction = key == "bilibili"
                        ? "请补写 B 站版、小红书版或共用正文作为 B 站简介。"
                        : "请补写「### \(name)版」，填写「#### 标题」和「#### 正文」。"
                    throw DistributionError.message("「## 发布文案」\(problem)。" + instruction)
                }
            }
            if let post = try platformPost(in: sharedSections, requested: requested, titleOverride: titleOverride) { return post }
            if requireDedicatedCopy && (key == "douyin" || key == "xiaohongshu") {
                throw DistributionError.message("缺少" + name + "专属文案，请在「发布文案」下补充「" + name + "版」的标题和正文。")
            }
            if let titleOverride {
                let xiaohongshu = section(.xiaohongshu)
                if sections.contains(where: { xiaohongshu.matches($0.heading) }),
                   let post = try parseSections(text, sections: [xiaohongshu], requested: xiaohongshu, titleOverride: titleOverride)[xiaohongshu.key] {
                    return post
                }
                if let post = try platformPost(in: sharedSections, requested: xiaohongshu, titleOverride: titleOverride) { return post }
            }
            let commonSections = sharedSections.flatMap { section -> [String] in
                let common = section.prefix { raw in
                    let heading = raw.trimmingCharacters(in: .whitespaces)
                    return !heading.hasPrefix("### ") || !heading.hasSuffix("版")
                }
                let hasFields = common.contains { ["### 标题", "### 正文", "### 标题/正文"].contains($0.trimmingCharacters(in: .whitespaces)) }
                return hasFields ? ["## " + shared.name] + common : []
            }
            if !commonSections.isEmpty,
               let post = try parseSections(commonSections.joined(separator: "\n"), sections: [shared], requested: shared, titleOverride: titleOverride)[shared.key] {
                return post
            }
            if titleOverride != nil {
                throw DistributionError.message("缺少 B 站简介，请补充 B 站版、小红书版或共用正文。")
            }
        }
        let posts = try parseSections(text, sections: [requested], requested: requested, titleOverride: titleOverride)
        guard let post = posts[key] else { throw DistributionError.message("缺少" + name + "文案") }
        return post
    }

    private static func bilibiliTitle(_ lines: [String]) throws -> String {
        var trim = CharacterSet.whitespaces
        trim.insert(charactersIn: "\u{FEFF}")
        let heading = lines.lazy.map { $0.trimmingCharacters(in: trim) }.first { !$0.isEmpty } ?? ""
        guard let marker = heading.range(of: #"^#[ \t]+"#, options: .regularExpression) else {
            throw DistributionError.message("缺少 B 站投稿标题，请在 Markdown 第一行用 # 写标题。")
        }
        let title = heading[marker.upperBound...].replacingOccurrences(of: #"[ \t]+#+$"#, with: "", options: .regularExpression)
        guard !title.isEmpty else {
            throw DistributionError.message("缺少 B 站投稿标题，请补齐 Markdown 第一行的标题。")
        }
        return title
    }

    private static func platformPost(in sharedSections: [ArraySlice<String>], requested: Section, titleOverride: String?) throws -> Post? {
        var matchingBlocks: [ArraySlice<String>] = []
        for section in sharedSections {
            let starts = section.indices.filter {
                section[$0].trimmingCharacters(in: .whitespaces).hasPrefix("### ")
            }
            for (offset, start) in starts.enumerated() {
                let heading = section[start].trimmingCharacters(in: .whitespaces).dropFirst(4)
                guard heading.hasSuffix("版"), requested.matches(String(heading.dropLast())) else { continue }
                let end = offset + 1 < starts.count ? starts[offset + 1] : section.endIndex
                matchingBlocks.append(section[(start + 1)..<end])
            }
        }
        guard !matchingBlocks.isEmpty else { return nil }
        guard matchingBlocks.count == 1 else {
            throw DistributionError.message("「## 发布文案」下的「### \(requested.name)版」重复，请保留一个分区。")
        }
        let body = matchingBlocks[0].map { line in
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            return ["#### 标题", "#### 正文", "#### 标题/正文"].contains(trimmed) ? String(trimmed.dropFirst()) : line
        }
        let text = (["## " + requested.name] + body).joined(separator: "\n")
        return try parseSections(text, sections: [requested], requested: requested, titleOverride: titleOverride,
                                 nested: true)[requested.key]
    }

    private static func overseasPost(title: String, body: String, key: String) throws -> Post {
        guard key == "youtube" else { return Post(title: "", body: body) }
        guard !title.isEmpty else {
            throw DistributionError.message("缺少 YouTube 标题。")
        }
        return Post(title: title, body: body)
    }

    private static func sectionHeading(_ raw: String) -> String? {
        let line = raw.trimmingCharacters(in: .whitespaces)
        guard line.hasPrefix("## ") else { return nil }
        return String(line.dropFirst(3)).trimmingCharacters(in: .whitespaces)
    }

    private static func parseSections(_ text: String, sections: [Section], requested: Section?,
                                      titleOverride: String? = nil, nested: Bool = false) throws -> [String:Post] {
        var posts = [String:Post](), platform: Section?, title = "", lines = [String]()
        var field = ""
        var fields = Set<String>()
        let headingMarker = nested ? "#### " : "### "
        func finish() throws {
            guard let platform else { return }
            let body = lines.joined(separator:"\n").trimmingCharacters(in:.whitespacesAndNewlines)
            let post = Post(title: titleOverride ?? title, body: body)
            let draft = platform.key == "xianyu" ? post.forXianyu : post
            let section = nested ? "「## 发布文案」下的「### \(platform.name)版」" : "「## \(platform.name)」"
            var problems: [String] = []
            if !platform.bodyOnly && post.title.isEmpty {
                let heading = headingMarker + (platform.usesEnglishFields ? "Title" : "标题")
                problems.append(fields.contains("标题") ? "「\(heading)」没有内容" : "缺少「\(heading)」")
            }
            if draft.body.isEmpty {
                let heading = headingMarker + (platform.usesEnglishFields ? "Description" : "正文")
                if platform.bodyOnly {
                    problems.append("正文为空")
                } else {
                    problems.append(fields.contains("正文") ? "「\(heading)」没有内容" : "缺少「\(heading)」")
                }
            }
            if !problems.isEmpty {
                throw DistributionError.message(section + problems.joined(separator: "，") + "。")
            }
            guard posts[platform.key] == nil else { throw DistributionError.message(platform.name + "分区重复") }
            posts[platform.key] = draft
        }
        for raw in text.replacingOccurrences(of:"\r\n",with:"\n").components(separatedBy:"\n") {
            let line = raw.trimmingCharacters(in:.whitespaces)
            if let name = sectionHeading(raw) {
                try finish()
                let next = sections.first { $0.matches(name) }
                if let requested {
                    platform = next == requested ? requested : nil
                } else {
                    guard let next else { throw DistributionError.message("无法识别平台：" + name) }
                    platform = next
                }
                title = ""; lines = []; fields = []; field = platform?.bodyOnly == true ? "正文" : ""
            } else if let platform {
                if platform.usesEnglishFields {
                    if line.lowercased() == "### title" { field = "标题"; fields.insert(field); continue }
                    if line.lowercased() == "### description" { field = "正文"; fields.insert(field); continue }
                } else {
                    if line == "### 标题" { field = "标题"; fields.insert(field); continue }
                    if line == "### 正文" || line == "### 标题/正文" { field = "正文"; fields.insert(field); continue }
                }
                if field == "正文" { lines.append(raw) }
                else if !line.isEmpty {
                    let section = nested ? "「## 发布文案」下的「### \(platform.name)版」" : "「## \(platform.name)」"
                    let titleHeading = headingMarker + (platform.usesEnglishFields ? "Title" : "标题")
                    let bodyHeading = headingMarker + (platform.usesEnglishFields ? "Description" : "正文")
                    guard field == "标题" else {
                        throw DistributionError.message(section + "有文字位于标题或正文之外。请将内容放在「\(titleHeading)」或「\(bodyHeading)」下。")
                    }
                    guard title.isEmpty else {
                        throw DistributionError.message(section + "的「\(titleHeading)」只能写一行，正文请放在「\(bodyHeading)」下。")
                    }
                    title = line
                }
            }
        }
        try finish()
        guard !posts.isEmpty else {
            let hint = requested.map { "Markdown 中需要 ## " + $0.name + " 分区" }
                ?? "Markdown 中需要至少一个平台分区，例如 ## 小红书"
            throw DistributionError.message(hint)
        }
        return posts
    }

    static func prepare(images:[URL], markdown:URL, project:URL? = nil) throws -> DistributionJob {
        let text = try String(contentsOf: markdown, encoding: .utf8)
        return try prepare(images: images, text: text, posts: parse(text), markdown: markdown, project: project)
    }

    static func imagePost(_ text: String, platform: DraftPlatform) throws -> Post {
        if let post = try? parse(text, for: platform)[platform.rawValue] { return post }
        let post = try distributionPost(text, key: platform.rawValue, name: platform.name)
        if platform == .x && !post.title.isEmpty {
            return Post(title: "", body: post.title + "\n\n" + post.body)
        }
        return post
    }

    static func prepare(images: [URL], markdown: URL, platform: DraftPlatform, topics: [String]? = nil, previewText: String? = nil, scratch: URL? = nil) throws -> DistributionJob {
        if platform == .x && images.count > 4 { throw DistributionError.message("X 单篇最多 4 张配图") }
        let text = try String(contentsOf: markdown, encoding: .utf8)
        if markdown.pathExtension.lowercased() == "txt" {
            guard [.xiaohongshu, .douyin].contains(platform), previewText == text else {
                throw DistributionError.message("请重新读取图文 TXT，核对预览后再填稿。")
            }
            let note = try ShopNote(text)
            return try prepare(images: images, text: note.post.title + "\n\n" + note.post.body,
                               posts: [platform.rawValue: note.post], markdown: markdown, scope: platform, scratch: scratch)
        }
        let post = try imagePost(text, platform: platform)
        // Reuse an older packet only when it can produce the same valid draft for this channel.
        if topics == nil, let shared = try? parse(text), shared[platform.rawValue] != nil,
           shared.count == 1 || !images.isEmpty {
            return try prepare(images: images, text: text, posts: shared, markdown: markdown, scratch: scratch)
        }
        let body = topics.map { PublicationTopics.body(post.body, replacingTailWith: $0) } ?? post.body
        let posts = [platform.rawValue: Post(title: post.title, body: body)]
        let adjusted = "## " + platform.name + "\n\n### 标题\n" + post.title + "\n\n### 正文\n" + body
        return try prepare(images: images, text: adjusted, posts: posts, markdown: markdown, scope: platform, scratch: scratch)
    }

    private static func prepare(images: [URL], text: String, posts: [String: Post], markdown: URL,
                                project: URL? = nil, scope: DraftPlatform? = nil, scratch: URL? = nil) throws -> DistributionJob {
        let fm = FileManager.default
        let soleX = posts.count == 1 && posts[DraftPlatform.x.rawValue] != nil
        guard !images.isEmpty || soleX else { throw DistributionError.message("缺少配图。") }
        if soleX && images.count > 4 { throw DistributionError.message("X 单篇最多 4 张配图") }
        let root = DistributionJob.root
        let parent = project ?? markdown.deletingLastPathComponent()
        if project != nil {
            guard ProjectAssets.isProject(parent) || (try? DistributionJob.open(parent)) != nil || (parent.lastPathComponent == "golden-retriever-relief" && fm.fileExists(atPath:parent.appendingPathComponent("original.jpg").path)) else {throw DistributionError.message("请选择已有制造项目")}
        }
        let withinProject = parent.deletingLastPathComponent().standardizedFileURL.path.caseInsensitiveCompare(root.standardizedFileURL.path) == .orderedSame &&
            (ProjectAssets.isProject(parent) || fm.fileExists(atPath:parent.appendingPathComponent("run.json").path) || parent.lastPathComponent == "golden-retriever-relief")
        let linked = withinProject || project != nil
        let directory = scratch ?? (markdown.pathExtension.lowercased() == "txt"
            ? fm.temporaryDirectory
                .appendingPathComponent(Bundle.main.bundleIdentifier ?? "Studio").appendingPathComponent("ShopDrafts")
            : linked ? ProjectAssets.articles(parent) : ProjectAssets.records.appendingPathComponent("standalone"))
        try fm.createDirectory(at:directory,withIntermediateDirectories:true)
        var fingerprint = SHA256()
        if let scope { fingerprint.update(data: Data(("channel:" + scope.rawValue).utf8)) }
        fingerprint.update(data:SHA256.hash(data:Data(text.utf8)).withUnsafeBytes {Data($0)})
        let stage = directory.appendingPathComponent(".preparing-"+UUID().uuidString)
        try fm.createDirectory(at:stage,withIntermediateDirectories:false)
        defer { if fm.fileExists(atPath:stage.path){try? fm.removeItem(at:stage)} }
        var names = [String]()
        for (i,url) in images.enumerated() {
            guard fm.fileExists(atPath: url.path) else { throw DistributionError.message("缺少配图「" + url.lastPathComponent + "」。") }
            guard let source = CGImageSourceCreateWithURL(url as CFURL,nil),
                  let image = CGImageSourceCreateThumbnailAtIndex(source,0,[
                    kCGImageSourceCreateThumbnailFromImageAlways:true,kCGImageSourceCreateThumbnailWithTransform:true,
                    kCGImageSourceThumbnailMaxPixelSize:4096] as CFDictionary) else { throw DistributionError.message("无法读取配图：" + url.lastPathComponent) }
            let name=String(format:"image-%03d.png",i+1)
            let data=try DistributionJob.png(image)
            guard data.count <= 32*1024*1024 else {throw DistributionError.message(url.lastPathComponent+" 转换后超过 32 MB")}
            fingerprint.update(data:SHA256.hash(data:data).withUnsafeBytes {Data($0)})
            try data.write(to:stage.appendingPathComponent(name))
            names.append(name)
        }
        let channels=DraftPlatform.allCases.filter {posts[$0.rawValue] != nil}
        let first=posts[channels[0].rawValue]!
        let title=first.title.isEmpty ? String(first.body.prefix(50)) : first.title
        var inputs=DistributionJob.Inputs(projectName:title,original:names.first ?? "publication.md",styleFile:markdown,styleLabel:"",requestedColors:nil,requestedScene:nil)
        inputs.publicationImages=names
        inputs.publicationChannels=channels.map(\.rawValue)
        try JSONEncoder().encode(inputs).write(to:stage.appendingPathComponent("run.json"))
        var copy=[String:Any]()
        for (key,post) in posts {
            if key=="x" {copy[key]=post.body} else {copy[key]=["title":post.title,"body":post.body]}
        }
        try JSONSerialization.data(withJSONObject:copy).write(to:stage.appendingPathComponent("copy.json"))
        try text.write(to:stage.appendingPathComponent("publication.md"),atomically:true,encoding:.utf8)
        let id=Array(fingerprint.finalize().prefix(16)).withUnsafeBufferPointer { NSUUID(uuidBytes:$0.baseAddress!).uuidString.lowercased() }
        let dest=directory.appendingPathComponent(linked ? id : "post-"+id)
        let oldID = "post-" + id
        if scratch == nil, ProjectAssets.legacyIndex.owners[oldID] == parent.lastPathComponent,
           let existing = try? DistributionJob.open(ProjectAssets.legacy.appendingPathComponent(oldID)),
           existing.inputs.publicationImages == names,
           (try? String(contentsOf: existing.file("publication.md"), encoding: .utf8)) == text,
           names.allSatisfy({ fm.contentsEqual(atPath: existing.file($0).path, andPath: stage.appendingPathComponent($0).path) }) {
            return existing
        }
        do { try fm.moveItem(at:stage,to:dest) }
        catch {
            guard let existing=try? DistributionJob.open(dest), existing.inputs.publicationImages == names,
                  (try? String(contentsOf:dest.appendingPathComponent("publication.md"),encoding:.utf8)) == text,
                  names.allSatisfy({fm.contentsEqual(atPath:dest.appendingPathComponent($0).path,andPath:stage.appendingPathComponent($0).path)}) else {throw error}
            return existing
        }
        return DistributionJob(folder:dest,inputs:inputs)
    }
}
