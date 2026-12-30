import SwiftUI
import AppKit

struct CodexSkillLibrary: View {
    @State private var skills: [CodexSkill] = []
    @State private var query = ""
    @State private var filter = "全部"
    @State private var loading = false
    @State private var loadedSources: SkillSourceSnapshot?
    @State private var inserting = false
    @State private var status = ""
    @State private var trusted = CodexComposer.hasAccess()
    @State private var library = PersonalSkillLibrary()
    @State private var libraryReady = false
    @State private var editing = false
    @State private var renaming: String?
    @State private var classifyOnCreate: String?
    @State private var draft = ""
    @State private var pendingDeletion: String?
    @State private var pendingRemoval: CodexSkill?
    @State private var tagging: String?
    @State private var tagRows: [CodexSkill] = []

    private var selectedCategory: String? { library.categories.contains(filter) ? filter : nil }

    private var visible: [CodexSkill] {
        // Keep the popover anchored even when its row no longer matches the current filter.
        if tagging != nil { return tagRows }
        let matches = skills.filter { library.includes($0.id, filter: filter) && $0.matches(query) }
        if let category = selectedCategory {
            let byID = Dictionary(uniqueKeysWithValues: matches.map { ($0.id, $0) })
            return (library.orders[category] ?? []).compactMap { byID[$0] }
        }
        return matches.sorted {
            return $0.title.localizedStandardCompare($1.title) == .orderedAscending
        }
    }

