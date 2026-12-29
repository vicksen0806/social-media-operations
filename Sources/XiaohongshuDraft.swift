import AppKit
import Foundation
import CryptoKit
import Carbon

enum SafariTarget: String, CaseIterable, Sendable {
    case none = "None"
    case all = "全部"
    case first = "First Account"
    case second = "Second Account"

    var displayName: String { self == .all ? "全部账号" : rawValue }
    var profiles: [Self] {
        switch self {
        case .none: []
        case .all: [.first, .second]
        case .first, .second: [self]
        }
    }
    var names: String { profiles.map(\.rawValue).joined(separator: "、") }
}

struct ChannelTargets: Equatable, Sendable {
    var xiaohongshu: SafariTarget
    var douyin: SafariTarget
    var xianyu: SafariTarget = .first
    var x: SafariTarget

    subscript(platform: DraftPlatform) -> SafariTarget {
        switch platform {
        case .xiaohongshu: xiaohongshu
        case .douyin: douyin
        case .x: x
        case .xianyu: xianyu
        }
    }
}

enum DraftPlatform: String, CaseIterable, Sendable {
    case xiaohongshu, douyin, x, xianyu
    var name: String {
        switch self {
        case .xiaohongshu: "小红书"
        case .douyin: "抖音"
        case .x: "X"
        case .xianyu: "闲鱼"
        }
    }
    var step: DistributionStep {
        switch self {
        case .xiaohongshu: .safari
        case .douyin: .douyin
        case .x: .x
        case .xianyu: .xianyu
        }
    }
    var driver: String { self == .xiaohongshu ? "safari-draft" : rawValue + "-draft" }
    var editor: String { rawValue + "-fill" }
}

extension DistributionJob {
    private struct SafariDraft: Encodable {
        let format: String
        let title: String
        let body: String
        let order: Data?
        let preview: Data?
        let images: [Data]?
        let display: Data?
        let declareAI: Bool?
        let exactTopics: Bool?
    }

    func post(for platform: DraftPlatform) throws -> Copy.Post {
        struct Posts: Decodable { let xianyu: Copy.Post?; let douyin: Copy.Post?; let xiaohongshu: Copy.Post?; let x: String? }
        let posts = try JSONDecoder().decode(Posts.self, from: Data(contentsOf: copy))
        if platform == .x, let text = posts.x { return Copy.Post(title: "", body: text) }
        let selected: Copy.Post? = switch platform {
        case .xiaohongshu: posts.xiaohongshu
        case .douyin: posts.douyin
        case .xianyu: posts.xianyu
        case .x: nil
        }
        guard let post = selected else {
            throw DistributionError.message("缺少" + platform.name + "文案。")
        }
        return platform == .xianyu ? post.forXianyu : post
    }

    func safariDraft(_ platform: DraftPlatform = .xiaohongshu) throws -> String {
        try safariDraft(platform, post: self.post(for: platform))
    }

    private func safariDraft(_ platform: DraftPlatform, post: Copy.Post) throws -> String {
        guard platform == .x || !post.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              !post.body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw DistributionError.message("请先生成对应平台的标题和正文。")
        }
        func png(_ url: URL) throws -> Data {
            let bytes = try Data(contentsOf: url, options: .mappedIfSafe)
            guard bytes.starts(with: [137, 80, 78, 71, 13, 10, 26, 10]), bytes.count <= 32 * 1024 * 1024 else {
                throw DistributionError.message("发布图需要是 32 MB 以内的 PNG。")
            }
            return bytes
        }
        let ordered = inputs.publicationImages?.map(file)
        if platform == .x, let ordered, ordered.count > 4 { throw DistributionError.message("X 单篇最多 4 张配图，请为 X 准备单独发布稿") }
        let draft = try SafariDraft(format: "content-workflows." + (platform == .xiaohongshu ? "xhs" : platform.rawValue) + ".v1", title: post.title, body: post.body,
            order: ordered == nil && platform != .x ? png(cover) : nil, preview: ordered == nil && platform == .xianyu ? png(vectorPreview) : nil,
            images: ordered?.map(png), display: ordered == nil ? png(display) : nil,
            declareAI: platform == .xiaohongshu ? declareAI : nil,
            exactTopics: [.xiaohongshu, .douyin].contains(platform) && inputs.styleFile.pathExtension.lowercased() == "txt" ? true : nil)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes, .sortedKeys]
        return try String(decoding: encoder.encode(draft), as: UTF8.self)
    }


}

