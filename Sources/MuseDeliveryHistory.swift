import Foundation

struct MuseDeliveryAttempt: Codable, Identifiable {
    enum Source: String, Codable {
        case automatic
        case manual
        case test
    }

    enum Phase: String, Codable {
        case preflight
        case refreshingBrowser
        case browserRefreshed
        case preparing
        case submitting
        case waitingForReceipt
        case foregroundingBrowser
        case browserForegrounded
        case browserForegroundFailed
        case retrying
        case retrySubmitted
        case retryUncertain
    }

    enum Outcome: String, Codable {
        case inProgress
        case confirmed
        case submittedWithoutReceipt
        case deliveryUnconfirmed
        case skipped
        case cancelled
    }

    struct Checkpoint: Codable {
        let phase: Phase
        let time: Date
    }

    struct PendingReceipt: Codable {
        let threadHash: String
        let messageID: String
        let additionalMessageIDs: [String]?

        var messageIDs: [String] { [messageID] + (additionalMessageIDs ?? []) }
    }

    let id: UUID
    let source: Source
    let scheduleNumber: Int?
    let startedAt: Date
    var checkpoints: [Checkpoint] = []
    var outcome: Outcome = .inProgress
    var endedAt: Date?
    var errorCode: String?
    var browser: MuseBrowserDiagnostics?
    var refreshBlocker: String?
    var foregroundDiagnostics: [MuseForegroundDiagnostic]?
    var pendingReceipt: PendingReceipt?
    var reconciledAt: Date?
    var receiptObservation: String?
    var threadHash: String?

    private enum CodingKeys: String, CodingKey {
        case id, source, scheduleNumber, startedAt, checkpoints, outcome, endedAt, errorCode, browser
        case pendingReceipt, reconciledAt, refreshBlocker, foregroundDiagnostics, receiptObservation, threadHash
    }

    init(source: Source, scheduleNumber: Int?, startedAt: Date = .now) {
        id = UUID()
        self.source = source
        self.scheduleNumber = scheduleNumber
        self.startedAt = startedAt
    }

    var historyTime: Date { endedAt ?? startedAt }

    static func recentResults(_ records: [Self], now: Date) -> [Self] {
        let cutoff = now.addingTimeInterval(-24 * 60 * 60)
        return records
            .filter { $0.outcome != .inProgress && $0.historyTime >= cutoff && $0.historyTime <= now }
            .sorted { $0.historyTime > $1.historyTime }
    }

    var summarySource: String {
        switch source {
        case .automatic: "定时消息 \(scheduleNumber ?? 1)"
        case .manual: "立即发送"
        case .test: "测试消息"
        }
    }

    var isFailure: Bool {
        (outcome == .deliveryUnconfirmed || outcome == .skipped) && errorCode != "outsideWindow"
    }

    var foregroundSummary: String? {
        guard let diagnostics = foregroundDiagnostics else { return nil }
        if errorCode == "foregroundUnavailable", let result = diagnostics.last {
            switch result.result {
            case "appleEventsDenied": return "macOS 未授权 Studio 控制 Chrome"
            case "chromeScriptingDisabled": return "Chrome 未允许 Apple Events 执行网页脚本"
            case "missing", "wrongThread": return "找不到绑定的 Muse 标签页"
            case "duplicate": return "找到多个相同的 Muse 标签页"
            case "offline": return "Chrome 未运行"
            case "browserCommandFailed", "browserCommandTimedOut", "systemActivationFailed": return "Chrome 自动化或系统激活未完成"
            default:
                if result.frontmostBundleID != MuseForegroundDiagnostic.chromeBundleID {
                    return "macOS 未将 Chrome 切到前台"
                }
                return "Chrome 已到前台，Muse 标签页未取得焦点"
            }
        }
        if diagnostics.contains(where: { $0.step == .finalCheck && $0.isReady }) {
            return "系统重新激活后，已取得 Muse 网页焦点"
        }
        return nil
    }

