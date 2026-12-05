import Foundation
import Darwin

enum HotBoardPlatform: String, CaseIterable, Identifiable {
    case douyin, xiaohongshu, weibo

    var id: Self { self }
    var title: String {
        switch self {
        case .douyin: "抖音"
        case .xiaohongshu: "小红书"
        case .weibo: "微博"
        }
    }
    private var domain: String {
        switch self {
        case .douyin: "douyin.com"
        case .xiaohongshu: "xiaohongshu.com"
        case .weibo: "weibo.com"
        }
    }
    func accepts(_ url: URL) -> Bool {
        guard url.scheme == "https", let host = url.host, url.user == nil, url.password == nil else { return false }
        return host == domain || host.hasSuffix("." + domain)
    }
}

struct HotBoardEntry: Codable, Identifiable {
    let rank: Int
    let title: String
    let url: URL
    let tag: String?
    var id: Int { rank }
}

struct HotBoardState: Codable {
    struct Board: Codable {
        let fetchedAt: Date
        let items: [HotBoardEntry]
    }

    var boards: [String: Board] = [:]
    var current: Set<String> = []
    var checkedAt: Date?
}

enum PlatformHotBoards {
    private struct Feed: Decodable {
        struct Board: Decodable {
            let platform: String
            let ok: Bool
            let fetchedAt: String?
            let items: [HotBoardEntry]?

            private enum CodingKeys: String, CodingKey {
                case platform, ok, items
                case fetchedAt = "fetched_at"
            }
        }
        let boards: [Board]
    }

    static let source = URL(string: "https://github.com/solarhell/hot-search-crawler")!
    private static let liveURL = URL(string: "https://solarhell.github.io/hot-search-crawler/latest.json")!
    private static let archive = URL(string: "https://raw.githubusercontent.com/solarhell/hot-search-crawler/main/data/")!
    private static let directory = HotspotWireFiles.directory.deletingLastPathComponent()
        .appendingPathComponent("PlatformHotBoards", isDirectory: true)
    private static let cache = directory.appendingPathComponent("boards.json")

    static func load() -> HotBoardState {
        (try? JSONDecoder().decode(HotBoardState.self, from: Data(contentsOf: cache))) ?? HotBoardState()
    }

    // The app and the LaunchAgent share a cache. Only one process may refresh it at a time.
    static func refresh(force: Bool = false) async throws {
        let before = load().checkedAt
        guard force || Date().timeIntervalSince(before ?? .distantPast) >= HotspotSchedule.interval else { return }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let fd = open(directory.appendingPathComponent("refresh.lock").path, O_CREAT | O_RDWR, 0o600)
        guard fd >= 0 else { throw CocoaError(.fileWriteUnknown) }
        defer { close(fd) }
        while flock(fd, LOCK_EX | LOCK_NB) != 0 {
            guard errno == EWOULDBLOCK else { throw CocoaError(.fileWriteUnknown) }
            guard force else { return }
            try await Task.sleep(for: .milliseconds(250))
        }

        var state = load()
        if force, before != state.checkedAt { return }
        let now = Date()
        guard force || now.timeIntervalSince(state.checkedAt ?? .distantPast) >= HotspotSchedule.interval else { return }
        state.current.removeAll()
        let live = await fetch(liveURL, now: now)
        for (platform, board) in live {
            if merge(board, for: platform, into: &state), now.timeIntervalSince(board.fetchedAt) <= 2 * 3600 {
                state.current.insert(platform)
            }
        }
        if state.current.count < HotBoardPlatform.allCases.count {
            for (platform, board) in await fetch(archive.appendingPathComponent("latest-hourly.json"), now: now) {
                merge(board, for: platform, into: &state)
            }
        }
        if state.current.count < HotBoardPlatform.allCases.count {
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.timeZone = TimeZone(identifier: "Asia/Shanghai")
            formatter.dateFormat = "yyyy-MM-dd/HH"
            let calendar = Calendar(identifier: .gregorian)
            let currentHour = calendar.dateInterval(of: .hour, for: now)?.start ?? now
            for hour in 1...3 {
                try Task.checkCancellation()
                let hourStart = currentHour.addingTimeInterval(-Double(hour) * 3600)
                guard HotBoardPlatform.allCases.contains(where: {
                    !state.current.contains($0.rawValue) && (state.boards[$0.rawValue]?.fetchedAt ?? .distantPast) < hourStart
                }) else { break }
                let path = formatter.string(from: hourStart) + ".json"
                for (platform, board) in await fetch(archive.appendingPathComponent(path), now: now) {
                    merge(board, for: platform, into: &state)
                }
            }
        }
        try Task.checkCancellation()
        state.checkedAt = Date()
        try JSONEncoder().encode(state).write(to: cache, options: .atomic)
    }

    @discardableResult
    private static func merge(_ board: HotBoardState.Board, for platform: String, into state: inout HotBoardState) -> Bool {
        if let previous = state.boards[platform], previous.fetchedAt > board.fetchedAt { return false }
        state.boards[platform] = board
        return true
    }

    private static func fetch(_ url: URL, now: Date) async -> [String: HotBoardState.Board] {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        guard let (data, response) = try? await URLSession.shared.data(for: request),
              (response as? HTTPURLResponse)?.statusCode == 200,
              let feed = try? JSONDecoder().decode(Feed.self, from: data) else { return [:] }
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let fallback = ISO8601DateFormatter()
        var result: [String: HotBoardState.Board] = [:]
        for board in feed.boards where board.ok {
            guard let platform = HotBoardPlatform(rawValue: board.platform),
                  let stamp = board.fetchedAt, let date = iso.date(from: stamp) ?? fallback.date(from: stamp),
                  date <= now.addingTimeInterval(300) else { continue }
            var ranks = Set<Int>()
            let items = (board.items ?? []).filter {
                $0.rank > 0 && !$0.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                    && platform.accepts($0.url) && ranks.insert($0.rank).inserted
            }.sorted { $0.rank < $1.rank }
            guard !items.isEmpty else { continue }
            result[platform.rawValue] = HotBoardState.Board(fetchedAt: date, items: items)
        }
        return result
    }
}
