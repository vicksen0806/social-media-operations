import AppKit
import CryptoKit
import IOKit.pwr_mgt
import ServiceManagement
import SwiftUI
import UserNotifications

struct MuseDailyWindow: Codable, Equatable {
    let start: Int
    let end: Int

    var crossesMidnight: Bool { end < start }
    var label: String { Self.clockText(start) + "–" + Self.clockText(end) + (crossesMidnight ? "（次日）" : "") }

    static func clockText(_ minutes: Int) -> String {
        String(format: "%02d:%02d", minutes / 60, minutes % 60)
    }

    static func parse(_ text: String) -> Int? {
        let parts = text.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: ":", omittingEmptySubsequences: false)
        guard parts.count == 2, (1...2).contains(parts[0].count), parts[1].count == 2,
              parts.allSatisfy({ $0.utf8.allSatisfy { (48...57).contains($0) } }),
              let hour = Int(parts[0]), let minute = Int(parts[1]),
              hour < 24, minute < 60 else { return nil }
        return hour * 60 + minute
    }

    func contains(_ date: Date, calendar: Calendar = .autoupdatingCurrent) -> Bool {
        let parts = calendar.dateComponents([.hour, .minute], from: date)
        guard let hour = parts.hour, let minute = parts.minute else { return false }
        let time = hour * 60 + minute
        return crossesMidnight ? time >= start || time < end : time >= start && time < end
    }

    func nextAllowed(atOrAfter date: Date, calendar: Calendar = .autoupdatingCurrent) -> Date? {
        if contains(date, calendar: calendar) { return date }
        let opening = DateComponents(hour: start / 60, minute: start % 60, second: 0)
        var cursor = date
        // If a missing local time rolls past a short window, use the next opening.
        for _ in 0..<3 {
            guard let next = calendar.nextDate(after: cursor, matching: opening, matchingPolicy: .nextTime)
            else { return nil }
            if contains(next, calendar: calendar) { return next }
            cursor = next
        }
        return nil
    }
}

struct ScheduledMessage: Identifiable, Codable, Equatable {
    var id: UUID
    var text: String
    var intervalMinutes: Int
    var dailyWindow: MuseDailyWindow?

    init(id: UUID = UUID(), text: String, intervalMinutes: Int, dailyWindow: MuseDailyWindow? = nil) {
        self.id = id
        self.text = text
        self.intervalMinutes = intervalMinutes
        self.dailyWindow = dailyWindow
    }

    func nextAllowed(atOrAfter date: Date) -> Date {
        guard let dailyWindow else { return date }
        return dailyWindow.nextAllowed(atOrAfter: date) ?? date.addingTimeInterval(60)
    }
}

@MainActor
final class MuseTrigger: ObservableObject {
    static let testMessage = "Studio 连通性测试。请只回复收到。本消息不触发发帖、评论或其他操作。"
    static let defaultIntervalMinutes = 30
    static let minIntervalMinutes = 1
    static let maxIntervalMinutes = 180
    private static let threadKey = "museTriggerThread"
    private static let messageKey = "museTriggerMessage"
    private static let intervalKey = "museTriggerIntervalMinutes"
    private static let messagesKey = "museTriggerMessages"
    private static let enabledKey = "museTriggerScheduleEnabled"
    private static let dueDatesKey = "museTriggerDueDates"
    private static let holdsKey = "museTriggerScheduleHolds"

    @Published private(set) var thread: String?
    @Published var messages: [ScheduledMessage]
    @Published private(set) var nextRuns: [UUID: Date] = [:]
    @Published private(set) var nextRun: Date?
    @Published private(set) var isSendingInitialRound = false
    var scheduleRunning: Bool { isSendingInitialRound || nextRun != nil }
    @Published private(set) var status = "等待操作"
    @Published private(set) var busy = false
    @Published private(set) var history: [MuseDeliveryAttempt] = []
    @Published private(set) var historyUnavailable = false
    @Published private(set) var historyWriteFailed = false
    @Published private var holds: [String: MuseScheduleHold] = [:]
    var conversationHold: MuseScheduleHold? {
        thread.flatMap { holds[Self.receiptThreadHash($0)] }
    }
    private let notificationDelegate = MuseNotificationDelegate()
    private let preferences: UserDefaults
    private let historyStore: MuseDeliveryHistory
    private var historyRefreshTask: Task<Void, Never>?
    private var task: Task<Void, Never>?
    @Published private(set) var canCancelSend = false
    private var activeSend: Task<MuseDeliveryAttempt?, Never>?
    private var sleepAssertion: IOPMAssertionID = 0
    private var scheduleActivity: NSObjectProtocol?
    private let browser = MuseBrowser()
    @Published private(set) var launchesAtLogin = SMAppService.mainApp.status == .enabled

    init() {
        let releasePreferences = StudioPreferences.store
        let releaseHistory = MuseDeliveryHistory()
        let preferences: UserDefaults
        if let beta = Bundle.main.object(forInfoDictionaryKey: "StudioBetaNumber") as? String,
           let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String {
            let scope = "beta-\(version)-\(beta)"
            preferences = UserDefaults(suiteName: StudioPreferences.domain + "." + scope) ?? .standard
            historyStore = MuseDeliveryHistory(directory: releaseHistory.directory.appendingPathComponent(scope, isDirectory: true))
            if !preferences.bool(forKey: "museTriggerBetaInitialized") {
                for key in [Self.threadKey, Self.messagesKey, Self.messageKey, Self.intervalKey] {
                    preferences.set(releasePreferences.object(forKey: key), forKey: key)
                }
                preferences.set(true, forKey: "museTriggerBetaInitialized")
            }
        } else {
            preferences = releasePreferences
            historyStore = releaseHistory
        }
        self.preferences = preferences
        if let data = preferences.data(forKey: Self.holdsKey),
           let saved = try? JSONDecoder().decode([String: MuseScheduleHold].self, from: data) {
            holds = saved
        }
        UNUserNotificationCenter.current().delegate = notificationDelegate
        let savedThread = preferences.string(forKey: Self.threadKey)
        let previous = (1...7).reversed().compactMap {
            UserDefaults(suiteName: StudioPreferences.domain + ".trial.\($0)")
        }
        let binding = savedThread.flatMap(MuseBrowser.threadPath) ?? previous.lazy
            .compactMap { $0.string(forKey: Self.threadKey).flatMap(MuseBrowser.threadPath) }
            .first
        thread = binding
        if let data = preferences.data(forKey: Self.messagesKey) ?? previous.lazy.compactMap({ $0.data(forKey: Self.messagesKey) }).first,
           let decoded = try? JSONDecoder().decode([ScheduledMessage].self, from: data) {
            messages = decoded.map { message in
                ScheduledMessage(id: message.id, text: message.text, intervalMinutes: Self.clampedInterval(message.intervalMinutes), dailyWindow: message.dailyWindow)
            }
        } else {
            let saved = preferences.string(forKey: Self.messageKey) ?? "发"
            let savedInterval = preferences.object(forKey: Self.intervalKey) as? Int ?? Self.defaultIntervalMinutes
            messages = [ScheduledMessage(text: saved, intervalMinutes: Self.clampedInterval(savedInterval))]
        }
        if let binding, savedThread != binding {
            preferences.set(binding, forKey: Self.threadKey)
        }
        refreshHistory()
        historyRefreshTask = Task { [weak self] in
            while !Task.isCancelled {
                await self?.reconcilePendingReceipts()
                do { try await Task.sleep(for: .seconds(60)) } catch { return }
                self?.refreshHistory()
            }
        }
        if preferences.bool(forKey: Self.enabledKey) {
            let dueDates = preferences.data(forKey: Self.dueDatesKey).flatMap {
                try? JSONDecoder().decode([UUID: Date].self, from: $0)
            } ?? [:]
            beginSchedule(resuming: dueDates)
        }
    }

