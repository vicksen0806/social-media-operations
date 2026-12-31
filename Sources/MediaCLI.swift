import AppKit

@MainActor enum MediaCLI {
    static let usage = """
    media launch info | archive | collect | stock | product | distribute
    media launch listing-images --offer ID --table FILE --folder DIR [--proof FILE.html] [--final] [--expected HASH]
    离线核对图序、规格与确认版本，按需生成本地审图页。
    media launch product return --id ID --review-token TOKEN
    media launch product images --project DIR --id ID [--execute]
    media launch verify-note DIR
    media stock URL [--submit | --submit-only | --supply-prices] [--execute]
    media product inspect [--id ID [--project DIR] | --article CODE | --project DIR]
    media product bind --project DIR --id ID --sku NAME=main-001.png [--sku ...] [--skip-sku NAME ...] [--replace]
    media product fill --project DIR [--execute]
    media product fill --id ID --project DIR --sku NAME=main-001.png [--sku ...] [--execute]
    media distribute DIR --target PLATFORM:first|second [--target ...] [--declare-ai] [--execute]
    国内视频从 Markdown 的「## 话题」读取「### 小红书版」「### 抖音版」「### B站版」，预检查看 videoTopics。执行后 results[].topicTraffic 逐个返回平台流量及单位，needsReview 标明待核。
    默认仅预检。stock 加 --execute 保存归档，再加 --submit 才向小红书 STATIQ的店铺货。--submit-only 仅铺货，跳过网页归档。
    distribute 加 --execute 在 Safari 填稿，手动发布。平台见 platforms。--declare-ai 仅用于小红书的「笔记含AI合成内容」。
    """
    static func log(_ text: String) {
        FileHandle.standardError.write(Data((text + "\n").utf8))
    }