extension DistributionJob {
    private func safariReceipt(for profile: SafariTarget, platform: DraftPlatform) -> URL {
        let prefix = platform == .xiaohongshu ? "safari" : platform.rawValue
        let beta = Bundle.main.object(forInfoDictionaryKey: "StudioBetaNumber") as? String
        let suffix = beta.map { "-beta-" + $0 } ?? ""
        return file("." + prefix + "-draft-ready-" + profile.rawValue.replacingOccurrences(of: " ", with: "-").lowercased() + suffix)
    }

    private func receivedDraftToken(_ digest: String, for profile: SafariTarget, platform: DraftPlatform) -> String? {
        guard let receipt = try? String(contentsOf: safariReceipt(for: profile, platform: platform), encoding: .utf8) else { return nil }
        let parts = receipt.split(separator: "\n")
        guard let savedDigest = parts.first, savedDigest == digest[...] else { return nil }
        return parts.dropFirst().first.map(String.init) ?? digest
    }

    static func safariDraftToken(_ digest: String, attempt: UUID) -> String {
        SHA256.hash(data: Data((digest + ":" + attempt.uuidString).utf8)).map { String(format: "%02x", $0) }.joined()
    }

    // Include the project name so two independent projects can use identical assets.
    private func draftID(_ payload: String) -> String {
        var hash = SHA256()
        hash.update(data: Data(folder.standardizedFileURL.path.utf8))
        hash.update(data: Data([0]))
        hash.update(data: Data(payload.utf8))
        if let beta = Bundle.main.object(forInfoDictionaryKey: "StudioBetaNumber") as? String {
            hash.update(data: Data(("safari-draft-beta-" + beta).utf8))
        }
        return hash.finalize().map { String(format: "%02x", $0) }.joined()
    }

    func hasSafariReceipt(for target: SafariTarget, platform: DraftPlatform = .xiaohongshu) -> Bool {
        let profiles = target.profiles
        guard !profiles.isEmpty,
              profiles.allSatisfy({ FileManager.default.fileExists(atPath: safariReceipt(for: $0, platform: platform).path) }),
              let payload = try? safariDraft(platform) else { return false }
        let token = draftID(payload)
        return profiles.allSatisfy { receivedDraftToken(token, for: $0, platform: platform) != nil }
    }

