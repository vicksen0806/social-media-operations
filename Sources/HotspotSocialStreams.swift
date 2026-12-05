import Foundation

enum HotspotSocialStreams {
    typealias Report = @Sendable (HotspotSource?, String?) async -> Void

    private static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 45
        config.timeoutIntervalForResource = 86_400
        return URLSession(configuration: config)
    }()

    private struct SkyMessage: Decodable {
        let did: String
        let time_us: Int64
        let kind: String
        let commit: Commit?

        struct Commit: Decodable {
            let operation: String
            let collection: String
            let rkey: String
            let record: Record?
        }
        struct Record: Decodable {
            let text: String
            let createdAt: String
            let facets: [Facet]?
        }
        struct Facet: Decodable { let features: [Feature] }
        struct Feature: Decodable { let uri: String? }
    }

    static func bluesky(report: Report) async {
        let hosts = ["jetstream2.us-east.bsky.network", "jetstream2.us-west.bsky.network"]
        var cursor: Int64?
        var attempt = 0
        while !Task.isCancelled {
            var url = URLComponents()
            url.scheme = "wss"
            url.host = hosts[attempt % hosts.count]
            url.path = "/subscribe"
            url.queryItems = [.init(name: "wantedCollections", value: "app.bsky.feed.post")]
            if let cursor, Double(cursor) / 1_000_000 > Date().timeIntervalSince1970 - 300 {
                url.queryItems?.append(.init(name: "cursor", value: String(cursor)))
            }
            guard let address = url.url else { return }
            let socket = session.webSocketTask(with: address)
            socket.resume()
            let decoder = JSONDecoder()
            do {
                try await withTaskCancellationHandler {
                    while !Task.isCancelled {
                        let message = try await socket.receive()
                        let data: Data
                        switch message {
                        case .string(let value): data = Data(value.utf8)
                        case .data(let value): data = value
                        @unknown default: continue
                        }
                        if attempt != 0 || cursor == nil { await report(nil, "实时连接") }
                        attempt = 0
                        guard let message = try? decoder.decode(SkyMessage.self, from: data) else { continue }
                        cursor = message.time_us
                        guard let change = message.commit, change.operation == "create",
                              change.collection == "app.bsky.feed.post", let item = change.record,
                              isLaunch(item.text), let published = HotspotSource.date(item.createdAt) else { continue }
                        let now = Date()
                        guard published <= now.addingTimeInterval(60), published >= now.addingTimeInterval(-3600) else { continue }
                        var postURL = URLComponents()
                        postURL.scheme = "https"
                        postURL.host = "bsky.app"
                        postURL.path = "/profile/\(message.did)/post/\(change.rkey)"
                        if let link = postURL.url {
                            let origin = item.facets?.flatMap(\.features).compactMap(\.uri)
                                .compactMap(HotspotSource.uniqueOrigin).first
                            await report(.init(title: headline(item.text), url: link, publisher: "Bluesky",
                                               kind: .discussion, published: published, observed: now,
                                               detail: "", early: true, originLink: origin), nil)
                        }
                    }
                } onCancel: {
                    socket.cancel(with: .goingAway, reason: nil)
                }
            } catch {
                await report(nil, "连接中断 · 正在重试")
            }
            socket.cancel(with: .goingAway, reason: nil)
            attempt = min(attempt + 1, 6)
            try? await Task.sleep(for: .seconds(min(60, 3 * (1 << attempt))))
        }
    }

    private struct XRules: Decodable {
        let data: [Rule]?
        struct Rule: Decodable { let value: String; let tag: String? }
    }
    private struct XPost: Decodable {
        let data: Post?
        let includes: Included?
        let matching_rules: [Match]?
        struct Post: Decodable {
            let id: String
            let author_id: String
            let text: String
            let created_at: String
            let entities: Entities?
        }
        struct Entities: Decodable { let urls: [Entity]? }
        struct Entity: Decodable { let expanded_url: String?; let unwound_url: String? }
        struct Included: Decodable { let users: [User]? }
        struct User: Decodable { let id: String; let username: String }
        struct Match: Decodable { let tag: String? }
    }
    private struct XRuleFailure: Error { let code: Int }

    private static let trusted: Set<String> = [
        "openai", "anthropicai", "googlegemini", "googledeepmind", "huggingface", "mistralai",
        "deepseek_ai", "alibaba_qwen", "kimi_moonshot", "minimax_ai", "zai_org", "bytedance_seed",
        "claudeai", "chatgptapp", "xai", "vllm_project", "ollama", "comfyui", "cursor_ai", "perplexity_ai"
    ]
    private static let studioRules = [
        ("studio-wire-publishers", "(" + trusted.sorted().map { "from:" + $0 }.joined(separator: " OR ") + ") -is:retweet -is:reply"),
        ("studio-wire-english", #"("new model" OR "model release" OR "open weights" OR "AI demo" OR "new benchmark") (AI OR LLM OR Agent OR ChatGPT OR Claude OR Gemini OR DeepSeek OR Qwen OR GLM) -is:retweet -is:reply"#),
        ("studio-wire-chinese", #"(大模型 OR 智能体 OR AI模型 OR 人工智能 OR 千问 OR 豆包 OR DeepSeek OR 智谱 OR 可灵 OR 即梦) (发布 OR 首发 OR 上线 OR 开源 OR 公测 OR 实测 OR 演示) -is:retweet -is:reply"#)
    ]

    static func x(report: @escaping Report) async {
        var configured: String?
        var acceptedTags = Set<String>()
        var failures = 0
        while !Task.isCancelled {
            guard let token = HotspotWireFiles.readToken() else {
                configured = nil
                acceptedTags = []
                failures = 0
                await report(nil, "待配置 Bearer Token")
                try? await Task.sleep(for: .seconds(5))
                continue
            }
            if token != configured { failures = 0 }
            do {
                if token != configured {
                    acceptedTags = try await setupRules(token)
                    configured = token
                }
                let tags = acceptedTags
                try await withThrowingTaskGroup(of: Void.self) { tasks in
                    tasks.addTask { try await readX(token: token, tags: tags, report: report) }
                    tasks.addTask {
                        while !Task.isCancelled {
                            try await Task.sleep(for: .seconds(5))
                            if HotspotWireFiles.readToken() != token { return }
                        }
                    }
                    defer { tasks.cancelAll() }
                    _ = try await tasks.next()
                }
                failures = 0
            } catch let failure as XRuleFailure {
                failures += 1
                await report(nil, "接口返回 \(failure.code) · 等待重试")
            } catch {
                failures += 1
                await report(nil, "连接中断 · 正在重试")
            }
            let delay = failures > 0 ? min(60, 2 * (1 << min(5, failures))) : 1
            for _ in 0..<delay {
                if Task.isCancelled || HotspotWireFiles.readToken() != token { break }
                try? await Task.sleep(for: .seconds(1))
            }
        }
    }

    private static func setupRules(_ token: String) async throws -> Set<String> {
        let endpoint = URL(string: "https://api.x.com/2/tweets/search/stream/rules")!
        let current = try await rules(endpoint, token: token, additions: [])
        let byValue = Dictionary((current.data ?? []).compactMap { rule in rule.tag.map { (rule.value, $0) } },
                                 uniquingKeysWith: { first, _ in first })
        let additions = studioRules.filter { byValue[$0.1] == nil }.map { ["tag": $0.0, "value": $0.1] }
        if !additions.isEmpty { _ = try await rules(endpoint, token: token, additions: additions) }
        let verified = additions.isEmpty ? current : try await rules(endpoint, token: token, additions: [])
        let desired = Set(studioRules.map { $0.1 })
        let tags = Set((verified.data ?? []).filter { desired.contains($0.value) }.compactMap(\.tag))
        guard !tags.isEmpty else { throw XRuleFailure(code: 422) }
        return tags
    }

    private static func rules(_ url: URL, token: String, additions: [[String: String]]) async throws -> XRules {
        var request = URLRequest(url: url, timeoutInterval: 15)
        request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        if !additions.isEmpty {
            request.httpMethod = "POST"
            request.httpBody = try JSONEncoder().encode(["add": additions])
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await session.data(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else { throw XRuleFailure(code: status) }
        return try JSONDecoder().decode(XRules.self, from: data)
    }

    private static func readX(token: String, tags: Set<String>, report: Report) async throws {
        var url = URLComponents(string: "https://api.x.com/2/tweets/search/stream")!
        url.queryItems = [.init(name: "tweet.fields", value: "created_at,author_id,entities"),
                          .init(name: "expansions", value: "author_id"),
                          .init(name: "user.fields", value: "username")]
        var request = URLRequest(url: url.url!)
        request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        let (stream, response) = try await session.bytes(for: request)
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else { throw XRuleFailure(code: status) }
        await report(nil, "实时连接 · \(tags.count)/\(studioRules.count) 组规则")
        let decoder = JSONDecoder()
        for try await line in stream.lines {
            guard let message = try? decoder.decode(XPost.self, from: Data(line.utf8)),
                  let post = message.data,
                  message.matching_rules?.contains(where: { $0.tag.map(tags.contains) == true }) == true,
                  let date = HotspotSource.date(post.created_at),
                  let link = URL(string: "https://x.com/i/status/" + post.id) else { continue }
            let user = message.includes?.users?.first { $0.id == post.author_id }?.username
            let official = user.map { trusted.contains($0.lowercased()) } == true && isLaunch(post.text)
            let origin = post.entities?.urls?.compactMap { $0.unwound_url ?? $0.expanded_url }
                .compactMap(HotspotSource.uniqueOrigin).first
            await report(.init(title: headline(post.text), url: link, publisher: user.map { "X · @" + $0 } ?? "X",
                               kind: official ? .release : .discussion, published: date, observed: Date(),
                               detail: official ? "官方账号原帖" : "", early: true, originLink: origin), nil)
        }
        throw URLError(.networkConnectionLost)
    }

    static func isLaunch(_ text: String) -> Bool {
        let pattern = #"(?i)\b(releasing|released?|introducing|announc(?:e|ed|ing|ement)|launch(?:ed|ing)?|open.weights|now available|demo|rolling out|new model|benchmark|show hn|shipped)\b|发布|首发|上线|上線|开源|開源|演示|實測|实测|公测|公測|内测|推出"#
        return AIHotspotSources.isAI(text) && text.range(of: pattern, options: .regularExpression) != nil
    }

    private static func headline(_ text: String) -> String {
        let first = text.replacingOccurrences(of: #"https?://\S+"#, with: "", options: .regularExpression)
            .split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return first.isEmpty ? "新发布的帖子" : String(first.prefix(165))
    }
}
