import AppKit
import Foundation
import ImageIO
import UniformTypeIdentifiers

enum DistributionError: LocalizedError {
    case message(String)

    var errorDescription: String? {
        switch self { case .message(let text): text }
    }
}

enum ArtworkRatio: String, CaseIterable, Codable, Sendable {
    case square = "1:1"
    case portrait = "3:4"
    case landscape = "4:3"

    var label: String {
        switch self {
        case .square: "1:1 正方形"
        case .portrait: "3:4 竖版"
        case .landscape: "4:3 横版"
        }
    }

    private var units: (width: Int, height: Int) {
        switch self {
        case .square: (1, 1)
        case .portrait: (3, 4)
        case .landscape: (4, 3)
        }
    }

    func matches(_ image: CGImage) -> Bool {
        image.width * units.height == image.height * units.width
    }

    func verifiedArtwork(_ image: CGImage) throws -> CGImage {
        if matches(image) { return image }
        // A fractional ideal dimension can be rounded by the generator, e.g. 1024 × 1365
        let roundingError = abs(image.width * units.height - image.height * units.width)
        let factor = min(image.width / units.width, image.height / units.height)
        if factor > 0, roundingError <= max(units.width, units.height) {
            let width = factor * units.width, height = factor * units.height
            let rect = CGRect(x: (image.width - width) / 2, y: (image.height - height) / 2,
                              width: width, height: height)
            if let corrected = image.cropping(to: rect) { return corrected }
        }
        throw DistributionError.message("生成的画稿为 \(image.width) × \(image.height)，与所选 \(rawValue) 不符，请点「重试」重新生成")
    }

}

struct ArtworkStyle: Identifiable {
    let url: URL
    let label: String
    var content: String? = nil
    var id: URL { url }

    static var bundledDefault: Self? {
        let file = ProductPromptStore.productDirectory.appendingPathComponent("dreamlike-expressive-impasto-prompt-V2.4.md")
        guard FileManager.default.isReadableFile(atPath: file.path) else { return nil }
        return Self(url: file, label: "梦幻厚涂提示词 V2.4")
    }

    func instructions(for ratio: ArtworkRatio, palette: String = "00") throws -> String {
        let text = try content ?? ProductPromptStore.current.savedContent(forArtwork: url) ?? String(contentsOf: url, encoding: .utf8)
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw DistributionError.message("创作方案的提示词内容为空。")
        }
        return text
            .replacingOccurrences(of: #"当前画稿比例：`[0-9]+:[0-9]+`"#,
                                  with: "当前画稿比例：`\(ratio.rawValue)`", options: .regularExpression)
            .replacingOccurrences(of: "保留原始构图、画面比例及主要视觉内容。",
                                  with: "在选定的画稿比例内尽量保留原始构图及主要视觉内容。")
            .replacingOccurrences(
            of: #"当前配色方案：`[0-9]{2}`"#, with: "当前配色方案：`\(palette)`", options: .regularExpression
        )
    }
}

enum DistributionStep: String, CaseIterable, Hashable, Codable {
    case artwork, vector, copy, render, save, photos, safari, douyin, x, xianyu

    var title: String {
        switch self {
        case .artwork: "生成二次创作稿"
        case .vector: "Lumina 矢量化"
        case .copy: "选择构图并撰写平台文案"
        case .render: "合成展示图和定制流程图"
        case .save: "保存项目和发布清单"
        case .photos: "加入「照片」素材库"
        case .xianyu: "在 Safari 填写闲鱼图文"
        case .x: "在 Safari 填写X图文"
        case .douyin: "在 Safari 填写抖音图文"
        case .safari: "在 Safari 填写小红书图文"
        }
    }

    var method: String {
        switch self {
        case .artwork, .copy: "AI"
        case .vector, .render, .save, .photos, .safari, .douyin, .x, .xianyu: "本地"
        }
    }
}

enum DistributionWorkflow: String, Codable, Sendable {
    case relief
    var title: String {
        switch self { case .relief: "把合影做成浮雕画" }
    }
}

struct DistributionJob: Sendable {
    struct Inputs: Codable, Sendable {
        var previewOnly: Bool? = nil
        var projectName: String? = nil
        var workflow: DistributionWorkflow? = nil
        let original: String
        let styleFile: URL
        let styleLabel: String
        var publicationImages: [String]? = nil
        var publicationChannels: [String]? = nil
        var artworkRatio: ArtworkRatio? = nil
        let requestedColors: Int?
        let requestedScene: String?