    func showSafariDraft(profile: SafariTarget, platform: DraftPlatform) async throws {
        let token = try await Task.detached(priority: .userInitiated) {
            let digest = self.draftID(try self.safariDraft(platform))
            return self.receivedDraftToken(digest, for: profile, platform: platform) ?? digest
        }.value
        guard let driver = Bundle.main.url(forResource: platform.driver, withExtension: "js") else {
            throw DistributionError.message("缺少 Safari 草稿组件")
        }
        try await Self.authorizeSafari()
        let scratch = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: scratch) }
        try await Self.fillSafari(profile: profile, driver: driver, editor: driver, material: scratch.appendingPathComponent("unused"), token: token, viewOnly: true)
    }

    // Ask from the app itself so macOS can present consent before the child script runs.
    static func authorizeSafari() async throws {
        let identifier = "com.apple.Safari"
        if NSRunningApplication.runningApplications(withBundleIdentifier: identifier).isEmpty {
            guard let safari = NSWorkspace.shared.urlForApplication(withBundleIdentifier: identifier) else {
                throw DistributionError.message("找不到 Safari。")
            }
            _ = try await NSWorkspace.shared.openApplication(at: safari, configuration: .init())
        }
        try await Task.detached(priority: .userInitiated) {
            let target = NSAppleEventDescriptor(bundleIdentifier: identifier)
            let status = AEDeterminePermissionToAutomateTarget(target.aeDesc, typeWildCard, typeWildCard, true)
            if status == errAEEventNotPermitted || status == errAEEventWouldRequireUserConsent {
                throw SafariAccess.automation
            }
            guard status == noErr else {
                throw DistributionError.message("无法连接 Safari（系统错误 \(status)）。请打开 Safari 后重试。")
            }
        }.value
    }

    func openAndUploadSafariDraft(to target: SafariTarget, platform: DraftPlatform = .xiaohongshu,
                                  attempt: UUID, schedule: DistributionSchedule? = nil) async throws -> SafariDraftResult? {
        let scratch = FileManager.default.temporaryDirectory.appendingPathComponent("safari-draft-\(UUID())", isDirectory: true)
        try FileManager.default.createDirectory(at: scratch, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: scratch) }
        return try await prepareSafariDraft(in: scratch, target: target, platform: platform,
                                            attempt: attempt, schedule: schedule)
    }

    @discardableResult
    func prepareSafariDraft(in scratch: URL, target: SafariTarget, platform: DraftPlatform = .xiaohongshu,
                           attempt: UUID? = nil, schedule: DistributionSchedule? = nil) async throws -> SafariDraftResult? {
        let profiles = target.profiles
        guard !profiles.isEmpty else { return nil }
        let post = try self.post(for: platform)
        let payload = try safariDraft(platform, post: post)
        let timeout = PublicationTopics.searchTimeout(base: 420, names: PublicationTopics.hashtagNames(in: post.body))
        let digest = draftID(payload)
        let token = attempt.map { Self.safariDraftToken(digest, attempt: $0) } ?? digest
        let pending = profiles.filter { attempt != nil || receivedDraftToken(digest, for: $0, platform: platform) == nil }
        if pending.isEmpty { return nil }
        guard let driver = Bundle.main.url(forResource: platform.driver, withExtension: "js"),
              let editor = Bundle.main.url(forResource: platform.editor, withExtension: "js") else {
            throw DistributionError.message("缺少 Safari 填稿组件，请重新安装完整的 Studio 应用。")
        }
        try await Self.authorizeSafari()
        let material = scratch.appendingPathComponent("safari.json")
        var data = Data(payload.utf8)
        if let schedule {
            guard var fields = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                throw DistributionError.message("图文填稿资料格式无效。")
            }
            fields["schedule"] = try JSONSerialization.jsonObject(with: JSONEncoder().encode(schedule))
            data = try JSONSerialization.data(withJSONObject: fields)
        }
        try data.write(to: material, options: .atomic)
        var result: SafariDraftResult?
        var finished = profiles.filter { !pending.contains($0) }.map(\.rawValue)
        var failures: [String] = []
        for profile in pending {
            do {
                do {
                    result = try await Self.fillSafari(profile: profile, driver: driver, editor: editor, material: material, token: token, timeout: timeout)
                } catch is SafariProfileWindowMissing {
                    try await SafariProfileWindow.open(profile)
                    do {
                        result = try await Self.fillSafari(profile: profile, driver: driver, editor: editor, material: material, token: token, opened: true, timeout: timeout)
                    } catch is SafariProfileWindowMissing {
                        throw DistributionError.message("Safari 已收到开窗请求，但尚未确认 " + profile.rawValue + " 的窗口，请检查后重试")
                    }
                }
                let receipt = attempt == nil ? digest : digest + "\n" + token
                try receipt.write(to: safariReceipt(for: profile, platform: platform), atomically: true, encoding: .utf8)
                finished.append(profile.rawValue)
            } catch let access as SafariAccess {
                throw access
            } catch {
                if profiles.count == 1 { throw error }
                failures.append(profile.rawValue + "：" + error.localizedDescription)
            }
        }
        if !failures.isEmpty {
            let ready = finished.isEmpty ? "" : "已就绪：" + finished.joined(separator: "、") + "。\n"
            throw DistributionError.message(ready + failures.joined(separator: "\n"))
        }
        return result
    }

    @discardableResult
    static func fillSafari(profile: SafariTarget, driver: URL, editor: URL, material: URL, token: String, opened: Bool = false, viewOnly: Bool = false, timeout: TimeInterval = 420, stopFile: URL? = nil, foregroundLock: URL? = nil, showInSafari: Bool = false, receiptOnly: Bool = false) async throws -> SafariDraftResult {
        // Keep the payload off the command line. Only the local file paths reach osascript.
        try await Task.detached(priority: .userInitiated) {
            let log = material.deletingLastPathComponent().appendingPathComponent("safari-result.txt")
            try Data().write(to: log)
            let output = try FileHandle(forWritingTo: log)
            defer { try? output.close() }
            let task = Process()
            task.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
            task.arguments = ["-l", "JavaScript", driver.path, material.path, editor.path, token, profile.rawValue] + (viewOnly ? ["view"] : opened ? ["opened"] : [])
            if let stopFile {
                if !opened { task.arguments?.append("normal") }
                task.arguments?.append(stopFile.path)
                task.arguments?.append(foregroundLock?.path ?? "")
                task.arguments?.append(showInSafari ? "foreground" : "background")
                task.arguments?.append(Bundle.main.executableURL?.path ?? "")
                if receiptOnly { task.arguments?.append("receipt-only") }
                if FileManager.default.fileExists(atPath: stopFile.path) { throw CancellationError() }
            }
            task.standardInput = FileHandle.nullDevice
            task.standardOutput = output
            task.standardError = output
            try task.run()
            let deadline = DispatchWorkItem { if task.isRunning { task.terminate() } }
            DispatchQueue.global().asyncAfter(deadline: .now() + timeout, execute: deadline)
            let stopWatchdog = stopFile.map { stopFile in
                let timer = DispatchSource.makeTimerSource(queue: .global())
                timer.schedule(deadline: .now(), repeating: .seconds(1))
                timer.setEventHandler {
                    guard let attributes = try? FileManager.default.attributesOfItem(atPath: stopFile.path),
                          let requestedAt = attributes[.modificationDate] as? Date,
                          Date().timeIntervalSince(requestedAt) >= 4, task.isRunning else { return }
                    task.terminate()
                }
                timer.resume()
                return timer
            }
            defer { deadline.cancel(); stopWatchdog?.cancel() }
            task.waitUntilExit()
            let reader = try FileHandle(forReadingFrom: log)
            defer { try? reader.close() }
            let message = String(decoding: try reader.read(upToCount: 65_536) ?? Data(), as: UTF8.self)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let lines = message.split(separator: "\n", omittingEmptySubsequences: false)
            let statusCode = lines.first.map(String.init) ?? ""
            let rawNotes = lines.dropFirst().filter { $0.hasPrefix("TOPIC ") }.map { String($0.dropFirst(6)) }
            let (topicNotes, traffic) = TopicTraffic.parse(rawNotes)
            if statusCode == "STOPPED" { throw CancellationError() }
            if let stopFile, FileManager.default.fileExists(atPath: stopFile.path), statusCode != "READY" {
                throw DistributionError.message("Studio 已停止。Safari 未确认上传已取消，请检查该投稿页。")
            }
            // A silent driver exit can leave a complete editor behind. Probe the same draft once,
            // without opening a tab, changing the form or replaying an upload.
            if message.isEmpty, !receiptOnly, !viewOnly, let stopFile, driver.lastPathComponent == "video-draft.js" {
                return try await DistributionJob.fillSafari(profile: profile, driver: driver, editor: editor,
                    material: material, token: token, timeout: 25, stopFile: stopFile, receiptOnly: true)
            }
            if viewOnly && task.terminationStatus == 0 && ["DRAFT_MISSING", "PROFILE_WINDOW_MISSING"].contains(message) {
                throw SafariDraftUnavailable()
            }
            if task.terminationStatus == 0, message == "PROFILE_WINDOW_MISSING" { throw SafariProfileWindowMissing() }
            guard task.terminationStatus == 0, let status = SafariDraftStatus(rawValue: statusCode),
                  status == .ready || status.isScheduleResult || stopFile != nil else {
                let hint: String
                if message.contains("-1743") || message.localizedCaseInsensitiveContains("not authorized") {
                    throw SafariAccess.automation
                } else if message.localizedCaseInsensitiveContains("JavaScript from Apple Events") || (message.contains("Apple 事件") && message.contains("JavaScript")) {
                    hint = "Safari 尚未允许来自 Apple 事件的 JavaScript。请在 Safari 设置 → 高级中显示网页开发者功能，在开发者选项中允许该项后重试。"
                } else if let reason = statusCode.components(separatedBy: "填稿提示：").last, reason != statusCode {
                    hint = String(reason.prefix(180))
                } else {
                    hint = "未收到 Safari 编辑页的确认，请检查登录状态和页面后重试。"
                }
                let detail = ([hint] + topicNotes).joined(separator: "\n")
                if !traffic.isEmpty { throw TopicReceiptError(message: detail, rows: traffic) }
                throw DistributionError.message(detail)
            }
            return SafariDraftResult(status: status, topicNotes: topicNotes, topicTraffic: traffic)
        }.value
    }
}

