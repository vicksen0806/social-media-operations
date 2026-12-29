import AppKit
import SwiftUI
import UniformTypeIdentifiers

struct DistributionView: View {
    private struct Destination: Hashable, Sendable {
        let platform: VideoDraftPlatform
        let account: SafariTarget
    }

    enum Draft: Sendable {
        case video(VideoDraft, String)
        case photos(DistributionJob, DraftPlatform)

        var requestedTopics: [String] {
            switch self {
            case .video(let draft, _): return draft.topics ?? []
            case .photos(let job, let platform):
                guard platform != .xianyu, let post = try? job.post(for: platform) else { return [] }
                return PublicationTopics.hashtagNames(in: post.body)
            }
        }

        func open(for account: SafariTarget, attempt: UUID, batch: VideoDraftBatch? = nil, showInSafari: Bool,
                  schedule: DistributionSchedule?, progress: @escaping @MainActor @Sendable (String) -> Void) async throws -> SafariDraftResult? {
            switch self {
            case .video(let draft, let token):
                return try await draft.open(in: account, token: DistributionJob.safariDraftToken(token, attempt: attempt),
                                            batch: batch, showInSafari: showInSafari,
                                            schedule: schedule, progress: progress)
            case .photos(let job, let platform):
                return try await job.openAndUploadSafariDraft(to: account, platform: platform, attempt: attempt, schedule: schedule)
            }
        }
    }

    @Binding var running: Bool
    @AppStorage("distribution.x.profile") private var xAccount = SafariTarget.none
    @AppStorage("distribution.xiaohongshu.profile") private var xhsAccount = SafariTarget.none
    @AppStorage("distribution.douyin.profile") private var douyinAccount = SafariTarget.none
    @AppStorage("distribution.bilibili.profile") private var biliAccount = SafariTarget.none
    @AppStorage("distribution.tiktok.profile") private var tikTokAccount = SafariTarget.none
    @AppStorage("distribution.instagram.profile") private var instagramAccount = SafariTarget.none
    @AppStorage("distribution.youtube.profile") private var youTubeAccount = SafariTarget.none
    @AppStorage("distribution.facebook.profile") private var facebookAccount = SafariTarget.none
    @State private var declareAI = false
    @State private var scheduleEnabled = true
    @State private var schedulePreset = DistributionSchedulePreset.domestic
    @State private var scheduledDate = Date.now.addingTimeInterval(3600)
    @State private var switchingTimeZone = false
    @State private var scheduleFailure: String?
    @State private var scheduleChoice = false
    @State private var scheduleChoiceMessage = ""

    private func leadTime(for platforms: [VideoDraftPlatform]) -> TimeInterval {
        platforms.map(\.minimumScheduleLead).max() ?? 0
    }

    private func plannedDate(for preset: DistributionSchedulePreset, after now: Date, platforms: [VideoDraftPlatform]) -> Date? {
        preset.nextDate(after: now, leadTime: leadTime(for: platforms))
    }
    @State private var materials = VideoMaterials()
    @State private var copy = ""
    @State private var topicInputs: [VideoDraftPlatform: String] = [:]
    @FocusState private var focusedTopic: VideoDraftPlatform?
    @State private var topicFrames: [VideoDraftPlatform: CGRect] = [:]
    @State private var choosingError = ""
    @State private var stages: [Destination: String] = [:]
    @State private var complete = Set<Destination>()
    @State private var traffic: [Destination: [TopicTraffic]] = [:]
    @State private var topicNotices: [Destination: [String]] = [:]
    @State private var messages: [Destination: String] = [:]
    @State private var access: SafariAccess?
    @State private var task: Task<Void, Never>?
    @State private var stopping = false
    @State private var stopped = false
    @State private var preview: VideoDraftPlatform?

    @State private var shopDouyin = SafariTarget.none
    @State private var shopAccount = SafariTarget.second
    private var shop: Bool { materials.markdown?.pathExtension.lowercased() == "txt" }

