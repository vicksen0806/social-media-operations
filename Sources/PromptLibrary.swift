import AppKit
import CryptoKit
import SwiftUI
import UniformTypeIdentifiers

enum ProductPromptUsage: String, Codable, CaseIterable, Identifiable, Sendable {
    case general, artwork, article, post

    var id: Self { self }
    var title: String {
        switch self {
        case .general: "通用"
        case .artwork: "浮雕画创作方案"
        case .article: "文章二创方案"
        case .post: "帖子二创方案"
        }
    }
}

struct ProductPrompt: Codable, Identifiable, Equatable, Sendable {
    let id: String
    let usage: ProductPromptUsage
    var title: String
    var content: String
    var source: URL? = nil
    var hidden: Bool? = nil
    var linkedMarkdown: URL? = nil
    var markdownDigest: Data? = nil

    var displayTitle: String { title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? "未命名提示词" : title }
    var hasContent: Bool { !content.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    var toolSelectionID: String { String(id.dropFirst(usage.rawValue.count + 1)) }
}

struct ProductPromptStore: Sendable {
    static let productDirectory = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Documents/multi_agent/prompts/product_development", isDirectory: true)
    static let pdfMaterialID = "general:pdf-article-material"
    static let builtInArticleID = "science-v1"

    let directory: URL

    static var current: Self {
        let appSupport = URL.applicationSupportDirectory.appendingPathComponent(StudioPreferences.domain, isDirectory: true)
        let root = appSupport.appendingPathComponent("ProductPrompts", isDirectory: true)
        let bundle = Bundle.main
        if let beta = bundle.object(forInfoDictionaryKey: "StudioBetaNumber") as? String,
           let version = bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String {
            return Self(directory: root.appendingPathComponent("beta-\(version)-\(beta)", isDirectory: true))
        }
        return Self(directory: root)
    }

    static func coverID(_ id: UUID) -> String { "cover:" + id.uuidString }

    private struct LegacyArticle: Decodable {
        let id: String
        let name: String
        let instructions: String
    }

    private struct LegacyPost: Decodable {
        let id: String
        let name: String
        let instruction: String
    }

    private static let samplePosts = [
        LegacyPost(id: "sample-observation", name: "示例 · 提炼观察",
                   instruction: "提取材料里一个值得讨论的事实或观察，写一条有明确观点的原创 X 短帖。用自然中文，保留必要的来源，避免话题标签和句末句号。"),
        LegacyPost(id: "sample-experience", name: "示例 · 经验分享",
                   instruction: "选出材料里一个具体的经验或启发，重组为一条可独立阅读的中文 X 短帖。写清它值得关注的原因。避免话题标签、句末句号以及虚构第一手经历。")
    ]

