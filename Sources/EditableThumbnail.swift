import AppKit
import ImageIO
import SwiftUI
import UniformTypeIdentifiers

struct EditableThumbnail: View {
    let key: String
    let title: String
    var defaultResource: String? = nil
    var defaultSymbol = "photo"
    var height: CGFloat = 64

    var width: CGFloat = 48
    var cropped = false
    var storageIdentifier = StudioPreferences.domain

    @State private var customImage: NSImage?
    @State private var errorMessage: String?

    var body: some View {
        Button(action: chooseImage) {
            Group {
                if let image = customImage ?? defaultImage,
                   image.size.width > 0, image.size.height > 0 {
                    if cropped {
                        Image(nsImage: image).resizable().scaledToFill()
                            .frame(width: width, height: height)
                            .clipShape(RoundedRectangle(cornerRadius: 7))
                    } else {
                        let scale = min(width / image.size.width, height / image.size.height)
                        Image(nsImage: image).resizable()
                            .frame(width: image.size.width * scale, height: image.size.height * scale)
                    }
                } else {
                    Image(systemName: defaultSymbol)
                        .font(.system(size: 25, weight: .medium))
                        .foregroundStyle(Color.accentColor)
                        .frame(width: width, height: height)
                        .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 7))
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .frame(width: width)
        .pointerFeedback(editableImage: true, radius: 7)
        .help("点击更换\(title)的缩略图")
        .accessibilityLabel("更换\(title)的缩略图")
        .onAppear { customImage = try? NSImage(contentsOf: destination()) }
        .contextMenu {
            if customImage != nil {
                Button("恢复默认缩略图", action: resetImage)
            }
        }
        .alert("无法更新缩略图", isPresented: Binding(
            get: { errorMessage != nil }, set: { if !$0 { errorMessage = nil } }
        )) {
            Button("好", role: .cancel) {}
        } message: {
            Text(errorMessage ?? "")
        }
    }

    private var defaultImage: NSImage? {
        guard let defaultResource,
              let url = Bundle.main.url(forResource: defaultResource, withExtension: "png") else { return nil }
        return NSImage(contentsOf: url)
    }

    private func destination() throws -> URL {
        let support = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                                   appropriateFor: nil, create: false)
        return support.appendingPathComponent(storageIdentifier)
            .appendingPathComponent("Thumbnails")
            .appendingPathComponent(key).appendingPathExtension("png")
    }

    private func chooseImage() {
        let panel = NSOpenPanel()
        panel.title = "更换缩略图"
        panel.prompt = "使用此图"
        panel.allowedContentTypes = [.image]
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        guard panel.runModal() == .OK, let source = panel.url else { return }
        do {
            let target = try destination()
            try ThumbnailFile.save(source, to: target)
            customImage = NSImage(contentsOf: target)
        } catch { errorMessage = error.localizedDescription }
    }

    private func resetImage() {
        do {
            let target = try destination()
            if FileManager.default.fileExists(atPath: target.path) {
                try FileManager.default.removeItem(at: target)
            }
            customImage = nil
        } catch { errorMessage = error.localizedDescription }
    }
}

enum ThumbnailFile {
    static func save(_ input: URL, to output: URL) throws {
        let scope = input.startAccessingSecurityScopedResource()
        defer { if scope { input.stopAccessingSecurityScopedResource() } }
        let image = try preview(of: input)
        let data = NSMutableData()
        guard let encoder = CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil)
        else { throw CocoaError(.fileWriteUnknown) }
        CGImageDestinationAddImage(encoder, image, nil)
        guard CGImageDestinationFinalize(encoder) else { throw CocoaError(.fileWriteUnknown) }
        try FileManager.default.createDirectory(at: output.deletingLastPathComponent(), withIntermediateDirectories: true)
        try (data as Data).write(to: output, options: .atomic)
    }

    static func preview(of input: URL) throws -> CGImage {
        let options = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 512
        ] as [CFString: Any]
        guard let source = CGImageSourceCreateWithURL(input as CFURL, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
        else { throw CocoaError(.fileReadCorruptFile) }
        return image
    }
}