struct SafariDraftResult: Sendable {
    let status: SafariDraftStatus
    let topicNotes: [String]
    var topicTraffic: [TopicTraffic] = []
}

enum SafariDraftStatus: String, Sendable {
    case ready = "READY"
    case youtubePending = "YOUTUBE_PENDING"
    case scheduledFields = "SCHEDULE_FIELDS"
    case scheduleReview = "SCHEDULE_REVIEW"
    case scheduleTimeZone = "SCHEDULE_TIME_ZONE"
    case scheduledReviewCover = "SCHEDULED_REVIEW_COVER"
    case coverAndScheduleReview = "COVER_AND_SCHEDULE_REVIEW"
    case copyAndScheduleReview = "COPY_AND_SCHEDULE_REVIEW"
    case manualPost = "MANUAL_POST"
    case coverAndManualPost = "COVER_AND_MANUAL_POST"

    var isScheduleResult: Bool {
        self == .scheduledFields || self == .scheduleReview || self == .scheduleTimeZone || self == .scheduledReviewCover
    }
    case reviewCover = "REVIEW_COVER"
    case reviewTitle = "REVIEW_TITLE"
    case reviewBody = "REVIEW_BODY"
    case reviewBoth = "REVIEW_BOTH"

    var reviewMessage: String? {
        switch self {
        case .ready: nil
        case .youtubePending: "已备好封面，其他稿件填完后核对 YouTube 处理进度"
        case .scheduledFields: "已填入平台定时，请在 Safari 核对并点击最终确认。"
        case .scheduleReview: "素材已填稿，平台定时未确认。请先在 Safari 检查日期和时间。"
        case .scheduleTimeZone: "素材已填稿，平台时区与工具或浏览器不一致。请在 Safari 检查定时。"
        case .scheduledReviewCover: "视频、配文和定时已确认，自定义封面未获平台确认。"
        case .coverAndScheduleReview: "素材已填稿，请在 Safari 核对封面、日期和时间。"
        case .copyAndScheduleReview: "素材已带入，请在 Safari 核对文案、日期和时间。"
        case .manualPost: "成片和配文已准备好，可在 Safari 手动确认。未设置定时。"
        case .coverAndManualPost: "成片和配文已准备好，未设置定时。请在 Safari 核对封面后手动确认。"
        case .reviewCover: "视频和配文已带入，自定义封面未确认。请在 Safari 核对封面后再发布。"
        case .reviewTitle: "视频已上传，请在 Safari 核对标题。"
        case .reviewBody: "视频已上传，请在 Safari 核对正文。"
        case .reviewBoth: "视频已上传，请在 Safari 核对标题和正文。"
        }
    }
}

