import SwiftUI

struct AIHotspotView: View {
    private enum Filter: String, CaseIterable {
        case focus = "重点"
        case all = "全部"
    }

    @ObservedObject var store: AIHotspotStore
    @State private var filter = Filter.focus
    @State private var showConnections = false

    private var ordered: [AIHotspot] {
        let now = Date()
        let visible: [AIHotspot]
        switch filter {
        case .focus:
            visible = store.snapshot.events.filter {
                now.timeIntervalSince($0.latest) < 86_400 &&
                (!$0.angles.isEmpty ||
                 ($0.sources.contains { $0.kind == .release || $0.kind == .discussion } && $0.sources.count > 1))
            }
        case .all: visible = store.snapshot.events
        }
        return visible.sorted {
            let leftNew = $0.changed > (store.previousVisit ?? .distantPast)
            let rightNew = $1.changed > (store.previousVisit ?? .distantPast)
            if leftNew != rightNew { return leftNew }
            let left = $0.ranking(at: now)
            let right = $1.ranking(at: now)
            if left != right { return left > right }
            return $0.latest > $1.latest
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) {
                    heading.fixedSize(horizontal: true, vertical: false)
                    Spacer(minLength: 0)
                    actions
                }
                VStack(alignment: .leading, spacing: 6) {
                    heading.fixedSize(horizontal: false, vertical: true)
                    actions
                }
            }
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) {
                    scanService.fixedSize()
                    scanDetail.fixedSize()
                    Spacer(minLength: 0)
                    if !store.snapshot.coverage.isEmpty { coverageMenu }
                }
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        scanService.fixedSize()
                        Spacer(minLength: 0)
                        if !store.snapshot.coverage.isEmpty { coverageMenu }
                    }
                    scanDetail
                }
            }.font(.caption).foregroundStyle(.secondary)
            Divider()
            HStack {
                Picker("热点筛选", selection: $filter) {
                    ForEach(Filter.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                }.labelsHidden().pickerStyle(.segmented).fixedSize()
                Spacer()
                Text("\(ordered.count) 条 · 共 \(store.snapshot.events.count) 条线索").font(.caption).foregroundStyle(.secondary)
            }
            if ordered.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text(store.refreshing ? "正在找热点" : "这一页暂无热点").font(.headline)
                    if !store.refreshing, store.snapshot.coverage.contains(where: { $0.count == nil }) {
                        Text("部分来源暂未读到，查看来源覆盖或重新扫描。").foregroundStyle(.secondary)
                    }
                    Spacer()
                }.frame(maxWidth: .infinity, alignment: .leading).padding(.top, 22)
            } else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 6) {
                        ForEach(ordered) { HotspotCard(event: $0, previousVisit: store.previousVisit) }
                    }.padding(.vertical, 2).padding(.trailing, 4)
                }
            }
        }.sheet(isPresented: $showConnections) { HotspotConnections(store: store) }
    }

    private var heading: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("AI 热点脑暴").font(.title2.bold())
            Text("每 6 小时汇总热点，优先看传播与脑暴角度").font(.callout).foregroundStyle(.secondary)
        }
    }

    private var actions: some View {
        HStack(spacing: 6) {
            Button { showConnections = true } label: {
                Label("连接", systemImage: "dot.radiowaves.left.and.right")
            }
            Button { store.refresh() } label: {
                Label("找新热点", systemImage: "arrow.clockwise")
            }
            .buttonStyle(.borderedProminent).disabled(store.refreshing)
        }.fixedSize()
    }

    private var scanService: some View {
        Label(store.wireRunning ? "本机 6 小时扫描服务运行中" : "本机扫描服务未连接",
              systemImage: store.wireRunning ? "circle.fill" : "circle")
            .foregroundStyle(store.wireRunning ? Color.green : Color.secondary)
    }

    private var scanDetail: some View {
        HStack(spacing: 4) {
            if store.refreshing {
                ProgressView().controlSize(.small)
                Text(store.status).fixedSize(horizontal: false, vertical: true)
            } else if let date = store.snapshot.scanned {
                Text("最近完整扫描 \(date.formatted(.dateTime.month().day().hour().minute())) · 每 6 小时自动")
                    .fixedSize(horizontal: false, vertical: true)
            }
            if store.storageError { Text("本地记录保存失败").foregroundStyle(.orange) }
        }
    }

    private var coverageMenu: some View {
        let success = store.snapshot.coverage.filter { $0.count != nil }.count
        return Menu {
            ForEach(store.snapshot.coverage) { source in
                Text(source.name + (source.count.map { " · \($0) 条" + (source.incomplete ? "（部分）" : "") } ?? " · 暂未读到"))
            }
        } label: {
            Text("来源覆盖 \(success)/\(store.snapshot.coverage.count)")
        }.menuStyle(.borderlessButton).fixedSize()
    }
}