        var colorCount: Int { requestedColors ?? DistributionJob.defaultColors }
        var scene: ReliefDisplayScene? { requestedScene.flatMap(ReliefDisplayScene.init(rawValue:)) }
    }

    struct Copy: Codable, Sendable, Equatable {
        struct Post: Codable, Sendable, Equatable {
            let title: String
            let body: String

            // Older Xianyu drafts can end with a line of suggested topics.
            var forXianyu: Self {
                let suffix = #"(?:(?:^|\n)[\t ]*[#＃][\p{L}\p{M}\p{N}_]+(?:[\t ]+[#＃][\p{L}\p{M}\p{N}_]+)*[\t ]*)+\s*\z"#
                let clean = body.replacingOccurrences(of: suffix, with: "", options: .regularExpression)
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                return Self(title: title, body: clean)
            }
        }

        let scene: String
        let xiaohongshu: Post
        let douyin: Post
        let x: String
        let xianyu: Post
        let pinduoduo: Post

        var valid: Bool {
            ReliefDisplayScene(rawValue: scene) != nil &&
            [xiaohongshu.title, xiaohongshu.body, douyin.title, douyin.body, x,
             xianyu.title, xianyu.body, pinduoduo.title, pinduoduo.body]
                .allSatisfy { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        }
    }

    private enum PublicationImage: String, CaseIterable {
        case display
        case order = "custom-order"
        case preview = "vector-preview"
        case artwork

        var filename: String {
            switch self {
            case .display: "display.png"
            case .order: "order.png"
            case .preview: "preview.png"
            case .artwork: "artwork.png"
            }
        }
    }

    let folder: URL
    let inputs: Inputs
    var declareAI = false
    var original: URL { file(inputs.original) }
    var artwork: URL { imageURL(.artwork) }
    var svg: URL { file("artwork.svg") }
    var vectorPreview: URL { imageURL(.preview) }
    var copy: URL { file("copy.json") }
    var display: URL { imageURL(.display) }
    var cover: URL { imageURL(.order) }
    var plan: URL { file("project.md") }
    private var photoReceipt: URL { file(".photos-added") }
    private static var photoManifest: Data {
        Data(PublicationImage.allCases.map(\.filename).sorted().joined(separator: "\n").utf8)
    }
    private var hasCurrentPhotoReceipt: Bool {
        (try? Data(contentsOf: photoReceipt)) == Self.photoManifest
    }
    private var repairJournal: URL { file(".repair-pending.json") }


    private func albumFilename(_ image: PublicationImage) -> String {
        "\(folder.lastPathComponent)-\(image.rawValue).png"
    }

    private func imageURL(_ image: PublicationImage) -> URL {
        let short = file(image.filename)
        let legacy = file(albumFilename(image))
        return !exists(short) && exists(legacy) ? legacy : short
    }

    private func shortenImageNames() throws {
        for image in PublicationImage.allCases {
            let current = imageURL(image)
            let short = file(image.filename)
            if current != short {
                try FileManager.default.moveItem(at: current, to: short)
            }
        }
    }

    private func albumImages(in scratch: URL) throws -> [URL] {
        // Keep each project's filenames distinct in Photos, even when local names match.
        try PublicationImage.allCases.map { image in
            let target = scratch.appendingPathComponent(albumFilename(image))
            try Data(contentsOf: imageURL(image), options: .mappedIfSafe).write(to: target, options: .atomic)
            return target
        }
    }

    static let defaultColors = 256
    static let colorRange = 2...256

    static var root: URL {
        FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Documents/project", isDirectory: true)
    }

    static func foldersMatchingOriginal(_ source: URL, root: URL = root) throws -> [URL] {
        let scoped = source.startAccessingSecurityScopedResource()
        defer { if scoped { source.stopAccessingSecurityScopedResource() } }
        let selected = try Data(contentsOf: source, options: .mappedIfSafe)
        let manager = FileManager.default
        let folders = try manager.contentsOfDirectory(
            at: root, includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles]
        )
        var matches: [URL] = []
        for folder in folders {
            guard (try? folder.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true else { continue }
            let originals: [URL]
            if let project = try? open(folder) {
                originals = [project.original]
            } else if manager.fileExists(atPath: folder.appendingPathComponent("project.md").path),
                      ["artwork.svg", "product-artwork.svg"].contains(where: {
                          manager.fileExists(atPath: folder.appendingPathComponent($0).path)
                      }) {
                originals = try manager.contentsOfDirectory(
                    at: folder, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles]
                ).filter { $0.lastPathComponent.hasPrefix("original.") }
            } else {
                continue
            }
            for original in originals {
                guard (try? original.resourceValues(forKeys: [.fileSizeKey]).fileSize) == selected.count else { continue }
                if try Data(contentsOf: original, options: .mappedIfSafe) == selected {
                    matches.append(folder)
                    break
                }
            }
        }
        return matches
    }

