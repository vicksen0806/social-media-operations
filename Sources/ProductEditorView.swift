import SwiftUI
import AppKit

private struct EditorReply: Decodable, Sendable {
    struct Item: Decodable, Identifiable, Sendable {
        let id, title, code: String
    }
    struct Product: Decodable, Sendable {
        let title, code: String
        let names: [String]
        let main, detail: Int
    }
    struct Step: Decodable, Sendable {
        let group: String
        let index: Int?
        var location: String {
            guard let index else { return "（\(group)）" }
            return group == "规格开关" ? "（规格开关第 \(index+1) 行）" : "（\(group) 第 \(index+1) 张）"
        }
    }
    let id: String?
    let ok: Bool
    let status: String
    let error: String?
    let items: [Item]?
    let product: Product?
    let current: Step?
    let completed: [Step]?
    let main, detail: Int?
    let submitted: Bool?
}

struct ProductEditorView: View {
    @Binding var working: Bool
    @State private var items = [EditorReply.Item]()
    @State private var selected = ""
    @State private var query = ""
    @State private var byID = true
    @State private var product: EditorReply.Product?
    @State private var folder: URL?
    @State private var images = [String]()
    @State private var details = 0
    @State private var mapping = [String:String]()
    @State private var skipped = Set<String>()
    @State private var checked = false
    @State private var busy = false
    @State private var failed = false
    @State private var message = ""
    @State private var confirm = false
    @State private var saved: ProductBinding?
    @State private var update = false
    private var current: EditorReply.Item? { items.first { $0.id == selected } }
    private var complete: Bool {
        guard let product, !product.names.isEmpty, folder != nil, details > 0 else { return false }
        return product.names.contains { !skipped.contains($0) }
            && product.names.allSatisfy { skipped.contains($0) || images.contains(mapping[$0] ?? "") }
    }

    private var canFill: Bool {
        complete && skipped == Set(saved?.skippedSpecs ?? [])
    }