    func entries(productDirectory: URL = Self.productDirectory, coverDirectory: URL = CoverEntry.directory,
                 bundle: Bundle = .main, preferences: UserDefaults = StudioPreferences.store) throws -> [ProductPrompt] {
        let files = Self.markdownFiles(in: productDirectory)
        let bundled = bundle.urls(forResourcesWithExtension: "md", subdirectory: "ProductPrompts") ?? []
        let defaultArtwork = bundle.url(forResource: "dreamlike-expressive-impasto-prompt-V2.4", withExtension: "md")
        let registered = (preferences.stringArray(forKey: "distribution-artwork-styles") ?? [])
            .map { URL(fileURLWithPath: $0) }
        let registeredPaths = Set(registered.map { $0.resolvingSymlinksInPath() })
        var base: [ProductPrompt] = []
        var seen: Set<String> = []
        let localFiles = Set(files)
        let sources = files + bundled.sorted { $0.lastPathComponent < $1.lastPathComponent } + [defaultArtwork].compactMap { $0 }
        for url in sources {
            let id = Self.documentID(url)
            let local = localFiles.contains(url)
            guard !seen.contains(id),
                  let text = local ? try? String(contentsOf: url, encoding: .utf8) : Self.readText(url) else { continue }
            seen.insert(id)
            let usage: ProductPromptUsage = Self.isActiveArtwork(url) || registeredPaths.contains(url.resolvingSymlinksInPath()) ? .artwork : .general
            let name = url.deletingPathExtension().lastPathComponent == "video-cover-recreation-prompt-v1"
                ? "复刻视频封面" : url.deletingPathExtension().lastPathComponent
            let split = Self.splitMarkdown(text, fallbackTitle: name)
            let prompt = ProductPrompt(id: id, usage: usage, title: split.title, content: split.content, source: url)
            base.append(local ? Self.withMarkdown(prompt, at: url) ?? prompt : prompt)
        }
        for url in registered {
            let resolved = url.resolvingSymlinksInPath()
            guard !base.contains(where: { $0.source?.resolvingSymlinksInPath() == resolved }), let text = Self.readText(url) else { continue }
            let split = Self.splitMarkdown(text, fallbackTitle: url.deletingPathExtension().lastPathComponent)
            let prompt = ProductPrompt(id: "artwork-file:" + resolved.path, usage: .artwork, title: split.title, content: split.content, source: url)
            base.append(Self.withMarkdown(prompt, at: url) ?? prompt)
        }

        // Preserve the IDs used by the article and post tool pickers.
        let articleResource = "x-article-science-v1"
        let socialDirectory = productDirectory.deletingLastPathComponent().appendingPathComponent("social_media_operations")
        let articleShared = socialDirectory.appendingPathComponent(articleResource + ".md")
        if let text = Self.readText(articleShared) ?? bundle.url(forResource: articleResource, withExtension: "md").flatMap(Self.readText) {
            let split = Self.splitMarkdown(text, fallbackTitle: "科技科普与实用教程")
            let prompt = ProductPrompt(id: "article:" + Self.builtInArticleID, usage: .article, title: split.title, content: split.content)
            base.append(Self.withMarkdown(prompt, at: articleShared) ?? prompt)
        }
        let pdfMaterial = URL.applicationSupportDirectory
            .appendingPathComponent(StudioPreferences.domain)
            .appendingPathComponent("ToolResources/pdf-article-material-v1.md")
        if let text = Self.readText(pdfMaterial) {
            let split = Self.splitMarkdown(text, fallbackTitle: "PDF 素材整理")
            base.append(ProductPrompt(id: Self.pdfMaterialID, usage: .general, title: split.title, content: split.content))
        }
        let decoder = JSONDecoder()
        let articles = preferences.data(forKey: "distribution.x.article.schemes")
            .flatMap { try? decoder.decode([LegacyArticle].self, from: $0) } ?? []
        base += articles.map {
            Self.linkImported(ProductPrompt(id: "article:" + $0.id, usage: .article, title: $0.name, content: $0.instructions),
                              archive: socialDirectory)
        }
        let posts = preferences.data(forKey: "distribution.x.rewrite.schemes")
            .flatMap { try? decoder.decode([LegacyPost].self, from: $0) } ?? []
        let hiddenSamples = preferences.data(forKey: "distribution.x.rewrite.hiddenSamples")
            .flatMap { try? decoder.decode(Set<String>.self, from: $0) } ?? []
        base += (Self.samplePosts.filter { !hiddenSamples.contains($0.id) } + posts).map {
            Self.linkImported(ProductPrompt(id: "post:" + $0.id, usage: .post, title: $0.name, content: $0.instruction),
                              archive: socialDirectory)
        }
        if let covers = try? CoverEntry.load(from: coverDirectory) {
            base += covers.reversed().enumerated().map { index, entry in
                let prompt = ProductPrompt(id: Self.coverID(entry.id), usage: .general, title: "封面生图提示词 \(index + 1)", content: "")
                return Self.withMarkdown(prompt, at: entry.folder.appendingPathComponent("prompt.md")) ?? prompt
            }
        }

        let saved = try savedEntries()
        let byID = Dictionary(saved.map { ($0.id, $0) }, uniquingKeysWith: { _, last in last })
        var ids: Set<String> = []
        var resolved: [ProductPrompt] = []
        for original in base + saved where ids.insert(original.id).inserted {
            let stored = byID[original.id]
            guard stored?.hidden != true else { continue }
            if let stored, let url = stored.linkedMarkdown {
                if let fresh = Self.withMarkdown(stored, at: url) {
                    resolved.append(fresh)
                }
            } else if let stored, let url = original.linkedMarkdown {
                if !Self.matchesLegacy(stored, current: original, url: url) {
                    let legacyID = stored.usage.rawValue + ":custom:legacy:" + stored.id
                    if byID[legacyID] == nil {
                        let legacy = ProductPrompt(id: legacyID, usage: stored.usage,
                                                   title: stored.displayTitle + "（旧版 Studio 编辑）", content: stored.content)
                        try save(legacy)
                        resolved.append(legacy)
                    }
                }
                try save(original)
                resolved.append(original)
            } else {
                resolved.append(stored ?? original)
            }
        }
        return resolved
    }

