import Foundation
import ImageIO

struct ShopNote {
    let title: String
    let body: String
    let topics: [String]
    var hashtags: String { topics.map { "#" + $0 }.joined(separator: " ") }
    var post: PublicationPacket.Post {
        .init(title: title, body: [body, hashtags].filter { !$0.isEmpty }.joined(separator: "\n\n"))
    }

    static func project(_ folder: URL, files: [URL]) throws -> VideoMaterials? {
        let texts = files.filter { $0.pathExtension.lowercased() == "txt" }
        let note = texts.first { $0.lastPathComponent.lowercased() == "note.txt" }
        if note == nil && texts.contains(where: { $0.lastPathComponent.lowercased().hasPrefix("source-specs-") }) {
            throw DistributionError.message("商品待写稿，请按已录入规格完成 note.txt，不能将来源资料当作笔记。")
        }
        var pictures = [Int: URL]()
        for url in files {
            let stem = url.deletingPathExtension().lastPathComponent.lowercased()
            guard let match = stem.wholeMatch(of: #/main-([0-9]+)/#),
                  ["png","jpg","jpeg","webp","heic","heif","avif","tif","tiff"].contains(url.pathExtension.lowercased()) else { continue }
            guard let index = Int(match.1), index > 0, pictures[index] == nil else {
                throw DistributionError.message("主图编号无效或重复：" + url.lastPathComponent)
            }
            pictures[index] = url
        }
        guard note != nil || (!pictures.isEmpty && !texts.isEmpty) else { return nil }
        guard let file = note ?? (texts.count == 1 ? texts.first : nil) else {
            throw DistributionError.message("有多份 TXT，请将笔记命名为 note.txt。")
        }
        guard !pictures.isEmpty else { throw DistributionError.message("缺少 main-001 等主图。") }
        let images = try (1...pictures.count).map { index -> URL in
            guard let url = pictures[index] else {
                throw DistributionError.message(String(format: "主图缺号，请检查 main-%03d。", index))
            }
            guard let source = CGImageSourceCreateWithURL(url as CFURL, nil), CGImageSourceGetCount(source) > 0 else { throw DistributionError.message("无法读取 " + url.lastPathComponent) }
            return url
        }
        return .init(project: folder, media: .images(images), markdown: file)
    }

    init(_ text: String) throws {
        let lines = text.replacingOccurrences(of: "\u{feff}", with: "")
            .split(omittingEmptySubsequences: false, whereSeparator: \.isNewline)
            .map { $0.trimmingCharacters(in: .whitespaces) }
        var titles = [String](), paragraphs = [String](), tags = [String]()
        var inBody = false, inTags = false
        for var line in lines {
            if !inBody {
                line = line.replacingOccurrences(of: #"^标题(?:\s*[:：]\s*|$)"#, with: "", options: .regularExpression)
                if line.range(of: #"^正文(?:\s*[:：]|$)"#, options: .regularExpression) != nil {
                    inBody = true
                    line = line.replacingOccurrences(of: #"^正文(?:\s*[:：]\s*|$)"#, with: "", options: .regularExpression)
                } else {
                    if !line.isEmpty { titles.append(line) }
                    continue
                }
            }
            if line.range(of: #"^话题(?:\s*[:：]|$)"#, options: .regularExpression) != nil {
                inTags = true
                line = line.replacingOccurrences(of: #"^话题(?:\s*[:：]\s*|$)"#, with: "", options: .regularExpression)
                if line.isEmpty { continue }
            }
            if line.hasPrefix("#") || line.hasPrefix("＃") || (inTags && !line.isEmpty) {
                tags.append(line)
                inTags = false
            } else if !line.isEmpty || paragraphs.last != "" {
                paragraphs.append(line)
            }
        }
        body = paragraphs.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        guard titles.count == 1, !body.isEmpty else {
            throw DistributionError.message("请检查 TXT 中的「标题」和「正文」分段，标题须为一行。")
        }
        title = titles[0]
        topics = try PublicationTopics.names(from: tags.joined(separator: " "), for: .xiaohongshu)
    }
}