    var body: some View {
        let rows = visible
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                HStack(spacing: 6) {
                    Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                    TextField("搜我的 Skill 名称或用途", text: $query).textFieldStyle(.plain)
                    if !query.isEmpty {
                        Button { query = "" } label: { Image(systemName: "xmark.circle.fill") }
                            .buttonStyle(.plain).foregroundStyle(.secondary).help("清空搜索")
                    }
                }
                .padding(8).background(Color(nsColor: .textBackgroundColor), in: RoundedRectangle(cornerRadius: 8))
                Menu("添加自建") {
                    Button("从 .codex/skills 选择…") { add(from: ".codex/skills") }
                    Button("从 .agents/skills 选择…") { add(from: ".agents/skills") }
                }.fixedSize().disabled(!libraryReady || loading || inserting)
                Button { Task { await refresh() } } label: { Label("刷新", systemImage: "arrow.clockwise") }
                    .disabled(loading || inserting)
            }
            HStack(spacing: 8) {
                categoryTabs
                Button { startEditing() } label: { Label("新建分类", systemImage: "plus") }
                    .fixedSize()
            }.disabled(!libraryReady || inserting)
            if !trusted {
                HStack {
                    Text(CodexComposer.instructions).font(.callout).fixedSize(horizontal: false, vertical: true)
                    Spacer()
                    Button("定位应用") { NSWorkspace.shared.activateFileViewerSelecting([Bundle.main.bundleURL]) }
                    Button("打开授权设置") {
                        CodexComposer.requestAccess()
                        trusted = CodexComposer.hasAccess()
                    }
                }.padding(8).background(Color.orange.opacity(0.10), in: RoundedRectangle(cornerRadius: 8))
            }
            HStack(spacing: 8) {
                Text(status.isEmpty ? hint : status)
                    .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                if let category = selectedCategory {
                    Button("改名") { startEditing(category) }
                    Button("删除分类") { pendingDeletion = category }
                }
                Text("\(rows.count) 项").monospacedDigit().foregroundStyle(.secondary)
            }.controlSize(.small)
            Divider()
            if loading && skills.isEmpty {
                ProgressView("正在读取 Codex 技能…").frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if rows.isEmpty {
                VStack(spacing: 10) {
                    Text(emptyMessage).foregroundStyle(.secondary)
                    if selectedCategory != nil && query.isEmpty {
                        Button("去全部添加标签") { filter = "全部" }
                    }
                }.frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                GeometryReader { viewport in
                    let tagWidth = min(225, max(110, viewport.size.width * 0.29))
                    if let category = selectedCategory, query.isEmpty {
                        SkillDragList(rows: rows, move: { path, next in
                            update { $0.move(path, before: next, in: category) }
                        }) { skill in
                            row(skill, tagWidth: tagWidth)
                        }
                    } else {
                        ScrollView {
                            LazyVStack(spacing: 5) {
                                ForEach(rows) { skill in row(skill, tagWidth: tagWidth) }
                            }.padding(.trailing, 6)
                        }
                    }
                }.id(filter + query).disabled(inserting)
            }
        }
        .task {
            do {
                library = try PersonalSkillLibrary.read()
                libraryReady = true
                await synchronize()
            } catch { status = "无法读取个人清单，已保留原文件。请检查文件后重新打开本页。" }
        }
        .sheet(isPresented: $editing) { categoryEditor }
        .alert("删除分类「\(pendingDeletion ?? "")」？", isPresented: Binding(
            get: { pendingDeletion != nil }, set: { if !$0 { pendingDeletion = nil } }
        ), presenting: pendingDeletion) { name in
            Button("取消", role: .cancel) {}
            Button("删除分类", role: .destructive) {
                if update({ $0.deleteCategory(name) }) { filter = "全部" }
            }
        } message: { _ in Text("只移除这个标签，技能、其他标签和其他分类的顺序都会保留。") }
        .alert("从个人清单移出？", isPresented: Binding(
            get: { pendingRemoval != nil }, set: { if !$0 { pendingRemoval = nil } }
        ), presenting: pendingRemoval) { skill in
            Button("取消", role: .cancel) {}
            Button("移出", role: .destructive) { update { $0.remove(skill.id) } }
        } message: { skill in Text("只移出「\(skill.title)」，保留 Codex 中的技能和文件。") }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            trusted = CodexComposer.hasAccess()
        }
    }

    private func row(_ skill: CodexSkill, tagWidth: CGFloat) -> some View {
        HStack(spacing: 8) {
            Button {
                guard !inserting else { return }
                inserting = true
                Task {
                    status = await CodexComposer.insert(skill)
                    inserting = false
                }
            } label: {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Text(skill.title).font(.headline).lineLimit(1)
                    }
                    Text(skill.invocation).font(.system(.caption, design: .monospaced)).foregroundStyle(Color.accentColor)
                        .lineLimit(1).truncationMode(.middle)
                    Text(skill.summary).font(.callout).foregroundStyle(.secondary).lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading).padding(8).contentShape(Rectangle())
            }
            .buttonStyle(.plain).pointerFeedback(link: true)
            .help("插入 Codex 聊天框\n" + skill.description + "\n" + skill.path)
            tagButton(skill, width: tagWidth)
            Button {
                status = skill.copyMention() ? "已复制「\(skill.title)」，可在 Codex 聊天框中粘贴。" : "复制失败，请重试。"
            } label: { Image(systemName: "doc.on.doc").frame(width: 24, height: 30) }
                .buttonStyle(.plain).help("复制 Skill 引用").padding(.trailing, 6)
        }.background(Color.primary.opacity(0.035), in: RoundedRectangle(cornerRadius: 8))
    }

    // Only monitor the current registry while this page is open. No idle Codex process.
    private func synchronize() async {
        var retryDelay = 2
        while !Task.isCancelled {
            if !loading && !inserting && tagging == nil {
                let snapshot = await SkillSourceSnapshot.capture(library.members)
                if snapshot != loadedSources {
                    // Wait out atomic replacements and groups of edits before consulting Codex.
                    if loadedSources != nil {
                        do { try await Task.sleep(for: .milliseconds(250)) } catch { return }
                        guard snapshot == (await SkillSourceSnapshot.capture(library.members)) else { continue }
                    }
                    if Task.isCancelled { return }
                    if !loading && !inserting && tagging == nil {
                        if await refresh() {
                            retryDelay = 2
                        } else {
                            do { try await Task.sleep(for: .seconds(retryDelay)) } catch { return }
                            retryDelay = min(30, retryDelay * 2)
                        }
                    }
                }
            }
            do { try await Task.sleep(for: .milliseconds(600)) } catch { return }
        }
    }

    @discardableResult
    private func refresh() async -> Bool {
        guard !loading else { return false }
        loading = true
        defer { loading = false }
        status = ""
        guard let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: CodexSkills.bundleID)
        else { status = "未找到 Codex 桌面端，请确认已安装。"; return false }
        do {
            // Record before reading. Changes during the request trigger a follow-up pass.
            let snapshot = await SkillSourceSnapshot.capture(library.members)
            try Task.checkCancellation()
            let result = try await CodexSkills.load(app: app)
            guard !Task.isCancelled else { return false }
            skills = result.filter { PersonalSkillLibrary.eligible($0) }
            loadedSources = snapshot
            return true
        } catch {
            if Task.isCancelled { return false }
            status = "读取失败，请检查 Codex 桌面端后刷新。" + (skills.isEmpty ? "" : "当前保留上次结果。")
            return false
        }
    }
    private var emptyMessage: String {
        if !query.isEmpty { return "没有匹配的技能，请换个关键词。" }
        if selectedCategory != nil { return "回到「全部」，点技能右侧的标签按钮，勾选这个分类。" }
        return "用「添加自建」选取已导入 Codex 的个人技能。"
    }

    private var hint: String {
        if selectedCategory != nil {
            return query.isEmpty ? "按住左侧三横线，拖动技能调整顺序。" : "清空搜索后可调整本分类的顺序。"
        }
        return "点技能插入 Codex，点标签可多选分类。"
    }

    private var categoryTabs: some View {
        let tabs = PersonalSkillLibrary.builtIns + library.categories
        let selection = Binding(get: { filter }, set: { name in
            filter = name
            query = ""
            status = ""
        })
        return ViewThatFits(in: .horizontal) {
            Picker("技能分类", selection: selection) {
                ForEach(tabs, id: \.self) { name in Text(name).tag(name) }
            }.pickerStyle(.segmented).labelsHidden()
            HStack(spacing: 5) {
                ScrollViewReader { proxy in
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 0) {
                            ForEach(tabs, id: \.self) { name in
                                Button {
                                    selection.wrappedValue = name
                                } label: {
                                    Text(name).lineLimit(1).padding(.horizontal, 12).frame(height: 24)
                                        .foregroundStyle(filter == name ? .white : Color.primary)
                                        .background(filter == name ? Color.accentColor : .clear,
                                                    in: RoundedRectangle(cornerRadius: 6))
                                        .contentShape(Rectangle())
                                }.buttonStyle(.plain).id(name)
                            }
                        }
                    }
                    .background(Color.primary.opacity(0.065), in: RoundedRectangle(cornerRadius: 6))
                    .onAppear { proxy.scrollTo(filter, anchor: .center) }
                    .onChange(of: filter) { name in proxy.scrollTo(name, anchor: .center) }
                }
                Menu {
                    ForEach(tabs, id: \.self) { name in Button(name) { selection.wrappedValue = name } }
                } label: { Image(systemName: "chevron.down") }
                    .menuIndicator(.hidden).fixedSize().help("查看所有分类")
            }
        }
    }

    private func tagButton(_ skill: CodexSkill, width: CGFloat) -> some View {
        let labels = library.tags(for: skill.id)
        return Button {
            tagRows = visible
            tagging = skill.id
        } label: {
            SkillTagCaption(labels: labels).frame(width: width)
        }
        .controlSize(.small)
        .accessibilityLabel("编辑标签 " + skill.title)
        .help(labels.isEmpty ? "勾选一个或多个分类" : labels.joined(separator: "、"))
        .popover(isPresented: Binding(
            get: { tagging == skill.id },
            set: { if !$0 && tagging == skill.id { tagging = nil } }
        )) {
            VStack(alignment: .leading, spacing: 10) {
                Text("分类标签").font(.headline)
                if !library.categories.isEmpty {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 8) {
                            ForEach(library.categories, id: \.self) { name in
                                Toggle(name, isOn: Binding(
                                    get: { library.includes(skill.id, filter: name) },
                                    set: { enabled in
                                        update { $0.setTag(name, for: skill.id, enabled: enabled) }
                                    }
                                )).toggleStyle(.checkbox)
                            }
                        }.frame(maxWidth: .infinity, alignment: .leading).padding(2)
                    }.frame(height: min(220, CGFloat(library.categories.count) * 28))
                }
                Button("新建分类并勾选…") {
                    tagging = nil
                    startEditing(for: skill.id)
                }
                Divider()
                HStack {
                    Button("从清单移出…") {
                        tagging = nil
                        pendingRemoval = skill
                    }.buttonStyle(.plain).foregroundStyle(.secondary)
                    Spacer()
                    Button("完成") { tagging = nil }
                }
            }.padding(14).frame(width: 248)
        }
    }

    private func startEditing(_ name: String? = nil, for path: String? = nil) {
        renaming = name
        classifyOnCreate = path
        draft = name ?? ""
        editing = true
    }

    private var categoryEditor: some View {
        let name = library.availableName(draft, replacing: renaming)
        return VStack(alignment: .leading, spacing: 14) {
            Text(renaming == nil ? "新建分类" : "修改分类名称").font(.headline)
            TextField("分类名称", text: $draft)
            if !draft.isEmpty && name == nil {
                Text("名称不能为空，也不能与现有分类重名。").font(.callout).foregroundStyle(.secondary)
            }
            HStack {
                Spacer()
                Button("取消") { editing = false }.keyboardShortcut(.cancelAction)
                Button("保存") {
                    guard let name else { return }
                    if update({ model in
                        if let renaming { model.rename(renaming, to: name) }
                        else { model.categories.append(name) }
                        if let path = classifyOnCreate { model.setTag(name, for: path, enabled: true) }
                    }) {
                        filter = name
                        query = ""
                    }
                    editing = false
                }.keyboardShortcut(.defaultAction).disabled(name == nil)
            }
        }.padding(20).frame(width: 340)
    }

    @discardableResult
    private func update(_ change: (inout PersonalSkillLibrary) -> Void) -> Bool {
        guard libraryReady else { return false }
        var revised = library
        change(&revised)
        do {
            try revised.save()
            library = revised
            status = ""
            return true
        } catch {
            status = "个人清单保存失败，本次修改未生效。"
            return false
        }
    }

    private func add(from root: String) {
        let panel = NSOpenPanel()
        panel.title = "添加自己制作的 Skill"
        panel.message = "请选择已导入 Codex 的自建技能目录或 SKILL.md。只登记到个人清单，不移动文件。"
        panel.directoryURL = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(root)
        panel.canChooseDirectories = true
        panel.canChooseFiles = true
        panel.allowsMultipleSelection = true
        panel.prompt = "加入清单"
        guard panel.runModal() == .OK else { return }
        let paths = Set(panel.urls.map { url in
            (url.hasDirectoryPath ? url.appendingPathComponent("SKILL.md") : url).standardizedFileURL.path
        })
        let category = selectedCategory ?? ""
        Task {
            guard await refresh() else { return }
            let valid = paths.intersection(skills.map(\.id))
            let added = valid.subtracting(library.members)
            if !added.isEmpty {
                guard update({ model in
                    for path in added.sorted() {
                        model.members.insert(path)
                        if !category.isEmpty { model.setTag(category, for: path, enabled: true) }
                    }
                }) else { return }
                query = ""
                filter = category.isEmpty ? "全部" : category
            }
            status = "新增 \(added.count) 项，已在清单 \(valid.count - added.count) 项。" +
                (valid.count == paths.count ? "" : "另有 \(paths.count - valid.count) 项未在个人技能目录中启用。")
        }
    }
}
