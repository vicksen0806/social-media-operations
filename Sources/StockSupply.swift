import Cocoa
import ApplicationServices

/// Only AXPress an exact, empty-quantity color filter. Never select units or transact.
enum StockSupply {
    struct Row: Codable {
        let label, price, stock, unit: String
        var color: String?
    }
    struct Quote: Codable {
        let offerId, mode, shipping, capturedAt: String
        let rows: [Row]
    }

    static func parse(_ lines: [String], id: String) -> Quote? {
        guard let title = lines.firstIndex(of: "选择商品规格"),
              let start = lines.firstIndex(of: "规格"), start > title, start - title <= 24,
              let shipping = lines[title..<start].first(where: { ["1个包邮", "1件包邮"].contains($0) }) else { return nil }
        var rows = [Row]()
        var names = Set<String>()
        for i in (start + 1)..<lines.count where lines[i].hasPrefix("库存") {
            guard i >= start + 3 else { return nil }
            let name = lines[i-2], price = lines[i-1], stock = lines[i]
            guard name.count <= 200, !name.isEmpty, names.insert(name).inserted,
                  price.range(of: #"^[¥￥][0-9]{1,10}(?:\.[0-9]{1,2})?$"#, options: .regularExpression) != nil,
                  stock.range(of: #"^库存[0-9]{1,12}[个件包袋盒套卷只张双条]$"#, options: .regularExpression) != nil
            else { return nil }
            rows.append(Row(label:name,price:String(price.dropFirst()),
                            stock:String(stock.dropFirst(2).dropLast()),unit:String(stock.suffix(1))))
        }
        guard !rows.isEmpty else { return nil }
        return Quote(offerId:id, mode:"dxOrder", shipping:shipping,
                     capturedAt:Date().ISO8601Format(), rows:rows)
    }

    struct Page {
        let quote: Quote
        let current: String?
        let filters: [String:AXUIElement]
    }

    static func validFilters(_ names: [String], _ expected: [String]) -> Bool {
        names == expected && names.count <= 50 && Set(names).count == names.count &&
        names.allSatisfy { !$0.isEmpty && $0.count <= 120 &&
            $0.range(of:"下单|购买|采购|确定|确认|提交|购物车|支付|铺货|结算|加购|登录|验证|立即|领取|授权",options:.regularExpression) == nil }
    }

    static func read(_ id: String, colors: [String]) -> Data? {
        guard validFilters(colors,colors) else { return nil }
        let deadline = Date().addingTimeInterval(65)
        func loaded(_ name: String?) -> Page? {
            for _ in 0..<4 {
                if Date() > deadline { return nil }
                Thread.sleep(forTimeInterval:0.50)
                if let page = inspect(id, colors:colors), name == nil || page.current == name { return page }
            }
            return nil
        }
        guard var page = loaded(nil) else { return nil }
        let first = page.quote
        var rows = first.rows
        for name in colors.filter({ $0 != page.current }) {
            guard Date() < deadline, let button = page.filters[name],
                  AXUIElementPerformAction(button, kAXPressAction as CFString) == .success,
                  let next = loaded(name), next.quote.shipping == first.shipping else { return nil }
            rows += next.quote.rows
            page = next
        }
        return try? JSONEncoder().encode(Quote(offerId:id,mode:first.mode,shipping:first.shipping,
                                               capturedAt:first.capturedAt,rows:rows))
    }

    static func inspect(_ id: String, colors: [String]) -> Page? {
        func attribute(_ element: AXUIElement, _ name: String) -> AnyObject? {
            var raw: CFTypeRef?
            guard AXUIElementCopyAttributeValue(element, name as CFString, &raw) == .success else { return nil }
            return raw
        }
        guard AXIsProcessTrusted(),
              let browser = NSRunningApplication.runningApplications(withBundleIdentifier:"com.apple.Safari").first,
              let focused = attribute(AXUIElementCreateApplication(browser.processIdentifier),"AXFocusedWindow"),
              CFGetTypeID(focused) == AXUIElementGetTypeID() else { return nil }
        let window = focused as! AXUIElement
        guard let title = attribute(window,"AXTitle") as? String, title.hasPrefix("Second Account — ") else { return nil }
        var count = 0, panels = 0, lines = [String]()
        var buttons = [(String,AXUIElement)](), quantities = [String]()
        var invalid = false
        func walk(_ node: AXUIElement, _ depth: Int, _ item: Bool, _ panel: Bool) {
            count += 1
            guard count <= 8000, depth < 48 else { return }
            let role = attribute(node,"AXRole") as? String ?? ""
            var target = item, inside = panel
            if role == "AXWebArea" {
                guard let url = attribute(node,"AXURL") as? URL else { return }
                if !item && Stock.offer(url.absoluteString) == id {
                    target = true
                } else if item && !panel && url.scheme == "https" && url.host == "air.1688.com"
                         && url.path == "/app/upkg-solution/od-panel/sku-panel.html" {
                    let params = URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems ?? []
                    guard params.filter({ $0.name == "offerId" }).map({ $0.value }) == [id],
                          params.filter({ $0.name == "actionType" }).map({ $0.value }) == ["dxOrder"] else { return }
                    panels += 1
                    inside = true
                } else { return }
            }
            if inside && !colors.isEmpty {
                if role == "AXButton" && lines.last == "颜色" {
                    let name = attribute(node,"AXTitle") as? String ?? ""
                    guard depth > 0, attribute(node,"AXEnabled") as? Bool == true else { invalid = true; return }
                    buttons.append((name,node))
                }
                if role == "AXIncrementor" {
                    quantities.append(attribute(node,"AXValue").map { String(describing:$0) } ?? "?")
                }
                if role == "AXTextField" { invalid = true }
            }
            if inside && role == "AXStaticText", let raw = attribute(node,"AXValue") as? String {
                let text = raw.trimmingCharacters(in:.whitespacesAndNewlines)
                if !text.isEmpty { lines.append(text) }
            }
            if ["AXToolbar","AXMenuBar","AXButton","AXTextField","AXLink","AXImage","AXStaticText"].contains(role) { return }
            for child in attribute(node,"AXChildren") as? [AXUIElement] ?? [] {
                walk(child,depth+1,target,inside)
            }
        }
        walk(window,0,false,false)
        guard panels == 1, count <= 8000, let quote = parse(lines,id:id) else { return nil }
        if colors.isEmpty {
            guard !lines.contains("颜色") else { return nil }
            return Page(quote:quote,current:nil,filters:[:])
        }
        guard !invalid, validFilters(buttons.map { $0.0 },colors),
              quantities.count == quote.rows.count, quantities.allSatisfy({ $0 == "0" }),
              lines.count > 2, lines[1] == "选择商品规格", colors.contains(lines[0]),
              lines.filter({ $0 == "颜色" }).count == 1,
              let heading = lines.firstIndex(of:"颜色"), heading+1 < lines.count, lines[heading+1] == "规格",
              !lines.contains(where: { $0.contains("安全验证") || $0.contains("请登录") }),
              attribute(AXUIElementCreateApplication(browser.processIdentifier),"AXFocusedWindow").map({ CFEqual($0,window) }) == true,
              attribute(window,"AXTitle") as? String == title else { return nil }
        let tagged = quote.rows.map { row in var r=row; r.color=lines[0]; return r }
        return Page(quote:Quote(offerId:id,mode:quote.mode,shipping:quote.shipping,
                                capturedAt:quote.capturedAt,rows:tagged),
                    current:lines[0],filters:Dictionary(uniqueKeysWithValues:buttons))
    }
}
