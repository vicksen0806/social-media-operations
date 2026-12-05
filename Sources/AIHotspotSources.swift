import Foundation

struct HotspotSource: Codable, Sendable, Identifiable {
    enum Kind: String, Codable, Sendable {
        case release = "发布源"
        case discussion = "讨论"
        case trend = "搜索趋势"
        case report = "报道"
        case web = "网页"
    }

    let title: String
    let url: URL
    let publisher: String
    let kind: Kind
    let published: Date
    let observed: Date
    var detail: String = ""
    var comments: Int? = nil
    var points: Int? = nil
    var rank: Int? = nil
    var early: Bool? = nil
    var dayOnly: Bool? = nil
    var observedEarly: Date? = nil
    var originLink: URL? = nil

    var id: String { Self.canonical(url) }
    var originKey: String? { originLink.map(Self.canonical) }

    static func uniqueOrigin(_ value: String) -> URL? {
        guard let url = publicURL(value), let host = url.host, !["t.co", "bit.ly"].contains(host),
              url.path.split(separator: "/").last.map({ $0.count > 3 && !["blog", "news", "home", "releases", "updates"].contains(String($0)) }) == true else { return nil }
        return url
    }

    static func canonical(_ url: URL) -> String {
        var parts = URLComponents(url: url, resolvingAgainstBaseURL: false)
        parts?.scheme = "https"
        parts?.host = url.host?.lowercased().replacingOccurrences(of: "^www\\.", with: "", options: .regularExpression)
        if parts?.host == "twitter.com" || parts?.host == "mobile.twitter.com" { parts?.host = "x.com" }
        if parts?.host == "x.com",
           let path = parts?.path, let status = path.range(of: #"/status/\d+"#, options: .regularExpression) {
            parts?.path = "/i" + String(path[status])
            parts?.query = nil
        }
        parts?.fragment = nil
        if let query = parts?.queryItems {
            let kept = query.filter { item in
                !item.name.lowercased().hasPrefix("utm_") && !["ref", "fbclid", "gclid", "igshid"].contains(item.name.lowercased())
            }
            parts?.queryItems = kept.isEmpty ? nil : kept.sorted { $0.name < $1.name }
        }
        if let path = parts?.path, path.hasSuffix("/") { parts?.path = String(path.dropLast()) }
        return parts?.string ?? url.absoluteString
    }

    static func date(_ value: String) -> Date? {
        let iso = ISO8601DateFormatter()
        if let date = iso.date(from: value) { return date }
        iso.formatOptions.insert(.withFractionalSeconds)
        if let date = iso.date(from: value) { return date }
        let rss = DateFormatter()
        rss.locale = Locale(identifier: "en_US_POSIX")
        rss.timeZone = TimeZone(secondsFromGMT: 0)
        for pattern in ["EEE, dd MMM yyyy HH:mm:ss Z", "EEE, dd MMM yyyy HH:mm:ss zzz", "yyyy-MM-dd"] {
            rss.dateFormat = pattern
            if let date = rss.date(from: value) { return date }
        }
        return nil
    }

    static func publicURL(_ string: String) -> URL? {
        guard let url = URL(string: string), ["https", "http"].contains(url.scheme ?? ""),
              let host = url.host, host.contains("."), url.user == nil, url.password == nil else { return nil }
        return url
    }
}

struct HotspotCoverage: Codable, Sendable, Identifiable {
    let name: String
    let count: Int?
    var incomplete = false
    var id: String { name }
}

enum AIHotspotSources {
    struct Result: Sendable {
        let coverage: HotspotCoverage
        let sources: [HotspotSource]
    }

    private struct Feed: Sendable {
        let name: String
        let address: String
        let kind: HotspotSource.Kind
        var filterAI = false
    }