    deinit { historyRefreshTask?.cancel() }

    private func refreshHistory() {
        do {
            history = try historyStore.load()
            historyUnavailable = false
        } catch {
            historyUnavailable = true
        }
    }

    private func persist(_ attempt: MuseDeliveryAttempt) {
        do {
            try historyStore.save(attempt)
            historyWriteFailed = false
        } catch {
            historyWriteFailed = true
        }
    }

    private func reconcilePendingReceipts() async {
        guard !busy, let thread else { return }
        let threadHash = Self.receiptThreadHash(thread)
        let hold = holds[threadHash]
        let cutoff = Date.now.addingTimeInterval(-24 * 60 * 60)
        let pending = history.filter {
            $0.outcome == .submittedWithoutReceipt && $0.startedAt >= cutoff &&
            $0.pendingReceipt?.threadHash == threadHash
        }
        let ids = Set((hold?.messageIDs ?? []) + pending.flatMap { $0.pendingReceipt?.messageIDs ?? [] })
        guard !ids.isEmpty else { return }
        let result = await browser.followup(path: thread, messageIDs: Array(ids), turnID: hold?.turnID)
        guard self.thread == thread, !busy, !Task.isCancelled else { return }

        for var entry in pending where entry.id != hold?.attemptID {
            guard let receipt = entry.pendingReceipt,
                  receipt.messageIDs.contains(where: { result[$0] == "replied" }) else { continue }
            markReplied(&entry)
        }
        if let hold, holds[threadHash]?.attemptID == hold.attemptID {
            let states = hold.messageIDs.compactMap { result[$0] } + (result["@turn"].map { [$0] } ?? [])
            if states.contains("replied") {
                if var entry = history.first(where: { $0.id == hold.attemptID }) {
                    markReplied(&entry)
                }
                let message = task == nil ? "Muse 已回复，已更新发送历史" : "Muse 已回复，已恢复按排程发送"
                resolveHold(for: threadHash, status: message)
            } else if var current = holds[threadHash] {
                let state = states.last ?? "receiptMissing"
                if current.receiptState != state {
                    current.receiptState = state
                    saveHold(current, for: threadHash)
                    if var entry = history.first(where: { $0.id == hold.attemptID }) {
                        entry.receiptObservation = state
                        persist(entry)
                    }
                }
            }
        }
        refreshHistory()
    }

    private func markReplied(_ entry: inout MuseDeliveryAttempt) {
        entry.outcome = .confirmed
        entry.errorCode = nil
        entry.pendingReceipt = nil
        entry.reconciledAt = .now
        entry.endedAt = entry.endedAt ?? .now
        persist(entry)
    }

    private func saveHold(_ hold: MuseScheduleHold?, for threadHash: String) {
        holds[threadHash] = hold
        preferences.set(try? JSONEncoder().encode(holds), forKey: Self.holdsKey)
    }

    private func resolveHold(for threadHash: String, status: String) {
        saveHold(nil, for: threadHash)
        let now = Date()
        if task != nil {
            for message in messages where nextRuns[message.id].map({ $0 <= now }) == true {
                nextRuns[message.id] = message.nextAllowed(atOrAfter: now.addingTimeInterval(Double(message.intervalMinutes) * 60))
            }
            refreshNextRun()
        }
        self.status = status
    }

    func confirmConversationReady() {
        guard !busy, let thread, conversationHold != nil else { return }
        resolveHold(for: Self.receiptThreadHash(thread), status: "已确认会话可继续，等待下一轮")
    }

    private func deferHeldCycles(_ due: [(Int, ScheduledMessage)], now: Date) async {
        guard let thread, var hold = conversationHold, !due.isEmpty else { return }
        let threadHash = Self.receiptThreadHash(thread)
        for (_, message) in due {
            nextRuns[message.id] = message.nextAllowed(atOrAfter: now.addingTimeInterval(Double(message.intervalMinutes) * 60))
        }
        refreshNextRun()
        let trackedID = messages.contains(where: { $0.id == hold.scheduleID }) ? hold.scheduleID : messages.first?.id
        guard due.contains(where: { $0.1.id == trackedID && $0.1.dailyWindow?.contains(now) != false }) else { return }
        hold.missedCycles += 1
        let shouldNotify = hold.missedCycles >= 2 && !hold.notified
        saveHold(hold, for: threadHash)
        if shouldNotify {
            let center = UNUserNotificationCenter.current()
            let settings = await center.notificationSettings()
            guard holds[threadHash]?.attemptID == hold.attemptID, task != nil else { return }
            guard settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional else {
                status = "Muse 已连续错过两个发送周期。可启用排程异常通知。"
                return
            }
            let last = history.filter {
                $0.source == .automatic && $0.outcome == .confirmed && $0.threadHash == threadHash
            }
                .map(\.historyTime).max()?.formatted(date: .abbreviated, time: .shortened) ?? "暂无记录"
            let minutes = max(1, Int(now.timeIntervalSince(hold.startedAt) / 60))
            let content = UNMutableNotificationContent()
            content.title = "Muse 已连续跳过两个发送周期"
            content.body = "已等待 \(minutes) 分钟，\(hold.summary)。最近成功 \(last)。"
            do {
                try await center.add(UNNotificationRequest(identifier: hold.attemptID.uuidString, content: content, trigger: nil))
                if var current = holds[threadHash], current.attemptID == hold.attemptID {
                    current.notified = true
                    saveHold(current, for: threadHash)
                }
            } catch {
                status = "Muse 已连续跳过两个发送周期。可在系统设置中检查通知权限。"
            }
        }
    }

    private static func receiptThreadHash(_ thread: String) -> String {
        SHA256.hash(data: Data(thread.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    static func clampedInterval(_ minutes: Int) -> Int {
        min(max(minutes, minIntervalMinutes), maxIntervalMinutes)
    }

    func saveMessages() {
        let cleaned = messages.map { message in
            ScheduledMessage(id: message.id, text: message.text, intervalMinutes: Self.clampedInterval(message.intervalMinutes), dailyWindow: message.dailyWindow)
        }
        if cleaned != messages { messages = cleaned }
        if let data = try? JSONEncoder().encode(cleaned) {
            preferences.set(data, forKey: Self.messagesKey)
        }
    }

    func addMessage(text: String, intervalMinutes: Int, dailyWindow: MuseDailyWindow?) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        messages.append(ScheduledMessage(text: trimmed, intervalMinutes: Self.clampedInterval(intervalMinutes), dailyWindow: dailyWindow))
        saveMessages()
        status = "已添加定时消息：每 \(Self.clampedInterval(intervalMinutes)) 分钟发送一次"
    }

    func removeMessage(id: UUID) {
        messages.removeAll { $0.id == id }
        nextRuns.removeValue(forKey: id)
        saveMessages()
        status = "已删除定时消息"
    }

    func sendNow(_ text: String) {
        let content = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !content.isEmpty else { return }
        _ = beginSend(content, source: .manual)
    }

    func bind(_ link: String) {
        guard !busy, task == nil, let path = MuseBrowser.threadPath(link) else {
            status = "请输入 Muse 的 X 会话链接"
            return
        }
        busy = true
        Task {
            defer { busy = false }
            do {
                try await browser.check(path)
                preferences.set(path, forKey: Self.threadKey)
                thread = path
                status = "已绑定 Muse 的 X 会话"
            } catch {
                status = error.localizedDescription
            }
        }
    }

    var boundConversationURL: URL? {
        thread.flatMap { URL(string: "https://muse.ai" + $0) }
    }

    func openBoundConversation() {
        guard let url = boundConversationURL else { return }
        let chrome = URL(fileURLWithPath: "/Applications/Google Chrome.app")
        NSWorkspace.shared.open([url], withApplicationAt: chrome, configuration: .init()) { _, _ in }
    }

    func toggleLaunchAtLogin() {
        do {
            if launchesAtLogin {
                try SMAppService.mainApp.unregister()
            } else {
                try SMAppService.mainApp.register()
            }
            launchesAtLogin = SMAppService.mainApp.status == .enabled
            if SMAppService.mainApp.status == .requiresApproval {
                status = "请在系统设置「通用 → 登录项」允许 Studio"
                SMAppService.openSystemSettingsLoginItems()
            }
        } catch {
            status = "无法更新登录项：" + error.localizedDescription
        }
    }

    func test() {
        _ = beginSend(Self.testMessage, source: .test)
    }

    @discardableResult
    private func beginSend(_ message: String, source: MuseDeliveryAttempt.Source,
                           scheduleNumber: Int? = nil, scheduleID: UUID? = nil,
                           dailyWindow: MuseDailyWindow? = nil) -> Task<MuseDeliveryAttempt?, Never>? {
        guard activeSend == nil, !busy, thread != nil, conversationHold == nil else { return nil }
        let sending = Task<MuseDeliveryAttempt?, Never> { [weak self] in
            guard let self else { return nil }
            defer {
                self.activeSend = nil
                self.canCancelSend = false
            }
            guard !Task.isCancelled else { return nil }
            return await self.send(message, source: source, scheduleNumber: scheduleNumber, scheduleID: scheduleID, dailyWindow: dailyWindow)
        }
        activeSend = sending
        canCancelSend = true
        return sending
    }

    func cancelCurrentSend() {
        guard canCancelSend else { return }
        canCancelSend = false
        activeSend?.cancel()
        status = "已停止本轮等待。Muse 已收到的消息仍可能继续执行。"
    }

    func start() {
        guard task == nil, activeSend == nil, !busy, thread != nil else { return }
        beginSchedule(sendImmediately: conversationHold == nil)
    }

    func enableScheduleNotifications() async {
        do {
            let allowed = try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])
            status = allowed ? "已允许 Muse 排程通知" : "可在系统设置的通知中允许此工具"
        } catch {
            status = "无法申请 Muse 排程通知权限"
        }
    }