    private static func linkImported(_ prompt: ProductPrompt, archive: URL) -> ProductPrompt {
        let filename = prompt.toolSelectionID
        guard filename.hasPrefix("imported:") else { return prompt }
        let stem = String(filename.dropFirst("imported:".count))
        guard !stem.isEmpty, stem == (stem as NSString).lastPathComponent else { return prompt }
        let url = archive.appendingPathComponent(stem).appendingPathExtension("md")
        return withMarkdown(prompt, at: url) ?? prompt
    }

    private static func matchesLegacy(_ stored: ProductPrompt, current: ProductPrompt, url: URL) -> Bool {
        if stored.title == current.title && stored.content == current.content { return true }
        let filename = url.deletingPathExtension().lastPathComponent
        guard stored.title == filename, let raw = try? String(contentsOf: url, encoding: .utf8) else { return false }
        return stored.content.trimmingCharacters(in: .whitespacesAndNewlines) == raw.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func withMarkdown(_ prompt: ProductPrompt, at url: URL) -> ProductPrompt? {
        guard let data = try? Data(contentsOf: url), let text = String(data: data, encoding: .utf8) else { return nil }
        var fresh = prompt
        let fallback = prompt.linkedMarkdown == nil ? prompt.displayTitle : url.deletingPathExtension().lastPathComponent
        let parts = splitMarkdown(text, fallbackTitle: fallback)
        fresh.title = parts.title
        fresh.content = parts.content
        fresh.linkedMarkdown = url.resolvingSymlinksInPath()
        fresh.markdownDigest = Data(SHA256.hash(data: data))
        return fresh
    }

    func saveMarkdown(_ entry: ProductPrompt) throws -> ProductPrompt {
        var updated = entry
        let existing = entry.linkedMarkdown
        let file = existing ?? savedURL(for: entry.id).deletingPathExtension().appendingPathExtension("md")
        let heading = entry.title.split(whereSeparator: \.isNewline).joined(separator: " ")
        let header = heading.isEmpty ? "未命名提示词" : heading
        let data = Data(("# " + header + "\n\n" + entry.content).utf8)
        if let existing {
            var coordinationError: NSError?
            var result: Result<Void, Error>?
            NSFileCoordinator().coordinate(writingItemAt: existing, options: .forReplacing, error: &coordinationError) { url in
                result = Result {
                    let current = try Data(contentsOf: url)
                    guard Data(SHA256.hash(data: current)) == entry.markdownDigest else {
                        throw DistributionError.message("源文件刚在外部更新，未覆盖这次修改。")
                    }
                    try data.write(to: url, options: .atomic)
                }
            }
            if let coordinationError { throw coordinationError }
            guard let result else { throw CocoaError(.fileWriteUnknown) }
            try result.get()
        } else {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            try data.write(to: file, options: .withoutOverwriting)
        }
        updated.linkedMarkdown = file
        updated.markdownDigest = Data(SHA256.hash(data: data))
        if existing == nil {
            do { try save(updated) }
            catch {
                try? FileManager.default.removeItem(at: file)
                throw error
            }
        }
        return updated
    }

    func save(_ entry: ProductPrompt) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try JSONEncoder().encode(entry).write(to: savedURL(for: entry.id), options: .atomic)
    }

    func savedContent(forArtwork url: URL) -> String? {
        let resolved = url.resolvingSymlinksInPath()
        let documentID = Self.documentID(url)
        let components = url.pathComponents
        let bundledArtwork = Self.isActiveArtwork(url) && components.contains("Contents") && components.contains("Resources")
        let candidates = ["artwork-file:" + resolved.path, documentID, "artwork:custom:" + url.deletingPathExtension().lastPathComponent]
        for id in candidates {
            guard let entry = try? savedEntry(at: savedURL(for: id)), entry.usage == .artwork,
                  entry.hidden != true else { continue }
            if entry.source?.resolvingSymlinksInPath() == resolved || (id == documentID && bundledArtwork) { return entry.content }
        }
        return nil
    }

    func newEntry(usage: ProductPromptUsage, text: String, title: String) -> ProductPrompt {
        let uuid = UUID().uuidString
        let id = usage.rawValue + ":custom:" + uuid
        let source = usage == .artwork ? directory.appendingPathComponent(uuid).appendingPathExtension("md") : nil
        return ProductPrompt(id: id, usage: usage, title: title, content: text, source: source)
    }

