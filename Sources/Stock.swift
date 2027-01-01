import SwiftUI
import ApplicationServices

enum Stock {
    static func offer(_ text: String) -> String? {
        guard let url = URLComponents(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
              url.scheme?.lowercased() == "https", url.host?.lowercased() == "detail.1688.com",
              url.user == nil, url.password == nil, url.port == nil,
              url.percentEncodedPath.range(of: #"^/offer/[1-9][0-9]{0,19}\.html$"#, options: .regularExpression) != nil else { return nil }
        return String(url.path.dropFirst(7).dropLast(5))
    }

    static func valid(_ file: URL, _ id: String) -> Bool {
        guard let data = try? Data(contentsOf: file, options: .mappedIfSafe),
              let archive = try? PropertyListSerialization.propertyList(from: data, format: nil) as? [String:Any],
              let main = archive["WebMainResource"] as? [String:Any],
              let address = main["WebResourceURL"] as? String, offer(address) == id,
              main["WebResourceMIMEType"] as? String == "text/html",
              let html = main["WebResourceData"] as? Data, html.count > 1000,
              html.range(of: Data("立即铺货".utf8)) != nil else { return false }
        return true
    }

    static func call(_ action: String, _ id: String, _ token: String, _ address: String) async throws -> String {
        try await Task.detached {
            guard let driver = Bundle.main.url(forResource:"stock-driver", withExtension:"js"),
                  let page = Bundle.main.url(forResource:"stock-page", withExtension:"js") else {
                throw DistributionError.message("缺少铺货脚本")
            }
            let process = Process(), pipe = Pipe()
            process.executableURL = URL(fileURLWithPath:"/usr/bin/osascript")
            process.arguments = ["-l","JavaScript",driver.path,page.path,action,id,token,address]
            process.standardOutput = pipe
            process.standardError = pipe
            try process.run()
            let timeout = DispatchWorkItem { if process.isRunning { process.terminate() } }
            DispatchQueue.global().asyncAfter(deadline:.now()+(action == "scroll" ? 150 : 75),execute:timeout)
            defer { timeout.cancel() }
            let data = pipe.fileHandleForReading.readDataToEndOfFile()
            process.waitUntilExit()
            let result = String(decoding:data,as:UTF8.self).trimmingCharacters(in:.whitespacesAndNewlines)
            guard process.terminationStatus == 0, !result.isEmpty else {
                throw DistributionError.message(result.isEmpty ? "Safari 未响应" : result)
            }
            return result
        }.value
    }

    static func key(_ id: String) -> String { "stock.STATIQ." + id }

    @MainActor static func run(_ link: String, id: String, only: Bool, direct: Bool = false, supply: Bool = false, progress: (String) -> Void,
                               saved: (URL, Int) -> Void, markAttempt: () throws -> Void) async throws -> String {
        guard !supply || (only && !direct) else { throw DistributionError.message("代发核价只能用于仅保存模式") }
        let token = UUID().uuidString
        progress("正在打开 1688 商品页…")
        var state = try await Stock.call("prepare",id,token,link)
        if state == "missing" {
            try await SafariProfileWindow.open(.second)
            state = try await Stock.call("opened",id,token,link)
        }
        guard state == "ready" else { throw DistributionError.message(state) }
        if direct {
            guard !only else { throw DistributionError.message("仅铺货模式必须指定提交") }
            progress("仅铺货，跳过网页归档，不生成素材。")
        } else {
            progress("正在逐屏滚动至「同款推荐」前，等待详情图加载…")
            let list = try await Stock.call("scroll",id,token,link)
            let data = Data(list.utf8)
            let details = try? JSONDecoder().decode(StockSnapshot.Details.self,from:data)
            guard let urls = details?.urls ?? (try? JSONDecoder().decode([String].self,from:data)), !urls.isEmpty else {
                throw DistributionError.message(String(list.prefix(160)))
            }
            let legacy = details?.legacy ?? []
            if !legacy.isEmpty { progress("将验证 \(legacy.count) 张旧地址详情图的原路径和尺寸…") }
            progress("正在归档并核对 \(urls.count) 张详情图…")
            let snapshot = try await Stock.call("snapshot",id,token,link)
            guard snapshot.hasPrefix("<!DOCTYPE html>") else { throw DistributionError.message(String(snapshot.prefix(180))) }
            var prices: Data?
            if supply && AXIsProcessTrusted() {
                progress("正在核对代发规格面板，不提交订单…")
                let picker = try await Stock.call("prices",id,token,link)
                if picker == "panel" {
                    let axes = try await Stock.call("priceColors",id,token,link)
                    guard let layout = try? JSONDecoder().decode(StockSupply.Layout.self, from: Data(axes.utf8)) else {
                        throw DistributionError.message("无法核对代发面板的商品和颜色")
                    }
                    prices = await Task.detached { StockSupply.read(id, layout: layout) }.value
                    guard try await Stock.call("priceCheck",id,token,link) == "panel" else {
                        throw DistributionError.message("代发面板或来源已变化，已停止")
                    }
                }
            }
            if supply && prices == nil { progress("未取得可验证的代发规格，保留当前商品页供核对") }
            let file = try await StockSnapshot.save(snapshot,link,id,token,urls,legacy,prices)
            saved(file, urls.count)
            if only {
                return "archived"
            }
        }
        progress("正在核对小红书店铺…")
        let selected = try await Stock.call("select",id,token,link)
        guard selected == "selected" else { throw DistributionError.message(selected) }
        progress("正在提交单店铺货…")
        try markAttempt()
        UserDefaults.standard.set(true,forKey:key(id))
        return try await Stock.call("submit",id,token,link)
    }
}

struct StockView: View {
    @Binding var working: Bool
    @State private var address = ""
    @State private var message = ""
    @State private var archive: URL?
    @State private var repeatPrompt = false
    private var id: String? { Stock.offer(address) }


    var body: some View {
        ScrollView {
            VStack(alignment:.leading, spacing:16) {
                GroupBox {
                    VStack(alignment:.leading, spacing:12) {
                        Text("1688 商品链接").font(.headline)
                        TextField("https://detail.1688.com/offer/…",text:$address)
                            .textFieldStyle(.roundedBorder).disabled(working)
                            .onChange(of:address) { _ in message = ""; archive = nil }
                        if !address.isEmpty && id == nil {
                            Text("请输入完整的 1688 商品详情页 HTTPS 链接").foregroundStyle(.orange)
                        }
                        LabeledContent("Safari",value:"Second Account")
                        LabeledContent("网页归档",value:"下载 / Web Archive")
                        LabeledContent("小红书",value:"STATIQ的店")
                        Divider()
                        HStack {
                            Text("铺货前逐张核对详情图").font(.caption).foregroundStyle(.secondary)
                            Spacer()
                            Button("仅保存归档") { start(only:true) }.disabled(working || id == nil)
                            Button("保存并铺货") {
                                if let id, UserDefaults.standard.bool(forKey:Stock.key(id)) { repeatPrompt = true }
                                else { start() }
                            }.buttonStyle(.borderedProminent).disabled(working || id == nil)
                        }
                    }.padding(10)
                }
                if !message.isEmpty {
                    HStack {
                        if working { ProgressView().controlSize(.small) }
                        Text(message).textSelection(.enabled)
                    }
                }
                if let archive {
                    Button("在访达中显示归档") { NSWorkspace.shared.activateFileViewerSelecting([archive]) }
                }
                Text("请先在 Safari 登录 1688，允许来自 Apple 事件的 JavaScript。保存期间请勿切换窗口。商品是否上架取决于店铺的铺货设置。")
                    .foregroundStyle(.secondary).font(.callout)
                ProductEditorView(working: $working)
            }.padding(.vertical,10).frame(maxWidth:.infinity,alignment:.leading)
        }.alert("此商品已尝试提交，仍要再次铺货？",isPresented:$repeatPrompt) {
            Button("取消",role:.cancel) {}
            Button("再次铺货",role:.destructive) { start() }
        }
    }

    private func start(only: Bool = false) {
        guard !working, let id else { return }
        working = true
        archive = nil
        let link = address.trimmingCharacters(in:.whitespacesAndNewlines)
        Task { @MainActor in
            defer { working = false }
            var attempted = false
            do {
                let result = try await Stock.run(link, id: id, only: only, progress: { message = $0 },
                    saved: { file, count in
                        archive = file
                        if only { message = "已保存归档，已核对 \(count) 张详情图。未提交铺货。" }
                    }, markAttempt: { attempted = true })
                if only { return }
                message = result == "success" ? "1688 已确认铺货成功。" : result + "。请在 1688 核对结果，勿重复提交。"
            } catch {
                message = error.localizedDescription + (attempted ? " 请先核对店铺，勿重复提交。" : " 未提交铺货。")
            }
        }
    }
}
