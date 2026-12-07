import AppKit
import SwiftUI
import UniformTypeIdentifiers

struct DistributionView: View {
    private enum Format: String, CaseIterable, Sendable {
        case video = "视频"
        case photos = "图文"
    }

    private struct Destination: Hashable, Sendable {
        let platform: VideoDraftPlatform
        let account: SafariTarget
    }

    private enum Draft: Sendable {
        case video(VideoDraft, String)
        case photos(DistributionJob, DraftPlatform)

        func open(for account: SafariTarget, batch: VideoDraftBatch? = nil,
                  progress: @escaping @MainActor @Sendable (String) -> Void) async throws -> String? {
            switch self {
            case .video(let draft, let token):
                return try await draft.open(in: account, token: token, batch: batch, progress: progress).reviewMessage
            case .photos(let job, let platform):
                try await job.openAndUploadSafariDraft(to: account, platform: platform)
                return nil
            }
        }
    }

    @Binding var running: Bool
    @AppStorage("distribution.x.profile") private var xAccount = SafariTarget.none
    @AppStorage("distribution.xiaohongshu.profile") private var xhsAccount = SafariTarget.none
    @AppStorage("distribution.douyin.profile") private var douyinAccount = SafariTarget.none
    @AppStorage("distribution.bilibili.profile") private var biliAccount = SafariTarget.none
    @State private var format = Format.video
    @State private var materials = VideoMaterials()
    @State private var pictures: [URL] = []
    @State private var copy = ""
    @State private var topicInputs: [VideoDraftPlatform: String] = [:]
    @FocusState private var focusedTopic: VideoDraftPlatform?
    @State private var topicFrames: [VideoDraftPlatform: CGRect] = [:]
    @State private var choosingError = ""
    @State private var stages: [Destination: String] = [:]
    @State private var complete = Set<Destination>()
    @State private var messages: [Destination: String] = [:]
    @State private var access: SafariAccess?
    @State private var task: Task<Void, Never>?
    @State private var stopping = false
    @State private var stopped = false
    @State private var preview: VideoDraftPlatform?

    private var platforms: [VideoDraftPlatform] {
        let order: [VideoDraftPlatform] = [.douyin, .xiaohongshu, .bilibili, .x]
        return order.filter { format == .video || $0 != .bilibili }
    }

    private func account(_ platform: VideoDraftPlatform) -> Binding<SafariTarget> {
        switch platform {
        case .x: $xAccount
        case .xiaohongshu: $xhsAccount
        case .douyin: $douyinAccount
        case .bilibili: $biliAccount
        }
    }

    private func topicIssue(for platform: VideoDraftPlatform) -> String? {
        do { _ = try PublicationTopics.routed(topicInputs, to: platform); return nil }
        catch { return error.localizedDescription }
    }

    private var destinations: [Destination] {
        platforms.flatMap { platform in
            account(platform).wrappedValue.profiles.map { Destination(platform: platform, account: $0) }
        }
    }

