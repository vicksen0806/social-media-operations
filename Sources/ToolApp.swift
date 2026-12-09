import ImageIO
import AppKit
import SwiftUI

enum StudioPreferences {
    static let domain = "local.personal-brand.content-workflows"
    static var store: UserDefaults { UserDefaults(suiteName: domain) ?? .standard }

    static var distributionStore: UserDefaults {
        guard let beta = Bundle.main.object(forInfoDictionaryKey: "StudioBetaNumber") as? String else {
            return store
        }
        return UserDefaults(suiteName: domain + ".distribution.beta." + beta) ?? .standard
    }
}

@main
enum StudioEntry {
    @MainActor static func main() async {
        let args = Array(CommandLine.arguments.dropFirst())
        if args.first == "--watch-ai-hotspots" {
            await HotspotWire.run()
            return
        }
        if args.first == "--prepare-publication" {
            do {
                var files=Array(args.dropFirst())
                var project:URL?
                if files.first == "--project", files.count>=2 {
                    project=URL(fileURLWithPath:files[1]);files.removeFirst(2)
                }
                guard files.count>=2 else {throw DistributionError.message("用法：--prepare-publication [--project PROJECT] COPY.md IMAGE...")}
                let job=try PublicationPacket.prepare(images:files.dropFirst().map {URL(fileURLWithPath:$0)},markdown:URL(fileURLWithPath:files[0]),project:project)
                print(job.folder.path)
            } catch {
                FileHandle.standardError.write(Data((error.localizedDescription+"\n").utf8));exit(EXIT_FAILURE)
            }
            return
        }
        if args.first == "--import-article" {
            do {
                guard args.count == 4, let id = UUID(uuidString: args[2]) else {
                    throw DistributionError.message("用法：--import-article PROJECT_PATH UUID COPY_JSON_PATH")
                }
                let draft = try JSONDecoder().decode(DistributionJob.Copy.self, from: Data(contentsOf: URL(fileURLWithPath: args[3])))
                guard draft.valid else { throw DistributionError.message("定稿缺少平台文案或有效构图") }
                let folder = try DistributionJob.makeArticle(project: URL(fileURLWithPath: args[1]), token: id, text: draft)
                print(folder.path)
            } catch {
                FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
                exit(EXIT_FAILURE)
            }
            return
        }
        StudioApp.main()
    }
}

private enum PrivateTool: String {
    case media

    static let current = Self(rawValue: Bundle.main.object(forInfoDictionaryKey: "StudioPrivateTool") as? String ?? "") ?? .media

    var title: String {
        switch self {
        case .media: "自媒体运营"
        }
    }
}

struct StudioApp: App {
    private var windowTitle: String {
        let title = PrivateTool.current.title
        if let beta = Bundle.main.object(forInfoDictionaryKey: "StudioBetaNumber") as? String {
            return title + " Beta " + beta
        }
        guard let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
              !version.isEmpty else { return title }
        return title + " " + version
    }

    var body: some Scene {
        Window(windowTitle, id: "private-tool") {
            GeometryReader { viewport in
                switch PrivateTool.current {
                case .media: PrivateMediaWindow(detailWidth: viewport.size.width)
                }
            }
            .frame(minWidth: 480, minHeight: 340)
            .defaultAppStorage(StudioPreferences.store)
        }
        .defaultSize(width: 660, height: 753)
        .windowResizability(.contentMinSize)
    }
}

private struct PrivateMediaWindow: View {
    let detailWidth: CGFloat
    @State private var mediaSelection = "内容分发"
    @State private var working = false
    @StateObject private var hotspots = AIHotspotStore()
    @StateObject private var museTrigger = MuseTrigger()
    private let pagePadding: CGFloat = 14
    private let mediaPages = ["AI 热点脑暴", "平台热榜", "内容分发", "Muse 定时触发"]
    private let hotspotTimer = Timer.publish(every: 60, on: .main, in: .common).autoconnect()
    private var hotspotPageIsOpen: Bool { mediaSelection == "AI 热点脑暴" }

    var body: some View {
        mediaCatalog
            .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
                hotspots.refreshIfDue()
            }
            .onReceive(hotspotTimer) { _ in
                if hotspotPageIsOpen { hotspots.syncWire() }
                hotspots.refreshIfDue()
            }
            .onChange(of: hotspotPageIsOpen) { visible in
                if visible { hotspots.open() }
            }
    }

    private var mediaCatalog: some View {
        VStack(alignment: .leading, spacing: 9) {
            Text("自媒体运营").font(.system(size: 32, weight: .bold))
            if detailWidth >= 610 {
                mediaPicker.pickerStyle(.segmented).fixedSize()
            } else {
                mediaPicker.pickerStyle(.menu).fixedSize()
            }
            Divider()
            ZStack(alignment: .topLeading) {
                let showsDistribution = mediaSelection == "内容分发"
                widePage(minimumWidth: 535) {
                    DistributionView(running: $working)
                        .defaultAppStorage(StudioPreferences.distributionStore)
                }
                .opacity(showsDistribution ? 1 : 0)
                .allowsHitTesting(showsDistribution)
                .accessibilityHidden(!showsDistribution)
                if mediaSelection == "AI 热点脑暴" { AIHotspotView(store: hotspots) }
                if mediaSelection == "Muse 定时触发" {
                    ScrollView { MuseTriggerView(trigger: museTrigger) }
                }
                if mediaSelection == "平台热榜" {
                    widePage(minimumWidth: 535) { PlatformHotBoardsView() }
                }
            }
        }
        .padding(pagePadding)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    private var mediaPicker: some View {
        Picker("自媒体运营功能", selection: $mediaSelection) {
            ForEach(mediaPages, id: \.self) { Text($0).tag($0) }
        }.labelsHidden().disabled(working)
    }

    // Keep fixed-width controls legible on complex tool pages at narrow window sizes.
    private func widePage<Content: View>(minimumWidth: CGFloat, @ViewBuilder content: () -> Content) -> some View {
        let page = content()
        return GeometryReader { viewport in
            ScrollView(.horizontal) {
                page.frame(width: max(minimumWidth, viewport.size.width), height: viewport.size.height,
                           alignment: .topLeading)
            }
        }
    }


}

struct ProjectThumbnail: View {
    let url: URL
    let width: CGFloat
    let height: CGFloat
    @State private var thumbnail: CGImage?

    var body: some View {
        ZStack {
            Color.secondary.opacity(0.09)
            if let thumbnail {
                Image(decorative: thumbnail, scale: 1).resizable().scaledToFill()
            } else {
                Image(systemName: "photo").foregroundStyle(.secondary)
            }
        }
        .frame(width: width, height: height)
        .clipShape(RoundedRectangle(cornerRadius: 7))
        .accessibilityHidden(true)
        .task(id: url) {
            thumbnail = nil
            let result = await Task.detached(priority: .utility) {
                guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil as CGImage? }
                return CGImageSourceCreateThumbnailAtIndex(source, 0, [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceCreateThumbnailWithTransform: true,
                    kCGImageSourceThumbnailMaxPixelSize: 240
                ] as CFDictionary)
            }.value
            if !Task.isCancelled { thumbnail = result }
        }
    }
}