    private static func markdownFiles(in directory: URL) -> [URL] {
        let files = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.isRegularFileKey], options: .skipsHiddenFiles)) ?? []
        return files.filter { $0.pathExtension.lowercased() == "md" && (try? $0.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true }
            .sorted { $0.lastPathComponent.compare($1.lastPathComponent, options: .numeric) == .orderedDescending }
    }

    private static func isActiveArtwork(_ url: URL) -> Bool {
        guard let match = url.deletingPathExtension().lastPathComponent.wholeMatch(of: #/^dreamlike-expressive-impasto-prompt-[vV]([0-9]+(?:\.[0-9]+)*)$/#) else { return false }
        return String(match.1).compare("2.3", options: .numeric) != .orderedAscending
    }

    private static func documentID(_ url: URL) -> String { "document:" + url.lastPathComponent.lowercased() }

    private static func readText(_ url: URL) -> String? {
        guard let text = try? String(contentsOf: url, encoding: .utf8), !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }
        return text
    }

    static func splitMarkdown(_ text: String, fallbackTitle: String) -> (title: String, content: String) {
        let source = text.first == "\u{FEFF}" ? String(text.dropFirst()) : text
        let firstLine = source.prefix { !$0.isNewline }
        guard firstLine.hasPrefix("# ") else { return (fallbackTitle, source) }
        let title = String(firstLine.dropFirst(2)).trimmingCharacters(in: .whitespaces)
        guard !title.isEmpty else { return (fallbackTitle, source) }
        var body = source.dropFirst(firstLine.count)
        for _ in 0..<2 where body.first?.isNewline == true {
            body.removeFirst()
        }
        return (title, String(body))
    }

    private func savedURL(for id: String) -> URL {
        let stem = SHA256.hash(data: Data(id.utf8)).map { String(format: "%02x", $0) }.joined()
        return directory.appendingPathComponent(stem).appendingPathExtension("json")
    }

    private func savedEntry(at url: URL) throws -> ProductPrompt {
        try JSONDecoder().decode(ProductPrompt.self, from: Data(contentsOf: url))
    }

    private func savedEntries() throws -> [ProductPrompt] {
        guard FileManager.default.fileExists(atPath: directory.path) else { return [] }
        let files = try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)
        return try files.filter { $0.pathExtension == "json" }.sorted { $0.lastPathComponent < $1.lastPathComponent }.map(savedEntry)
    }
}

@MainActor
final class ProductPromptLibrary: ObservableObject {
    @Published private(set) var entries: [ProductPrompt] = []
    @Published private(set) var error: String?
    private let store = ProductPromptStore.current
    private var unsaved: [String: ProductPrompt] = [:]
    private var refreshTask: Task<Void, Never>?
    private var revision = 0
    @Published private(set) var rejectedEdit: String?

    func reload() {
        for entry in Array(unsaved.values) { save(entry) }
        guard unsaved.isEmpty, refreshTask == nil else { return }
        let revision = revision
        let store = store
        refreshTask = Task { [weak self] in
            let result = await Task.detached(priority: .utility) { Result { try store.entries() } }.value
            guard let self else { return }
            self.refreshTask = nil
            guard self.revision == revision else {
                self.reload()
                return
            }
            switch result {
            case .success(let refreshed):
                if self.entries != refreshed { self.entries = refreshed }
                if self.rejectedEdit == nil { self.error = nil }
            case .failure(let error):
                self.error = "无法读取提示词：\(error.localizedDescription)"
            }
        }
    }

    func edit(_ id: String, title: String? = nil, content: String? = nil) {
        guard let index = entries.firstIndex(where: { $0.id == id }) else { return }
        var entry = entries[index]
        if let title { entry.title = title }
        if let content { entry.content = content }
        guard entry != entries[index] else { return }
        revision += 1
        do {
            entries[index] = try store.saveMarkdown(entry)
            rejectedEdit = nil
            if unsaved.isEmpty { error = nil }
        } catch {
            rejectedEdit = title ?? content
            self.error = "提示词未保存：\(error.localizedDescription)"
            reload()
        }
    }

    func add(_ usage: ProductPromptUsage, importing url: URL? = nil) -> String? {
        do {
            let entry: ProductPrompt
            if let url {
                let text = try String(contentsOf: url, encoding: .utf8)
                guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
                    throw DistributionError.message("提示词文件为空")
                }
                let split = ProductPromptStore.splitMarkdown(text, fallbackTitle: url.deletingPathExtension().lastPathComponent)
                var linked = store.newEntry(usage: usage, text: split.content, title: split.title)
                linked.linkedMarkdown = url.resolvingSymlinksInPath()
                try store.save(linked)
                entry = linked
            } else {
                entry = try store.saveMarkdown(store.newEntry(usage: usage, text: "", title: "未命名提示词"))
            }
            revision += 1
            reload()
            return entry.id
        } catch {
            self.error = "无法导入提示词：\(error.localizedDescription)"
            return nil
        }
    }

    func hide(_ id: String) {
        guard var entry = entries.first(where: { $0.id == id }) else { return }
        entry.hidden = true
        revision += 1
        if save(entry) { entries.removeAll { $0.id == id } }
    }

    @discardableResult
    private func save(_ entry: ProductPrompt) -> Bool {
        do {
            try store.save(entry)
            revision += 1
            unsaved.removeValue(forKey: entry.id)
            if unsaved.isEmpty { error = nil }
            return true
        } catch {
            unsaved[entry.id] = entry
            self.error = "提示词未保存：\(error.localizedDescription)"
            return false
        }
    }
}