    static func create(source: URL, style: ArtworkStyle, artworkRatio: ArtworkRatio = .square, colorCount: Int = defaultColors,
                       scene: ReliefDisplayScene? = nil, projectName: String? = nil, root: URL = root) throws -> Self {
        guard colorRange.contains(colorCount) else {
            throw DistributionError.message("Lumina 色数请输入 2～256 之间的整数。")
        }
        let manager = FileManager.default
        let day = DateFormatter()
        day.locale = Locale(identifier: "en_US_POSIX")
        day.dateFormat = "yyyy-MM-dd"
        let suffix = UUID().uuidString.prefix(8).lowercased()
        let folder = root.appendingPathComponent("\(day.string(from: Date()))-relief-\(suffix)", isDirectory: true)
        let ext = source.pathExtension.lowercased()
        let name = "original.\(ext.isEmpty ? "image" : ext)"
        let title = projectName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let inputs = Inputs(projectName: title.isEmpty ? nil : title, workflow: .relief, original: name, styleFile: style.url, styleLabel: style.label,
                            artworkRatio: artworkRatio, requestedColors: colorCount, requestedScene: scene?.rawValue)
        let job = Self(folder: folder, inputs: inputs)
        try manager.createDirectory(at: folder, withIntermediateDirectories: false)
        do {
            let scoped = source.startAccessingSecurityScopedResource()
            defer { if scoped { source.stopAccessingSecurityScopedResource() } }
            try manager.copyItem(at: source, to: job.original)
            try JSONEncoder().encode(inputs).write(to: job.file("run.json"), options: .atomic)
        } catch {
            try? manager.removeItem(at: folder)
            throw error
        }
        return job
    }

    static func open(_ folder: URL) throws -> Self {
        let data = try Data(contentsOf: folder.appendingPathComponent("run.json"))
        let inputs = try JSONDecoder().decode(Inputs.self, from: data)
        if let images = inputs.publicationImages {
            let channels = inputs.publicationChannels ?? []
            let validOriginal = images.first == inputs.original ||
                (images.isEmpty && channels == [DraftPlatform.x.rawValue] && inputs.original == "publication.md")
            guard validOriginal,
                  images.enumerated().allSatisfy({ $0.element == String(format:"image-%03d.png",$0.offset+1) }),
                  !channels.isEmpty else {throw DistributionError.message("发布稿配图清单无效")}
            return Self(folder:folder,inputs:inputs)
        }
        guard inputs.original == URL(fileURLWithPath: inputs.original).lastPathComponent,
              inputs.original.hasPrefix("original.") else { throw DistributionError.message("项目缺少有效的原始照片。") }
        guard colorRange.contains(inputs.colorCount),
              inputs.requestedScene == nil || inputs.scene != nil else {
            throw DistributionError.message("项目的色数或构图设置无效。")
        }
        return Self(folder: folder, inputs: inputs)
    }

    var projectTitle: String {
        inputs.projectName ?? savedCopy?.xiaohongshu.title ?? folder.lastPathComponent
    }

    var workflowTitle: String { (inputs.workflow ?? .relief).title }

    struct Listing: Identifiable, Sendable {
        let id: URL
        let title: String
        let image: URL
        let modified: Date
    }