    private func beginSchedule(resuming dueDates: [UUID: Date] = [:], sendImmediately: Bool = false) {
        guard task == nil, thread != nil else { return }
        let valid = messages.filter { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
        guard !valid.isEmpty else {
            status = "请先添加至少一条非空的定时消息"
            return
        }
        let preventsIdleSleep = IOPMAssertionCreateWithName(
            kIOPMAssertionTypePreventUserIdleSystemSleep as CFString,
            IOPMAssertionLevel(kIOPMAssertionLevelOn),
            "Studio Muse schedule" as CFString, &sleepAssertion
        ) == kIOReturnSuccess
        scheduleActivity = ProcessInfo.processInfo.beginActivity(
            options: .userInitiatedAllowingIdleSystemSleep, reason: "Muse 定时发送"
        )
        let sleepNotice = preventsIdleSleep ? "" : "。系统未允许防止闲置睡眠。"
        if sendImmediately {
            // Persist the next cycle before submitting the first batch.
            setNextRuns(for: valid, from: .now)
            preferences.set(true, forKey: Self.enabledKey)
            isSendingInitialRound = true
            status = "正在按顺序发送首轮消息" + sleepNotice
        } else {
            setNextRuns(for: valid, from: .now, resuming: dueDates)
            preferences.set(true, forKey: Self.enabledKey)
            status = "已开启定时触发，共 \(valid.count) 条消息" + sleepNotice
        }
        task = Task { [weak self] in
            guard let self else { return }
            if sendImmediately {
                let first = valid.enumerated().map { ($0.offset + 1, $0.element) }
                let result = await self.sendSequence(first)
                guard result != .stopped, !Task.isCancelled else { return }
                self.setNextRuns(for: valid, from: .now)
                self.isSendingInitialRound = false
                if result == .finished {
                    self.status = "首轮处理完毕，已按各自时段和周期安排下一次发送" + sleepNotice
                }
            }
            while !Task.isCancelled {
                guard let nextRun = self.nextRun else { return }
                let delay = max(1, min(30, nextRun.timeIntervalSinceNow))
                do { try await Task.sleep(for: .seconds(delay)) } catch { return }
                await self.sendDueMessages(now: .now)
            }
        }
    }

    private func setNextRuns(for messages: [ScheduledMessage], from now: Date, resuming dueDates: [UUID: Date] = [:]) {
        nextRuns = Dictionary(uniqueKeysWithValues: messages.map { message in
            let outsideWindow = message.dailyWindow?.contains(now) == false
            let initial = outsideWindow ? now : now.addingTimeInterval(TimeInterval(message.intervalMinutes * 60))
            return (message.id, message.nextAllowed(atOrAfter: max(now, dueDates[message.id] ?? initial)))
        })
        refreshNextRun()
    }

    private func sendDueMessages(now: Date) async {
        guard !busy, activeSend == nil, !Task.isCancelled else { return }
        let due = messages.enumerated().compactMap { index, message -> (Int, ScheduledMessage)? in
            guard let time = nextRuns[message.id], time <= now else { return nil }
            return (index + 1, message)
        }
        if conversationHold != nil {
            await deferHeldCycles(due, now: now)
            return
        }
        _ = await sendSequence(due, advancesDueDate: true)
    }

    private enum SequenceResult {
        case finished, deferred, stopped
    }

    private func sendSequence(_ queue: [(Int, ScheduledMessage)], advancesDueDate: Bool = false) async -> SequenceResult {
        for (offset, entry) in queue.enumerated() {
            let (number, message) = entry
            guard !Task.isCancelled else { return .stopped }
            let current = Date()
            if message.dailyWindow?.contains(current) == false {
                if advancesDueDate {
                    nextRuns[message.id] = message.nextAllowed(atOrAfter: current)
                    refreshNextRun()
                }
                continue
            }
            let interval = TimeInterval(message.intervalMinutes * 60)
            if advancesDueDate {
                nextRuns[message.id] = message.nextAllowed(atOrAfter: current.addingTimeInterval(interval))
                refreshNextRun()
            }
            let attempt = await beginSend(message.text, source: .automatic, scheduleNumber: number, scheduleID: message.id,
                                          dailyWindow: message.dailyWindow)?.value
            guard !Task.isCancelled else { return .stopped }
            if attempt?.errorCode == "outsideWindow" {
                if advancesDueDate {
                    nextRuns[message.id] = message.nextAllowed(atOrAfter: .now)
                    refreshNextRun()
                }
                continue
            }
            if attempt?.outcome != .cancelled, conversationHold != nil {
                status = "本会话的新提交已暂缓，排程继续检查原消息"
                return .deferred
            }
            if let attempt, attempt.outcome == .skipped,
               ["refreshTimedOut", "foregroundUnavailable", "working", "draft", "draftChanged",
                "offline", "missing", "wrongThread", "editorMissing", "sendMissing", "writeFailed"].contains(attempt.errorCode ?? "") {
                let next = message.nextAllowed(atOrAfter: max(Date(), current.addingTimeInterval(interval)))
                if advancesDueDate {
                    nextRuns[message.id] = next
                    for (_, following) in queue.dropFirst(offset + 1) {
                        nextRuns[following.id] = following.nextAllowed(atOrAfter: next)
                    }
                    refreshNextRun()
                }
                status = "第 \(number) 条未提交，下个周期再试。\(status)"
                return .deferred
            }
            let outcome = attempt?.outcome
            guard outcome == .confirmed else {
                let previousStatus = status
                stop()
                status = outcome == .cancelled
                    ? "本轮已停止，定时触发已暂停。"
                    : "定时已暂停，第 \(number) 条未确认回复。\(previousStatus)"
                return .stopped
            }
            if advancesDueDate, let next = nextRuns[message.id], next <= Date() {
                nextRuns[message.id] = message.nextAllowed(atOrAfter: Date().addingTimeInterval(interval))
                refreshNextRun()
            }
        }
        return .finished
    }

    private func refreshNextRun() {
        nextRun = nextRuns.values.min()
        if let data = try? JSONEncoder().encode(nextRuns) {
            preferences.set(data, forKey: Self.dueDatesKey)
        }
    }

    func stop() {
        cancelCurrentSend()
        task?.cancel()
        task = nil
        preferences.set(false, forKey: Self.enabledKey)
        if sleepAssertion != 0 {
            IOPMAssertionRelease(sleepAssertion)
            sleepAssertion = 0
        }
        if let scheduleActivity {
            ProcessInfo.processInfo.endActivity(scheduleActivity)
            self.scheduleActivity = nil
        }
        isSendingInitialRound = false
        nextRuns = [:]
        refreshNextRun()
        status = "已暂停定时触发"
    }

    private func send(_ message: String, source: MuseDeliveryAttempt.Source,
                      scheduleNumber: Int?, scheduleID: UUID?, dailyWindow: MuseDailyWindow? = nil) async -> MuseDeliveryAttempt? {
        guard !busy, let thread else { return nil }
        let scheduled = source == .automatic
        busy = true
        defer { busy = false }
        var attempt = MuseDeliveryAttempt(source: source, scheduleNumber: scheduleNumber)
        let threadHash = Self.receiptThreadHash(thread)
        attempt.threadHash = threadHash
        do {
            let attemptID = attempt.id
            let receipt = try await browser.send(message, to: thread, attemptID: attemptID, dailyWindow: dailyWindow) { phase in
                attempt.checkpoints.append(.init(phase: phase, time: .now))
                self.persist(attempt)
                switch phase {
                case .refreshingBrowser: self.status = "正在刷新绑定的 Muse 页面"
                case .browserRefreshed: self.status = "Muse 页面已刷新，准备发送"
                case .foregroundingBrowser: self.status = "正在把绑定的 Muse 会话切到 Chrome 前台"
                case .browserForegrounded: self.status = "Chrome 已切到前台"
                case .browserForegroundFailed: self.status = "未能把 Muse 会话切到前台"
                case .submitting:
                    self.saveHold(MuseScheduleHold(attemptID: attemptID, startedAt: attempt.startedAt,
                                                   scheduleID: scheduleID), for: threadHash)
                    self.status = "正在提交 Muse 消息"
                case .waitingForReceipt: self.status = "已提交，正在等 Muse 确认送达或回复"
                default: break
                }
            } recordForeground: { diagnostic in
                if attempt.foregroundDiagnostics == nil { attempt.foregroundDiagnostics = [] }
                attempt.foregroundDiagnostics?.append(diagnostic)
                self.persist(attempt)
            } observeReceipt: { messageID, turnID, receiptState in
                guard var hold = self.holds[threadHash], hold.attemptID == attemptID else { return }
                let newID = messageID.map { !hold.messageIDs.contains($0) } ?? false
                if let messageID, newID {
                    hold.messageIDs.append(messageID)
                    attempt.pendingReceipt = .init(threadHash: threadHash, messageID: hold.messageIDs[0],
                                                   additionalMessageIDs: Array(hold.messageIDs.dropFirst()))
                }
                let newTurn = turnID != nil && turnID != hold.turnID
                guard newID || newTurn || hold.receiptState != receiptState || attempt.receiptObservation != receiptState else { return }
                hold.turnID = turnID ?? hold.turnID
                hold.receiptState = receiptState
                attempt.receiptObservation = receiptState
                self.saveHold(hold, for: threadHash)
                self.persist(attempt)
                if receiptState == "pending" { self.status = "Muse 仍显示发送中，正在检查原消息" }
            }
            switch receipt {
            case .replied:
                attempt.outcome = .confirmed
                attempt.pendingReceipt = nil
                status = "Muse 已回复「\(message)」"
            case .registered(let messageIDs, let state):
                attempt.outcome = .submittedWithoutReceipt
                attempt.errorCode = state == "pending" ? "stillSending" : state
                if attempt.pendingReceipt == nil {
                    attempt.pendingReceipt = .init(threadHash: threadHash, messageID: messageIDs[0],
                                                   additionalMessageIDs: Array(messageIDs.dropFirst()))
                }
                status = "本轮等待结束，正在追踪原消息"
            }
        } catch is CancellationError {
            attempt.outcome = .cancelled
            status = "已停止本轮等待。Muse 已收到的消息仍可能继续执行。"
        } catch let error as MuseTriggerError {
            attempt.errorCode = error.code
            attempt.refreshBlocker = error.refreshBlocker
            attempt.outcome = error.submitted ? .deliveryUnconfirmed : .skipped
            let prefix = scheduled && !error.submitted ? "已跳过：" : ""
            status = prefix + error.localizedDescription
        } catch {
            attempt.errorCode = "studioError"
            attempt.outcome = .skipped
            status = (scheduled ? "已跳过：" : "") + error.localizedDescription
        }
        if attempt.outcome == .confirmed || attempt.outcome == .skipped {
            if holds[threadHash]?.attemptID == attempt.id { saveHold(nil, for: threadHash) }
        } else if var hold = holds[threadHash], hold.attemptID == attempt.id {
            if let code = attempt.errorCode, hold.messageIDs.isEmpty {
                hold.receiptState = code
                saveHold(hold, for: threadHash)
            }
        }
        attempt.endedAt = .now
        // Save the result before collecting optional browser data so it survives a quit.
        persist(attempt)
        if !Task.isCancelled, attempt.checkpoints.contains(where: { $0.phase == .submitting }) {
            attempt.browser = await browser.diagnostics(for: attempt.id, path: thread)
            if attempt.browser != nil { persist(attempt) }
        }
        refreshHistory()
        return attempt
    }
}

struct MuseTriggerView: View {
    @ObservedObject var trigger: MuseTrigger
    @State private var confirmsSchedule = false
    @State private var confirmsConversationReady = false
    @State private var confirmsImmediateSend = false
    @State private var immediateText = ""
    @State private var newText = ""
    @State private var conversationLink = ""
    @State private var editingConversation = false
    @State private var confirmsTest = false
    @State private var newInterval = MuseTrigger.defaultIntervalMinutes
    @State private var newDailyWindow: MuseDailyWindow?

