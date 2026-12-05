import Darwin
import Foundation
import Vision
import AppKit

enum ProjectAssets {
    static func name(topic: String, date: Date = Date()) throws -> String {
        let slug = topic.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard slug.wholeMatch(of: #/[a-z]+(?:-[a-z0-9]+)*/#) != nil else {
            throw DistributionError.message("主题请输入英文短名称，例如 cat 或 golden-dog")
        }
        let day = DateFormatter()
        day.locale = Locale(identifier: "en_US_POSIX")
        day.timeZone = TimeZone(identifier: "Asia/Shanghai")
        day.dateFormat = "yyyy-MM-dd"
        return day.string(from: date) + "-" + slug
    }

    static func isNamedProjectDirectory(_ url: URL) -> Bool {
        url.lastPathComponent.wholeMatch(of: #/\d{4}-\d{2}-\d{2}-[a-z]+(?:-[a-z0-9]+)*/#) != nil &&
        (try? url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])).map { $0.isDirectory == true && $0.isSymbolicLink != true } == true
    }

    static func isProject(_ url: URL) -> Bool {
        isNamedProjectDirectory(url) && !FileManager.default.fileExists(atPath: url.appendingPathComponent("run.json").path)
    }

    static func projects(in root: URL = DistributionJob.root) -> [URL] {
        ((try? FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])) ?? [])
            .filter(isProject).sorted { $0.lastPathComponent > $1.lastPathComponent }
    }

    static func imageTopic(_ photo: URL) async throws -> String {
        try await Task.detached(priority: .userInitiated) {
            guard let file = CGImageSourceCreateWithURL(photo as CFURL, nil),
                  let image = CGImageSourceCreateThumbnailAtIndex(file, 0, [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceCreateThumbnailWithTransform: true,
                    kCGImageSourceThumbnailMaxPixelSize: 768
                  ] as CFDictionary) else { throw DistributionError.message("无法读取原图，请填写项目主题") }
            let handler = VNImageRequestHandler(cgImage: image)
            let animals = VNRecognizeAnimalsRequest()
            if (try? handler.perform([animals])) != nil,
               let label = animals.results?.compactMap({ $0.labels.first }).max(by: { $0.confidence < $1.confidence }),
               label.confidence >= 0.5 {
                let animal = label.identifier.lowercased()
                if ["cat", "dog"].contains(animal) { return animal }
            }
            let classifier = VNClassifyImageRequest()
            if (try? handler.perform([classifier])) != nil {
                for label in (classifier.results ?? []).sorted(by: { $0.confidence > $1.confidence }) where label.confidence >= 0.25 {
                    let slug = label.identifier.lowercased().split(whereSeparator: { !$0.isASCII || !$0.isLetter }).joined(separator: "-")
                    if !slug.isEmpty { return slug }
                }
            }
            // For abstract images, use a visual property even when no object is recognized.
            var pixel = [UInt8](repeating: 0, count: 4)
            let drew = pixel.withUnsafeMutableBytes { bytes -> Bool in
                guard let context = CGContext(data: bytes.baseAddress, width: 1, height: 1, bitsPerComponent: 8,
                    bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
                context.interpolationQuality = .high
                context.draw(image, in: CGRect(x: 0, y: 0, width: 1, height: 1))
                return true
            }
            guard drew else { throw DistributionError.message("无法识别图像主题，请手动填写") }
            let color = NSColor(srgbRed: CGFloat(pixel[0])/255, green: CGFloat(pixel[1])/255, blue: CGFloat(pixel[2])/255, alpha: 1)
            if color.brightnessComponent < 0.18 { return "dark-artwork" }
            if color.saturationComponent < 0.15 { return color.brightnessComponent > 0.85 ? "light-artwork" : "gray-artwork" }
            let colors = ["red", "orange", "yellow", "green", "green", "teal", "cyan", "blue", "blue", "purple", "pink", "red"]
            return colors[min(11, Int(color.hueComponent * 12))] + "-artwork"
        }.value
    }

    @discardableResult
    static func save(_ assets: [(String, URL)], to requested: URL, new: Bool, unique: Bool = false) throws -> URL {
        var folder = requested
        let fm = FileManager.default
        let root = folder.deletingLastPathComponent()
        let fd = open(root.path, O_RDONLY)
        guard fd >= 0 else { throw CocoaError(.fileReadNoPermission) }
        defer { close(fd) }
        guard flock(fd, LOCK_EX) == 0 else { throw CocoaError(.fileWriteUnknown) }
        defer { flock(fd, LOCK_UN) }
        if new && unique {
            var number = 2
            while fm.fileExists(atPath: folder.path) {
                folder = root.appendingPathComponent(requested.lastPathComponent + "-" + String(format: "%02d", number))
                number += 1
            }
        }
        if new && fm.fileExists(atPath: folder.path) {
            throw DistributionError.message("同名项目已存在。请选「已有项目」，或为另一个主体起不同的英文名称")
        }
        guard new || isProject(folder) else { throw DistributionError.message("找不到所选项目") }
        let stage = root.appendingPathComponent(".assets-" + UUID().uuidString)
        try fm.createDirectory(at: stage, withIntermediateDirectories: false)
        defer { try? fm.removeItem(at: stage) }
        let existing = new ? [] : try fm.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
        var number = existing.compactMap { file in
            file.deletingPathExtension().lastPathComponent.wholeMatch(of: #/([0-9]{3,})-[a-z]+/#).flatMap { Int($0.1) }
        }.max() ?? 0
        var added = [URL]()
        for (label, source) in assets {
            if existing.contains(where: { $0.deletingPathExtension().lastPathComponent.hasSuffix("-" + label) && fm.contentsEqual(atPath: $0.path, andPath: source.path) }) { continue }
            number += 1
            let file = stage.appendingPathComponent(String(format: "%03d-", number) + label).appendingPathExtension(source.pathExtension.lowercased())
            try fm.copyItem(at: source, to: file)
            added.append(file)
        }
        if new {
            try fm.moveItem(at: stage, to: folder)
        } else {
            var committed = [URL]()
            do {
                for file in added {
                    let dest = folder.appendingPathComponent(file.lastPathComponent)
                    try fm.moveItem(at: file, to: dest)
                    committed.append(dest)
                }
            } catch {
                for file in committed { try? fm.removeItem(at: file) }
                throw error
            }
        }
        return folder
    }
}

extension ProjectAssets {
    static var records: URL { DistributionJob.root.appendingPathComponent(".studio-records") }
    static var legacy: URL { records.appendingPathComponent("legacy") }
    struct LegacyIndex: Codable {
        var primary: [String: String]
        var owners: [String: String]
    }
    static var legacyIndex: LegacyIndex {
        (try? JSONDecoder().decode(LegacyIndex.self, from: Data(contentsOf: records.appendingPathComponent("index.json")))) ?? LegacyIndex(primary: [:], owners: [:])
    }
    static func articles(_ project: URL) -> URL {
        if isProject(project) { return records.appendingPathComponent("articles").appendingPathComponent(project.lastPathComponent) }
        return project.appendingPathComponent("contents")
    }
}
