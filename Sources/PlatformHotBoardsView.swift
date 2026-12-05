import SwiftUI

struct PlatformHotBoardsView: View {
    @State private var platform = HotBoardPlatform.douyin
    @State private var state = PlatformHotBoards.load()
    @State private var refreshing = false
    @State private var saveFailed = false
    @State private var showSource = false
    @State private var serviceRunning = false
    private let timer = Timer.publish(every: 15, on: .main, in: .common).autoconnect()

    var body: some View {
        VStack(alignment: .leading, spacing: 11) {
            header
            statusRow
            Divider()
            HStack {
                Picker("平台", selection: $platform) {
                    ForEach(HotBoardPlatform.allCases) { Text($0.title).tag($0) }
                }
                .labelsHidden()
                .pickerStyle(.segmented)
                .fixedSize()
                Spacer()
                if let board = state.boards[platform.rawValue] {
                    let current = state.current.contains(platform.rawValue)
                    let prefix = current ? "榜单采集于" : "上次可用榜单 · 采集于"
                    Text("\(prefix) \(timestamp(board.fetchedAt)) · \(board.items.count) 条")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            if let board = state.boards[platform.rawValue] {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(board.items) { entry in
                            Link(destination: entry.url) {
                                HStack(spacing: 12) {
                                    Text(entry.rank.formatted())
                                        .monospacedDigit()
                                        .foregroundStyle(.secondary)
                                        .frame(width: 25, alignment: .trailing)
                                    Text(entry.title).foregroundStyle(.primary)
                                    Spacer()
                                    if let tag = entry.tag, !tag.isEmpty {
                                        Text(tag).font(.caption).foregroundStyle(.secondary)
                                    }
                                    Image(systemName: "arrow.up.right")
                                        .font(.caption2).foregroundStyle(.secondary)
                                }
                                .padding(.vertical, 9)
                                .padding(.horizontal, 4)
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain).pointerFeedback(link: true)
                            Divider()
                        }
                    }
                }
                .id(platform)
            } else {
                Text(refreshing ? "正在读取榜单…" : "暂时无法取得" + platform.title + "热榜")
                    .foregroundStyle(.secondary)
                Spacer(minLength: 0)
            }
        }
        .task {
            syncStatus()
            await refresh()
        }
        .onReceive(timer) { _ in
            syncStatus()
            if !refreshing, Date().timeIntervalSince(state.checkedAt ?? .distantPast) >= HotspotSchedule.interval {
                Task { await refresh() }
            }
        }
    }

    private var header: some View {
        HStack {
            VStack(alignment: .leading, spacing: 4) {
                Text("平台热榜").font(.title2.bold())
                Text("\(HotspotSchedule.label)更新抖音、小红书、微博热榜")
                    .font(.callout).foregroundStyle(.secondary)
            }
            Spacer()
            Button { showSource = true } label: {
                Label("数据来源", systemImage: "dot.radiowaves.left.and.right")
            }
            .popover(isPresented: $showSource, arrowEdge: .bottom) {
                VStack(alignment: .leading, spacing: 8) {
                    Text("热榜数据来源").font(.headline)
                    Link("hot-search-crawler", destination: PlatformHotBoards.source)
                        .pointerFeedback(link: true)
                    Text("实时源缺少某个平台时，显示该平台最近可用的榜单。")
                        .font(.callout).foregroundStyle(.secondary)
                }
                .padding(14)
            }
            Button {
                Task { await refresh(force: true) }
            } label: {
                Label("刷新热榜", systemImage: "arrow.clockwise")
            }
            .buttonStyle(.borderedProminent)
            .disabled(refreshing)
        }
    }

    private var statusRow: some View {
        HStack(spacing: 8) {
            Label(serviceRunning ? "本机 6 小时刷新服务运行中" : "本机刷新服务未连接",
                  systemImage: serviceRunning ? "circle.fill" : "circle")
                .foregroundStyle(serviceRunning ? Color.green : Color.secondary)
            if refreshing {
                ProgressView().controlSize(.small)
                Text("正在刷新热榜")
            } else if let checkedAt = state.checkedAt {
                Text("最近检查 \(timestamp(checkedAt)) · \(HotspotSchedule.label)自动")
            }
            if saveFailed {
                Text("本地榜单保存失败").foregroundStyle(.orange)
            }
            Spacer()
            Menu {
                ForEach(HotBoardPlatform.allCases) { platform in
                    if let board = state.boards[platform.rawValue] {
                        let status = state.current.contains(platform.rawValue) ? "已读到" : "上次可用"
                        Text("\(platform.title) · \(status) · \(board.items.count) 条 · \(timestamp(board.fetchedAt))")
                    } else {
                        Text("\(platform.title) · 暂未读到")
                    }
                }
            } label: {
                Text("来源覆盖 \(state.current.count)/\(HotBoardPlatform.allCases.count)")
            }
            .menuStyle(.borderlessButton)
            .fixedSize()
        }
        .font(.caption)
        .foregroundStyle(.secondary)
    }

    private func timestamp(_ date: Date) -> String {
        date.formatted(.dateTime.month().day().hour().minute())
    }

    private func syncStatus() {
        state = PlatformHotBoards.load()
        serviceRunning = HotspotWireFiles.modification(HotspotWireFiles.pulse)
            .map { Date().timeIntervalSince($0) < HotspotSchedule.freshness } ?? false
    }

    @MainActor private func refresh(force: Bool = false) async {
        guard !refreshing else { return }
        refreshing = true
        defer {
            state = PlatformHotBoards.load()
            refreshing = false
        }
        do {
            try await PlatformHotBoards.refresh(force: force)
            saveFailed = false
        } catch is CancellationError {
            return
        } catch {
            saveFailed = true
        }
    }
}
