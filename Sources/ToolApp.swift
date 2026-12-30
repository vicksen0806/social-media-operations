import ImageIO
import AppKit
import ApplicationServices
import Carbon
import CoreGraphics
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
        if args.first == "--cli" { exit(await MediaCLI.run(Array(args.dropFirst()))) }
        if args.first == "--type-safari-video-topic" {
            exit(typeSafariVideoTopic(args.dropFirst().first, afterHashtag: args.dropFirst(2).first == "--after-hashtag"))
        }
        if args.first == "--begin-safari-topic-input" {
            exit(beginSafariTopicInput())
        }
        if args.first == "--end-safari-topic-input" {
            exit(endSafariTopicInput(args.dropFirst().first, asciiID: args.dropFirst(2).first))
        }
        if args.first == "--open-safari-tiktok-topic-picker" {
            exit(openSafariTikTokTopicPicker())
        }
        if args.first == "--watch-ai-hotspots" {
            await HotspotWire.run()
            return
        }
        if args.first == "--check-shop", args.count == 2 {
            do {
                let project = try VideoMaterials.loadProject(URL(fileURLWithPath: args[1], isDirectory: true))
                guard let file = project.markdown, file.pathExtension.lowercased() == "txt",
                      let images = project.media?.images else { throw DistributionError.message("请选择图文项目") }
                let text = try String(contentsOf: file, encoding: .utf8)
                let note = try ShopNote(text)
                for channel in [DraftPlatform.xiaohongshu, .douyin] {
                    let job = try PublicationPacket.prepare(images: images, markdown: file, platform: channel, previewText: text)
                    let payload = try job.safariDraft(channel)
                    guard let fields = try JSONSerialization.jsonObject(with: Data(payload.utf8)) as? [String: Any],
                          fields["title"] as? String == note.title, fields["body"] as? String == note.post.body,
                          fields["exactTopics"] as? Bool == true, fields["schedule"] == nil, let data = fields["images"] as? [String], data.count == images.count,
                          job.inputs.publicationChannels == [channel.rawValue] else { throw DistributionError.message("填稿数据不一致") }
                }
                print(images.map(\.lastPathComponent), note.title, note.post.body, separator: "\n")
            } catch {
                FileHandle.standardError.write(Data((error.localizedDescription+"\n").utf8))
                exit(1)
            }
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

    private static func inputSourceID(_ source: TISInputSource?) -> String? {
        source.flatMap { TISGetInputSourceProperty($0, kTISPropertyInputSourceID) }.map {
            Unmanaged<CFString>.fromOpaque($0).takeUnretainedValue() as String
        }
    }

    @MainActor private static func beginSafariTopicInput() -> Int32 {
        guard CGPreflightPostEventAccess() else { return 3 }
        guard NSWorkspace.shared.frontmostApplication?.bundleIdentifier == "com.apple.Safari" else { return 4 }
        guard let original = TISCopyCurrentKeyboardInputSource()?.takeRetainedValue(),
              let originalID = inputSourceID(original),
              let ascii = TISCopyCurrentASCIICapableKeyboardInputSource()?.takeRetainedValue(),
              let asciiID = inputSourceID(ascii) else { return 7 }
        guard originalID != asciiID else { return 0 }
        guard TISSelectInputSource(ascii) == noErr else { return 7 }
        Thread.sleep(forTimeInterval: 0.25)
        guard inputSourceID(TISCopyCurrentKeyboardInputSource()?.takeRetainedValue()) == asciiID else {
            TISSelectInputSource(original)
            return 7
        }
        print(originalID)
        print(asciiID)
        return 0
    }

    private static func endSafariTopicInput(_ originalID: String?, asciiID: String?) -> Int32 {
        guard let originalID, let asciiID,
              inputSourceID(TISCopyCurrentKeyboardInputSource()?.takeRetainedValue()) == asciiID else { return 0 }
        let properties = [kTISPropertyInputSourceID as String: originalID] as CFDictionary
        guard let sources = TISCreateInputSourceList(properties, false)?.takeRetainedValue() as? [TISInputSource],
              let original = sources.first else { return 7 }
        return TISSelectInputSource(original) == noErr ? 0 : 7
    }

    @MainActor private static func openSafariTikTokTopicPicker() -> Int32 {
        guard CGPreflightPostEventAccess(), AXIsProcessTrusted() else { return 3 }
        guard let safari = NSWorkspace.shared.frontmostApplication,
              safari.bundleIdentifier == "com.apple.Safari" else { return 4 }
        let application = AXUIElementCreateApplication(safari.processIdentifier)
        var element: CFTypeRef?
        guard AXUIElementCopyAttributeValue(application, kAXFocusedUIElementAttribute as CFString, &element) == .success,
              let element, CFGetTypeID(element) == AXUIElementGetTypeID() else { return 6 }
        let button = element as! AXUIElement
        func attribute(_ name: String) -> CFTypeRef? {
            var value: CFTypeRef?
            return AXUIElementCopyAttributeValue(button, name as CFString, &value) == .success ? value : nil
        }
        let label = [kAXTitleAttribute, kAXDescriptionAttribute, kAXHelpAttribute].compactMap {
            attribute($0) as? String
        }
        guard attribute(kAXRoleAttribute) as? String == kAXButtonRole,
              label.contains(where: {
                  $0.trimmingCharacters(in: .whitespacesAndNewlines)
                      .range(of: #"^(?:#\s*)?(?:hashtags?|话题)$"#, options: [.regularExpression, .caseInsensitive]) != nil
              }),
              let position = attribute(kAXPositionAttribute), CFGetTypeID(position) == AXValueGetTypeID(),
              let size = attribute(kAXSizeAttribute), CFGetTypeID(size) == AXValueGetTypeID() else { return 6 }
        var origin = CGPoint.zero
        var dimensions = CGSize.zero
        guard AXValueGetValue(position as! AXValue, .cgPoint, &origin),
              AXValueGetValue(size as! AXValue, .cgSize, &dimensions),
              dimensions.width > 0, dimensions.height > 0,
              NSWorkspace.shared.frontmostApplication?.processIdentifier == safari.processIdentifier else { return 6 }
        let center = CGPoint(x: origin.x + dimensions.width / 2, y: origin.y + dimensions.height / 2)
        for type in [CGEventType.leftMouseDown, .leftMouseUp] {
            guard let click = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: center, mouseButton: .left) else { return 5 }
            click.setIntegerValueField(.mouseEventClickState, value: 1)
            click.post(tap: .cghidEventTap)
        }
        return 0
    }

    @MainActor private static func typeSafariVideoTopic(_ topic: String?, afterHashtag: Bool) -> Int32 {
        let pattern = afterHashtag ? #"^[\p{L}\p{M}\p{N}_]{1,100}$"# : #"^ ?#[\p{L}\p{M}\p{N}_]{1,100}$"#
        guard let topic, topic.range(of: pattern, options: .regularExpression) != nil else { return 2 }
        guard CGPreflightPostEventAccess() else { return 3 }
        guard let safari = NSWorkspace.shared.frontmostApplication,
              safari.bundleIdentifier == "com.apple.Safari" else { return 4 }
        let keys: [Character: CGKeyCode] = [
            "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11,
            "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21,
            "6": 22, "5": 23, "9": 25, "7": 26, "8": 28, "0": 29, "o": 31, "u": 32, "i": 34, "p": 35,
            "l": 37, "j": 38, "k": 40, "n": 45, "m": 46, " ": 49, "#": 20, "_": 27
        ]
        let layout = inputSourceID(TISCopyCurrentKeyboardInputSource()?.takeRetainedValue())
        let defaultLatinKeys = ["com.apple.keylayout.ABC", "com.apple.keylayout.US"].contains(layout ?? "")
        for character in topic {
            guard NSWorkspace.shared.frontmostApplication?.processIdentifier == safari.processIdentifier else { return 4 }
            let lower = character.lowercased().first ?? character
            let scalars = Array(String(character).utf16)
            for keyDown in [true, false] {
                guard let event = CGEvent(keyboardEventSource: nil, virtualKey: keys[lower] ?? 0, keyDown: keyDown) else { return 5 }
                if character == "#" || character == "_" || (lower != character && keys[lower] != nil) {
                    event.flags = .maskShift
                }
                if !defaultLatinKeys || keys[lower] == nil {
                    event.keyboardSetUnicodeString(stringLength: scalars.count, unicodeString: scalars)
                }
                event.postToPid(safari.processIdentifier)
            }
            Thread.sleep(forTimeInterval: 0.05)
        }
        return 0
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

    private var windowID: String {
        guard let beta = Bundle.main.object(forInfoDictionaryKey: "StudioBetaNumber") as? String,
              let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
        else { return "private-tool" }
        return "private-tool-" + version + "-beta-" + beta
    }

    var body: some Scene {
        Window(windowTitle, id: windowID) {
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
    @State private var mediaSelection = CommandLine.arguments.contains("--show-skills") ? "Skill 管理" :
        (CommandLine.arguments.contains("--show-stock") ? "铺货" : "内容分发")
    @State private var working = false
    @StateObject private var hotspots = AIHotspotStore()
    @StateObject private var museTrigger = MuseTrigger()
    private let pagePadding: CGFloat = 14
    private let mediaPages = ["AI 热点脑暴", "平台热榜", "内容分发", "铺货", "Muse 定时触发", "脚本", "Skill 管理"]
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
                mediaPicker.pickerStyle(.segmented).frame(maxWidth: 650)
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
                if mediaSelection == "Skill 管理" { CodexSkillLibrary() }
                if mediaSelection == "脚本" { AutomationCatalog() }
                if mediaSelection == "铺货" { StockView(working: $working) }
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