    var listing: Listing {
        Listing(id: folder, title: projectTitle, image: exists(display) ? display : original,
                modified: (try? folder.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast)
    }

    func completedSteps(for targets: ChannelTargets) -> Set<DistributionStep> {
        if let channels=inputs.publicationChannels {
            return Set(DraftPlatform.allCases.filter { channels.contains($0.rawValue) && hasSafariReceipt(for:targets[$0],platform:$0) }.map(\.step))
        }
        var done = Set<DistributionStep>()
        if validImage(artwork) { done.insert(.artwork) }
        if (inputs.previewOnly == true || validSVG), validImage(vectorPreview) { done.insert(.vector) }
        let writing = savedCopy
        if writing != nil { done.insert(.copy) }
        if validImage(display, publication: true), validImage(cover, publication: true) { done.insert(.render) }
        if let writing, validPlan(writing) { done.insert(.save) }
        if done.contains(.vector), done.contains(.render), hasCurrentPhotoReceipt { done.insert(.photos) }
        if !done.contains(.artwork) { return [] }
        if !done.contains(.vector) || !done.contains(.copy) { done.subtract([.render, .photos]) }
        done.subtract(pendingRepairs)
        if done.isSuperset(of: [.artwork, .vector, .copy, .render, .save, .photos]) {
            for channel in DraftPlatform.allCases where hasSafariReceipt(for: targets[channel], platform: channel) {
                done.insert(channel.step)
            }
        }
        return done
    }

    private var pendingRepairs: Set<DistributionStep> {
        guard let data = try? Data(contentsOf: repairJournal) else { return [] }
        return (try? JSONDecoder().decode(Set<DistributionStep>.self, from: data)) ?? []
    }

    private func validImage(_ url: URL, publication: Bool = false) -> Bool {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              CGImageSourceGetStatusAtIndex(source, 0) == .statusComplete,
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { return false }
        if url == artwork, let ratio = inputs.artworkRatio, !ratio.matches(image) { return false }
        return !publication || (image.width == ReliefDisplay.width && image.height == ReliefDisplay.height)
    }

    private var validSVG: Bool {
        guard let data = try? Data(contentsOf: svg, options: .mappedIfSafe),
              let start = String(data: data.prefix(1024), encoding: .ascii), start.contains("<svg"),
              let end = String(data: data.suffix(1024), encoding: .ascii), end.contains("</svg>") else { return false }
        return XMLParser(data: data).parse()
    }

    private func validPlan(_ writing: Copy) -> Bool {
        (try? String(contentsOf: plan, encoding: .utf8)) == markdown(writing)
    }

    var savedCopy: Copy? {
        guard let data = try? Data(contentsOf: copy),
              let value = try? JSONDecoder().decode(Copy.self, from: data), value.valid else { return nil }
        return value
    }

    private func exists(_ url: URL) -> Bool {
        FileManager.default.fileExists(atPath: url.path)
    }

    func file(_ name: String) -> URL { folder.appendingPathComponent(name) }

    @MainActor
    func run(targets: ChannelTargets, productionOnly: Bool = false, progress: (DistributionStep, Bool) -> Void) async throws {
        let manager = FileManager.default
        let scratch = manager.temporaryDirectory.appendingPathComponent("relief-\(UUID())", isDirectory: true)
        try manager.createDirectory(at: scratch, withIntermediateDirectories: true)
        defer { try? manager.removeItem(at: scratch) }

        guard validImage(original) else {
            throw DistributionError.message("原始照片缺失或无法读取。请将原照恢复到项目文件夹：\(inputs.original)")
        }

        try shortenImageNames()

        var pending = pendingRepairs
        func persist() throws {
            try JSONEncoder().encode(pending).write(to: repairJournal, options: .atomic)
        }
        func invalidate(_ steps: Set<DistributionStep>) throws {
            pending.formUnion(steps)
            try persist()
        }
        func complete(_ step: DistributionStep) throws {
            if pending.remove(step) != nil { try persist() }
            progress(step, true)
        }

        if !validImage(artwork) {
            try invalidate([.vector, .copy, .render, .save, .photos])
            progress(.artwork, false)
            await Task.yield()
            let style = ArtworkStyle(url: inputs.styleFile, label: inputs.styleLabel)
            let source = scratch.appendingPathComponent("reference.png")
            guard let image = CustomizationCover.load(original, fitting: CGSize(width: 1250, height: 1250)) else {
                throw DistributionError.message("无法读取原始照片。")
            }
            try Self.png(image).write(to: source, options: .atomic)
            let ratio = inputs.artworkRatio ?? .square
            try await DistributionModels.paint(
                original: source, instructions: style.instructions(for: ratio), ratio: ratio, to: artwork, scratch: scratch
            )
        }

        try complete(.artwork)

        if pending.contains(.vector) || (inputs.previewOnly != true && !validSVG) || !validImage(vectorPreview) {
            try invalidate([.render, .photos])
            progress(.vector, false)
            try await vectorize(colors: inputs.colorCount, scratch: scratch, keepSVG: inputs.previewOnly != true)
        }

        try complete(.vector)

        let writing: Copy
        if let savedCopy, !pending.contains(.copy) {
            writing = savedCopy
        } else {
            try invalidate([.render, .save, .photos])
            progress(.copy, false)
            writing = try await DistributionModels.write(
                preview: vectorPreview, scratch: scratch, destination: copy, scene: inputs.scene
            )
        }
        try complete(.copy)

        let regenerateDisplay = pending.contains(.render) || !validImage(display, publication: true)
        let regenerateCover = regenerateDisplay || !validImage(cover, publication: true)
        if regenerateCover {
            try invalidate(regenerateDisplay ? [.render, .photos] : [.photos])
            progress(.render, false)
            await Task.yield()
            try render(writing: writing, regenerateDisplay: regenerateDisplay)
        }
        try complete(.render)

        if pending.contains(.save) || !validPlan(writing) {
            progress(.save, false)
            try markdown(writing).write(to: plan, atomically: true, encoding: .utf8)
        }
        try complete(.save)

        // Recheck the real album, including projects with a receipt from an earlier run.
        try invalidate(Set([DistributionStep.photos] + DraftPlatform.allCases.map(\.step)))
        progress(.photos, false)
        try await DistributionPhotos.add(albumImages(in: scratch))
        try Self.photoManifest.write(to: photoReceipt, options: .atomic)
        try complete(.photos)
        if productionOnly { return }
        for channel in DraftPlatform.allCases where targets[channel] != .none {
            progress(channel.step, false)
            try await prepareSafariDraft(in: scratch, target: targets[channel], platform: channel)
            try complete(channel.step)
        }
        if exists(repairJournal) { try manager.removeItem(at: repairJournal) }
    }

    func vectorize(colors: Int, scratch: URL, keepSVG: Bool = true) async throws {
        let lumina = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications/Lumina-Layers")
        let python = lumina.appendingPathComponent(".venv/bin/python")
        guard FileManager.default.isExecutableFile(atPath: python.path),
              let script = Bundle.main.url(forResource: "vectorize", withExtension: "py") else {
            throw DistributionError.message("找不到本机的 Lumina 或其矢量化组件。")
        }
        let temporarySVG = scratch.appendingPathComponent("output.svg")
        let temporaryPreview = scratch.appendingPathComponent("output.png")
        try await DistributionModels.process(python, arguments: [
            script.path, lumina.path, artwork.path, keepSVG ? temporarySVG.path : "-", temporaryPreview.path,
            String(colors)
        ], folder: scratch, timeout: 240, failure: "Lumina 矢量化失败。")
        if keepSVG { try Data(contentsOf: temporarySVG).write(to: svg, options: .atomic) }
        try Data(contentsOf: temporaryPreview).write(to: vectorPreview, options: .atomic)
    }

    @MainActor
    func render(writing: Copy, regenerateDisplay: Bool) throws {
        guard let scene = inputs.scene ?? ReliefDisplayScene(rawValue: writing.scene) else { throw DistributionError.message("无法识别构图") }
        try render(scene: scene, regenerateDisplay: regenerateDisplay)
    }

    @MainActor
    func render(scene: ReliefDisplayScene, regenerateDisplay: Bool) throws {
        if regenerateDisplay {
            try renderDisplay(scene, to: display)
        }
        try CustomizationCover.render([.original: original, .artwork: artwork, .product: display])
            .write(to: cover, options: .atomic)
    }

    @MainActor
    private func renderDisplay(_ scene: ReliefDisplayScene, to destination: URL) throws {
        guard let art = ReliefDisplay.loadImage(vectorPreview),
              let source = ReliefDisplay.loadImage(original) else {
            throw DistributionError.message("无法读取出图素材或版式。")
        }
        try ReliefDisplay.render(artwork: Self.fitSquare(art), original: source, scene: scene)
            .write(to: destination, options: .atomic)
    }

    @MainActor
    func composeImages(scenes: Set<ReliefDisplayScene>, includeOrder: Bool) throws -> [(String, URL)] {
        guard !scenes.isEmpty || includeOrder else { throw DistributionError.message("请至少勾选一张图片") }
        let batch = folder.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: batch, withIntermediateDirectories: false)
        var outputs = [(String, URL)]()
        do {
            for scene in ReliefDisplayScene.allCases where scenes.contains(scene) {
                let url = batch.appendingPathComponent(scene.rawValue + ".png")
                try renderDisplay(scene, to: url)
                outputs.append((scene.rawValue, url))
            }
            if includeOrder {
                let product: URL
                if let first = outputs.first { product = first.1 }
                else {
                    product = batch.appendingPathComponent("reference.png")
                    try renderDisplay(.hands, to: product)
                }
                let url = batch.appendingPathComponent("order.png")
                try CustomizationCover.render([.original: original, .artwork: artwork, .product: product])
                    .write(to: url, options: .atomic)
                outputs.append(("order", url))
            }
            return outputs
        } catch {
            try? FileManager.default.removeItem(at: batch)
            throw error
        }
    }