struct SafariDraftUnavailable: LocalizedError {
    var errorDescription: String? { "对应账号中没有打开这篇草稿，可点击「分发图文」重新准备" }
}

enum SafariAccess: String, LocalizedError, CaseIterable {
    case automation = "Automation"
    case accessibility = "Accessibility"

    var title: String { self == .accessibility ? "辅助功能设置" : "自动化设置" }
    var settingsURL: URL {
        URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_" + rawValue)!
    }
    var errorDescription: String? {
        if self == .automation { return "请在「自动化」设置中允许 Studio 控制 Safari" }
        let path = Bundle.main.bundleURL.path
        return "新建 Safari 账号窗口需要辅助功能权限，请在「辅助功能」中允许本次打开的 Studio（" + path + "），或先在 Safari 的「文件」菜单打开对应账号窗口，再回到 Studio 重试"
    }
}

struct SafariProfileWindowMissing: Error {}

enum SafariProfileWindow {
    @MainActor static func open(_ profile: SafariTarget) async throws {
        guard profile != .all,
              let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: "com.apple.Safari") else {
            throw DistributionError.message("找不到 Safari 应用")
        }
        let safari = try await NSWorkspace.shared.openApplication(at: url, configuration: .init())
        let pid = safari.processIdentifier
        try await Task.detached(priority: .userInitiated) {
            let options = ["AXTrustedCheckOptionPrompt": true] as CFDictionary
            guard AXIsProcessTrustedWithOptions(options) else {
                throw SafariAccess.accessibility
            }
            let browser = AXUIElementCreateApplication(pid)
            func attribute(_ node: AXUIElement, _ name: String) -> CFTypeRef? {
                var value: CFTypeRef?
                return AXUIElementCopyAttributeValue(node, name as CFString, &value) == .success ? value : nil
            }
            func children(_ node: AXUIElement) -> [AXUIElement] {
                attribute(node, kAXChildrenAttribute) as? [AXUIElement] ?? []
            }
            var value: CFTypeRef?
            guard AXUIElementCopyAttributeValue(browser, kAXMenuBarAttribute as CFString, &value) == .success,
                  let value, CFGetTypeID(value) == AXUIElementGetTypeID() else {
                throw DistributionError.message("无法读取 Safari 菜单，请打开 Safari 后重试")
            }
            let menuBar = value as! AXUIElement
            let fileMenus = children(menuBar).flatMap(children).filter {
                attribute($0, kAXIdentifierAttribute) as? String == "SafariFileMenu"
            }
            let name = profile.rawValue
            let titles = ["New " + name + " Window", "新建“" + name + "”窗口", "新建「" + name + "」窗口", "新建" + name + "窗口"]
            let specificID = "New" + name.replacingOccurrences(of: " ", with: "%20") + "Window"
            let items = fileMenus.flatMap(children).filter { item in
                let title = attribute(item, kAXTitleAttribute) as? String ?? ""
                let identifier = attribute(item, kAXIdentifierAttribute) as? String ?? ""
                return identifier.components(separatedBy: "?").first == specificID || titles.contains(title)
            }
            guard items.count == 1, AXUIElementPerformAction(items[0], kAXPressAction as CFString) == .success else {
                throw DistributionError.message("Safari 没有响应「新建 " + name + " 窗口」，请在 Safari 文件菜单确认这个账号名称")
            }
        }.value
    }
}