    private struct HNStory: Decodable, Sendable {
        let id: Int
        let title: String
        let time: TimeInterval
        let url: String?
        let score: Int?
        let descendants: Int?
    }

    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 10
        config.timeoutIntervalForResource = 18
        config.httpMaximumConnectionsPerHost = 8
        return URLSession(configuration: config)
    }()

    private static var feeds: [Feed] {
        var entries = [
            Feed(name: "OpenAI", address: "https://openai.com/news/rss.xml", kind: .release),
            Feed(name: "Hugging Face", address: "https://huggingface.co/blog/feed.xml", kind: .release),
            Feed(name: "Google AI", address: "https://blog.google/innovation-and-ai/rss/", kind: .release, filterAI: true),
            Feed(name: "GitHub · Codex", address: "https://github.com/openai/codex/releases.atom", kind: .release),
            Feed(name: "GitHub · Claude Code", address: "https://github.com/anthropics/claude-code/releases.atom", kind: .release),
            Feed(name: "GitHub · Qwen Code", address: "https://github.com/QwenLM/qwen-code/releases.atom", kind: .release),
            Feed(name: "GitHub · llama.cpp", address: "https://github.com/ggml-org/llama.cpp/releases.atom", kind: .release),
            Feed(name: "GitHub · Ollama", address: "https://github.com/ollama/ollama/releases.atom", kind: .release),
            Feed(name: "GitHub · ComfyUI", address: "https://github.com/Comfy-Org/ComfyUI/releases.atom", kind: .release),
            Feed(name: "GitHub · Dify", address: "https://github.com/langgenius/dify/releases.atom", kind: .release),
            Feed(name: "GitHub · vLLM", address: "https://github.com/vllm-project/vllm/releases.atom", kind: .release),
            Feed(name: "GitHub · Gemini CLI", address: "https://github.com/google-gemini/gemini-cli/releases.atom", kind: .release),
            Feed(name: "GitHub · Transformers", address: "https://github.com/huggingface/transformers/releases.atom", kind: .release),
            Feed(name: "GitHub · DeepSeek", address: "https://github.com/deepseek-ai/DeepSeek-V3/releases.atom", kind: .release),
            Feed(name: "GitHub · GLM", address: "https://github.com/zai-org/GLM-5/releases.atom", kind: .release),
            Feed(name: "GitHub · Kimi CLI", address: "https://github.com/MoonshotAI/kimi-cli/releases.atom", kind: .release),
            Feed(name: "GitHub · MiniMax CLI", address: "https://github.com/MiniMax-AI/cli/releases.atom", kind: .release)
        ]
        for region in ["US", "GB", "HK", "TW", "SG"] {
            entries.append(Feed(name: "Google Trends · " + region,
                                address: "https://trends.google.com/trending/rss?geo=" + region,
                                kind: .trend, filterAI: true))
        }
        let queries = [
            ("中文 · 模型与产品", "大模型 OR AI模型 OR 人工智能 OR DeepSeek OR 豆包 OR 通义 OR 千问 OR Kimi OR 智谱", "CN", "zh-CN", "zh-Hans"),
            ("中文 · 工具与应用", "AI工具 OR 智能体 OR AI视频 OR AI编程 OR AI热点 OR 开源模型", "CN", "zh-CN", "zh-Hans"),
            ("中文 · 讨论与争议", "AI 发布 OR AI 实测 OR AI 刷屏 OR Agent 开源 OR AI 争议", "CN", "zh-CN", "zh-Hans"),
            ("中文 · 港台", "人工智慧 OR 生成式AI OR AI工具 OR AI模型 OR AI代理", "TW", "zh-TW", "zh-Hant"),
            ("英文 · 产品与模型", "AI model OR ChatGPT OR Claude OR Gemini OR AI announcement", "US", "en-US", "en"),
            ("英文 · 开源与工作流", "AI agent OR open source LLM OR AI demo OR AI coding OR AI video", "US", "en-US", "en"),
            ("英文 · 行业与讨论", "artificial intelligence OR AI controversy OR AI benchmark", "US", "en-US", "en")
        ]
        for (label, query, market, language, edition) in queries {
            var url = URLComponents(string: "https://news.google.com/rss/search")!
            url.queryItems = [
                .init(name: "q", value: query + " when:2d"),
                .init(name: "hl", value: language), .init(name: "gl", value: market),
                .init(name: "ceid", value: market + ":" + edition)
            ]
            entries.append(Feed(name: "资讯搜索 · " + label, address: url.string!, kind: .report, filterAI: true))
        }
        return entries
    }

    static func scanPriority(now: Date, since: Date, quick: Bool,
                             receive: @Sendable (Result) async -> Void) async {
        let selected = feeds.filter { quick ? $0.kind == .release : $0.kind != .release }
        await withTaskGroup(of: Result.self) { group in
            for feed in selected { group.addTask { await scan(feed, now: now, since: since) } }
            for await result in group { await receive(result) }
        }
    }

    static func newestHN(seen: Set<Int>, now: Date) async throws -> (Set<Int>, [HotspotSource]) {
        let endpoint = URL(string: "https://hacker-news.firebaseio.com/v0/newstories.json")!
        let ids = try JSONDecoder().decode([Int].self, from: await get(endpoint))
        let pending = ids.prefix(80).filter { !seen.contains($0) }
        return await withTaskGroup(of: HNStory?.self) { group in
            for id in pending {
                group.addTask {
                    let url = URL(string: "https://hacker-news.firebaseio.com/v0/item/\(id).json")!
                    guard let data = try? await get(url) else { return nil }
                    return try? JSONDecoder().decode(HNStory.self, from: data)
                }
            }
            var checked = Set<Int>()
            var rows = [HotspotSource]()
            for await story in group {
                guard let story else { continue }
                checked.insert(story.id)
                let path = story.url.flatMap(HotspotSource.publicURL)?.path ?? ""
                guard isAI(story.title + " " + path), now.timeIntervalSince1970 - story.time < 86_400 else { continue }
                let link = URL(string: "https://news.ycombinator.com/item?id=\(story.id)")!
                rows.append(.init(title: story.title, url: link, publisher: "Hacker News · 最新帖",
                                  kind: .discussion, published: Date(timeIntervalSince1970: story.time),
                                  observed: now, detail: "", comments: story.descendants,
                                  points: story.score, early: true))
            }
            return (checked.union(seen.intersection(Set(ids))), rows)
        }
    }

    static func scan(now: Date, since: Date) async -> [Result] {
        await withTaskGroup(of: Result.self) { group in
            for feed in feeds { group.addTask { await scan(feed, now: now, since: since) } }
            group.addTask { await hackerNews(now: now, since: since) }
            var results = [Result]()
            for await result in group { results.append(result) }
            return results.sorted { $0.coverage.name < $1.coverage.name }
        }
    }

    private static func get(_ url: URL) async throws -> Data {
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.setValue("Studio AI Headlines/1.0", forHTTPHeaderField: "User-Agent")
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
            throw URLError(.badServerResponse)
        }
        return data
    }

    private static func scan(_ feed: Feed, now: Date, since: Date) async -> Result {
        do {
            let data = try await get(URL(string: feed.address)!)
            let parser = HotspotFeedParser()
            let rows = try parser.read(data)
            let sources = rows.compactMap { row -> HotspotSource? in
                guard let date = HotspotSource.date(row.date), date >= since, date <= now.addingTimeInterval(1800),
                      !row.title.isEmpty, var url = HotspotSource.publicURL(row.link) else { return nil }
                let topic = feed.kind == .trend ? row.title : row.title + " " + row.description
                if feed.filterAI && !isAI(topic) { return nil }
                if feed.kind == .trend {
                    var trend = URLComponents(string: "https://trends.google.com/trends/explore")!
                    let region = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "geo" }?.value
                    trend.queryItems = [.init(name: "q", value: row.title), .init(name: "geo", value: region), .init(name: "date", value: "now 1-d")]
                    if let termURL = trend.url { url = termURL }
                }
                let suffix = " - " + row.publisher
                let cleanTitle = !row.publisher.isEmpty && row.title.hasSuffix(suffix)
                    ? String(row.title.dropLast(suffix.count)) : row.title
                let displayTitle = url.host == "github.com" ? feed.name + " · " + cleanTitle : cleanTitle
                return HotspotSource(title: displayTitle, url: url, publisher: row.publisher.isEmpty ? feed.name : row.publisher,
                                     kind: feed.kind, published: date, observed: now,
                                     detail: feed.kind == .trend ? row.traffic : "")
            }
            return Result(coverage: .init(name: feed.name, count: sources.count), sources: sources)
        } catch {
            return Result(coverage: .init(name: feed.name, count: nil), sources: [])
        }
    }

    private static func hackerNews(now: Date, since: Date) async -> Result {
        let name = "Hacker News"
        let root = URL(string: "https://hacker-news.firebaseio.com/v0")!
        let decoder = JSONDecoder()
        async let topData = get(root.appendingPathComponent("topstories.json"))
        async let bestData = get(root.appendingPathComponent("beststories.json"))
        async let newData = get(root.appendingPathComponent("newstories.json"))
        let top = (try? decoder.decode([Int].self, from: await topData)) ?? []
        let best = (try? decoder.decode([Int].self, from: await bestData)) ?? []
        let newest = (try? decoder.decode([Int].self, from: await newData)) ?? []
        guard !top.isEmpty || !best.isEmpty || !newest.isEmpty else {
            return Result(coverage: .init(name: name, count: nil), sources: [])
        }
        var seen = Set<Int>()
        let ids = (Array(top.prefix(55)) + Array(best.prefix(30)) + Array(newest.prefix(55))).filter { seen.insert($0).inserted }
        let ranks = Dictionary(uniqueKeysWithValues: top.prefix(55).enumerated().map { ($0.element, $0.offset + 1) })
        let result = await withTaskGroup(of: HNStory?.self) { group in
            for id in ids {
                group.addTask {
                    let address = root.appendingPathComponent("item/\(id).json")
                    guard let data = try? await get(address) else { return nil }
                    return try? JSONDecoder().decode(HNStory.self, from: data)
                }
            }
            var sources = [HotspotSource]()
            var read = 0
            for await story in group {
                guard let story else { continue }
                read += 1
                let date = Date(timeIntervalSince1970: story.time)
                let path = story.url.flatMap(HotspotSource.publicURL)?.path ?? ""
                guard date >= since, isAI(story.title + " " + path) else { continue }
                if let discussion = URL(string: "https://news.ycombinator.com/item?id=\(story.id)") {
                    sources.append(HotspotSource(title: story.title, url: discussion, publisher: name,
                                                 kind: .discussion, published: date, observed: now,
                                                 comments: story.descendants, points: story.score, rank: ranks[story.id]))
                }
                if let address = story.url.flatMap(HotspotSource.publicURL) {
                    sources.append(HotspotSource(title: story.title, url: address, publisher: address.host ?? name,
                                                 kind: .web, published: date, observed: now, detail: ""))
                }
            }
            return (read, sources)
        }
        return Result(coverage: .init(name: name, count: result.0 == 0 ? nil : result.1.count,
                                      incomplete: result.0 != ids.count || top.isEmpty || best.isEmpty || newest.isEmpty), sources: result.1)
    }

    static func isAI(_ text: String) -> Bool {
        let match = #"(?i)\b(ai|llms?|gpt(?:-?\d+)?|chatgpt|claude|anthropic|openai|deepseek|gemini|qwen|ollama|llama[.-]?cpp|codex|mistral|grok|hugging[ -]?face|comfyui|agentic|cursor|kimi|copilot|midjourney|nanobanana|notebooklm|n8n)\b|人工智能|人工智慧|大模型|生成式|智能體|智能体|深度求索|豆包|通義|通义|千問|千问|智譜|智谱|即梦|可灵|AI[\p{Han}]"#
        return text.range(of: match, options: .regularExpression) != nil
    }
}