    private static func fitSquare(_ image: CGImage) throws -> CGImage {
        guard image.width != image.height else { return image }
        let edge = max(image.width, image.height)
        guard let canvas = CGContext(data: nil, width: edge, height: edge, bitsPerComponent: 8, bytesPerRow: 0,
                                     space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                     bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else {
            throw DistributionError.message("无法等比放置画稿。")
        }
        canvas.setFillColor(CGColor(gray: 0.96, alpha: 1))
        canvas.fill(CGRect(x: 0, y: 0, width: edge, height: edge))
        canvas.draw(image, in: CGRect(x: Double(edge - image.width) / 2, y: Double(edge - image.height) / 2,
                                       width: Double(image.width), height: Double(image.height)))
        guard let result = canvas.makeImage() else { throw DistributionError.message("无法等比放置画稿。") }
        return result
    }

    static func png(_ image: CGImage) throws -> Data {
        let data = NSMutableData()
        guard let encoder = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil)
        else { throw DistributionError.message("无法准备 PNG。") }
        CGImageDestinationAddImage(encoder, image, nil)
        guard CGImageDestinationFinalize(encoder) else { throw DistributionError.message("无法保存 PNG。") }
        return data as Data
    }

    func markdown(_ text: Copy) -> String {
        let vectorNote = inputs.previewOnly == true ? "" : " · SVG（[\(svg.lastPathComponent)]）"
        let vectorLink = inputs.previewOnly == true ? "" : "\n[\(svg.lastPathComponent)]: \(svg.lastPathComponent)"
        let ratioNote = inputs.artworkRatio.map { " · 画稿 \($0.rawValue)" } ?? ""
        let show = "展示图（[\(display.lastPathComponent)]）"
        let flow = "来图定制流程图（[\(cover.lastPathComponent)]）"
        let preview = "正面图（[\(vectorPreview.lastPathComponent)]）"
        return """
        # 浮雕画内容分发

        \(inputs.styleLabel)\(ratioNote) · Lumina \(inputs.colorCount) 色 · \((inputs.scene ?? ReliefDisplayScene(rawValue: text.scene))?.title ?? "") · 3:4

        ## 小红书

        用图　\(flow) → \(show)

        标题　\(text.xiaohongshu.title)

        正文　\(text.xiaohongshu.body)

        ## 抖音

        用图　\(show) → \(flow)

        标题　\(text.douyin.title)

        正文　\(text.douyin.body)

        配乐从已收藏的适用曲目中选择。

        ## X

        用图　\(show)

        标题/正文　\(text.x)

        ## 闲鱼

        选用　\(show) → \(flow) → \(preview)

        标题　\(text.xianyu.title)

        正文　\(text.xianyu.body)

        ## 拼多多

        选用　\(preview) → \(flow) → \(show)

        标题　\(text.pinduoduo.title)

        正文　\(text.pinduoduo.body)

        商品尺寸、材质、价格和交期按实际可交付信息填写。B 站图文暂缓。

        ## 源素材

        原始照片（[\(original.lastPathComponent)]） · 二次创作稿（[\(artwork.lastPathComponent)]）\(vectorNote)

        [\(display.lastPathComponent)]: \(display.lastPathComponent)
        [\(cover.lastPathComponent)]: \(cover.lastPathComponent)
        [\(vectorPreview.lastPathComponent)]: \(vectorPreview.lastPathComponent)
        [\(original.lastPathComponent)]: \(original.lastPathComponent)
        [\(artwork.lastPathComponent)]: \(artwork.lastPathComponent)\(vectorLink)
        """
    }
}
