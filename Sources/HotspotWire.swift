import Foundation

enum HotspotSchedule {
    static let intervalSeconds = 6 * 60 * 60
    static let interval: TimeInterval = TimeInterval(intervalSeconds)
    static let heartbeatSeconds = 30
    static let freshness: TimeInterval = 90
    static let label = "每 6 小时"
}

enum HotspotWireFiles {
    static let directory = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("Studio/AIHotspots", isDirectory: true)
    static let state = directory.appendingPathComponent("first-wire.json")
    static let pulse = directory.appendingPathComponent("first-wire.heartbeat")

    static func modification(_ url: URL) -> Date? {
        (try? FileManager.default.attributesOfItem(atPath: url.path)[.modificationDate]) as? Date
    }
    static let xCredential = directory.appendingPathComponent("x-bearer.token")

    static func load() -> HotspotWireState {
        (try? JSONDecoder().decode(HotspotWireState.self, from: Data(contentsOf: state))) ?? HotspotWireState()
    }

    static func readToken() -> String? {
        guard let raw = try? String(contentsOf: xCredential, encoding: .utf8) else { return nil }
        let token = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        return token.isEmpty ? nil : token
    }

    static func saveToken(_ input: String) throws {
        let token = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !token.isEmpty, token.count <= 4096, !token.contains(where: \.isWhitespace) else {
            throw CocoaError(.fileWriteInvalidFileName)
        }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let staging = directory.appendingPathComponent(".token-\(UUID())")
        defer { try? FileManager.default.removeItem(at: staging) }
        guard FileManager.default.createFile(atPath: staging.path, contents: Data(token.utf8),
                                             attributes: [.posixPermissions: 0o600]) else {
            throw CocoaError(.fileWriteUnknown)
        }
        if rename(staging.path, xCredential.path) != 0 { throw CocoaError(.fileWriteUnknown) }
    }

    static func deleteToken() throws {
        if FileManager.default.fileExists(atPath: xCredential.path) {
            try FileManager.default.removeItem(at: xCredential)
        }
    }
}

struct HotspotWireState: Codable, Sendable {
    struct DraftNotice: Codable, Sendable {
        let key: String
        let title: String
        let origin: String?
        let url: URL
        let detected: Date
    }

    var sources: [HotspotSource] = []
    var channels: [String: String] = [:]
    var notifications: [DraftNotice] = []
    var heartbeat: Date?
    var booted: Date?
}