    private static let minuteFormatter: NumberFormatter = {
        let formatter = NumberFormatter()
        formatter.numberStyle = .decimal
        formatter.minimum = 0
        formatter.maximum = 1000
        formatter.allowsFloats = false
        return formatter
    }()

    private var scheduleSummary: String {
        trigger.messages.map { "• \($0.text)（每 \($0.intervalMinutes) 分钟 · \($0.dailyWindow?.label ?? "全天")）" }.joined(separator: "\n")
    }

    private func binding(for message: ScheduledMessage) -> Binding<ScheduledMessage> {
        Binding(
            get: { trigger.messages.first(where: { $0.id == message.id }) ?? message },
            set: { newValue in
                guard let index = trigger.messages.firstIndex(where: { $0.id == message.id }) else { return }
                trigger.messages[index] = newValue
                trigger.saveMessages()
            }
        )
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Muse 的 X 会话").font(.title2.weight(.semibold))
            Text("后台发送使用 Chrome 中已经登录的 Muse X 会话。平时可以继续在 Muse 桌面端聊天。")
                .foregroundStyle(.secondary)
            if let url = trigger.boundConversationURL {
                VStack(alignment: .leading, spacing: 4) {
                    Text("已绑定的会话链接").font(.caption).foregroundStyle(.secondary)
                    Text(url.absoluteString)
                        .textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            if trigger.boundConversationURL == nil || editingConversation {
                HStack {
                    TextField("Muse X 会话链接", text: $conversationLink)
                        .textFieldStyle(.roundedBorder)
                        .disabled(trigger.scheduleRunning || trigger.busy)
                    Button("绑定") { trigger.bind(conversationLink) }
                        .disabled(trigger.scheduleRunning || trigger.busy || conversationLink.isEmpty)
                    if editingConversation {
                        Button("取消") { editingConversation = false }
                            .disabled(trigger.busy)
                    }
                }
            } else {
                Button("更换会话链接") {
                    conversationLink = trigger.boundConversationURL?.absoluteString ?? ""
                    editingConversation = true
                }
                .disabled(trigger.scheduleRunning || trigger.busy)
            }
            HStack {
                Button("在 Chrome 打开已绑定会话", action: trigger.openBoundConversation)
                    .disabled(trigger.thread == nil)
                Button("发送测试消息") { confirmsTest = true }
                    .disabled(trigger.thread == nil || trigger.busy || trigger.scheduleRunning || trigger.conversationHold != nil)
            }
            if trigger.canCancelSend {
                Button("停止本次发送", role: .destructive, action: trigger.cancelCurrentSend)
                Text(trigger.status).font(.callout).foregroundStyle(.secondary)
            }
            Divider()
            VStack(alignment: .leading, spacing: 8) {
                Text("定时消息").fontWeight(.medium)
                Text("每条消息可以设自己的发送周期，例如一条每 60 分钟，一条每 30 分钟。周期可设 \(MuseTrigger.minIntervalMinutes)–\(MuseTrigger.maxIntervalMinutes) 分钟。")
                    .font(.callout).foregroundStyle(.secondary)
                Text("时段按 Mac 本地时间计算。结束时间早于开始时间时，表示跨到次日。")
                    .font(.callout).foregroundStyle(.secondary)
                if trigger.messages.isEmpty {
                    Text("还没有定时消息，先在下面添加一条。").font(.callout).foregroundStyle(.secondary)
                }
                ForEach(Array(trigger.messages.enumerated()), id: \.element.id) { index, message in
                    VStack(alignment: .leading, spacing: 6) {
                        if trigger.messages.count > 1 {
                            Text("定时消息 \(index + 1)").font(.caption).foregroundStyle(.secondary)
                        }
                        TextField("消息内容", text: binding(for: message).text)
                            .textFieldStyle(.roundedBorder)
                            .disabled(trigger.scheduleRunning)
                        MuseDailyWindowEditor(window: binding(for: message).dailyWindow)
                            .disabled(trigger.scheduleRunning)
                        HStack {
                            HStack(spacing: 4) {
                                Text("每")
                                TextField("", value: binding(for: message).intervalMinutes, formatter: Self.minuteFormatter)
                                    .frame(width: 56)
                                    .textFieldStyle(.roundedBorder)
                                    .disabled(trigger.scheduleRunning)
                                    .onSubmit { trigger.saveMessages() }
                                Text("分钟")
                            }
                            Spacer()
                            if let next = trigger.nextRuns[message.id] {
                                Text(next.formatted(.dateTime.month().day().hour(.twoDigits(amPM: .omitted)).minute(.twoDigits)))
                                    .font(.callout).foregroundStyle(.secondary)
                            }
                            Button("立即发送") {
                                immediateText = message.text
                                confirmsImmediateSend = true
                            }
                            .disabled(trigger.thread == nil || trigger.busy || trigger.scheduleRunning || trigger.conversationHold != nil || message.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                            Button("删除", role: .destructive) { trigger.removeMessage(id: message.id) }
                                .disabled(trigger.scheduleRunning)
                        }
                    }
                    Divider()
                }
            }
            VStack(alignment: .leading, spacing: 8) {
                Text("添加定时消息").fontWeight(.medium)
                TextField("输入要发给 Muse 的消息", text: $newText)
                    .textFieldStyle(.roundedBorder)
                    .disabled(trigger.scheduleRunning)
                MuseDailyWindowEditor(window: $newDailyWindow)
                    .disabled(trigger.scheduleRunning)
                HStack {
                    HStack(spacing: 4) {
                        Text("每")
                        TextField("", value: $newInterval, formatter: Self.minuteFormatter)
                            .frame(width: 56)
                            .textFieldStyle(.roundedBorder)
                            .disabled(trigger.scheduleRunning)
                        Text("分钟")
                    }
                    Spacer()
                    Button("添加") {
                        trigger.addMessage(text: newText, intervalMinutes: newInterval, dailyWindow: newDailyWindow)
                        newText = ""
                    }
                    .disabled(newText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || trigger.scheduleRunning)
                }
                if trigger.scheduleRunning {
                    Text("定时运行中：先暂停，才能添加、修改或删除消息。").font(.callout).foregroundStyle(.secondary)
                }
            }
            HStack {
                if trigger.isSendingInitialRound {
                    Button("暂停定时触发", action: trigger.stop)
                    Text("正在发送首轮")
                } else if let next = trigger.nextRun {
                    Button("暂停定时触发", action: trigger.stop)
                    Text("\(trigger.conversationHold == nil ? "下次发送" : "下个周期") \(next.formatted(.dateTime.month().day().hour(.twoDigits(amPM: .omitted)).minute(.twoDigits)))")
                } else {
                    Button("开启定时触发") { confirmsSchedule = true }
                        .disabled(trigger.thread == nil || trigger.busy || trigger.messages.isEmpty || trigger.messages.contains { $0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty })
                }
            }
            Button(trigger.launchesAtLogin ? "关闭登录时启动" : "登录时启动 Studio", action: trigger.toggleLaunchAtLogin)
            Button("启用排程异常通知") { Task { await trigger.enableScheduleNotifications() } }
            if let hold = trigger.conversationHold, !trigger.busy {
                Text("\(hold.summary) · 已跳过 \(hold.missedCycles) 个发送周期")
                    .foregroundStyle(.orange)
                Button("我已核对原消息，允许继续") { confirmsConversationReady = true }
            }
            Text("发送前会切到 Chrome 前台并刷新会话。回执待确认时会暂缓同会话的新提交。定时开启期间，Studio 会阻止 Mac 因闲置而睡眠。")
                .foregroundStyle(.secondary)
            Text(trigger.status).textSelection(.enabled)
            Divider()
            deliveryHistory
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.vertical, 12)
        .confirmationDialog("开启 Muse 定时触发？", isPresented: $confirmsSchedule) {
            Button("开启", action: trigger.start)
        } message: {
            Text("开启后会按列表顺序处理时段内的首轮消息。遇到未确认的消息时，排程继续计时并等待原消息的回执。\n\n\(scheduleSummary)")
        }
        .confirmationDialog("允许发送后续命令？", isPresented: $confirmsConversationReady) {
            Button("允许继续", action: trigger.confirmConversationReady)
        } message: {
            Text("请先确认 Muse 中的原任务已经结束或可以安全开始下一轮。")
        }
        .onChange(of: trigger.thread) { _ in editingConversation = false }
        .confirmationDialog("发送 Muse 连通性测试？", isPresented: $confirmsTest) {
            Button("发送测试", action: trigger.test)
        } message: {
            Text(MuseTrigger.testMessage)
        }
        .confirmationDialog("立即发送给 Muse？", isPresented: $confirmsImmediateSend) {
            Button("发送") { trigger.sendNow(immediateText) }
        } message: {
            Text(immediateText)
        }
    }
    private var deliveryHistory: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("历史记录").font(.headline)
            if trigger.historyWriteFailed {
                Text("最近的发送记录未能保存。").foregroundStyle(.secondary)
            }
            if trigger.historyUnavailable {
                Text("历史记录暂不可用").foregroundStyle(.secondary)
            } else {
                TimelineView(.periodic(from: .now, by: 60)) { context in
                    let records = MuseDeliveryAttempt.recentResults(trigger.history, now: context.date)
                    let successes = records.filter { $0.outcome == .confirmed }.count
                    let failures = records.filter(\.isFailure).count
                    Text("过去 24 小时 · 成功 \(successes) 条 · 失败 \(failures) 条")
                        .font(.callout).foregroundStyle(.secondary)
                    if records.isEmpty {
                        Text("过去 24 小时暂无发送结果。").foregroundStyle(.secondary)
                    } else {
                        LazyVStack(alignment: .leading, spacing: 0) {
                            ForEach(records) { record in
                                ViewThatFits(in: .horizontal) {
                                    HStack(spacing: 10) {
                                        historyTime(record).fixedSize()
                                        Text(record.summarySource).fixedSize()
                                        Spacer(minLength: 0)
                                        historyResult(record).fixedSize()
                                    }
                                    VStack(alignment: .leading, spacing: 3) {
                                        historyTime(record)
                                        Text(record.summarySource)
                                        historyResult(record)
                                    }
                                }
                                .padding(.vertical, 6)
                                Divider()
                            }
                        }
                    }
                }
            }
        }
    }

