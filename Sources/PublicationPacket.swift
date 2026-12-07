import Foundation
import CryptoKit
import ImageIO

struct PublicationTopics: Sendable {
    let names: [String]

    init(_ input: String) throws {
        var seen = Set<String>()
        var names: [String] = []
        for word in input.split(whereSeparator: \.isWhitespace) {
            guard word.first == "#" || word.first == "＃", word.count > 1,
                  word.dropFirst().allSatisfy({ $0.isLetter || $0.isNumber || $0 == "_" }) else {
                throw DistributionError.message("每个话题请以 # 开头，并用空格隔开。话题可用文字、数字和下划线。")
            }
            let name = String(word.dropFirst())
            if seen.insert(name).inserted { names.append(name) }
        }
        self.names = names
    }

    static func routed(_ inputs: [VideoDraftPlatform: String], to platform: VideoDraftPlatform) throws -> [String]? {
        switch platform {
        case .bilibili: return []
        case .x: return nil
        case .douyin, .xiaohongshu:
            let names = try PublicationTopics(inputs[platform, default: ""]).names
            guard !names.isEmpty else { return nil }
            return platform == .douyin ? Array(names.prefix(5)) : names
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
        var bodyOnly: Bool { key == "x" }

        func matches(_ heading: String) -> Bool {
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

    static func videoPost(_ text: String, key: String, name: String, allowSharedCopy: Bool = true) throws -> Post {
        let requested = Section(key: key, name: name)
        let shared = Section(key: "shared", name: "发布文案")
        let lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        let sections = lines.indices.compactMap { index -> (heading: String, index: Int)? in
            sectionHeading(lines[index]).map { ($0, index) }
        }
        if allowSharedCopy, !sections.contains(where: { requested.matches($0.heading) }) {
            let sharedSections = sections.enumerated().filter { shared.matches($0.element.heading) }
            let withCopy = sharedSections.contains { offset, section in
                let end = offset + 1 < sections.count ? sections[offset + 1].index : lines.count
                return lines[(section.index + 1)..<end].contains {
                    ["### 标题", "### 正文"].contains($0.trimmingCharacters(in: .whitespaces))
                }
            }
            if withCopy, let post = try parseSections(text, sections: [shared], requested: shared)[shared.key] {
                return post
            }
        }
        let posts = try parseSections(text, sections: [requested], requested: requested)
        guard let post = posts[key] else { throw DistributionError.message("缺少" + name + "文案") }
        return post
    }

    private static func sectionHeading(_ raw: String) -> String? {
        let line = raw.trimmingCharacters(in: .whitespaces)
        guard line.hasPrefix("## ") else { return nil }
        return String(line.dropFirst(3)).trimmingCharacters(in: .whitespaces)
    }

    private static func parseSections(_ text: String, sections: [Section], requested: Section?) throws -> [String:Post] {
        var posts = [String:Post](), platform: Section?, title = "", lines = [String]()
        var field = ""
        func finish() throws {
            guard let platform else { return }
            let body = lines.joined(separator:"\n").trimmingCharacters(in:.whitespacesAndNewlines)
            let post = Post(title: title, body: body)
            let draft = platform.key == "xianyu" ? post.forXianyu : post
            guard !draft.body.isEmpty, platform.bodyOnly || !title.isEmpty else {
                throw DistributionError.message("请检查" + platform.name + "的标题和正文")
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
                title = ""; lines = []; field = platform?.bodyOnly == true ? "正文" : ""
            } else if line == "### 标题" { field = "标题" }
            else if line == "### 正文" || line == "### 标题/正文" { field = "正文" }
            else if platform != nil {
                if field == "正文" { lines.append(raw) }
                else if !line.isEmpty {
                    guard field == "标题", title.isEmpty else { throw DistributionError.message("请按示例使用 ### 标题 和 ### 正文") }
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

    static func prepare(images: [URL], markdown: URL, platform: DraftPlatform, topics: [String]? = nil) throws -> DistributionJob {
        if platform == .x && images.count > 4 { throw DistributionError.message("X 单篇最多 4 张配图") }
        let text = try String(contentsOf: markdown, encoding: .utf8)
        var posts = try parse(text, for: platform)
        if let topics, let post = posts[platform.rawValue] {
            let body = PublicationTopics.body(post.body, replacingTailWith: topics)
            posts[platform.rawValue] = Post(title: post.title, body: body)
            let adjusted = "## " + platform.name + "\n\n### 标题\n" + post.title + "\n\n### 正文\n" + body
            return try prepare(images: images, text: adjusted, posts: posts, markdown: markdown, scope: platform)
        }
        // Reuse an older packet only when it can produce the same valid draft for this channel.
        if let shared = try? parse(text), shared.count == 1 || !images.isEmpty {
            return try prepare(images: images, text: text, posts: shared, markdown: markdown)
        }
        return try prepare(images: images, text: text, posts: posts, markdown: markdown, scope: platform)
    }

    private static func prepare(images: [URL], text: String, posts: [String: Post], markdown: URL,
                                project: URL? = nil, scope: DraftPlatform? = nil) throws -> DistributionJob {
        let fm = FileManager.default
        let soleX = posts.count == 1 && posts[DraftPlatform.x.rawValue] != nil
        guard !images.isEmpty || soleX else { throw DistributionError.message("请添加配图") }
        if soleX && images.count > 4 { throw DistributionError.message("X 单篇最多 4 张配图") }
        let root = DistributionJob.root
        let parent = project ?? markdown.deletingLastPathComponent()
        if project != nil {
            guard ProjectAssets.isProject(parent) || (try? DistributionJob.open(parent)) != nil || (parent.lastPathComponent == "golden-retriever-relief" && fm.fileExists(atPath:parent.appendingPathComponent("original.jpg").path)) else {throw DistributionError.message("请选择已有制造项目")}
        }
        let withinProject = parent.deletingLastPathComponent().standardizedFileURL.path.caseInsensitiveCompare(root.standardizedFileURL.path) == .orderedSame &&
            (ProjectAssets.isProject(parent) || fm.fileExists(atPath:parent.appendingPathComponent("run.json").path) || parent.lastPathComponent == "golden-retriever-relief")
        let linked = withinProject || project != nil
        let directory = linked ? ProjectAssets.articles(parent) : ProjectAssets.records.appendingPathComponent("standalone")
        try fm.createDirectory(at:directory,withIntermediateDirectories:true)
        var fingerprint = SHA256()
        if let scope { fingerprint.update(data: Data(("channel:" + scope.rawValue).utf8)) }
        fingerprint.update(data:SHA256.hash(data:Data(text.utf8)).withUnsafeBytes {Data($0)})
        let stage = directory.appendingPathComponent(".preparing-"+UUID().uuidString)
        try fm.createDirectory(at:stage,withIntermediateDirectories:false)
        defer { if fm.fileExists(atPath:stage.path){try? fm.removeItem(at:stage)} }
        var names = [String]()
        for (i,url) in images.enumerated() {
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
        if ProjectAssets.legacyIndex.owners[oldID] == parent.lastPathComponent,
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
