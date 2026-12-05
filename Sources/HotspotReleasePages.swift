import Foundation

enum HotspotReleasePages {
    struct Page: Sendable {
        let name: String
        let url: URL
        let publicURL: URL
        let format: Format
    }

    enum Format: Sendable { case markdown, headings, seedCards, datedLinks, anthropicNews }

    static let pages = [
        Page(name: "DeepSeek · 官方更新", url: URL(string: "https://api-docs.deepseek.com/zh-cn/updates/")!,
             publicURL: URL(string: "https://api-docs.deepseek.com/zh-cn/updates/")!, format: .headings),
        Page(name: "千问 · 模型更新", url: URL(string: "https://platform.qianwenai.com/docs/changelog/models.md")!,
             publicURL: URL(string: "https://platform.qianwenai.com/docs/changelog/models")!, format: .markdown),
        Page(name: "千问 · 平台变更", url: URL(string: "https://platform.qianwenai.com/docs/changelog/model-updates.md")!,
             publicURL: URL(string: "https://platform.qianwenai.com/docs/changelog/model-updates")!, format: .datedLinks),
        Page(name: "字节 Seed · 官方动态", url: URL(string: "https://seed.bytedance.com/zh/")!,
             publicURL: URL(string: "https://seed.bytedance.com/zh/")!, format: .seedCards),
        Page(name: "Anthropic · 官方动态", url: URL(string: "https://www.anthropic.com/news")!,
             publicURL: URL(string: "https://www.anthropic.com/news")!, format: .anthropicNews),
        Page(name: "Claude · API 更新", url: URL(string: "https://platform.claude.com/docs/en/release-notes/overview.md")!,
             publicURL: URL(string: "https://platform.claude.com/docs/en/release-notes/overview")!, format: .markdown),
        Page(name: "Gemini · API 更新", url: URL(string: "https://ai.google.dev/gemini-api/docs/changelog")!,
             publicURL: URL(string: "https://ai.google.dev/gemini-api/docs/changelog")!, format: .headings)
    ]

    enum Read {
        case unchanged
        case updated([HotspotSource], etag: String?, modified: String?)
    }