private struct HotspotCard: View {
    let event: AIHotspot
    let previousVisit: Date?
    @State private var expanded = false

    private var listed: [HotspotSource] {
        event.sources.sorted {
            if ($0.kind == .release) != ($1.kind == .release) { return $0.kind == .release }
            if ($0.kind == .discussion) != ($1.kind == .discussion) { return $0.kind == .discussion }
            return $0.published > $1.published
        }
    }

    var body: some View {
        DisclosureGroup(isExpanded: $expanded) {
            VStack(alignment: .leading, spacing: 7) {
                if !event.summary.isEmpty { Text(event.summary).font(.callout).textSelection(.enabled) }
                if !event.hook.isEmpty { Text("看点 · " + event.hook).font(.callout.bold()).textSelection(.enabled) }
                ForEach(Array(event.angles.enumerated()), id: \.offset) { angle in
                    Text("• " + angle.element).font(.callout).textSelection(.enabled)
                }
                if event.angles.isEmpty { Text("脑暴角度待补充").font(.caption).foregroundStyle(.secondary) }
                Divider()
                ForEach(listed) { source in
                    VStack(alignment: .leading, spacing: 2) {
                        Link(source.title, destination: source.url).font(.callout)
                        Text(sourceLine(source)).font(.caption).foregroundStyle(.secondary)
                    }
                }
            }.frame(maxWidth: .infinity, alignment: .leading).padding(.top, 9)
        } label: {
            VStack(alignment: .leading, spacing: 3) {
                Text(event.title).font(.headline).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 8) {
                    if event.changed > (previousVisit ?? .distantPast) {
                        Text(event.firstSeen > (previousVisit ?? .distantPast) ? "新发现" : "有更新")
                            .foregroundStyle(Color.accentColor)
                    }
                    if event.isOfficialRelease {
                        Text("官方发布").foregroundStyle(Color.accentColor)
                    }
                    Text(event.latest.formatted(event.sources.filter { $0.published == event.latest }.allSatisfy { $0.dayOnly == true }
                                                 ? .dateTime.month().day() : .dateTime.month().day().hour().minute()))
                    Text("\(event.sources.count) 个来源")
                }.font(.caption).foregroundStyle(.secondary)
                if !expanded, !event.hook.isEmpty {
                    Text(event.hook).font(.callout).fixedSize(horizontal: false, vertical: true).foregroundStyle(.secondary)
                }
            }
        }
        .padding(.horizontal, 9).padding(.vertical, 7)
        .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Color.secondary.opacity(0.22)).allowsHitTesting(false))
    }

    private func sourceLine(_ source: HotspotSource) -> String {
        let published = source.published.formatted(source.dayOnly == true ? .dateTime.month().day() : .dateTime.month().day().hour().minute())
        var parts = [source.kind.rawValue, source.publisher, published]
        if source.early == true {
            parts.append("发现 " + (source.observedEarly ?? source.observed).formatted(.dateTime.hour().minute().second()))
        }
        if let comments = source.comments { parts.append("\(comments) 条评论") }
        if let rank = source.rank { parts.append("热榜第 \(rank)") }
        if !source.detail.isEmpty {
            parts.append(source.kind == .trend ? source.detail + " 搜索量" : source.detail)
        }
        return parts.joined(separator: " · ")
    }
}


private struct HotspotConnections: View {
    @ObservedObject var store: AIHotspotStore
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("热点扫描服务").font(.title2.bold())
                Spacer()
                Button("完成") { dismiss() }.keyboardShortcut(.cancelAction)
            }
            Text(store.wireRunning ? "本机 6 小时扫描服务运行中" : "本机扫描服务未连接")
                .foregroundStyle(store.wireRunning ? Color.green : Color.secondary)
            GroupBox("自动扫描") {
                VStack(alignment: .leading, spacing: 6) {
                    Text("所有公开来源的周期扫描统一为每 6 小时一次。")
                    Text("实时 X / Bluesky 常驻流已停用；“找新热点”仍可手动立即执行。")
                        .font(.caption).foregroundStyle(.secondary)
                }.frame(maxWidth: .infinity, alignment: .leading)
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 7) {
                    ForEach(store.wireChannels.keys.sorted(), id: \.self) { name in
                        HStack {
                            Text(name)
                            Spacer()
                            Text(store.wireChannels[name] ?? "").foregroundStyle(.secondary)
                        }
                    }
                }
            }.frame(maxHeight: 265)
        }.padding(20).frame(width: 545)
    }
}