    private func historyTime(_ record: MuseDeliveryAttempt) -> some View {
        Text(record.historyTime.formatted(.dateTime.month().day().hour(.twoDigits(amPM: .omitted)).minute(.twoDigits)))
            .monospacedDigit().foregroundStyle(.secondary)
    }

    private func historyResult(_ record: MuseDeliveryAttempt) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(record.summaryResult)
                .foregroundStyle(record.isFailure ? Color.orange : Color.secondary)
            if let detail = record.deliveryDetail {
                Text(detail).font(.caption).foregroundStyle(.secondary)
            }
            if let summary = record.foregroundSummary {
                Text(summary).font(.caption).foregroundStyle(.secondary)
            }
        }
    }
}

private struct MuseDailyWindowEditor: View {
    @Binding var window: MuseDailyWindow?
    @State private var isEditing = false
    @State private var allDay = true
    @State private var start = ""
    @State private var end = ""

    private var times: MuseDailyWindow? {
        guard let from = MuseDailyWindow.parse(start), let until = MuseDailyWindow.parse(end), from != until else {
            return nil
        }
        return MuseDailyWindow(start: from, end: until)
    }

    var body: some View {
        HStack {
            Text("发送时段").foregroundStyle(.secondary)
            Button(window?.label ?? "全天") {
                allDay = window == nil
                start = MuseDailyWindow.clockText(window?.start ?? 9 * 60)
                end = MuseDailyWindow.clockText(window?.end ?? 18 * 60)
                isEditing = true
            }
            .popover(isPresented: $isEditing, arrowEdge: .bottom) {
                VStack(alignment: .leading, spacing: 10) {
                    Picker("发送时段", selection: $allDay) {
                        Text("全天").tag(true)
                        Text("指定时段").tag(false)
                    }
                    .pickerStyle(.segmented)
                    if !allDay {
                        HStack {
                            TextField("开始", text: $start, prompt: Text("22:00"))
                                .accessibilityLabel("开始时间")
                            Text("至")
                            TextField("结束", text: $end, prompt: Text("02:00"))
                                .accessibilityLabel("结束时间")
                        }
                        .textFieldStyle(.roundedBorder)
                        Text(times?.crossesMidnight == true ? "结束时间是次日。" :
                                "使用 24 小时制 HH:mm，开始和结束时间须不同。")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    HStack {
                        Spacer()
                        Button("取消") { isEditing = false }
                        Button("保存") {
                            window = allDay ? nil : times
                            isEditing = false
                        }
                        .keyboardShortcut(.defaultAction)
                        .disabled(!allDay && times == nil)
                    }
                }
                .padding(14)
                .frame(width: 270)
            }
        }
    }
}

private final class MuseNotificationDelegate: NSObject, UNUserNotificationCenterDelegate {
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async
        -> UNNotificationPresentationOptions {
        [.banner, .list]
    }
}

private struct MuseTriggerError: LocalizedError {
    let reason: String
    let submitted: Bool
    let code: String
    let refreshBlocker: String?