    var body: some View {
        GroupBox {
            VStack(alignment:.leading, spacing:12) {
                HStack {
                    Text("千帆商品编辑").font(.headline)
                    Spacer()
                    Text("STATIQ的店 · 已下架").foregroundStyle(.secondary).font(.callout)
                }
                HStack {
                    Picker("搜索方式",selection:$byID) {
                        Text("商品 ID").tag(true)
                        Text("货号").tag(false)
                    }.labelsHidden().pickerStyle(.segmented).frame(width:142)
                    TextField(byID ? "输入千帆商品 ID" : "输入完整商品货号",text:$query)
                        .textFieldStyle(.roundedBorder)
                    Button("搜索") {
                        let value = query.trimmingCharacters(in:.whitespacesAndNewlines)
                        resetProduct(); selected = ""; items = []
                        request(["inspect",byID ? "--id" : "--article",value],"正在搜索已下架商品…")
                    }.disabled(query.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty)
                }.onChange(of:byID) { _ in query = ""; invalidate() }
                 .onChange(of:query) { _ in invalidate() }
                HStack {
                    Picker("商品",selection:Binding(get:{ selected },set:{ id in
                        selected = id
                        resetProduct()
                        if !id.isEmpty { request(["inspect","--id",id], "正在读取商品规格…") }
                    })) {
                        Text(items.isEmpty ? "搜索商品或选择文件夹" : "选择已下架商品").tag("")
                        ForEach(items) { item in
                            Text(item.code + "  " + item.title).tag(item.id)
                        }
                    }.disabled(items.isEmpty).lineLimit(1).frame(maxWidth:.infinity)
                    Button(items.isEmpty ? "读取商品列表" : "刷新列表") {
                        resetProduct()
                        selected = ""; items = []
                        request(["inspect","--refresh-list"], "正在刷新已下架列表…")
                    }
                }
                if let current {
                    HStack {
                        Text("商品 ID  " + current.id).font(.caption).foregroundStyle(.secondary).textSelection(.enabled)
                        Spacer()
                        if product == nil && !busy {
                            Button("重新读取规格") { request(["inspect","--id",selected],"正在读取商品规格…") }
                        }
                    }
                }
                HStack {
                    Text("素材")
                    Text(folder?.lastPathComponent ?? "选择文件夹，优先按商品 ID 匹配，其次按货号")
                        .foregroundStyle(folder == nil ? Color.secondary : Color.primary)
                        .lineLimit(1).truncationMode(.middle).help(folder?.path ?? "")
                    Spacer()
                    Button("选择文件夹…",action:chooseFolder)
                }
                if let folder {
                    HStack {
                        Text("主图 \(images.count) 张  ·  详情图 \(details) 张")
                        Spacer()
                        if let saved { Label("已绑定 · " + saved.article,systemImage:"link") }
                        else { Text("尚未绑定") }
                    }.font(.callout).foregroundStyle(.secondary)
                    ScrollView(.horizontal,showsIndicators:true) {
                        HStack(spacing:8) {
                            ForEach(images,id:\.self) { file in
                                VStack(spacing:3) {
                                    thumbnail(folder.appendingPathComponent(file),width:60)
                                    Text(String(file.dropLast(4))).font(.caption2)
                                }
                            }
                        }
                    }
                }
                if let product {
                    Divider()
                    Text("规格图").font(.headline)
                    ForEach(product.names,id:\.self) { name in
                        HStack {
                            Text(name).lineLimit(2).frame(maxWidth:.infinity,alignment:.leading)
                            if let file = mapping[name], let folder {
                                thumbnail(folder.appendingPathComponent(file),width:32)
                            }
                            Picker(name, selection:Binding(get:{skipped.contains(name) ? "skip" : (mapping[name] ?? "")},set:{ file in
                                if file == "skip" {
                                    skipped.insert(name)
                                    mapping[name] = nil
                                } else {
                                    skipped.remove(name)
                                    mapping[name] = file
                                }
                                invalidate()
                            })) {
                                Text("选择对应主图").tag("")
                                Text("缺图，跳过不上架").tag("skip")
                                ForEach(images,id:\.self) { Text($0).tag($0) }
                            }.labelsHidden().disabled(images.isEmpty).frame(width:160)
                        }
                    }
                }
                Divider()
                Text("缺图规格请选择「跳过不上架」并保存绑定。替换主图、详情图和有图规格图，清空详情页描述，开启有图规格并关闭跳过的规格。完成后停在 Safari，由你审核并提交。")
                    .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal:false,vertical:true)
                if !message.isEmpty {
                    HStack {
                        if busy { ProgressView().controlSize(.small) }
                        Text(message).textSelection(.enabled).foregroundStyle(failed ? Color.orange : Color.primary)
                            .fixedSize(horizontal:false,vertical:true)
                    }
                }
                HStack {
                    Spacer()
                    Button(saved == nil ? "保存绑定" : "更新绑定") {
                        if saved == nil { fill(false, bind:true) } else { update = true }
                    }.disabled(!complete || (saved != nil && selected != saved?.itemID))
                    Button("预检") { fill(false) }.disabled(!canFill)
                    Button("替换图片并清空描述") { confirm = true }
                        .buttonStyle(.borderedProminent).disabled(!checked || !canFill)
                }
            }.padding(10).frame(maxWidth:.infinity,alignment:.leading)
        }.disabled(working)
        .alert("更新本地商品绑定？",isPresented:$update) {
            Button("取消",role:.cancel) {}
            Button("核对并更新") { fill(false,bind:true) }
        } message: {
            Text("请确认全部主图、详情图、规格图和跳过名单无误。将重新记录图片校验值，不修改千帆商品。")
        }
        .alert("在千帆编辑此商品？",isPresented:$confirm) {
            Button("取消",role:.cancel) {}
            Button("开始替换") { fill(true) }
        } message: {
            Text("\(current?.title ?? "")\n\(current?.code ?? "") · \(folder?.lastPathComponent ?? "")\n主图 \(images.count) 张，详情图 \(details) 张，规格图 \((product?.names.count ?? 0) - skipped.count) 张。将清空详情页描述并开启有图规格，跳过并关闭 \(skipped.count) 个规格，不提交商品。")
        }
    }

    @ViewBuilder private func thumbnail(_ url:URL,width:CGFloat) -> some View {
        if let image = NSImage(contentsOf:url) {
            Image(nsImage:image).resizable().scaledToFit().frame(width:width,height:width*4/3)
                .clipShape(RoundedRectangle(cornerRadius:4))
        }
    }

    private func invalidate() { checked = false; failed = false; message = "" }
    private func resetProduct() { invalidate(); product = nil; mapping = [:]; skipped = [] }
    private func chooseFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true; panel.canChooseFiles = false
        panel.directoryURL = folder?.deletingLastPathComponent() ?? FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Documents/Project/ecommerce-assets")
        panel.prompt = "选择商品目录"
        guard panel.runModal() == .OK, let url = panel.url else { return }
        invalidate(); mapping = [:]; skipped = []; saved = nil; folder = nil; images = []; details = 0
        do {
            let files = try FileManager.default.contentsOfDirectory(atPath:url.path)
            let main = files.filter { $0.hasPrefix("main-") && $0.hasSuffix(".png") }.sorted()
            let count = files.filter { $0.hasPrefix("detail-") && $0.hasSuffix(".png") }.count
            guard !main.isEmpty, count > 0 else { throw DistributionError.message("请选择包含 main-001.png 和 detail-001.png 的商品目录。") }
            saved = try ProductBinding.read(url)
            folder = url; images = main; details = count
            if let saved {
                resetProduct()
                selected = saved.itemID
                items = [.init(id:selected,title:"正在核对绑定商品",code:saved.article)]
                request(["fill","--project",url.path],"正在核对图片、商品和规格…",automatic:true)
            } else {
                resetProduct(); selected = ""; items = []
                let source = try String(contentsOf:url.appendingPathComponent("source-specs-001.txt"),encoding:.utf8)
                if (try? ProductBinding.offerNumber(source)) != nil {
                    request(["inspect","--project",url.path,"--wait-new"],"正在刷新已下架列表，等待新品同步并匹配货号…")
                } else {
                    request(["inspect","--project",url.path],"正在按档案货号搜索千帆商品…")
                }
            }
        } catch { failed = true; message = error.localizedDescription }
    }
    private func fill(_ execute:Bool, bind:Bool = false) {
        guard complete, let folder, let product, !execute || checked else { return }
        var args = [bind ? "bind" : "fill","--id",selected,"--project",folder.path]
        for name in product.names {
            if skipped.contains(name) {
                if bind { args += ["--skip-sku",name] }
            } else {
                args += ["--sku",name+"="+(mapping[name] ?? "")]
            }
        }
        if bind && saved != nil { args.append("--replace") }
        if execute { args.append("--execute") }
        request(args,execute ? "正在替换，请勿切换 Safari 页面…" : "正在核对商品与素材…")
    }
    private func request(_ args:[String],_ stage:String, automatic:Bool = false) {
        guard !working else { return }
        working = true; busy = true; message = stage; failed = false; checked = false
        let execute = args.contains("--execute")
        Task { @MainActor in
            defer {
                working = false; busy = false
                if !execute { NSApp.activate(ignoringOtherApps:true) }
            }
            do {
                let reply = try await Task.detached {
                    let data: Data
                    if args.last == "--wait-new" {
                        // Share the launch command's bounded polling and source checks.
                        guard let tool = Bundle.main.executableURL else { throw DistributionError.message("找不到应用入口") }
                        let task = Process(), pipe = Pipe()
                        task.executableURL = tool
                        task.arguments = ["--cli","launch","product"] + args
                        task.standardOutput = pipe
                        try task.run()
                        data = pipe.fileHandleForReading.readDataToEndOfFile()
                        task.waitUntilExit()
                        guard task.terminationReason == .exit, !data.isEmpty else {
                            throw DistributionError.message("新品查询中断，请保留现场。")
                        }
                    } else {
                        data = try ProductCLI.perform(args).0
                    }
                    return try JSONDecoder().decode(EditorReply.self,from:data)
                }.value
                guard reply.ok, reply.submitted == false else {
                    let step = reply.current?.location ?? ""
                    let partial = execute ? " 已完成 \(reply.completed?.count ?? 0) 步，请先核对编辑页。" : ""
                    throw DistributionError.message((reply.error ?? "未收到有效结果") + step + partial)
                }
                if let info = reply.product {
                    product = info
                    if automatic {
                        items = [.init(id:selected,title:info.title,code:info.code)]
                        mapping = saved?.mapping ?? [:]
                        skipped = Set(saved?.skippedSpecs ?? [])
                    }
                }
                switch reply.status {
                case "bound":
                    guard let folder, let record = try ProductBinding.read(folder) else {
                        throw DistributionError.message("请核对本地绑定文件。")
                    }
                    saved = record
                    checked = true
                    message = "已保存绑定并通过预检。下次直接选择此文件夹即可。"
                case "list":
                    items = reply.items ?? []
                    message = items.isEmpty ? "已下架列表第一页没有可选商品。" : "已读取第一页，共 \(items.count) 件。请选择商品。"
                case "inspected":
                    if let info = reply.product, let id = reply.id {
                        selected = id
                        if !items.contains(where: { $0.id == id }) {
                            items = [.init(id:id,title:info.title,code:info.code)]
                        }
                        if let saved, saved.itemID != id {
                            product = nil
                            throw DistributionError.message("当前文件夹绑定的是其他商品，请更换文件夹。")
                        }
                    }
                    message = "已精确匹配。请选择规格图，缺图的规格请选择跳过并保存绑定。"
                case "checked":
                    checked = true
                    message = (automatic ? "自动匹配成功，" : "") + "预检通过。主图 \(product?.main ?? 0) → \(images.count) 张，详情图 \(product?.detail ?? 0) → \(details) 张。"
                case "review":
                    message = "已替换主图 \(reply.main ?? 0) 张、详情图 \(reply.detail ?? 0) 张及规格图，描述已清空，已开启有图规格，跳过并关闭 \(skipped.count) 个规格。未提交，请在 Safari 审核。"
                default: throw DistributionError.message("请核对千帆编辑页面。")
                }
            } catch {
                if automatic, let saved {
                    items = [.init(id:saved.itemID,title:"绑定待核对",code:saved.article)]
                    mapping = [:]
                }
                failed = true; message = error.localizedDescription
            }
        }
    }
}
