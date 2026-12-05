import AppKit
import SwiftUI

struct FilamentRankingView: View {
    @Environment(\.dismiss) private var dismiss
    private let imageURL = Bundle.main.url(forResource: "filament-ranking", withExtension: "png")

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("耗材排名表").font(.headline)
                Spacer()
                if let imageURL {
                    Button("用预览打开") { NSWorkspace.shared.open(imageURL) }
                }
                Button("关闭") { dismiss() }
                    .keyboardShortcut(.cancelAction)
            }
            if let imageURL, let image = NSImage(contentsOf: imageURL) {
                Image(nsImage: image)
                    .resizable()
                    .scaledToFit()
                    .frame(maxWidth: 740, maxHeight: 530)
                    .accessibilityLabel("耗材排名表原图")
            } else {
                Text("无法读取耗材排名表图片").foregroundStyle(.secondary)
            }
        }
        .padding(20)
        .frame(width: 780)
    }
}