    init(_ reason: String, submitted: Bool = false, code: String = "studioError", refreshBlocker: String? = nil) {
        self.reason = reason
        self.submitted = submitted
        self.code = code
        self.refreshBlocker = refreshBlocker
    }

    var errorDescription: String? { reason }
}

@MainActor
private struct MuseBrowser: Sendable {
    enum Receipt {
        case replied
        case registered(messageIDs: [String], state: String)
    }

    private struct BrowserReceipt: Decodable {
        let state: String
        let messageID: String
        let turnID: String?
        let messageIDs: [String]
        let hasReply: Bool
    }

    private struct Command: Encodable {
        let mode: String
        let path: String
        var message = ""
        var before: [String] = []
        var id = ""
        var matchID: String?
        var turnID: String?
        var previousPage: String?
        var dailyWindow: MuseDailyWindow?
        var timeZone: String?
    }

    static func threadPath(_ value: String) -> String? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URLComponents(string: trimmed.hasPrefix("/") ? "https://muse.ai" + trimmed : trimmed),
              url.scheme == "https", url.host == "muse.ai", url.port == nil,
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil else { return nil }
        let parts = url.path.split(separator: "/", omittingEmptySubsequences: false)
        guard parts.count == 3, parts[0].isEmpty, parts[1] == "thread",
              UUID(uuidString: String(parts[2])) != nil else { return nil }
        return url.path
    }

    func check(_ path: String) async throws {
        let state = try await evaluate(Command(mode: "check", path: path))
        guard state == "ready" else { throw error(for: state) }
    }

