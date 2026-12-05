import Foundation

extension Notification.Name {
    static let distributeReviewContent = Self("studio.distributeReviewContent")
}

extension DistributionJob {
    /// Each article has its own publishable files and draft receipts under its manufacturing project.
    static func makeArticle(project: URL, token: UUID, text: Copy) throws -> URL {
        let fm = FileManager.default
        let articles = ProjectAssets.articles(project)
        let folder = articles.appendingPathComponent(token.uuidString.lowercased(), isDirectory: true)
        if fm.fileExists(atPath: folder.path) {
            let prior = try open(folder)
            guard prior.savedCopy == text else {
                throw DistributionError.message("这条内容编号已对应另一份定稿")
            }
            return folder
        }
        let origin: DistributionJob
        let canonical = ProjectAssets.isProject(project)
        if canonical {
            guard let style = ArtworkStyle.bundledDefault else { throw DistributionError.message("找不到默认创作方案") }
            origin = Self(folder: project, inputs: Inputs(original: "original.jpg", styleFile: style.url, styleLabel: style.label,
                requestedColors: nil, requestedScene: text.scene))
        } else if fm.fileExists(atPath: project.appendingPathComponent("run.json").path) {
            origin = try open(project)
        } else {
            guard project.lastPathComponent == "golden-retriever-relief", let style = ArtworkStyle.bundledDefault else {
                throw DistributionError.message("找不到项目的素材配置")
            }
            origin = Self(folder: project, inputs: Inputs(original: "original.jpg", styleFile: style.url,
                styleLabel: style.label, requestedColors: nil, requestedScene: "hands"))
        }
        try fm.createDirectory(at: articles, withIntermediateDirectories: true)
        let staging = articles.appendingPathComponent(".creating-" + UUID().uuidString)
        try fm.createDirectory(at: staging, withIntermediateDirectories: false)
        defer { if fm.fileExists(atPath: staging.path) { try? fm.removeItem(at: staging) } }
        var inputs = origin.inputs
        if canonical { inputs.previewOnly = true }
        inputs.projectName = text.xiaohongshu.title
        let job = Self(folder: staging, inputs: inputs)
        let legacy = project.lastPathComponent == "golden-retriever-relief"
        let files = [(origin.original, job.original), (legacy ? origin.file("product-illustration.png") : origin.artwork, job.artwork),
                     (legacy ? origin.file("product-artwork.svg") : origin.svg, job.svg),
                     (legacy ? origin.file("product-illustration.png") : origin.vectorPreview, job.vectorPreview),
                     (legacy ? origin.file("hands.png") : origin.display, job.display),
                     (legacy ? origin.file("custom-order.png") : origin.cover, job.cover)]
        if canonical {
            let assets = try fm.contentsOfDirectory(at: project, includingPropertiesForKeys: nil)
            for (role, target) in [("original",job.original),("artwork", job.artwork),("preview", job.vectorPreview),("display", job.display),("order", job.cover)] {
                let sceneMatches = role == "display" ? assets.filter { $0.deletingPathExtension().lastPathComponent.hasSuffix("-" + text.scene) } : []
                let matches = sceneMatches.isEmpty ? assets.filter { $0.deletingPathExtension().lastPathComponent.hasSuffix("-" + role) } : sceneMatches
                guard matches.count == 1, let source = matches.first else {
                    throw DistributionError.message("项目有多个版本或缺少素材，请用 Markdown 和明确的配图准备分发")
                }
                try fm.copyItem(at: source, to: target)
            }
        } else {
            for (source, target) in files { try fm.copyItem(at: source, to: target) }
        }
        try JSONEncoder().encode(inputs).write(to: job.file("run.json"), options: .atomic)
        try JSONEncoder().encode(text).write(to: job.copy, options: .atomic)
        try job.markdown(text).write(to: job.plan, atomically: true, encoding: .utf8)
        try fm.moveItem(at: staging, to: folder)
        return folder
    }
}

struct ReviewBusinessEntry: Codable {
    let id: UUID
    let kind: String
    let source: String
    let contentID: String?
    let note: String
    let reference: String
    let date: Date

    var display: [String:String] {
        ["id":id.uuidString, "kind":kind, "source":source, "content":contentID ?? "", "note":note, "reference":reference,
         "date":date.formatted(date:.numeric,time:.shortened)]
    }

    static var directory: URL {
        FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0]
            .appendingPathComponent(Bundle.main.bundleIdentifier ?? "Studio")
            .appendingPathComponent("ReviewBusiness")
    }

    static func all(in directory: URL) throws -> [Self] {
        guard FileManager.default.fileExists(atPath:directory.path) else { return [] }
        return try FileManager.default.contentsOfDirectory(at:directory,includingPropertiesForKeys:nil)
            .filter { $0.pathExtension == "json" }
            .map { try JSONDecoder().decode(Self.self, from:Data(contentsOf:$0)) }
            .sorted { $0.date > $1.date }
    }

    static func delete(id: UUID, in directory: URL) throws {
        let file = directory.appendingPathComponent(id.uuidString + ".json")
        do { try FileManager.default.removeItem(at: file) }
        catch let error as NSError where error.domain == NSCocoaErrorDomain && error.code == NSFileNoSuchFileError {}
    }

    func save(in directory: URL) throws {
        let fm = FileManager.default
        try fm.createDirectory(at:directory,withIntermediateDirectories:true)
        let file = directory.appendingPathComponent(id.uuidString + ".json")
        if fm.fileExists(atPath:file.path) { return }
        let temporary = directory.appendingPathComponent("." + UUID().uuidString)
        defer { try? fm.removeItem(at:temporary) }
        try JSONEncoder().encode(self).write(to:temporary,options:.atomic)
        try fm.moveItem(at:temporary,to:file)
    }
}