private actor HotspotWireJournal {
    private var state: HotspotWireState
    private let booted = Date()
    private var primed = Set<String>()
    private var index: [String: HotspotSource]
    private var dirty = true
    private var lastSweep = Date.distantPast

    init() {
        var cache = HotspotWireFiles.load()
        index = Dictionary(cache.sources.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        cache.booted = booted
        cache.channels = [:]
        state = cache
    }

    func report(_ channel: String, _ status: String) {
        guard state.channels[channel] != status else { return }
        state.channels[channel] = status
        dirty = true
    }

    func ingest(_ sources: [HotspotSource], from channel: String, notify: Bool = false) {
        let now = Date()
        let wasPrimed = !primed.insert(channel).inserted
        for source in sources where source.published >= now.addingTimeInterval(-48 * 3600) {
            guard index[source.id] == nil else { continue }
            index[source.id] = source
            dirty = true
            guard notify, wasPrimed || (source.dayOnly != true && source.published >= booted),
                  source.published >= now.addingTimeInterval(source.dayOnly == true ? -36 * 3600 : -600) else { continue }
            let key = Self.noticeKey(source)
            let origin = source.originKey ?? source.id
            if !state.notifications.contains(where: { $0.key == key || $0.origin == origin }) {
                state.notifications.append(.init(key: key, title: source.title, origin: origin, url: source.url, detected: now))
            }
        }
    }

    static func noticeKey(_ source: HotspotSource) -> String {
        let title = source.title.folding(options: [.caseInsensitive, .widthInsensitive], locale: nil)
            .replacingOccurrences(of: #"[^\p{L}\p{N}]+"#, with: "", options: .regularExpression)
        return title.count > 12 ? title : source.id
    }

    func save() {
        let now = Date()
        if now.timeIntervalSince(lastSweep) >= 300 {
            let count = index.count
            index = index.filter { $0.value.observed >= now.addingTimeInterval(-3 * 86_400) }
            let oldAlerts = state.notifications.count
            state.notifications = Array(state.notifications.filter { $0.detected >= now.addingTimeInterval(-86_400) }.suffix(150))
            dirty = dirty || count != index.count || oldAlerts != state.notifications.count
            lastSweep = now
        }
        do {
            try FileManager.default.createDirectory(at: HotspotWireFiles.directory, withIntermediateDirectories: true)
            if dirty {
                state.sources = index.values.sorted { $0.observed > $1.observed }
                state.heartbeat = now
                try JSONEncoder().encode(state).write(to: HotspotWireFiles.state, options: .atomic)
                dirty = false
            }
            if FileManager.default.fileExists(atPath: HotspotWireFiles.pulse.path) {
                try FileManager.default.setAttributes([.modificationDate: now], ofItemAtPath: HotspotWireFiles.pulse.path)
            } else {
                try Data().write(to: HotspotWireFiles.pulse)
            }
        } catch {
            FileHandle.standardError.write(Data("无法写入热点扫描记录\n".utf8))
        }
    }
}

enum HotspotWire {
    static func run() async {
        let journal = HotspotWireJournal()
        await journal.report("扫描周期", HotspotSchedule.label)
        await journal.save()
        await withTaskGroup(of: Void.self) { work in
            work.addTask {
                while !Task.isCancelled {
                    await journal.save()
                    try? await Task.sleep(for: .seconds(HotspotSchedule.heartbeatSeconds))
                }
            }
            work.addTask {
                while !Task.isCancelled {
                    do {
                        try await PlatformHotBoards.refresh()
                    } catch {
                        FileHandle.standardError.write(Data("无法写入平台热榜记录\n".utf8))
                    }
                    try? await Task.sleep(for: .seconds(HotspotSchedule.heartbeatSeconds))
                }
            }
            work.addTask {
                while !Task.isCancelled {
                    await scanBatch(journal: journal)
                    await journal.save()
                    try? await Task.sleep(for: .seconds(HotspotSchedule.intervalSeconds))
                }
            }
        }
    }

    private static func scanBatch(journal: HotspotWireJournal) async {
        let now = Date()
        let since = now.addingTimeInterval(-48 * 3600)
        let started = now.formatted(.dateTime.month().day().hour().minute())
        await journal.report("本轮扫描", "正在扫描 · " + started)

        await withTaskGroup(of: Void.self) { work in
            work.addTask {
                await AIHotspotSources.scanPriority(now: now, since: since, quick: true) { result in
                    let channel = result.coverage.name
                    let sources = result.sources.map { row in
                        var row = row
                        if row.kind == .release { row.early = true }
                        return row
                    }
                    await journal.ingest(sources, from: channel)
                    await journal.report(channel, result.coverage.count == nil ? "暂不可用" : "已检查")
                }
            }
            work.addTask {
                await AIHotspotSources.scanPriority(now: now, since: since, quick: false) { result in
                    await journal.ingest(result.sources, from: result.coverage.name)
                    await journal.report(result.coverage.name, result.coverage.count == nil ? "暂不可用" : "已检查")
                }
            }
            work.addTask {
                do {
                    let result = try await AIHotspotSources.newestHN(seen: [], now: now)
                    await journal.ingest(result.1, from: "Hacker News · 最新帖")
                    await journal.report("Hacker News · 最新帖", "已检查")
                } catch {
                    await journal.report("Hacker News · 最新帖", "暂不可用")
                }
            }
            for page in HotspotReleasePages.pages {
                work.addTask {
                    do {
                        switch try await HotspotReleasePages.read(page, etag: nil, modified: nil, now: now) {
                        case .unchanged:
                            break
                        case .updated(let entries, _, _):
                            await journal.ingest(entries, from: page.name)
                        }
                        await journal.report(page.name, "已检查")
                    } catch {
                        await journal.report(page.name, "暂不可用")
                    }
                }
            }
        }

        let finished = Date().formatted(.dateTime.month().day().hour().minute())
        await journal.report("本轮扫描", "完成 · " + finished)
    }
}