    @ViewBuilder private var shopPreview: some View {
        let note = try? ShopNote(copy)
        HStack(alignment: .top) {
            Text("标题").fontWeight(.medium).frame(width: 90, alignment: .leading)
            Text(note?.title ?? "待检查").bold().textSelection(.enabled)
        }
        HStack(alignment: .top) {
            Text("配文").fontWeight(.medium).frame(width: 90, alignment: .leading)
            VStack(alignment: .leading, spacing: 8) {
                Text(note?.body ?? "请检查笔记格式").fixedSize(horizontal: false, vertical: true)
                HStack {
                    Text(materials.markdown?.lastPathComponent ?? "").foregroundStyle(.secondary)
                    Button("重新读取", action: reloadCopy)
                }
            }.textSelection(.enabled)
        }
        HStack(alignment: .top) {
            Text("话题").fontWeight(.medium).frame(width: 90, alignment: .leading)
            Text(note?.hashtags ?? "").foregroundStyle(Color.accentColor)
                .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
        }
        Text("两平台共用同一份图文，仅填入所选账号，核对后请手动发布。").font(.caption).foregroundStyle(.secondary)
    }

    private var shopButton: String {
        let targets = destinations
        return targets.count == 1 ? "填入" + targets[0].platform.name : "填入所选平台"
    }

    private var platforms: [VideoDraftPlatform] {
        if shop { return [.xiaohongshu, .douyin] }
        let order: [VideoDraftPlatform] = [.douyin, .xiaohongshu, .bilibili, .x]
        return order + VideoDraftPlatform.overseas
    }

    private func account(_ platform: VideoDraftPlatform) -> Binding<SafariTarget> {
        if shop { return platform == .douyin ? $shopDouyin : $shopAccount }
        return switch platform {
        case .x: $xAccount
        case .xiaohongshu: $xhsAccount
        case .douyin: $douyinAccount
        case .bilibili: $biliAccount
        case .tiktok: $tikTokAccount
        case .instagram: $instagramAccount
        case .youtube: $youTubeAccount
        case .facebook: $facebookAccount
        }
    }

    private func topicIssue(for platform: VideoDraftPlatform) -> String? {
        if shop { return nil }
        do {
            _ = try PublicationTopics.routed(topicInputs, to: platform)
            if platform == .youtube, let post = try? post(for: platform) {
                try PublicationTopics.validateYouTubeHashtagCount(PublicationTopics.hashtagNames(in: post.title + "\n" + post.body).count)
            }
            return nil
        } catch { return error.localizedDescription }
    }

    private var destinations: [Destination] {
        platforms.flatMap { platform in
            account(platform).wrappedValue.profiles.map { Destination(platform: platform, account: $0) }
        }
    }