struct ProductPromptLibraryView: View {
    @ObservedObject var library: ProductPromptLibrary
    @Binding var selection: String?
    @State private var copyStatus: String?

    private var selected: ProductPrompt? {
        library.entries.first { $0.id == selection } ?? library.entries.first
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("提示词").font(.system(size: 32, weight: .bold))
                Spacer()
                Menu("导入") {
                    ForEach(ProductPromptUsage.allCases) { usage in Button(usage.title) { importPrompt(usage) } }
                }.fixedSize()
                Menu("新建") {
                    ForEach(ProductPromptUsage.allCases) { usage in Button(usage.title) { selection = library.add(usage) } }
                }.fixedSize()
            }
            Divider()
            if let error = library.error {
                HStack {
                    Text(error).foregroundStyle(.red).lineLimit(2)
                    if let draft = library.rejectedEdit {
                        Button("复制未保存内容") { copy(draft) }
                    } else {
                        Button("重试", action: library.reload)
                    }
                }.font(.caption)
            }
            if let selected {
                HStack(alignment: .top, spacing: 12) {
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 4) {
                            ForEach(library.entries) { entry in
                                Button { selection = entry.id } label: {
                                    Text(entry.displayTitle).lineLimit(2)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                        .padding(.horizontal, 8).padding(.vertical, 7)
                                        .background(entry.id == selected.id ? Color.accentColor.opacity(0.16) : .clear,
                                                    in: RoundedRectangle(cornerRadius: 6))
                                        .contentShape(Rectangle())
                                }.buttonStyle(.plain).pointerFeedback()
                                    .accessibilityAddTraits(entry.id == selected.id ? .isSelected : [])
                                    .contextMenu {
                                        if let file = entry.linkedMarkdown {
                                            Button("在 Finder 中显示源文件") { NSWorkspace.shared.activateFileViewerSelecting([file]) }
                                        }
                                        Button("移除提示词") { library.hide(entry.id) }
                                    }
                            }
                        }
                    }.frame(minWidth: 118, idealWidth: 170, maxWidth: 176)
                    Divider()
                    VStack(alignment: .leading, spacing: 9) {
                        HStack(spacing: 8) {
                            TextField("标题", text: Binding(get: { selected.title }, set: { library.edit(selected.id, title: $0) }))
                                .font(.headline).accessibilityIdentifier("product-prompt-title")
                            Button("复制内容") { copy(selected.content) }.pointerFeedback().disabled(selected.content.isEmpty)
                                .accessibilityIdentifier("product-prompt-copy")
                        }
                        TextEditor(text: Binding(get: { selected.content }, set: { library.edit(selected.id, content: $0) }))
                            .font(.body).padding(4)
                            .border(Color(nsColor: .separatorColor))
                            .accessibilityLabel("内容").accessibilityIdentifier("product-prompt-content")
                        if let copyStatus { Text(copyStatus).font(.caption).foregroundStyle(.secondary) }
                    }.id(selected.id)
                }
            } else if library.error == nil {
                Text("暂无提示词").foregroundStyle(.secondary)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .task {
            while !Task.isCancelled {
                library.reload()
                do { try await Task.sleep(for: .seconds(1)) }
                catch { break }
            }
        }
        .onChange(of: selected?.id) { _ in copyStatus = nil }
        .onChange(of: selected?.content) { _ in copyStatus = nil }
    }

    private func importPrompt(_ usage: ProductPromptUsage) {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.plainText, UTType(filenameExtension: "md") ?? .plainText]
        if panel.runModal() == .OK, let file = panel.url, let id = library.add(usage, importing: file) { selection = id }
    }

    private func copy(_ content: String) {
        let pasteboard = NSPasteboard.general
        pasteboard.clearContents()
        copyStatus = pasteboard.setString(content, forType: .string) ? "已复制" : "复制失败"
    }
}