    private var hasDistributionInput: Bool {
        materials.project != nil || materials.markdown != nil ||
            (format == .video ? materials.video != nil || !materials.covers.isEmpty : !pictures.isEmpty) ||
            topicInputs.values.contains { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    private var distributionBlocker: String? {
        if running { return "Studio 正在处理任务，请稍候。" }
        let selected = platforms.filter { account($0).wrappedValue != .none }
        guard !selected.isEmpty else { return "请选择至少一个平台的分发账号。" }
        let invalidTopics = selected.filter { topicIssue(for: $0) != nil }
        if !invalidTopics.isEmpty {
            return "请修改" + invalidTopics.map(\.name).joined(separator: "、") + "的话题。"
        }
        let blocked = selected.filter { issue(for: $0) != nil }
        guard !blocked.isEmpty else { return nil }
        return "请检查" + blocked.map(\.name).joined(separator: "、") + "的平台提示。"
    }

    var body: some View {
        let blocker = task == nil ? distributionBlocker : nil
        let distributionSpace = "StudioDistribution"
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        Picker("内容类型", selection: $format) {
                            ForEach(Format.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                        }.labelsHidden().pickerStyle(.segmented).fixedSize()
                        Spacer()
                        if let project = materials.project {
                            Text(project.lastPathComponent).foregroundStyle(.secondary).lineLimit(1).help(project.path)
                        }
                        Button("选择项目", action: chooseProject)
                    }
                    if format == .video {
                        sourceRow("视频", file: materials.video, action: chooseVideo) { materials.video = nil; resetResults() }
                    } else {
                        photoInputs
                    }
                    sourceRow("配文", file: materials.markdown, action: chooseCopy) {
                        materials.markdown = nil
                        copy = ""
                        resetResults()
                    }
                    if format == .video {
                        ForEach(VideoCoverRatio.allCases, id: \.self) { ratio in
                            sourceRow("封面 " + ratio.rawValue, file: materials.covers[ratio]) {
                                chooseCover(ratio)
                            } remove: {
                                materials.covers[ratio] = nil
                                resetResults()
                            }
                        }
                    }
                    VStack(alignment: .leading, spacing: 5) {
                        Text("项目话题").fontWeight(.medium)
                        HStack(alignment: .top, spacing: 12) {
                            topicRow(.douyin, in: distributionSpace)
                            topicRow(.xiaohongshu, in: distributionSpace)
                        }
                    }
                    if !choosingError.isEmpty {
                        Text(choosingError).font(.caption).foregroundStyle(.red).textSelection(.enabled)
                    }
                }.padding(12).modifier(DistributionPanel()).disabled(running)

                VStack(alignment: .leading, spacing: 9) {
                    HStack {
                        Text("平台与账号").font(.headline)
                        Spacer()
                        Text("Safari 草稿").font(.caption).foregroundStyle(.secondary)
                    }
                    ForEach(platforms, id: \.self, content: platformRow)
                    Divider()
                    SystemTimeZoneControl()
                    HStack {
                        if hasDistributionInput || running {
                            Text(blocker ?? "检查各平台草稿后，可在 Safari 发布。")
                                .font(.caption).foregroundStyle(blocker == nil ? Color.secondary : .orange)
                        }
                        Spacer()
                        if let task {
                            Button(stopping ? "正在停止…" : "停止分发", role: .destructive) {
                                stopping = true
                                task.cancel()
                            }.disabled(stopping)
                        } else {
                            Button("一键分发", action: distribute)
                                .buttonStyle(.borderedProminent)
                                .disabled(blocker != nil)
                        }
                    }
                    if stopped { Text("队列已停止，请在 Safari 查看已打开的草稿。").font(.caption) }
                    if let access {
                        Button(access.title) { NSWorkspace.shared.open(access.settingsURL) }
                    }
                }.padding(12).modifier(DistributionPanel())
            }.padding(.vertical, 12)
        }
        .contentShape(Rectangle())
        .simultaneousGesture(
            SpatialTapGesture(coordinateSpace: .named(distributionSpace)).onEnded { tap in
                if let focusedTopic, topicFrames[focusedTopic] != nil,
                   !topicFrames.values.contains(where: { $0.contains(tap.location) }) {
                    self.focusedTopic = nil
                }
            }
        )
        .coordinateSpace(name: distributionSpace)
        .onChange(of: format) { _ in resetResults() }
        .onChange(of: topicInputs) { _ in resetResults() }
        .sheet(isPresented: Binding(get: { preview != nil }, set: { if !$0 { preview = nil } })) {
            if let preview, let post = try? post(for: preview) {
                VStack(alignment: .leading, spacing: 12) {
                    Text(preview.name + "配文").font(.headline)
                    ScrollView { Text([post.title, post.body].filter { !$0.isEmpty }.joined(separator: "\n\n"))
                        .frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled) }
                    Button("完成") { self.preview = nil }.keyboardShortcut(.defaultAction)
                }.padding(20).frame(width: 520, height: 310)
            }
        }
    }

    private func topicRow(_ platform: VideoDraftPlatform, in space: String) -> some View {
        let input = Binding(
            get: { topicInputs[platform, default: ""] },
            set: { topicInputs[platform] = $0 }
        )
        return VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(platform.name + "话题").font(.caption)
                TextField("#话题1 #话题2", text: input, axis: .vertical)
                    .textFieldStyle(.roundedBorder).lineLimit(1...3)
                    .accessibilityLabel(platform.name + "话题")
                    .focused($focusedTopic, equals: platform)
                    .onExitCommand { focusedTopic = nil }
                    .onGeometryChange(for: CGRect.self) { proxy in
                        proxy.frame(in: .named(space))
                    } action: { frame in
                        topicFrames[platform] = frame
                    }
            }
            if let issue = topicIssue(for: platform) {
                Text(issue).font(.caption).foregroundStyle(.red)
            } else if platform == .douyin,
                      let topics = try? PublicationTopics(input.wrappedValue), topics.names.count > 5 {
                Text("抖音只添加前 5 个话题。").font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private var photoInputs: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text("配图").font(.headline)
                Spacer()
                Button("添加图片") {
                    let urls = pick(types: [.image], multiple: true)
                    guard !urls.isEmpty else { return }
                    pictures.append(contentsOf: urls)
                    resetResults()
                }
            }
            ForEach(pictures.indices, id: \.self) { index in
                HStack {
                    ProjectThumbnail(url: pictures[index], width: 32, height: 32)
                    Text(pictures[index].lastPathComponent).lineLimit(1)
                    Spacer()
                    Button { pictures.swapAt(index, index - 1); resetResults() } label: { Image(systemName: "arrow.up") }
                        .disabled(index == 0).accessibilityLabel("上移")
                    Button { pictures.swapAt(index, index + 1); resetResults() } label: { Image(systemName: "arrow.down") }
                        .disabled(index + 1 == pictures.count).accessibilityLabel("下移")
                    Button { pictures.remove(at: index); resetResults() } label: { Image(systemName: "minus.circle") }
                        .accessibilityLabel("移除配图")
                }.buttonStyle(.borderless)
            }
        }
    }

    private func platformRow(_ platform: VideoDraftPlatform) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack {
                Text(platform.name).fontWeight(.medium).frame(width: 65, alignment: .leading)
                if format == .video {
                    Text(platform.coverSlots.isEmpty ? "Safari 发帖使用视频默认缩略图" :
                         "封面 " + platform.coverSlots.map(\.rawValue).joined(separator: "、"))
                        .font(.caption).foregroundStyle(.secondary)
                }
                Spacer()
                if (try? post(for: platform)) != nil {
                    Button("查看配文") { preview = platform }.buttonStyle(.link)
                }
                Picker(platform.name + "分发账号", selection: account(platform)) {
                    ForEach(SafariTarget.allCases, id: \.self) { target in
                        Text(target == .none ? "不分发" : target.displayName).tag(target)
                    }
                }.labelsHidden().frame(width: 145).disabled(running)
                    .accessibilityLabel(platform.name + "分发账号")
            }
            if account(platform).wrappedValue != .none, let issue = issue(for: platform) {
                Text(issue).font(.caption).foregroundStyle(.secondary)
            }
            ForEach(destinations.filter { $0.platform == platform }, id: \.self) { destination in
                if let stage = stages[destination] {
                    HStack {
                        ProgressView().controlSize(.small)
                        Text(destination.account.displayName + " · " + stage)
                    }.font(.caption)
                } else if let message = messages[destination] {
                    Text(destination.account.displayName + " · " + message)
                        .font(.caption).foregroundStyle(complete.contains(destination) ? Color.secondary : .orange)
                        .textSelection(.enabled)
                }
            }
        }
    }

    private func sourceRow(_ name: String, file: URL?, action: @escaping () -> Void,
                           remove: @escaping () -> Void) -> some View {
        HStack {
            Text(name).fontWeight(.medium).frame(width: 90, alignment: .leading)
            if let file {
                if name.hasPrefix("封面") { ProjectThumbnail(url: file, width: 32, height: 32) }
                Text(file.lastPathComponent).lineLimit(1).truncationMode(.middle).help(file.path)
                Button(action: remove) { Image(systemName: "minus.circle") }
                    .buttonStyle(.borderless).accessibilityLabel("移除" + name)
            } else {
                Text("待选择").foregroundStyle(.secondary)
            }
            Spacer()
            Button(file == nil ? "选择" : "更换", action: action).accessibilityLabel("选择" + name)
        }
    }

    private func post(for platform: VideoDraftPlatform) throws -> PublicationPacket.Post {
        let post = try PublicationPacket.videoPost(copy, key: platform.rawValue, name: platform.name,
                                                   allowSharedCopy: format == .video)
        guard let topics = try? PublicationTopics.routed(topicInputs, to: platform) else { return post }
        return .init(title: post.title, body: PublicationTopics.body(post.body, replacingTailWith: topics))
    }

    private func issue(for platform: VideoDraftPlatform) -> String? {
        if format == .video {
            guard materials.video != nil else { return "请指定成片。" }
            let missing = platform.coverSlots.filter { materials.covers[$0] == nil }.map(\.rawValue)
            if !missing.isEmpty { return "缺少 " + missing.joined(separator: "、") + " 封面。" }
        } else if platform != .x && pictures.isEmpty {
            return "请添加图文配图。"
        } else if platform == .x && pictures.count > 4 {
            return "X 图文最多支持 4 张配图。"
        }
        do { _ = try post(for: platform); return nil }
        catch { return error.localizedDescription }
    }

    private func pick(types: [UTType], multiple: Bool = false, directory: Bool = false) -> [URL] {
        let panel = NSOpenPanel()
        panel.canChooseFiles = !directory
        panel.canChooseDirectories = directory
        panel.allowsMultipleSelection = multiple
        panel.allowedContentTypes = types
        panel.directoryURL = materials.project ?? DistributionJob.root
        return panel.runModal() == .OK ? panel.urls : []
    }

    private func chooseProject() {
        guard let folder = pick(types: [], directory: true).first else { return }
        do {
            let selected = try VideoMaterials.loadProject(folder)
            let text = try selected.markdown.map { try String(contentsOf: $0, encoding: .utf8) } ?? ""
            if selected.project != materials.project { topicInputs.removeAll() }
            materials = selected
            copy = text
            pictures = []
            resetResults()
        } catch { choosingError = error.localizedDescription }
    }

    private func chooseVideo() {
        guard let url = pick(types: [.movie, .video]).first else { return }
        materials.video = url
        resetResults()
    }

    private func chooseCopy() {
        let types = ["md", "markdown"].compactMap { UTType(filenameExtension: $0) }
        guard let url = pick(types: types).first else { return }
        do {
            copy = try String(contentsOf: url, encoding: .utf8)
            materials.markdown = url
            resetResults()
        } catch { choosingError = error.localizedDescription }
    }

    private func chooseCover(_ ratio: VideoCoverRatio) {
        guard let url = pick(types: [.jpeg, .png]).first else { return }
        guard VideoCoverRatio.detect(url) == ratio else {
            choosingError = "「" + url.lastPathComponent + "」需要是 " + ratio.rawValue + "。"
            return
        }
        materials.covers[ratio] = url
        resetResults()
    }

    private func resetResults() {
        choosingError = ""
        complete.removeAll()
        messages.removeAll()
        access = nil
        stopped = false
    }

    private func distribute() {
        let selected = destinations
        guard distributionBlocker == nil else { return }
        focusedTopic = nil
        let pending = selected.filter { !complete.contains($0) }
        let queue = pending.isEmpty ? selected : pending
        let format = format
        let video = materials.video
        let markdown = materials.markdown
        let covers = materials.covers
        let pictures = pictures
        let topicInputs = topicInputs
        running = true
        stopped = false
        access = nil
        task = Task {
            defer {
                stopped = Task.isCancelled
                stages.removeAll()
                task = nil
                stopping = false
                running = false
            }
            @MainActor @Sendable func run(_ destinations: [Destination], batch: VideoDraftBatch? = nil) async {
                var drafts: [VideoDraftPlatform: Draft] = [:]
                for destination in destinations {
                    guard !Task.isCancelled else { break }
                    stages[destination] = "正在准备草稿"
                    defer { stages.removeValue(forKey: destination) }
                    complete.remove(destination)
                    let platform = destination.platform
                    do {
                        let draft: Draft
                        if let cached = drafts[platform] {
                            draft = cached
                        } else {
                            let routed = try PublicationTopics.routed(topicInputs, to: platform)
                            draft = try await Task.detached(priority: .userInitiated) {
                                if format == .video, let video, let markdown {
                                    let (prepared, token) = try VideoDraft.prepare(video: video, markdown: markdown, covers: covers, platform: platform, topics: routed)
                                    return Draft.video(prepared, token)
                                }
                                if format == .photos, let markdown, let channel = DraftPlatform(rawValue: platform.rawValue) {
                                    let job = try PublicationPacket.prepare(images: pictures, markdown: markdown, platform: channel, topics: routed)
                                    return Draft.photos(job, channel)
                                }
                                throw DistributionError.message("请检查视频与配文。")
                            }.value
                            drafts[platform] = draft
                        }
                        try Task.checkCancellation()
                        if let review = try await draft.open(for: destination.account, batch: batch, progress: { current in
                            if stages[destination] != nil { stages[destination] = current }
                        }) {
                            messages[destination] = review
                        } else {
                            complete.insert(destination)
                            messages[destination] = "草稿已准备"
                        }
                    } catch is CancellationError {
                        break
                    } catch {
                        messages[destination] = error.localizedDescription
                        if let permission = error as? SafariAccess { access = permission }
                    }
                }
            }

            let platforms: [VideoDraftPlatform] = [.douyin, .xiaohongshu, .bilibili]
            let lanes = platforms.map { platform in queue.filter { $0.platform == platform } }.filter { !$0.isEmpty }
            if format == .video, lanes.count > 1 {
                do {
                    try await DistributionJob.authorizeSafari()
                    let batch = try VideoDraftBatch()
                    await withTaskGroup(of: Void.self) { group in
                        for lane in lanes {
                            group.addTask { await run(lane, batch: batch) }
                        }
                    }
                    await run(queue.filter { !platforms.contains($0.platform) })
                } catch {
                    for destination in lanes.joined() { messages[destination] = error.localizedDescription }
                    if let permission = error as? SafariAccess { access = permission }
                }
            } else {
                await run(queue)
            }
        }
    }
}

