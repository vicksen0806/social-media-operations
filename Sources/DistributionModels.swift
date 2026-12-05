import AppKit
import Foundation
import ImageIO

enum DistributionModels {
    private static var codex: URL {
        URL(fileURLWithPath: "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex")
    }

    static func paint(original: URL, instructions: String, ratio: ArtworkRatio, to destination: URL, scratch: URL) async throws {
        let request = """
        使用图像生成工具编辑所附参考照片一次，输出一张宽高比严格为 \(ratio.rawValue) 的画稿。保持主体数量、辨识度和关键构图。
        如果原照与所选比例不同，将环境自然重构进所选画布，主体和重要内容完整。只交付画稿，无文字、边框或商品场景。

        \(instructions)
        """
        let raster = scratch.appendingPathComponent("provider-artwork.png")
        let python = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications/Lumina-Layers/.venv/bin/python")
        if FileManager.default.isExecutableFile(atPath: python.path),
           let helper = Bundle.main.url(forResource: "provider_paint", withExtension: "py") {
            let file = scratch.appendingPathComponent("paint-instructions.txt")
            try request.write(to: file, atomically: true, encoding: .utf8)
            try await process(python, arguments: [helper.path, original.path, file.path, raster.path],
                              folder: scratch, timeout: 600, failure: "AI 连接未能返回画稿，请检查网络和生图权限后重试")
            if FileManager.default.fileExists(atPath: raster.path) {
                try importArtwork(raster, ratio: ratio, to: destination)
                return
            }
        }
        let output = scratch.appendingPathComponent("image-result.txt")
        try await invoke(image: original, prompt: request + "\n最终消息只返回本次内置图像生成工具生成的 PNG 的绝对路径。不要运行命令或使用其他工作区文件。",
                         output: output, scratch: scratch, schema: nil, timeout: 600,
                         failure: "AI 二次创作未完成，请检查 Codex 登录和网络后重试")
        let path = try String(contentsOf: output, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)
        guard path.hasPrefix("/"), path.lowercased().hasSuffix(".png"), !path.contains("\n") else {
            throw DistributionError.message("本次 AI 请求没有返回 PNG 画稿，请检查 Studio 使用的 AI 连接是否支持图像生成，然后在此项目点击「重试」")
        }
        let generated = URL(fileURLWithPath: path).resolvingSymlinksInPath()
        let imageRoot = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".codex/generated_images").resolvingSymlinksInPath()
        guard generated.path.hasPrefix(imageRoot.path + "/"),
              generated.pathExtension.lowercased() == "png" else {
            throw DistributionError.message("AI 返回的画稿路径无效，请重试")
        }
        try importArtwork(generated, ratio: ratio, to: destination)
    }

    private static func importArtwork(_ url: URL, ratio: ArtworkRatio, to destination: URL) throws {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              CGImageSourceGetCount(source) == 1,
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
            throw DistributionError.message("无法读取 AI 返回的 PNG 画稿，请在此项目点击「重试」")
        }
        try saveArtwork(image, ratio: ratio, to: destination)
    }

    static func saveArtwork(_ image: CGImage, ratio: ArtworkRatio, to destination: URL) throws {
        let verified = try ratio.verifiedArtwork(image)
        try DistributionJob.png(verified).write(to: destination, options: .atomic)
    }

    static func write(preview: URL, scratch: URL, destination: URL, scene: ReliefDisplayScene?) async throws -> DistributionJob.Copy {
        let schema = scratch.appendingPathComponent("copy-schema.json")
        let fields: [String: Any] = ["type": "string"]
        let post: [String: Any] = [
            "type": "object", "additionalProperties": false,
            "properties": ["title": fields, "body": fields], "required": ["title", "body"]
        ]
        let properties: [String: Any] = [
            "scene": ["type": "string", "enum": (scene.map { [$0] } ?? ReliefDisplayScene.allCases).map(\.rawValue)],
            "xiaohongshu": post, "douyin": post, "x": fields, "xianyu": post, "pinduoduo": post
        ]
        let shape: [String: Any] = [
            "type": "object", "additionalProperties": false, "properties": properties,
            "required": properties.keys.sorted()
        ]
        try JSONSerialization.data(withJSONObject: shape).write(to: schema)
        let output = scratch.appendingPathComponent("copy-result.json")
        let sceneInstruction = scene.map { "构图已指定为 \($0.rawValue)（\($0.title)）。scene 必须使用这个值。" }
            ?? "只选一个最匹配的英文 scene。"
        try await invoke(image: preview, prompt: """
        看这张浮雕画定制的数字画稿，返回符合 schema 的一份 JSON。不要生图、用工具、发布或引用外部事实。
        \(sceneInstruction) hands 双手托画适合带出收到成品的感受，shelf 搁板适合家居，
        album 相册适合情侣、家庭和纪念日，sofa 沙发适合陪伴感、宠物，texture 侧光适合画面细节有辨识度的作品。
        全部发布文字用简体中文。各平台的标题和正文都不加中英文句号，句间用逗号或自然换行，小数点和网址内部的点保留。服务为客户发一张照片，工作室二次创作并制成油画风实体浮雕画寄送。
        小红书标题自然带一个具体搜索词，用画面或情绪切入，正文短段落配 2 到 3 个相关话题。
        抖音分别写短标题与正文，第一句就讲可见的变化或表情，最多三个相关话题。
        X 用一句画面观察和一句简明的定制方式，正文和文末均不加 #话题标签。闲鱼标题不超过 20 字、正文不超过 1000 字，突出买家会搜的品类与照片确认。闲鱼正文不写话题标签，话题由用户在官方页面手动参加。
        拼多多突出商品名和定制动作，买家联系客服确认细节。商品文案不虚构价格、尺寸、交期和客户经历。
        正文直接写画面与定制服务，避免通用附注。数字画稿不称为实拍，实际制作进度只写已有信息。
        """, output: output, scratch: scratch, schema: schema, timeout: 180, failure: "AI 文案未完成。请检查 Codex 登录和网络后重试。")
        let data = try Data(contentsOf: output)
        let generated = try? JSONDecoder().decode(DistributionJob.Copy.self, from: data)
        guard let generated else {
            throw DistributionError.message("AI 没有返回完整的平台文案。请重试。")
        }
        func format(_ post: DistributionJob.Copy.Post) -> DistributionJob.Copy.Post {
            .init(title: withoutPeriods(post.title), body: withoutPeriods(post.body))
        }
        let copy = DistributionJob.Copy(scene: generated.scene, xiaohongshu: format(generated.xiaohongshu),
                                        douyin: format(generated.douyin), x: withoutPeriods(generated.x),
                                        xianyu: format(generated.xianyu).forXianyu, pinduoduo: format(generated.pinduoduo))
        guard copy.valid else {
            throw DistributionError.message("AI 没有返回完整的平台文案。请重试。")
        }
        try JSONEncoder().encode(copy).write(to: destination, options: .atomic)
        return copy
    }

    private static func withoutPeriods(_ text: String) -> String {
        // Keep dots within decimals, domains and ellipses.
        let stop = #"(?:。|(?<!\.)\.(?!\.)(?=\s|$|[”’」』）\p{Han}]))"#
        return text
            .replacingOccurrences(of: stop + #"(?=[^\s”’」』）])"#, with: " ", options: .regularExpression)
            .replacingOccurrences(of: stop, with: "", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func invoke(image: URL? = nil, images: [URL] = [], prompt: String, output: URL, scratch: URL, schema: URL?,
                               timeout: TimeInterval, failure: String, textOnly: Bool = false, liveSearch: Bool = false) async throws {
        guard FileManager.default.isExecutableFile(atPath: codex.path) else {
            throw DistributionError.message("找不到本机 Codex。请先打开并登录 Codex。")
        }
        let input = scratch.appendingPathComponent("model-input.txt")
        try prompt.write(to: input, atomically: true, encoding: .utf8)
        var arguments = ["exec", "--ephemeral", "--skip-git-repo-check", "--sandbox", "read-only",
                         "--disable", "shell_tool", "--output-last-message", output.path]
        for attachment in (image.map { [$0] } ?? []) + images { arguments.append("--image=\(attachment.path)") }
        if textOnly {
            arguments.insert(contentsOf: ["--ask-for-approval", "never"], at: 0)
            arguments += ["--ignore-user-config", "--disable", "apps"]
        }
        if liveSearch {
            arguments.insert("--search", at: 0)
            arguments += ["--json", "-c", "model_reasoning_effort=\"low\""]
        }
        if let schema {
            arguments += ["--disable", "image_generation", "--output-schema", schema.path]
        } else {
            arguments += ["--enable", "image_generation"]
        }
        arguments.append("-")
        try await process(codex, arguments: arguments, folder: scratch, input: input, timeout: timeout, failure: failure)
        guard FileManager.default.fileExists(atPath: output.path) else {
            throw DistributionError.message(failure)
        }
    }

    static func process(_ executable: URL, arguments: [String], folder: URL, input: URL? = nil,
                        timeout: TimeInterval, failure: String) async throws {
        try await Task.detached(priority: .userInitiated) {
            let log = folder.appendingPathComponent("process-\(UUID()).log")
            try Data().write(to: log)
            let logFile = try FileHandle(forWritingTo: log)
            defer { try? logFile.close() }

            let task = Process()
            task.executableURL = executable
            task.currentDirectoryURL = folder
            task.arguments = arguments
            var env = ProcessInfo.processInfo.environment
            env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:" + (env["PATH"] ?? "")
            env["PYTHONDONTWRITEBYTECODE"] = "1"
            task.environment = env
            let inputFile = try input.map { try FileHandle(forReadingFrom: $0) }
            defer { try? inputFile?.close() }
            task.standardInput = inputFile ?? FileHandle.nullDevice
            task.standardOutput = logFile
            task.standardError = logFile
            try task.run()

            let deadline = DispatchWorkItem {
                if task.isRunning { task.terminate() }
            }
            DispatchQueue.global().asyncAfter(deadline: .now() + timeout, execute: deadline)
            task.waitUntilExit()
            deadline.cancel()
            guard task.terminationStatus == 0 else {
                throw DistributionError.message(failure)
            }
        }.value
    }
}