    static func run(_ args: [String]) async -> Int32 {
        var output: [String: Any] = ["ok": true, "status": "checked"]
        var code: Int32 = 0
        var attempted = false
        var results = [[String: Any]]()
        let execute = args.contains("--execute")
        do {
            if args.first == "launch" { return try LaunchAutomation.run(Array(args.dropFirst())) }
            if args.first == "product" { return try ProductCLI.run(Array(args.dropFirst())) }
            let help = args.isEmpty || args == ["--help"] || args == ["help"]
            if help {
                output["status"] = "help"
                output["usage"] = usage
                output["platforms"] = VideoDraftPlatform.allCases.map(\.rawValue)
            } else {
                guard args.count >= 2, ["stock","distribute"].contains(args[0]),
                      !args[1].isEmpty, !args[1].hasPrefix("--") else { throw DistributionError.message(usage) }
                let stock = args[0] == "stock"
                var options = args.dropFirst(2)
                var flags = Set<String>()
                var targets = [(String, VideoDraftPlatform, SafariTarget)]()
                while let flag = options.popFirst() {
                    if flag == "--target", !stock, let target = options.popFirst() {
                        let pair = target.components(separatedBy: ":")
                        guard pair.count == 2, let platform = VideoDraftPlatform(rawValue: pair[0]),
                              ["first","second"].contains(pair[1]), !targets.contains(where: { $0.0 == target })
                        else { throw DistributionError.message("无效或重复的目标 " + target) }
                        targets.append((target, platform, pair[1] == "first" ? .first : .second))
                    } else if !(flag == "--execute" || (stock && ["--submit","--submit-only","--supply-prices"].contains(flag)) || (!stock && flag == "--declare-ai")) || !flags.insert(flag).inserted {
                        throw DistributionError.message(usage)
                    }
                }
                output["command"] = args[0]
                output["execute"] = execute
                // Safari automation uses the foreground window. Serialize CLI invocations.
                let lock = execute ? open((NSHomeDirectory() + "/Library/Caches/local.studio.media.cli.lock"), O_CREAT | O_RDWR | O_NOFOLLOW, 0o600) : -1
                defer { if lock >= 0 { close(lock) } }
                if execute {
                    guard lock >= 0, flock(lock, LOCK_EX | LOCK_NB) == 0 else {
                        throw DistributionError.message("无法取得 Safari 操作锁，请检查是否有任务运行。")
                    }
                    _ = NSApplication.shared
                }
                if stock {
                    let link = args[1].trimmingCharacters(in: .whitespacesAndNewlines)
                    guard let id = Stock.offer(link) else { throw DistributionError.message("请输入完整 1688 HTTPS 商品链接") }
                    let direct = flags.contains("--submit-only")
                    guard !(direct && flags.contains("--submit")) else { throw DistributionError.message(usage) }
                    let submit = direct || flags.contains("--submit")
                    let supply = flags.contains("--supply-prices")
                    guard !(submit && supply) else { throw DistributionError.message(usage) }
                    if supply { output["supplyRequested"] = true }
                    output["archiveRequested"] = !direct
                    if !execute { output["submitted"] = false }
                    output["offerID"] = id
                    output["action"] = direct ? "submit-only" : (submit ? "submit" : "archive")
                    output["store"] = "STATIQ的店"
                    output["profile"] = "second"
                    let key = Stock.key(id)
                    let records = FileManager.default.homeDirectoryForCurrentUser
                        .appendingPathComponent("Library/Application Support/Studio/StockAttempts")
                    let receipt = records.appendingPathComponent(id)
                    if submit && (FileManager.default.fileExists(atPath: receipt.path) ||
                        UserDefaults.standard.bool(forKey: key) ||
                        (Bundle.main.bundleIdentifier != "local.studio.private.media" &&
                         UserDefaults(suiteName: "local.studio.private.media")?.bool(forKey: key) == true)) {
                        throw DistributionError.message("已有提交记录，请先在 1688 核查，CLI 不重复提交。")
                    }
                    if execute {
                        let result = try await Stock.run(link, id: id, only: !submit, direct: direct, supply: supply, progress: { log($0) },
                            saved: { file, count in
                                output["archive"] = file.path
                                output["images"] = count
                            }, markAttempt: {
                                try FileManager.default.createDirectory(at: records, withIntermediateDirectories: true)
                                try Data(Date().ISO8601Format().utf8).write(to: receipt, options: .withoutOverwriting)
                                attempted = true
                            })
                        guard !submit || result == "success" else { throw DistributionError.message(result) }
                        output["status"] = submit ? "submitted" : "archived"
                        output["submitted"] = submit
                    }
                } else {
                    guard !targets.isEmpty else { throw DistributionError.message(usage) }
                    let declareAI = flags.contains("--declare-ai")
                    guard !declareAI || targets.contains(where: { $0.1 == .xiaohongshu }) else {
                        throw DistributionError.message("--declare-ai 需要小红书目标")
                    }
                    output["aiDeclarationTargets"] = targets.filter { declareAI && $0.1 == .xiaohongshu }.map { $0.0 }
                    let project = try VideoMaterials.loadProject(URL(fileURLWithPath: args[1], isDirectory: true))
                    let missing = project.missingSourceIssues()
                    guard missing.isEmpty, let media = project.media, let file = project.markdown else {
                        throw DistributionError.message(missing.joined(separator: "\n"))
                    }
                    let shop = file.pathExtension.lowercased() == "txt"
                    let preview = shop ? try String(contentsOf: file, encoding: .utf8) : nil
                    output["copy"] = file.path
                    output["media"] = media.video.map { [$0.path] } ?? media.images.map(\.path)
                    output["targets"] = targets.map { $0.0 }
                    let scratch = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
                    defer { try? FileManager.default.removeItem(at: scratch) }
                    var drafts = [VideoDraftPlatform: DistributionView.Draft]()
                    var videoTopics = [String: [String]]()
                    let videoCopy = media.video == nil ? nil : try String(contentsOf: file, encoding: .utf8)
                    for (_, platform, _) in targets where drafts[platform] == nil {
                        let input = try videoCopy.flatMap { try PublicationTopics.markdownInput($0, for: platform) }
                        let topics = try PublicationTopics.routed([platform: input ?? ""], to: platform)
                        if let video = media.video {
                            let (draft, token) = try VideoDraft.prepare(video: video, markdown: file, covers: project.covers,
                                                                       platform: platform, topics: topics, declareAI: declareAI)
                            videoTopics[platform.rawValue] = draft.topics ?? []
                            drafts[platform] = .video(draft, token)
                        } else {
                            guard let channel = DraftPlatform(rawValue: platform.rawValue),
                                  !shop || [.xiaohongshu, .douyin].contains(channel) else {
                                throw DistributionError.message(platform.name + " 不支持此图文项目")
                            }
                            var job = try PublicationPacket.prepare(images: media.images, markdown: file, platform: channel,
                                                                    topics: topics, previewText: preview, scratch: scratch)
                            job.declareAI = declareAI && channel == .xiaohongshu
                            _ = try job.safariDraft(channel)
                            drafts[platform] = .photos(job, channel)
                        }
                    }
                    if videoCopy != nil { output["videoTopics"] = videoTopics }
                    if execute {
                        let attempt = UUID()
                        for (target, platform, account) in targets {
                            output["currentTarget"] = target
                            let requested = drafts[platform]?.requestedTopics ?? []
                            let result: SafariDraftResult
                            do {
                                guard let receipt = try await drafts[platform]?.open(
                                    for: account, attempt: attempt, showInSafari: true, schedule: nil,
                                    progress: { log($0) }
                                ) else { throw DistributionError.message("未收到填稿结果") }
                                result = receipt
                            } catch {
                                let rows = TopicTraffic.report(requested, (error as? TopicReceiptError)?.rows ?? [])
                                results.append(["target": target, "status": "ERROR", "message": error.localizedDescription,
                                                "topicTraffic": rows.map(\.json), "topicReviewRequired": !rows.isEmpty, "notes": [String]()])
                                throw error
                            }
                            let rows = TopicTraffic.report(requested, result.topicTraffic)
                            results.append(["aiDeclarationVerified": declareAI && platform == .xiaohongshu && result.status == .ready, "target": target, "status": result.status.rawValue,
                                            "message": result.status.reviewMessage ?? "已填稿，请手动核对后发布", "notes": result.topicNotes,
                                            "topicTraffic": rows.map(\.json), "topicReviewRequired": rows.contains(where: \.needsReview)])
                            output.removeValue(forKey: "currentTarget")
                            if result.status != .ready {
                                output["status"] = "review"
                                code = 3
                            }
                        }
                        if code == 0 { output["status"] = "filled" }
                    }
                }
            }
        } catch {
            output["status"] = attempted ? "unknown" : "error"
            output["error"] = error.localizedDescription + (attempted ? " 请核对店铺，勿重复提交。" : "")
            code = attempted ? 3 : 1
        }
        output["ok"] = code == 0
        if !results.isEmpty { output["results"] = results }
        guard let data = try? JSONSerialization.data(withJSONObject: output, options: [.sortedKeys,.withoutEscapingSlashes]) else { return 1 }
        FileHandle.standardOutput.write(data + Data([10]))
        return code
    }
}