    private var hasDistributionInput: Bool {
        materials.project != nil || materials.markdown != nil ||
            materials.media != nil || !materials.covers.isEmpty ||
            topicInputs.values.contains { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    private var canClearInputs: Bool {
        declareAI || !scheduleEnabled || schedulePreset != .domestic || hasDistributionInput ||
            !destinations.isEmpty || topicInputs.values.contains { !$0.isEmpty } ||
            !messages.isEmpty || !choosingError.isEmpty || stopped
    }

    private var distributionBlocker: String? {
        if running { return "Studio 正在处理任务，请稍候。" }
        if switchingTimeZone { return "请等待系统时区切换完成。" }
        if !choosingError.isEmpty { return choosingError }
        let selected = platforms.filter { account($0).wrappedValue != .none }
        var problems = materials.missingSourceIssues(requiresVideo: selected.contains {
            DraftPlatform(rawValue: $0.rawValue) == nil
        })
        if !problems.isEmpty && (materials.media == nil || selected.isEmpty) { return problems.joined(separator: "\n") }
        guard !selected.isEmpty else { return "请选择至少一个平台的分发账号。" }
        problems += selected.flatMap { platform in
            [materialIssue(for: platform), topicIssue(for: platform)].compactMap { $0 }.map { platform.name + " · " + $0 }
        }
        if let markdown = materials.markdown, FileManager.default.fileExists(atPath: markdown.path) {
            var seen = Set<String>()
            let copyProblems = selected.compactMap { copyIssue(for: $0) }.filter { seen.insert($0).inserted }
            if !copyProblems.isEmpty {
                problems.append("配文「" + markdown.lastPathComponent + "」\n" + copyProblems.joined(separator: "\n")
                                + "\n修改后点「重新读取」。")
            }
        }
        if !problems.isEmpty { return problems.joined(separator: "\n") }
        if scheduleEnabled {
            if schedulePreset == .custom {
                let schedule = DistributionSchedule(date: scheduledDate, timeZone: .autoupdatingCurrent)
                let now = Date.now.timeIntervalSince1970
                if schedule.timestamp <= now || schedule.timestamp < now + leadTime(for: selected) {
                    return "请选择符合所选平台提前量的未来时间。"
                }
            } else if selected.contains(where: { $0.usesNewYorkSchedule != (schedulePreset == .overseas) }) {
                return "国内、国外平台请按对应方案分开分发，或选自定义统一时间。"
            }
        }
        return nil
    }

    var body: some View {
        let blocker = task == nil ? distributionBlocker : nil
        let distributionSpace = "StudioDistribution"
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        Text("通用设置").font(.headline)
                        if let project = materials.project {
                            Text(project.lastPathComponent).foregroundStyle(.secondary).lineLimit(1).help(project.path)
                        }
                        Spacer()
                        Button("选择项目", action: chooseProject)
                        Button("清空", action: clearInputs)
                            .disabled(!canClearInputs)
                            .help("清空当前项目、文件和话题")
                    }
                    if shop {
                        ScrollView(.horizontal) {
                            HStack(spacing: 12) {
                                ForEach(materials.media?.images ?? [], id: \.self) { file in
                                    VStack {
                                        ProjectThumbnail(url: file, width: 82, height: 105)
                                        Text(file.lastPathComponent).font(.caption)
                                    }
                                }
                            }
                        }
                    } else { mediaInputs }
                    if shop { shopPreview } else {
                    sourceRow("配文", file: materials.markdown, action: chooseCopy, reload: reloadCopy) {
                        materials.markdown = nil
                        copy = ""
                        resetResults()
                    }
                    ForEach(VideoCoverRatio.allCases, id: \.self) { ratio in
                        sourceRow("封面 " + ratio.rawValue, file: materials.covers[ratio]) {
                            chooseCover(ratio)
                        } remove: {
                            materials.covers[ratio] = nil
                            resetResults()
                        }
                    }
                    scheduleControls
                    }
                    Toggle("笔记含AI合成内容（仅小红书）", isOn: $declareAI)
                        .toggleStyle(.checkbox)
                        .help("填稿时在小红书「添加内容类型声明」中选择并核对该声明")
                        .onChange(of: declareAI) { _ in resetResults() }
                    if !choosingError.isEmpty {
                        Text(choosingError).font(.caption).foregroundStyle(.red).textSelection(.enabled)
                    }
                }.padding(12).modifier(DistributionPanel()).disabled(running)

                VStack(alignment: .leading, spacing: 9) {
                    HStack {
                        Text("平台设置").font(.headline)
                        Spacer()
                        Text("Safari 填稿").font(.caption).foregroundStyle(.secondary)
                    }
                    ForEach(platforms, id: \.self, content: platformRow)
                    Divider()
                    if !shop && Bundle.main.object(forInfoDictionaryKey: "StudioTimeZoneHelperIdentifier") != nil { SystemTimeZoneControl(switching: $switchingTimeZone).disabled(running) }
                    HStack {
                        if hasDistributionInput || running || scheduleFailure != nil {
                            Text(scheduleFailure ?? blocker ?? "检查各平台草稿后，可在 Safari 发布。")
                                .font(.caption).foregroundStyle(scheduleFailure == nil && blocker == nil ? Color.secondary : .orange)
                                .fixedSize(horizontal: false, vertical: true)
                                .textSelection(.enabled)
                        }
                        Spacer()
                        if let task {
                            Button(stopping ? "正在停止…" : "停止分发", role: .destructive) {
                                stopping = true
                                task.cancel()
                            }.disabled(stopping)
                        } else {
                            Button(shop ? shopButton : "一键分发", action: requestDistribution)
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
        .onAppear {
            let args = CommandLine.arguments
            if materials.project == nil, args.count == 3, args[1] == "--preview-shop" {
                loadFolder(URL(fileURLWithPath: args[2], isDirectory: true))
            }
        }
        .coordinateSpace(name: distributionSpace)
        .confirmationDialog("接近预设发布时间", isPresented: $scheduleChoice, titleVisibility: .visible) {
            Button("只填稿，手动发布") { distribute(useSchedule: false) }
            Button("按下一个可发时刻设置定时") { distribute() }
            Button("取消", role: .cancel) {}
        } message: {
            Text(scheduleChoiceMessage)
        }
        .onChange(of: topicInputs) { _ in if !running { resetResults() } }
        .onChange(of: focusedTopic) { current in
            for platform in platforms where platform != current {
                guard let input = topicInputs[platform],
                      let normalized = try? PublicationTopics.normalizedInput(input, for: platform),
                      input != normalized else { continue }
                topicInputs[platform] = normalized
            }
        }
        .onChange(of: scheduleEnabled) { enabled in
            if enabled && scheduledDate <= .now { scheduledDate = .now.addingTimeInterval(3600) }
            resetResults()
        }
        .onChange(of: scheduledDate) { _ in resetResults() }
        .onChange(of: schedulePreset) { _ in resetResults() }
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

    private var scheduleControls: some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(spacing: 10) {
                Toggle("定时", isOn: $scheduleEnabled).toggleStyle(.checkbox)
                if scheduleEnabled {
                    Picker("定时方案", selection: $schedulePreset) {
                        ForEach(DistributionSchedulePreset.allCases, id: \.self) { preset in
                            Text(preset.rawValue).tag(preset)
                        }
                    }.labelsHidden().pickerStyle(.segmented).fixedSize().accessibilityLabel("定时方案")
                    if schedulePreset == .custom {
                        DatePicker("发布时间", selection: $scheduledDate, displayedComponents: [.date, .hourAndMinute])
                            .labelsHidden().fixedSize()
                            .environment(\.timeZone, .autoupdatingCurrent)
                            .accessibilityLabel("发布时间")
                    }
                }
            }
            if scheduleEnabled {
                if let zone = schedulePreset.zone {
                    TimelineView(PeriodicTimelineSchedule(from: Date.now, by: 30)) { context in
                        Text(schedulePreview(after: context.date, zone: zone))
                            .font(.caption).foregroundStyle(.secondary)
                    }
                } else {
                    Text("当前系统时区 · " + TimeZone.autoupdatingCurrent.identifier)
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
        }
    }

    private func schedulePreview(after now: Date, zone: DistributionTimeZone) -> String {
        guard let date = plannedDate(for: schedulePreset, after: now, platforms: destinations.map(\.platform)) else {
            return "没有可用的定时时间"
        }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "zh_CN")
        formatter.timeZone = schedulePreset.localTimeZone
        formatter.dateFormat = "M月d日 EEEE HH:mm"
        return "最近可发 · " + formatter.string(from: date) + " · " + zone.title
    }

    private func topicField(_ platform: VideoDraftPlatform) -> some View {
        let input = Binding(
            get: { topicInputs[platform, default: ""] },
            set: { topicInputs[platform] = $0 }
        )
        return HStack(alignment: .firstTextBaseline, spacing: 5) {
            Text("话题").font(.caption)
            TextField(platform == .bilibili ? "标签1、标签2" : "话题1、话题2", text: input, axis: .vertical)
                .textFieldStyle(.roundedBorder)
                .lineLimit(1...3)
                .frame(minWidth: 58, maxWidth: .infinity)
                .textInsertionPointer()
                .accessibilityLabel(platform.name + "话题")
                .focused($focusedTopic, equals: platform)
                .onExitCommand { focusedTopic = nil }
                .onGeometryChange(for: CGRect.self) { proxy in
                    proxy.frame(in: .named("StudioDistribution"))
                } action: { frame in
                    topicFrames[platform] = frame
                }
        }
        .disabled(running)
    }

    private var mediaInputs: some View {
        let pictures = materials.media?.images ?? []
        return VStack(alignment: .leading, spacing: 6) {
            if pictures.isEmpty {
                sourceRow("视频/图片", file: materials.media?.video, action: chooseMedia) {
                    materials.media = nil
                    resetResults()
                }
            } else {
                HStack {
                    Text("视频/图片").fontWeight(.medium).frame(width: 90, alignment: .leading)
                    Text("\(pictures.count) 张图片")
                    Spacer()
                    Button("更换", action: chooseMedia).accessibilityLabel("更换视频或图片")
                }
                ForEach(pictures.indices, id: \.self) { index in
                    HStack {
                        ProjectThumbnail(url: pictures[index], width: 32, height: 32)
                        Text(pictures[index].lastPathComponent).lineLimit(1)
                        Spacer()
                        Button { movePicture(at: index, by: -1) } label: { Image(systemName: "arrow.up") }
                            .disabled(index == 0).accessibilityLabel("上移")
                        Button { movePicture(at: index, by: 1) } label: { Image(systemName: "arrow.down") }
                            .disabled(index + 1 == pictures.count).accessibilityLabel("下移")
                        Button { removePicture(at: index) } label: { Image(systemName: "minus.circle") }
                            .accessibilityLabel("移除配图")
                    }.buttonStyle(.borderless)
                }
            }
        }
    }

    private func movePicture(at index: Int, by offset: Int) {
        guard var pictures = materials.media?.images,
              pictures.indices.contains(index), pictures.indices.contains(index + offset) else { return }
        pictures.swapAt(index, index + offset)
        materials.media = .images(pictures)
        resetResults()
    }

    private func removePicture(at index: Int) {
        guard var pictures = materials.media?.images, pictures.indices.contains(index) else { return }
        pictures.remove(at: index)
        materials.media = pictures.isEmpty ? nil : .images(pictures)
        resetResults()
    }

    private func platformRow(_ platform: VideoDraftPlatform) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack {
                Text(platform.name).fontWeight(.medium).frame(width: 65, alignment: .leading)
                if materials.media?.images.isEmpty != false {
                    let coverHint = if platform.coverSlots.isEmpty {
                        platform.isOverseas ? "封面 9:16（可选）" : "视频默认缩略图"
                    } else {
                        "封面 " + platform.coverSlots.map(\.rawValue).joined(separator: "、")
                    }
                    Text(coverHint)
                        .font(.caption).foregroundStyle(.secondary)
                        .lineLimit(1).frame(width: 102, alignment: .leading)
                        .help(coverHint)
                }
                if shop { Spacer() } else { topicField(platform) }
                if (try? post(for: platform)) != nil {
                    Button("查看配文") { preview = platform }.buttonStyle(.link)
                }
                Picker(platform.name + "分发账号", selection: account(platform)) {
                    ForEach(shop ? [SafariTarget.none, .first, .second] : SafariTarget.allCases, id: \.self) { target in
                        Text(target == .none ? "不分发" : target.displayName).tag(target)
                    }
                }.labelsHidden().frame(width: 145).disabled(running)
                    .accessibilityLabel(platform.name + "分发账号")
            }
            if let issue = topicIssue(for: platform) {
                Text(issue).font(.caption).foregroundStyle(.red)
            }
            if account(platform).wrappedValue != .none,
               let issue = materialIssue(for: platform) ?? (materials.markdown == nil ? nil : copyIssue(for: platform)) {
                let missingOverseasCover = platform.isOverseas && materials.media?.video != nil &&
                    platform.missingCoverIssue(in: materials.covers) != nil
                Text(issue).font(.caption).foregroundStyle(missingOverseasCover ? Color.yellow : Color.secondary)
            }
            if materials.media?.video != nil, let post = try? post(for: platform),
               let warning = platform.copyLengthWarning(title: post.title, body: post.body) {
                Text("填稿前 · " + warning).font(.caption).foregroundStyle(.yellow)
            }
            ForEach(destinations.filter { $0.platform == platform }, id: \.self) { destination in
                if let stage = stages[destination] {
                    HStack {
                        ProgressView().controlSize(.small)
                        Text(destination.account.displayName + " · " + stage)
                    }.font(.caption)
                } else if let message = messages[destination] {
                    Text(destination.account.displayName + " · " + message)
                        .font(.caption).foregroundStyle(complete.contains(destination) ? Color.secondary : .yellow)
                        .textSelection(.enabled)
                    if let rows = traffic[destination], !rows.isEmpty {
                        trafficDetails(rows, destination: destination)
                    }
                    ForEach(Array((topicNotices[destination] ?? []).enumerated()), id: \.offset) { _, notice in
                        Text(notice).font(.caption).foregroundStyle(.yellow).textSelection(.enabled)
                    }
                }
            }
        }
    }

    private func trafficDetails(_ rows: [TopicTraffic], destination: Destination) -> some View {
        let review = rows.filter(\.needsReview).count
        let title = (destination.platform == .bilibili ? "投稿标签" : "话题流量") + " · \(rows.count) 项" + (review > 0 ? " · \(review) 项待核" : "")
        return VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(title).fontWeight(.medium)
                Button("复制明细") {
                    let header = destination.platform.name + " · " + destination.account.displayName
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(([header] + rows.map(\.displayText)).joined(separator: "\n"), forType: .string)
                }.buttonStyle(.link)
            }
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                Text(row.displayText).monospacedDigit().foregroundStyle(row.needsReview ? Color.orange : Color.primary)
                    .textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            }
        }.font(.caption).padding(.vertical, 4)
    }

    private func sourceRow(_ name: String, file: URL?, action: @escaping () -> Void, reload: (() -> Void)? = nil,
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
            if file != nil, let reload {
                Button("重新读取", action: reload).help("重新读取修改后的配文文件")
            }
            Button(file == nil ? "选择" : "更换", action: action).accessibilityLabel("选择" + name)
        }
    }

    private func post(for platform: VideoDraftPlatform) throws -> PublicationPacket.Post {
        if shop { return try ShopNote(copy).post }
        let post: PublicationPacket.Post
        if materials.media?.images.isEmpty == false {
            guard let channel = DraftPlatform(rawValue: platform.rawValue) else {
                throw DistributionError.message("此平台目前仅支持视频填稿。")
            }
            post = try PublicationPacket.imagePost(copy, platform: channel)
        } else {
            post = try PublicationPacket.videoPost(copy, key: platform.rawValue, name: platform.name)
        }
        let topics = try? PublicationTopics.routed(topicInputs, to: platform)
        let body = topics.map {
            PublicationTopics.body(post.body, replacingTailWith: platform == .bilibili ? [] : $0)
        } ?? post.body
        return .init(title: post.title, body: PublicationTopics.formattedCaption(body, for: platform))
    }

    private func materialIssue(for platform: VideoDraftPlatform) -> String? {
        switch materials.media {
        case .video:
            return platform.missingCoverIssue(in: materials.covers)
        case .images(let pictures):
            guard DraftPlatform(rawValue: platform.rawValue) != nil else { return "缺少视频，此平台仅支持视频填稿。" }
            if platform == .x && pictures.count > 4 { return "X 图文最多支持 4 张配图。" }
        case nil:
            return nil
        }
        return nil
    }

    private func copyIssue(for platform: VideoDraftPlatform) -> String? {
        if materials.media?.images.isEmpty == false && DraftPlatform(rawValue: platform.rawValue) == nil { return nil }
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
        loadFolder(folder)
    }

    private func loadFolder(_ folder: URL) {
        do {
            let selected = try VideoMaterials.loadProject(folder)
            let text = try selected.markdown.map(readCopy) ?? ""
            if selected.project != materials.project {
                topicInputs.removeAll()
                declareAI = false
                if selected.media?.video != nil {
                    for platform in [VideoDraftPlatform.xiaohongshu, .douyin, .bilibili] {
                        if let input = try? PublicationTopics.markdownInput(text, for: platform) {
                            topicInputs[platform] = try PublicationTopics.normalizedInput(input, for: platform)
                        }
                    }
                }
            }
            materials = selected
            if selected.markdown?.pathExtension.lowercased() == "txt" {
                topicInputs.removeAll()
                copy = text
                scheduleEnabled = false
                shopDouyin = .none
                shopAccount = .second
                resetResults()
            } else { applyCopy(text) }
        } catch { choosingError = error.localizedDescription }
    }

    private func chooseMedia() {
        let urls = pick(types: [.movie, .video, .image], multiple: true)
        guard !urls.isEmpty else { return }
        do {
            let alreadyHadVideo = materials.media?.video != nil
            materials.media = try DistributionMedia.selection(urls)
            if !alreadyHadVideo, materials.media?.video != nil,
               let preset = PublicationPacket.schedulePreset(for: copy) {
                applyVideoDefaults(for: preset)
            }
            resetResults()
        } catch {
            choosingError = error.localizedDescription
        }
    }

    private func chooseCopy() {
        let types = ["md", "markdown"].compactMap { UTType(filenameExtension: $0) }
        guard let url = pick(types: types).first else { return }
        do {
            let text = try readCopy(url)
            materials.markdown = url
            applyCopy(text)
        } catch { choosingError = error.localizedDescription }
    }

    private func readCopy(_ url: URL) throws -> String {
        do { return try String(contentsOf: url, encoding: .utf8) }
        catch { throw DistributionError.message("无法读取配文「\(url.lastPathComponent)」。\(error.localizedDescription)") }
    }

    private func reloadCopy() {
        guard let url = materials.markdown else { return }
        do {
            copy = try readCopy(url)
            resetResults()
        } catch { choosingError = error.localizedDescription }
    }

    private func applyCopy(_ text: String) {
        copy = text
        if let preset = PublicationPacket.schedulePreset(for: text) {
            schedulePreset = preset
            if materials.media?.video != nil { applyVideoDefaults(for: preset) }
        }
        resetResults()
    }

    private func applyVideoDefaults(for preset: DistributionSchedulePreset) {
        scheduleEnabled = preset != .overseas
        let selected: [VideoDraftPlatform] = preset == .domestic ? [.douyin, .xiaohongshu, .bilibili] : VideoDraftPlatform.overseas
        for platform in platforms {
            account(platform).wrappedValue = selected.contains(platform) ? .first : .none
        }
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

    private func clearInputs() {
        focusedTopic = nil
        preview = nil
        declareAI = false
        scheduleEnabled = true
        schedulePreset = .domestic
        scheduledDate = .now.addingTimeInterval(3600)
        materials = VideoMaterials()
        copy = ""
        topicInputs.removeAll()
        for platform in platforms { account(platform).wrappedValue = .none }
        resetResults()
    }

    private func resetResults() {
        choosingError = ""
        scheduleFailure = nil
        complete.removeAll()
        messages.removeAll()
        topicNotices.removeAll()
        traffic.removeAll()
        access = nil
        stopped = false
    }

    private func requestDistribution() {
        guard distributionBlocker == nil else { return }
        let now = Date.now
        if scheduleEnabled, let slot = schedulePreset.nearbySlot(at: now), let zone = schedulePreset.zone {
            let formatter = DateFormatter()
            formatter.timeZone = schedulePreset.localTimeZone
            formatter.dateFormat = "M月d日 HH:mm"
            let next = plannedDate(for: schedulePreset, after: now, platforms: destinations.map(\.platform))
            let nextText = next.map { formatter.string(from: $0) } ?? "待确认"
            scheduleChoiceMessage = "预设时段为\(zone.title) \(formatter.string(from: slot))。按当前所选平台的要求，下一可发时刻为 \(nextText)。"
            scheduleChoice = true
            return
        }
        distribute()
    }

    private func distribute(useSchedule: Bool = true) {
        let queue = destinations
        guard distributionBlocker == nil, let media = materials.media else { return }
        focusedTopic = nil
        let attempt = UUID()
        let markdown = materials.markdown
        let covers = materials.covers
        let topicInputs = topicInputs
        let requestAI = declareAI
        let previewText = shop ? copy : nil
        let preset = !shop && useSchedule && scheduleEnabled ? schedulePreset : nil
        let customDate = scheduledDate
        resetResults()
        running = true
        task = Task {
            defer {
                stopped = Task.isCancelled
                stages.removeAll()
                task = nil
                stopping = false
                running = false
            }
            let schedule: DistributionSchedule?
            if let preset {
                do {
                    try Task.checkCancellation()
                    let now = Date.now
                    guard let date = preset == .custom ? customDate :
                        plannedDate(for: preset, after: now, platforms: queue.map(\.platform)) else {
                        throw DistributionError.message("未找到下一个可发布时段。")
                    }
                    let planned = DistributionSchedule(date: date, timeZone: preset.localTimeZone)
                    guard planned.timestamp > now.timeIntervalSince1970,
                          planned.timestamp >= now.timeIntervalSince1970 + leadTime(for: queue.map(\.platform)) else {
                        throw DistributionError.message("该时间已进入平台要求的提前量，请重新检查定时。")
                    }
                    schedule = planned
                } catch is CancellationError {
                    return
                } catch {
                    scheduleFailure = error.localizedDescription
                    return
                }
            } else {
                schedule = nil
            }
            typealias Pending = (destination: Destination, draft: Draft)
            @MainActor @Sendable func run(_ destinations: [Destination], batch: VideoDraftBatch? = nil,
                                          resuming: Draft? = nil) async -> [Pending] {
                var pending: [Pending] = []
                var drafts: [VideoDraftPlatform: Draft] = [:]
                for destination in destinations {
                    guard !Task.isCancelled else { break }
                    stages[destination] = resuming == nil ? "正在准备素材" : "核对 YouTube 原稿"
                    var requested = [String]()
                    if resuming == nil {
                        traffic[destination] = nil
                        topicNotices[destination] = nil
                    }
                    var deferred = false
                    defer { if !deferred { stages.removeValue(forKey: destination) } }
                    let platform = destination.platform
                    do {
                        var platformSchedule = schedule
                        if let schedule {
                            let now = Date.now.timeIntervalSince1970
                            guard schedule.timestamp > now, schedule.timestamp >= now + platform.minimumScheduleLead else {
                                throw DistributionError.message("此平台的定时提前量已不足，请重新选择时间。")
                            }
                            platformSchedule?.minimumLead = platform.minimumScheduleLead
                        }
                        let draft: Draft
                        if let cached = resuming ?? drafts[platform] {
                            draft = cached
                        } else {
                            let routed = try PublicationTopics.routed(topicInputs, to: platform)
                            draft = try await Task.detached(priority: .userInitiated) {
                                if let video = media.video, let markdown {
                                    let (prepared, token) = try VideoDraft.prepare(video: video, markdown: markdown, covers: covers, platform: platform, topics: routed, declareAI: requestAI)
                                    var videoDraft = prepared
                                    if platform == .youtube && batch != nil { videoDraft.youtubePass = .prepare }
                                    return Draft.video(videoDraft, token)
                                }
                                if let markdown, let channel = DraftPlatform(rawValue: platform.rawValue) {
                                    var job = try PublicationPacket.prepare(images: media.images, markdown: markdown, platform: channel, topics: routed, previewText: previewText)
                                    job.declareAI = requestAI && channel == .xiaohongshu
                                    return Draft.photos(job, channel)
                                }
                                throw DistributionError.message("请检查视频与配文。")
                            }.value
                            drafts[platform] = draft
                        }
                        try Task.checkCancellation()
                        requested = draft.requestedTopics
                        let result = try await draft.open(for: destination.account, attempt: attempt, batch: batch,
                                                          showInSafari: destination == queue.first,
                                                          schedule: platformSchedule) { current in
                            if stages[destination] != nil { stages[destination] = current }
                        }
                        traffic[destination] = TopicTraffic.report(requested, result?.topicTraffic ?? [])
                        if let result, result.status == .youtubePending, resuming == nil, batch != nil,
                           case .video(var video, let token) = draft, video.youtubePass == .prepare {
                            // Retain the exact payload and attempt. Never prepare a new upload to finish this draft.
                            video.youtubePass = .finish
                            pending.append((destination, .video(video, token)))
                            deferred = true
                            stages[destination] = result.status.reviewMessage
                            topicNotices[destination] = result.topicNotes
                            continue
                        }
                        if result == nil || result?.status == .ready || result?.status == .scheduledFields {
                            complete.insert(destination)
                        }
                        let statusMessage = result?.status.reviewMessage ??
                            (platform.isOverseas ? "已填稿，请在 Safari 检查后发布" : "草稿已准备")
                        messages[destination] = statusMessage
                        topicNotices[destination] = result?.topicNotes
                    } catch is CancellationError {
                        break
                    } catch {
                        let partial = (error as? TopicReceiptError)?.rows ?? traffic[destination] ?? []
                        traffic[destination] = TopicTraffic.report(requested, partial)
                        messages[destination] = error.localizedDescription
                        if let permission = error as? SafariAccess { access = permission }
                    }
                }
                return pending
            }

            let lanes = platforms.map { platform in queue.filter { $0.platform == platform } }.filter { !$0.isEmpty }
            if media.video != nil, queue.count > 1 {
                do {
                    for destination in queue { stages[destination] = "正在连接 Safari" }
                    try await DistributionJob.authorizeSafari()
                    let batch = try VideoDraftBatch()
                    await VideoDraftQueue.run(lanes, prepare: { lane in
                        await run(lane, batch: batch)
                    }, finish: { job in
                        _ = await run([job.destination], batch: batch, resuming: job.draft)
                    })
                } catch {
                    for destination in lanes.joined() { messages[destination] = error.localizedDescription }
                    if let permission = error as? SafariAccess { access = permission }
                }
            } else {
                _ = await run(queue)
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
