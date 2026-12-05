import CoreTransferable
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

final class ImportedLibraryPhoto {
    let url: URL

    init(data: Data, fileExtension: String) throws {
        url = FileManager.default.temporaryDirectory
            .appendingPathComponent("content-photo-\(UUID())")
            .appendingPathExtension(fileExtension)
        try data.write(to: url, options: .atomic)
    }

    deinit { try? FileManager.default.removeItem(at: url) }
}

@available(macOS 14, *)
struct PhotoLibraryButton: View {
    let label: String
    let onPick: (ImportedLibraryPhoto) throws -> Void

    @State private var presented = false

    var body: some View {
        Button("从照片选…") { presented = true }
            .pointerFeedback()
            .accessibilityLabel("从照片图库选择\(label)")
            .popover(isPresented: $presented, arrowEdge: .bottom) {
                PhotoLibrarySelector(label: label) { photo in
                    try onPick(photo)
                    presented = false
                }
            }
    }
}

@available(macOS 14, *)
private struct PhotoLibrarySelector: View {
    let label: String
    let onPick: (ImportedLibraryPhoto) throws -> Void

    @State private var selection: [PhotosPickerItem] = []
    @State private var errorMessage: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("从照片图库选择\(label)").font(.headline)
            Text(errorMessage ?? (selection.isEmpty ? "点一下缩略图即可导入。" : "正在导入照片…"))
                .foregroundStyle(errorMessage == nil ? Color.secondary : Color.red)
            PhotosPicker(selection: $selection, maxSelectionCount: 1, selectionBehavior: .continuous,
                         matching: .images, preferredItemEncoding: .current) {
                Text("照片")
            }
            .photosPickerStyle(.inline)
            .photosPickerDisabledCapabilities(.selectionActions)
            .frame(width: 550, height: 360)
        }
        .padding(12)
        .task(id: selection.first) {
            guard let item = selection.first else { return }
            errorMessage = nil
            do {
                guard let image = try await item.loadTransferable(type: TransferImage.self) else {
                    throw CocoaError(.fileReadCorruptFile)
                }
                try Task.checkCancellation()
                let ext = item.supportedContentTypes.first(where: { $0.conforms(to: .image) })?
                    .preferredFilenameExtension ?? "image"
                try onPick(ImportedLibraryPhoto(data: image.data, fileExtension: ext))
            } catch is CancellationError {
                return
            } catch {
                guard !Task.isCancelled else { return }
                errorMessage = "导入失败。可重新选择照片。"
                selection.removeAll()
            }
        }
    }
}

private struct TransferImage: Transferable {
    let data: Data

    static var transferRepresentation: some TransferRepresentation {
        DataRepresentation(importedContentType: .image) { TransferImage(data: $0) }
    }
}