    static func read(_ page: Page, etag: String?, modified: String?, now: Date) async throws -> Read {
        var request = URLRequest(url: page.url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        request.setValue(etag, forHTTPHeaderField: "If-None-Match")
        request.setValue(modified, forHTTPHeaderField: "If-Modified-Since")
        let (bytes, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        if http.statusCode == 304 { return .unchanged }
        guard (200..<300).contains(http.statusCode), bytes.count < 3_000_000,
              let text = String(data: bytes, encoding: .utf8) else { throw URLError(.badServerResponse) }
        let entries = parse(text, page: page, now: now)
        guard !entries.isEmpty else { throw URLError(.cannotParseResponse) }
        return .updated(entries, etag: http.value(forHTTPHeaderField: "ETag"),
                        modified: http.value(forHTTPHeaderField: "Last-Modified"))
    }

    static func parse(_ text: String, page: Page, now: Date) -> [HotspotSource] {
        switch page.format {
        case .seedCards: return seedCards(text, page: page, now: now)
        case .datedLinks: return datedLinks(text, page: page, now: now)
        case .anthropicNews: return anthropicNews(text, page: page, now: now)
        case .markdown, .headings: break
        }
        let headings = page.format == .markdown ? markdownHeadings(text) : htmlHeadings(text)
        var day: Date?
        var rows = [HotspotSource]()
        var start: (String, String?)?
        var emittedForDay = false

        func append(_ label: String, anchor: String?, date: Date, url key: String? = nil) {
            guard var url = URLComponents(url: page.publicURL, resolvingAgainstBaseURL: false) else { return }
            url.queryItems = (url.queryItems ?? []) + [.init(name: "entry", value: key ?? (anchor ?? label))]
            url.fragment = anchor ?? slug(label)
            guard let address = url.url else { return }
            let title = label.hasPrefix(page.name.components(separatedBy: " · ").first ?? page.name)
                ? label : (page.name.components(separatedBy: " · ").first ?? page.name) + " · " + label
            rows.append(.init(title: title, url: address, publisher: page.name, kind: .release, published: date,
                              observed: now, detail: "官方更新日志", early: true, dayOnly: true))
        }

        for entry in headings {
            if let newDay = parseDay(entry.0, isEnglish: !page.name.hasPrefix("DeepSeek") && !page.name.hasPrefix("千问")) {
                if let day, let start, !emittedForDay { append("发布日志 · " + start.0, anchor: start.1, date: day) }
                day = newDay
                start = entry
                emittedForDay = false
                continue
            }
            guard let day, let start, entry.0.count > 2, entry.0.count < 180 else { continue }
            if page.name.hasPrefix("千问") {
                var url = URLComponents(url: page.publicURL, resolvingAgainstBaseURL: false)
                url?.fragment = slug(entry.0)
                // Mintlify anchors may repeat for a recurring model. A date keeps entries distinct.
                append(entry.0, anchor: url?.fragment, date: day, url: start.0 + " " + entry.0)
            } else {
                append(entry.0, anchor: entry.1, date: day)
            }
            emittedForDay = true
        }
        if let day, let start, !emittedForDay { append("发布日志 · " + start.0, anchor: start.1, date: day) }
        return rows
    }

    private static func datedLinks(_ text: String, page: Page, now: Date) -> [HotspotSource] {
        let pattern = #"(?m)^-\s*\[([^\]]+)\]\((/changelog/[^)]+)\)\s*[（(](20\d{2}年\d{1,2}月\d{1,2}日)[）)]"#
        return readLinks(text, pattern: pattern, page: page, now: now, english: false) { path in
            URL(string: "/docs" + path, relativeTo: page.publicURL)?.absoluteURL
        }
    }

    private static func anthropicNews(_ text: String, page: Page, now: Date) -> [HotspotSource] {
        let decoded = text.replacingOccurrences(of: "\\\"", with: "\"")
        let pattern = #""title":"([^"]+)","slug":\{"current":"([a-z0-9-]+)"\},"articleType":"news","publishedOn":"(20\d{2}-\d{2}-\d{2})""#
        return readLinks(decoded, pattern: pattern, page: page, now: now, english: true) { slug in
            page.publicURL.appendingPathComponent(slug)
        }
    }

    private static func readLinks(_ text: String, pattern: String, page: Page, now: Date, english: Bool,
                                  link: (String) -> URL?) -> [HotspotSource] {
        let matcher = try! NSRegularExpression(pattern: pattern)
        var seen = Set<URL>()
        return matcher.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { match in
            guard let title = Range(match.range(at: 1), in: text),
                  let path = Range(match.range(at: 2), in: text),
                  let date = Range(match.range(at: 3), in: text),
                  let published = parseDay(String(text[date]), isEnglish: english),
                  let url = link(String(text[path])), seen.insert(url).inserted else { return nil }
            return HotspotSource(title: String(text[title]), url: url, publisher: page.name,
                                 kind: .release, published: published, observed: now,
                                 detail: "官网动态", early: true, dayOnly: true)
        }
    }

    private static func seedCards(_ text: String, page: Page, now: Date) -> [HotspotSource] {
        let cards = try! NSRegularExpression(pattern: #"href="(/zh/blog/[^"]+)"[^>]*>(.*?)</a>"#,
                                             options: [.dotMatchesLineSeparators])
        var seen = Set<URL>()
        return cards.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { match in
            guard let urlRange = Range(match.range(at: 1), in: text), let body = Range(match.range(at: 2), in: text),
                  let url = URL(string: String(text[urlRange]), relativeTo: page.publicURL)?.absoluteURL else { return nil }
            let plain = text[body].replacingOccurrences(of: #"<[^>]+>"#, with: " ", options: .regularExpression)
            guard let dateRange = plain.range(of: #"20\d{2}\.\d{2}\.\d{2}"#, options: .regularExpression),
                  let day = parseDay(plain[dateRange].replacingOccurrences(of: ".", with: "-"), isEnglish: false) else { return nil }
            let title = plain[..<dateRange.lowerBound].trimmingCharacters(in: .whitespacesAndNewlines)
            guard !title.isEmpty, seen.insert(url).inserted else { return nil }
            return HotspotSource(title: title, url: url, publisher: page.name, kind: .release, published: day,
                                 observed: now, detail: "官网动态", early: true, dayOnly: true)
        }
    }

    private static func markdownHeadings(_ text: String) -> [(String, String?)] {
        text.split(separator: "\n").compactMap { line -> (String, String?)? in
            let line = line.trimmingCharacters(in: .whitespaces)
            if line.hasPrefix("<Update"), let start = line.range(of: #"\blabel\s*=\s*""#, options: .regularExpression),
               let end = line[start.upperBound...].firstIndex(of: "\"") {
                return (String(line[start.upperBound..<end]), nil)
            }
            guard let range = line.range(of: #"^#{2,4}\s+"#, options: .regularExpression) else { return nil }
            let label = String(line[range.upperBound...])
            return (label.replacingOccurrences(of: #"[\x60*_]"#, with: "", options: .regularExpression), slug(label))
        }
    }

    private static func htmlHeadings(_ text: String) -> [(String, String?)] {
        let regex = try! NSRegularExpression(pattern: #"<h[234]\b([^>]*)>(.*?)</h[234]>"#,
                                             options: [.caseInsensitive, .dotMatchesLineSeparators])
        return regex.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { match in
            guard let body = Range(match.range(at: 2), in: text), let attrs = Range(match.range(at: 1), in: text) else { return nil }
            let label = text[body].replacingOccurrences(of: #"<[^>]+>"#, with: "", options: .regularExpression)
                .replacingOccurrences(of: "&amp;", with: "&")
                .replacingOccurrences(of: "&#39;", with: "'")
                .replacingOccurrences(of: "\u{200B}", with: "")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let attrsText = String(text[attrs])
            let id = attrsText.range(of: #"\bid="[^"]+""#, options: .regularExpression).map {
                String(attrsText[$0].dropFirst(4).dropLast())
            }
            return (label, id)
        }
    }

    private static func parseDay(_ title: String, isEnglish: Bool) -> Date? {
        let normalized = title.replacingOccurrences(of: "时间:", with: "").trimmingCharacters(in: .whitespaces)
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.timeZone = TimeZone(identifier: isEnglish ? "America/Los_Angeles" : "Asia/Shanghai")
        let candidates = [
            (#"^\d{4}-\d{2}-\d{2}$"#, "yyyy-MM-dd"),
            (#"^\d{4}年\d{1,2}月\d{1,2}日$"#, "yyyy年M月d日"),
            (#"^[A-Z][a-z]+ \d{1,2}, \d{4}$"#, "MMMM d, yyyy"),
            (#"^[A-Z][a-z]+ \d{1,2}, \d{4}$"#, "MMM d, yyyy")
        ]
        for (regex, pattern) in candidates where normalized.range(of: regex, options: .regularExpression) != nil {
            format.dateFormat = pattern
            if let date = format.date(from: normalized) { return date }
        }
        return nil
    }

    private static func slug(_ label: String) -> String {
        label.lowercased().replacingOccurrences(of: #"[^\p{L}\p{N}]+"#, with: "-", options: .regularExpression)
            .trimmingCharacters(in: CharacterSet(charactersIn: "-"))
    }
}