    var deliveryDetail: String? {
        if let refreshBlocker {
            let reason: String
            switch refreshBlocker {
            case "oldDocument", "pageLoading": reason = "页面尚未完成刷新"
            case "chatMissing", "editorMissing", "pageNotReady", "working": reason = "Muse 会话尚未就绪"
            case "navigationError": reason = "浏览器页面加载失败"
            default: reason = "Chrome 检查返回 \(refreshBlocker)"
            }
            return reason
        }
        guard outcome == .submittedWithoutReceipt || outcome == .deliveryUnconfirmed,
              let receiptObservation else { return nil }
        switch receiptObservation {
        case "pending": return "已记录原消息 ID，等待回执期间跳过补发"
        case "registered", "received": return "已有原消息记录，未检测到回复"
        case "deliveryUnconfirmed": return "Muse 标记未确认送达，保留原消息供核对"
        case "receiptMissing": return "网页未返回可匹配的消息"
        default: return "回执检查返回 \(receiptObservation)"
        }
    }

    var summaryResult: String {
        switch outcome {
        case .confirmed: return "发送成功"
        case .submittedWithoutReceipt:
            return errorCode == "stillSending" ? "未确认 · Muse 一直显示发送中" : "已提交 · 等待确认"
        case .deliveryUnconfirmed:
            return errorCode == "deliveryUnconfirmed" ? "发送失败 · Muse 未确认送达" : "发送未确认 · 结束等待"
        case .skipped:
            switch errorCode {
            case "offline": return "发送失败 · Chrome 未运行"
            case "missing", "wrongThread": return "发送失败 · 找不到绑定会话"
            case "foregroundUnavailable": return "发送失败 · Chrome 会话未到前台"
            case "refreshTimedOut": return "发送失败 · 刷新后会话未就绪"
            case "working": return "发送失败 · Muse 正忙"
            case "draft", "draftChanged": return "发送失败 · 输入框有草稿"
            case "outsideWindow": return "未发送 · 已到时段结束"
            default: return "发送失败 · 未能提交"
            }
        case .cancelled: return "已取消等待"
        case .inProgress: return "发送中"
        }
    }

}

struct MuseForegroundDiagnostic: Codable {
    static let chromeBundleID = "com.google.Chrome"

    enum Step: String, Codable {
        case chromeActivation, initialCheck, systemActivation, reselectTab, finalCheck
    }

    let step: Step
    let time: Date
    let frontmostBundleID: String?
    let result: String

    var isReady: Bool { frontmostBundleID == Self.chromeBundleID && result == "foreground" }
}

struct MuseBrowserDiagnostics: Codable {
    struct Request: Codable {
        let kind: String
        let offsetMilliseconds: Int
        let durationMilliseconds: Int
        let status: Int?
    }

    let onlineAtStart: Bool
    let onlineAtEnd: Bool
    let visibilityAtStart: String
    let visibilityAtEnd: String
    let observedRequests: [Request]
    let additionalRequestCount: Int
    let resourceTimingAvailable: Bool
}

struct MuseDeliveryHistory {
    static let retention: TimeInterval = 7 * 24 * 60 * 60

    let directory: URL

    init(directory: URL = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("Studio/MuseDeliveryHistory", isDirectory: true)) {
        self.directory = directory
    }

    func save(_ attempt: MuseDeliveryAttempt) throws {
        let files = FileManager.default
        try files.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = [.sortedKeys]
        let path = directory.appendingPathComponent(attempt.id.uuidString).appendingPathExtension("json")
        try encoder.encode(attempt).write(to: path, options: .atomic)
    }

    func load(now: Date = .now) throws -> [MuseDeliveryAttempt] {
        try retainedRecords(now: now)
    }

    private func retainedRecords(now: Date) throws -> [MuseDeliveryAttempt] {
        let files = FileManager.default
        guard files.fileExists(atPath: directory.path) else { return [] }
        let cutoff = now.addingTimeInterval(-Self.retention)
        let urls = try files.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles])
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        var records: [MuseDeliveryAttempt] = []
        for url in urls where url.pathExtension == "json" && UUID(uuidString: url.deletingPathExtension().lastPathComponent) != nil {
            do {
                let record = try decoder.decode(MuseDeliveryAttempt.self, from: Data(contentsOf: url))
                if record.historyTime < cutoff {
                    try files.removeItem(at: url)
                } else {
                    records.append(record)
                }
            } catch let error as CocoaError where error.code == .fileReadNoSuchFile || error.code == .fileNoSuchFile {
                continue
            } catch is DecodingError {
                let modified = try url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
                if let modified, modified < cutoff {
                    try files.removeItem(at: url)
                }
            }
        }
        return records
    }
}
