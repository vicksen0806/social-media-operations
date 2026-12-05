import AppKit
import ImageIO
import UniformTypeIdentifiers

enum CoverSlot: Int, CaseIterable, Identifiable {
    case original, artwork, product

    var id: Self { self }

    var name: String {
        switch self {
        case .original: "原始照片"
        case .artwork: "二次创作稿"
        case .product: "成品场景图"
        }
    }

    // The V3 specification measures coordinates from the top left.
    var frame: CGRect {
        switch self {
        case .original: CGRect(x: 68, y: 483, width: 262, height: 262)
        case .artwork: CGRect(x: 68, y: 848, width: 262, height: 262)
        case .product: CGRect(x: 398, y: 483, width: 614, height: 768)
        }
    }
}

enum CustomizationCover {
    static let width = 1080
    static let height = 1440
    static let templateURL = ProductPromptStore.productDirectory
        .deletingLastPathComponent().deletingLastPathComponent()
        .appendingPathComponent("resources/social_media_operations/relief-customization-cover-template.png")

    enum RenderError: LocalizedError {
        case template
        case input(CoverSlot, String)
        case output
        case sourceConflict

        var errorDescription: String? {
            switch self {
            case .template: "无法读取 1080 × 1440 的首图 V3 定稿底板。"
            case let .input(slot, filename): "无法读取「\(slot.name)」：\(filename)。请选择可打开的图片。"
            case .output: "无法生成首图 PNG。"
            case .sourceConflict: "请选择其他保存位置，以免覆盖素材或定稿底板。"
            }
        }
    }

    @MainActor
    static func render(_ inputs: [CoverSlot: URL], template: URL = templateURL) throws -> Data {
        guard let source = CGImageSourceCreateWithURL(template as CFURL, nil),
              let base = CGImageSourceCreateImageAtIndex(source, 0, nil),
              base.width == width, base.height == height else { throw RenderError.template }

        let colorSpace = base.colorSpace ?? CGColorSpace(name: CGColorSpace.sRGB)!
        guard let canvas = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                     bytesPerRow: 0, space: colorSpace,
                                     bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else {
            throw RenderError.output
        }
        canvas.draw(base, in: CGRect(x: 0, y: 0, width: width, height: height))
        canvas.setFillColor(CGColor(srgbRed: 243.0/255, green: 244.0/255, blue: 246.0/255, alpha: 1))
        for slot in CoverSlot.allCases {
            guard let url = inputs[slot] else { throw RenderError.input(slot, "未选择文件") }
            let box = CGRect(x: slot.frame.minX, y: CGFloat(height) - slot.frame.maxY,
                             width: slot.frame.width, height: slot.frame.height)
            guard let image = load(url, fitting: box.size) else {
                throw RenderError.input(slot, url.lastPathComponent)
            }
            let target = fitted(CGSize(width: image.width, height: image.height), in: box)
            canvas.saveGState()
            canvas.clip(to: box)
            canvas.fill(box)
            canvas.interpolationQuality = .high
            canvas.draw(image, in: target)
            canvas.restoreGState()
        }

        let data = NSMutableData()
        guard let output = canvas.makeImage(),
              let destination = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil)
        else { throw RenderError.output }
        CGImageDestinationAddImage(destination, output, nil)
        guard CGImageDestinationFinalize(destination) else { throw RenderError.output }
        return data as Data
    }

    static func isSource(_ output: URL, inputs: [CoverSlot: URL]) -> Bool {
        let target = output.resolvingSymlinksInPath().standardizedFileURL
        return (Array(inputs.values) + [templateURL]).contains {
            $0.resolvingSymlinksInPath().standardizedFileURL == target
        }
    }

    @MainActor
    static func load(_ url: URL, fitting limit: CGSize) -> CGImage? {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }

        if url.pathExtension.lowercased() == "svg" {
            guard let data = try? Data(contentsOf: url), let svg = NSImage(data: data),
                  svg.size.width.isFinite, svg.size.height.isFinite,
                  svg.size.width > 0, svg.size.height > 0 else { return nil }
            var rect = fitted(svg.size, in: CGRect(origin: .zero, size: limit))
            rect.origin = .zero
            return svg.cgImage(forProposedRect: &rect, context: nil, hints: nil)
        }
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: Int(max(limit.width, limit.height) * 2)
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    }

    private static func fitted(_ size: CGSize, in box: CGRect) -> CGRect {
        let scale = min(box.width / size.width, box.height / size.height)
        let width = size.width * scale
        let height = size.height * scale
        return CGRect(x: box.midX - width / 2, y: box.midY - height / 2, width: width, height: height)
    }
}