private struct DistributionPanel: ViewModifier {
    func body(content: Content) -> some View {
        content
            .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 12))
            .overlay { RoundedRectangle(cornerRadius: 12).strokeBorder(Color.primary.opacity(0.14)).allowsHitTesting(false) }
    }
}

private struct DistributionButtonStyle: ButtonStyle {
    var emphasized = false
    var weight: Font.Weight = .regular
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        let dark = colorScheme == .dark
        let blueInk = dark ? Color(red: 0.68, green: 0.84, blue: 1) : Color(red: 0, green: 0.36, blue: 0.73)
        let blueFill = dark ? Color(red: 0.13, green: 0.24, blue: 0.39) : Color(red: 0.87, green: 0.92, blue: 1)
        let ink: Color = emphasized ? blueInk : .primary
        let fill = emphasized ? blueFill : Color.primary.opacity(0.085)
        let shape = RoundedRectangle(cornerRadius: 7)
        return configuration.label
            .font(.system(size: 14, weight: weight))
            .lineLimit(1)
            .foregroundStyle(isEnabled ? ink : .secondary)
            .fixedSize(horizontal: true, vertical: false)
            .padding(.horizontal, 12)
            .frame(height: 29)
            .background(isEnabled ? fill : Color.secondary.opacity(0.10), in: shape)
            .overlay(shape.fill(ink.opacity(configuration.isPressed && isEnabled ? 0.12 : 0)))
            .contentShape(shape)
            .pointerFeedback(radius: 7)
    }
}