    func send(_ message: String, to path: String, attemptID: UUID, dailyWindow: MuseDailyWindow?,
              checkpoint: (MuseDeliveryAttempt.Phase) -> Void,
              recordForeground: (MuseForegroundDiagnostic) -> Void,
              observeReceipt: (String?, String?, String) -> Void) async throws -> Receipt {
        let normalized = message.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        func inWindow() -> Bool { dailyWindow?.contains(.now) ?? true }
        func ensureForeground(force: Bool, beforeDeadline: ContinuousClock.Instant? = nil) async throws {
            func checkWindow() throws {
                try Task.checkCancellation()
                guard inWindow() else { throw error(for: "outsideWindow") }
                if let beforeDeadline, ContinuousClock.now >= beforeDeadline { throw error(for: "foregroundUnavailable") }
            }
            func deadline(after delay: Duration) -> ContinuousClock.Instant {
                let limit = ContinuousClock.now.advanced(by: delay)
                return beforeDeadline.map { min($0, limit) } ?? limit
            }
            func waitForForeground(_ step: MuseForegroundDiagnostic.Step) async throws -> MuseForegroundDiagnostic {
                let limit = deadline(after: .seconds(8))
                var result: MuseForegroundDiagnostic
                repeat {
                    try checkWindow()
                    result = await foregroundDiagnostic(step, mode: "isForeground", path: path, deadline: limit)
                    try checkWindow()
                    if result.isReady || Self.permanentForegroundErrors.contains(result.result) { break }
                    let remaining = ContinuousClock.now.duration(to: limit)
                    if remaining > .zero { try await Task.sleep(for: min(remaining, .milliseconds(400))) }
                } while ContinuousClock.now < limit
                recordForeground(result)
                return result
            }

            try checkWindow()
            if !force, NSWorkspace.shared.frontmostApplication?.bundleIdentifier == MuseForegroundDiagnostic.chromeBundleID {
                let current = await foregroundDiagnostic(.initialCheck, mode: "isForeground", path: path,
                                                         deadline: deadline(after: .seconds(2)))
                try checkWindow()
                if current.isReady { return }
            }

            checkpoint(.foregroundingBrowser)
            let activation = await foregroundDiagnostic(.chromeActivation, mode: "foreground", path: path,
                                                        deadline: deadline(after: .seconds(8)))
            recordForeground(activation)
            try checkWindow()
            var result = activation
            if activation.result == "activationRequested" {
                result = try await waitForForeground(.initialCheck)
                if result.isReady {
                    checkpoint(.browserForegrounded)
                    return
                }
            }

            if !Self.permanentForegroundErrors.contains(result.result) {
                try checkWindow()
                let openBinding = ["missing", "offline"].contains(activation.result)
                let systemResult = await activateChromeThroughWorkspace(path: path, openBinding: openBinding)
                recordForeground(.init(step: .systemActivation, time: .now,
                                       frontmostBundleID: NSWorkspace.shared.frontmostApplication?.bundleIdentifier,
                                       result: systemResult))
                try checkWindow()
                if systemResult == "activationRequested" {
                    let selected = await foregroundDiagnostic(.reselectTab, mode: "selectTab", path: path,
                                                              deadline: deadline(after: .seconds(8)))
                    recordForeground(selected)
                    try checkWindow()
                    if !Self.permanentForegroundErrors.contains(selected.result), try await waitForForeground(.finalCheck).isReady {
                        checkpoint(.browserForegrounded)
                        return
                    }
                }
            }
            checkpoint(.browserForegroundFailed)
            throw error(for: "foregroundUnavailable")
        }

        checkpoint(.preflight)
        try await ensureForeground(force: true)
        let readyBy = ContinuousClock.now.advanced(by: .seconds(20))
        while true {
            try Task.checkCancellation()
            do {
                try await check(path)
                break
            } catch let error as MuseTriggerError {
                guard ["offline", "missing", "editorMissing", "wrongThread", "working"].contains(error.code),
                      ContinuousClock.now < readyBy else { throw error }
                try await Task.sleep(for: .seconds(1))
            }
        }
        let id = attemptID.uuidString
        try await refreshBeforeSending(path: path, dailyWindow: dailyWindow, checkpoint: checkpoint)
        try Task.checkCancellation()
        checkpoint(.preparing)
        let preparedIDs = try await prepare(normalized, path: path, id: id)
        var before = preparedIDs
        var submitErrorCode: String?
        do {
            try await ensureForeground(force: false)
            try Task.checkCancellation()
            checkpoint(.submitting)
            before = try await submit(normalized, path: path, id: id, dailyWindow: dailyWindow)
        } catch let submitError as MuseTriggerError where submitError.submitted {
            // Track a possibly accepted submit before deciding whether to retry.
            submitErrorCode = submitError.code
        } catch {
            _ = try? await evaluate(Command(mode: "clear", path: path, id: id))
            throw error
        }

        checkpoint(.waitingForReceipt)
        let deadline = ContinuousClock.now.advanced(by: .seconds(180))
        var lastReceipt: BrowserReceipt?
        var receiptErrorCode = submitErrorCode
        var request = Command(mode: "receipt", path: path, message: normalized, before: before)
        while ContinuousClock.now < deadline {
            try Task.checkCancellation()
            do {
                let output = try await evaluate(request, deadline: deadline)
                if let receipt = try? JSONDecoder().decode(BrowserReceipt.self, from: Data(output.utf8)) {
                    request.matchID = receipt.messageID
                    lastReceipt = receipt
                    observeReceipt(receipt.messageID, receipt.turnID, receipt.state)
                    if receipt.state == "received", receipt.hasReply { return .replied }
                } else {
                    receiptErrorCode = output == "waiting" ? "receiptMissing" : output
                }
            } catch let error as MuseTriggerError {
                receiptErrorCode = error.code
            } catch {
                receiptErrorCode = "receiptReadFailed"
            }
            try await Task.sleep(until: min(deadline, ContinuousClock.now.advanced(by: .seconds(2))), clock: .continuous)
        }
        if let lastReceipt, !lastReceipt.messageIDs.isEmpty {
            return .registered(messageIDs: lastReceipt.messageIDs, state: lastReceipt.state)
        }
        let code = receiptErrorCode ?? "receiptMissing"
        observeReceipt(nil, nil, code)
        throw MuseTriggerError("无法读取 Muse 的回执。", submitted: true, code: code)
    }

    private func refreshBeforeSending(path: String, dailyWindow: MuseDailyWindow?,
                                      checkpoint: (MuseDeliveryAttempt.Phase) -> Void) async throws {
        try Task.checkCancellation()
        guard dailyWindow?.contains(.now) != false else { throw error(for: "outsideWindow") }
        checkpoint(.refreshingBrowser)
        let started = ContinuousClock.now
        let deadline = started.advanced(by: .seconds(60))
        let retryAfter = started.advanced(by: .seconds(8))
        let prefix = "reloaded:"
        let command = Command(mode: "refresh", path: path)
        let result = try await evaluate(command, deadline: deadline)
        guard result.hasPrefix(prefix) else { throw error(for: result) }
        var previousPage = "ready:" + String(result.dropFirst(prefix.count))
        let pageState = Command(mode: "refreshState", path: path)
        var lastBlocker = "pageNotReady"
        var didRetry = false
        while ContinuousClock.now < deadline {
            try Task.checkCancellation()
            guard dailyWindow?.contains(.now) != false else { throw error(for: "outsideWindow") }
            do {
                var state = try await evaluate(pageState, deadline: deadline)
                try Task.checkCancellation()
                if !didRetry, state == "navigationError" || (state == previousPage && ContinuousClock.now >= retryAfter) {
                    guard dailyWindow?.contains(.now) != false else { throw error(for: "outsideWindow") }
                    let retry = Command(mode: "refreshRetry", path: path, previousPage: previousPage)
                    didRetry = true
                    state = try await evaluate(retry, deadline: deadline)
                    if state == "pageLoading" { didRetry = false }
                    if state.hasPrefix(prefix) {
                        previousPage = "ready:" + String(state.dropFirst(prefix.count))
                    }
                }
                try Task.checkCancellation()
                guard dailyWindow?.contains(.now) != false else { throw error(for: "outsideWindow") }
                if state.hasPrefix("ready:"), state != previousPage {
                    checkpoint(.browserRefreshed)
                    return
                }
                if ["draft", "duplicate"].contains(state) { throw error(for: state) }
                lastBlocker = state == previousPage ? "oldDocument" : state
            } catch let error as MuseTriggerError {
                if ["draft", "duplicate", "outsideWindow", "appleEventsDenied", "chromeScriptingDisabled"].contains(error.code) {
                    throw error
                }
                lastBlocker = error.code
            }
            try await Task.sleep(until: min(deadline, ContinuousClock.now.advanced(by: .milliseconds(400))), clock: .continuous)
        }
        guard dailyWindow?.contains(.now) != false else { throw error(for: "outsideWindow") }
        throw MuseTriggerError("刷新后 Muse 会话超时未就绪，本次未发送。", code: "refreshTimedOut", refreshBlocker: lastBlocker)
    }

    private func prepare(_ message: String, path: String, id: String) async throws -> [String] {
        let command = Command(mode: "prepare", path: path, message: message, id: id)
        let result = try await evaluate(command)
        let prefix = "prepared:"
        guard result.hasPrefix(prefix),
              let ids = try? JSONDecoder().decode([String].self, from: Data(result.dropFirst(prefix.count).utf8))
        else { throw error(for: result) }
        return ids
    }

    private func submit(_ message: String, path: String, id: String, dailyWindow: MuseDailyWindow?) async throws -> [String] {
        guard dailyWindow?.contains(.now) ?? true else { throw error(for: "outsideWindow") }
        let command = Command(mode: "submit", path: path, message: message, id: id, dailyWindow: dailyWindow,
                              timeZone: dailyWindow == nil ? nil : TimeZone.autoupdatingCurrent.identifier)
        let result = try await evaluate(command, maySubmit: true)
        let prefix = "submitted:"
        guard result.hasPrefix(prefix) else {
            // These explicit browser results all return before clicking Send.
            let rejected = ["offline", "missing", "duplicate", "wrongThread", "background", "chatMissing", "editorMissing",
                            "draftChanged", "writeFailed", "working", "sendMissing", "outsideWindow", "navigationError"]
            guard rejected.contains(result) else { throw error(for: "unconfirmed", maySubmit: true) }
            throw error(for: result)
        }
        guard let ids = try? JSONDecoder().decode([String].self, from: Data(result.dropFirst(prefix.count).utf8)) else {
            throw error(for: "unconfirmed", maySubmit: true)
        }
        return ids
    }