private final class HotspotFeedParser: NSObject, XMLParserDelegate {
    struct Entry {
        var title = ""
        var link = ""
        var date = ""
        var publisher = ""
        var description = ""
        var traffic = ""
    }
    private var elements = [String]()
    private var content = ""
    private var entry: Entry?
    private var entries = [Entry]()
    private var isFeed = false

    func read(_ data: Data) throws -> [Entry] {
        let parser = XMLParser(data: data)
        parser.shouldResolveExternalEntities = false
        parser.delegate = self
        guard parser.parse(), isFeed else { throw URLError(.cannotParseResponse) }
        return entries
    }

    func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI: String?,
                qualifiedName: String?, attributes: [String: String]) {
        elements.append(name)
        content = ""
        if elements.count == 1 { isFeed = ["rss", "feed"].contains(name) }
        if name == "item" || name == "entry" { entry = Entry() }
        if name == "link", elements.dropLast().last == "entry",
           attributes["rel"] == "alternate" || attributes["rel"] == nil {
            if let href = attributes["href"] { entry?.link = href }
        }
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) { content += string }

    func parser(_ parser: XMLParser, foundCDATA data: Data) {
        if let value = String(data: data, encoding: .utf8) { content += value }
    }

    func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI: String?, qualifiedName: String?) {
        elements.removeLast()
        let value = content.trimmingCharacters(in: .whitespacesAndNewlines)
        if name == "item" || name == "entry" {
            if let entry { entries.append(entry) }
            entry = nil
        } else if elements.last == "item" || elements.last == "entry" {
            switch name {
            case "title": entry?.title = value
            case "link": if !value.isEmpty { entry?.link = value }
            case "pubDate", "published": entry?.date = value
            case "updated": if entry?.date.isEmpty == true { entry?.date = value }
            case "description", "summary": if !value.isEmpty { entry?.description += " " + value }
            case "source": entry?.publisher = value
            case "ht:approx_traffic": entry?.traffic = value
            default: break
            }
        } else if elements.last == "ht:news_item", name == "ht:news_item_title", !value.isEmpty {
            entry?.description += " " + value
        }
        content = ""
    }
}