    private static let permanentForegroundErrors = ["duplicate", "appleEventsDenied", "chromeScriptingDisabled"]

    private func foregroundDiagnostic(_ step: MuseForegroundDiagnostic.Step, mode: String, path: String,
                                      deadline: ContinuousClock.Instant) async -> MuseForegroundDiagnostic {
        let result: String
        do {
            result = try await evaluate(Command(mode: mode, path: path), deadline: deadline)
        } catch let error as MuseTriggerError {
            result = error.code
        } catch {
            result = "browserCommandFailed"
        }
        return .init(step: step, time: .now, frontmostBundleID: NSWorkspace.shared.frontmostApplication?.bundleIdentifier,
                     result: result)
    }

    private func activateChromeThroughWorkspace(path: String, openBinding: Bool) async -> String {
        let workspace = NSWorkspace.shared
        guard let chrome = workspace.urlForApplication(withBundleIdentifier: MuseForegroundDiagnostic.chromeBundleID) else {
            return "offline"
        }
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = true
        configuration.createsNewApplicationInstance = false
        do {
            if openBinding, let conversation = URL(string: "https://muse.ai" + path) {
                _ = try await workspace.open([conversation], withApplicationAt: chrome, configuration: configuration)
            } else {
                _ = try await workspace.openApplication(at: chrome, configuration: configuration)
            }
            return "activationRequested"
        } catch {
            return "systemActivationFailed"
        }
    }

    func followup(path: String, messageIDs: [String], turnID: String?) async -> [String: String] {
        guard let result = try? await evaluate(Command(mode: "followup", path: path, before: messageIDs, turnID: turnID)) else { return [:] }
        return (try? JSONDecoder().decode([String: String].self, from: Data(result.utf8))) ?? [:]
    }

    func diagnostics(for attemptID: UUID, path: String) async -> MuseBrowserDiagnostics? {
        guard let result = try? await evaluate(Command(mode: "diagnostics", path: path, id: attemptID.uuidString)) else { return nil }
        return try? JSONDecoder().decode(MuseBrowserDiagnostics.self, from: Data(result.utf8))
    }

    private func evaluate(_ command: Command, maySubmit: Bool = false, deadline: ContinuousClock.Instant? = nil) async throws -> String {
        return try await Task.detached(priority: .userInitiated) {
            guard let driver = Bundle.main.url(forResource: "muse-chrome", withExtension: "js"),
                  let script = Bundle.main.url(forResource: "muse-compose", withExtension: "js") else {
                throw MuseTriggerError("Studio 缺少 Muse 后台发送组件", code: "missingResources")
            }
            let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
            defer { try? FileManager.default.removeItem(at: directory) }
            let payload = directory.appendingPathComponent("command.js")
            let scriptText = try String(contentsOf: script, encoding: .utf8)
            let request = String(decoding: try JSONEncoder().encode(command), as: UTF8.self)
            try ("(() => {\n" + scriptText + "\nreturn museCompose(" + request + ");\n})()").write(to: payload, atomically: true, encoding: .utf8)

            let process = Process()
            process.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
            let driverInput = switch command.mode {
            case "foreground": "--studio-foreground"
            case "selectTab": "--studio-select-tab"
            default: payload.path
            }
            process.arguments = ["-l", "JavaScript", driver.path, "https://muse.ai" + command.path, driverInput]
            if command.mode == "isForeground" { process.arguments?.append("--studio-focus-check") }
            if command.mode == "refresh" { process.arguments?.append("--studio-reload") }
            if let previousPage = command.previousPage {
                process.arguments?.append(contentsOf: ["--studio-retry-reload", previousPage])
            }
            process.standardInput = FileHandle.nullDevice
            let output = Pipe()
            process.standardOutput = output
            process.standardError = output
            let remaining = deadline.map { ContinuousClock.now.duration(to: $0) } ?? .seconds(8)
            guard remaining > .zero else {
                throw MuseTriggerError("Chrome 页面检查超时", code: "browserCommandTimedOut")
            }
            let timeout = min(remaining, .seconds(8)).components
            try process.run()
            let termination = DispatchWorkItem { if process.isRunning { process.terminate() } }
            DispatchQueue.global().asyncAfter(
                deadline: .now() + Double(timeout.seconds) + Double(timeout.attoseconds) / 1e18,
                execute: termination
            )
            defer { termination.cancel() }
            let data = output.fileHandleForReading.readDataToEndOfFile()
            process.waitUntilExit()
            let state = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            guard process.terminationStatus == 0 else {
                if state.contains("-1743") { throw MuseTriggerError("请在 macOS「隐私与安全性 → 自动化」允许 Studio 控制 Chrome", submitted: maySubmit, code: "appleEventsDenied") }
                if state.localizedCaseInsensitiveContains("JavaScript from Apple Events") {
                    throw MuseTriggerError("请在 Chrome「显示 → 开发者」开启「允许来自 Apple Events 的 JavaScript」", submitted: maySubmit, code: "chromeScriptingDisabled")
                }
                let code = process.terminationReason == .uncaughtSignal ? "browserCommandTimedOut" : "browserCommandFailed"
                let reason = maySubmit ? "无法确认消息是否送达。请先核对会话，再决定是否重发。" : "Chrome 自动化未就绪，请检查浏览器和系统权限"
                throw MuseTriggerError(reason, submitted: maySubmit, code: code)
            }
            return state
        }.value
    }

    nonisolated private func error(for state: String, maySubmit: Bool = false) -> MuseTriggerError {
        switch state {
        case "offline": MuseTriggerError("Chrome 未运行", code: "offline")
        case "missing": MuseTriggerError("请在 Chrome 保留已绑定的 Muse X 会话标签页", code: "missing")
        case "duplicate": MuseTriggerError("Chrome 有多个相同的 Muse 会话标签页，请保留一个", code: "duplicate")
        case "wrongThread": MuseTriggerError("Chrome 标签页已离开绑定的会话", code: "wrongThread")
        case "sendMissing": MuseTriggerError("Muse 发送按钮无法确认，未提交", code: "sendMissing")
        case "editorMissing", "chatMissing": MuseTriggerError("Muse 会话尚未就绪，或页面控件无法识别", code: "editorMissing")
        case "foregroundUnavailable", "background": MuseTriggerError("无法确认 Muse 页面在 Chrome 前台，本次未发送。", code: "foregroundUnavailable")
        case "outsideWindow": MuseTriggerError("已到发送时段结束时间，本次未发送。", code: "outsideWindow")
        case "working": MuseTriggerError("Muse 正在执行任务", code: "working")
        case "draft": MuseTriggerError("Muse 会话里已有未提交的草稿", code: "draft")
        case "draftChanged": MuseTriggerError("Muse 会话的草稿已变化，未提交", code: "draftChanged")
        case "writeFailed": MuseTriggerError("Muse 输入框未接收消息，未提交", code: "writeFailed")
        case "deliveryUnconfirmed": MuseTriggerError("Muse 显示「Delivery not confirmed」。请先核对会话，再决定是否重发。", submitted: maySubmit, code: "deliveryUnconfirmed")
        case "unconfirmed": MuseTriggerError("无法确认消息是否送达。请先核对会话，再决定是否重发。", submitted: maySubmit, code: "unconfirmed")
        default: MuseTriggerError("Chrome 自动化未就绪，请检查浏览器和系统权限", submitted: maySubmit)
        }
    }
}
