import Cocoa
import ApplicationServices

/// Only AXPress an exact, empty-quantity option filter. Never select units or transact.
enum StockSupply {
    struct Layout: Decodable, Sendable {
        let head: String
        let filters, labels: [String]
        var valid: Bool {
            switch head {
            case "规格": return filters.isEmpty && labels.isEmpty
            case "颜色": return filters.isEmpty && (2...500).contains(labels.count) &&
                Set(labels).count == labels.count && labels.allSatisfy { !$0.isEmpty && $0.count <= 200 }
            case "颜色|规格", "规格|颜色": return !filters.isEmpty && labels.isEmpty && validFilters(filters, filters)
            default: return false
            }
        }
    }
    struct Row: Codable {
        let label, price, stock, unit: String
        var color: String?
    }
    struct Quote: Codable {
        let offerId, mode, shipping, capturedAt: String
        let rows: [Row]
        var singleAxis: String?
    }

    static func parse(_ lines: [String], id: String, heading: String = "规格") -> Quote? {
        guard let title = lines.firstIndex(of: "选择商品规格"),
              let start = lines.firstIndex(of: heading), start > title, start - title <= 24,
              let shipping = lines[title..<start].first(where: { ["1个包邮", "1件包邮"].contains($0) }) else { return nil }
        return parseRows(lines,id:id,start:start,shipping:shipping)
    }

    private static func parseRows(_ lines: [String], id: String, start: Int, shipping: String) -> Quote? {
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

    // A single color group is a read-only price grid, never a list of clickable filters.
    static func singleColor(_ lines: [String], id: String, layout: Layout) -> Quote? {
        guard layout.valid, layout.head == "颜色", lines.filter({ $0 == "选择商品规格" }).count == 1,
              lines.filter({ $0 == "颜色" || $0 == "规格" }).count == 1 else { return nil }
        let quote: Quote
        if lines.contains("≥1个") {
            // The split heading is a wholesale price. Only the individual rows are quotes.
            // Keep the literal minimum here. The offline join must prove shipping separately.
            guard lines.count == 7 + 3 * layout.labels.count,
                  lines[0] == layout.labels.first, lines[1] == "选择商品规格", lines[2] == "¥",
                  lines[3].range(of:#"^[0-9]{1,10}$"#,options:.regularExpression) != nil,
                  lines[4].range(of:#"^\.[0-9]{2}$"#,options:.regularExpression) != nil,
                  lines[5] == "≥1个", lines[6] == "颜色",
                  let grid = parseRows(lines,id:id,start:6,shipping:lines[5]),
                  grid.rows.map({ $0.label }) == layout.labels,
                  grid.rows.allSatisfy({ $0.unit == "个" }),
                  Set(grid.rows.map({ $0.price })).count == 1 else { return nil }
            quote = grid
        } else {
            guard let grid = parse(lines,id:id,heading:"颜色"),
                  grid.rows.count == layout.labels.count, Set(grid.rows.map({ $0.label })) == Set(layout.labels)
            else { return nil }
            quote = grid
        }
        return Quote(offerId:id,mode:quote.mode,shipping:quote.shipping,
                     capturedAt:quote.capturedAt,rows:quote.rows,singleAxis:"颜色")
    }

    static func paired(_ lines: [String], id: String, layout: Layout) -> Quote? {
        let heads = layout.head.components(separatedBy:"|")
        guard layout.valid, heads.count == 2, lines.count > 2, lines[1] == "选择商品规格",
              layout.filters.contains(lines[0]),
              lines.filter({ $0 == heads[0] }).count == 1,
              lines.filter({ $0 == heads[1] }).count == 1,
              let index = lines.firstIndex(of:heads[0]), index+1 < lines.count, lines[index+1] == heads[1],
              let quote = parse(lines,id:id,heading:heads[1]) else { return nil }
        let tagged = quote.rows.map { row in
            Row(label:heads[0] == "颜色" ? row.label : lines[0],price:row.price,stock:row.stock,
                unit:row.unit,color:heads[0] == "颜色" ? lines[0] : row.label)
        }
        return Quote(offerId:id,mode:quote.mode,shipping:quote.shipping,capturedAt:quote.capturedAt,rows:tagged)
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

    static func read(_ id: String, layout: Layout) -> Data? {
        guard layout.valid else { return nil }
        let filters = layout.filters
        let deadline = Date().addingTimeInterval(65)
        func loaded(_ name: String?) -> Page? {
            for _ in 0..<4 {
                if Date() > deadline { return nil }
                Thread.sleep(forTimeInterval:0.50)
                if let page = inspect(id, layout:layout), name == nil || page.current == name { return page }
            }
            return nil
        }
        guard var page = loaded(nil) else { return nil }
        let first = page.quote
        if filters.isEmpty { return try? JSONEncoder().encode(first) }
        var rows = first.rows
        for name in filters.filter({ $0 != page.current }) {
            guard Date() < deadline, let button = page.filters[name],
                  AXUIElementPerformAction(button, kAXPressAction as CFString) == .success,
                  let next = loaded(name), next.quote.shipping == first.shipping else { return nil }
            rows += next.quote.rows
            page = next
        }
        return try? JSONEncoder().encode(Quote(offerId:id,mode:first.mode,shipping:first.shipping,
                                               capturedAt:first.capturedAt,rows:rows))
    }

    static func inspect(_ id: String, layout: Layout) -> Page? {
        let filters = layout.filters
        let filterHead = layout.head.components(separatedBy:"|").first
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
            if inside && !filters.isEmpty {
                if role == "AXButton" && lines.last == filterHead {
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
        guard panels == 1, count <= 8000,
              !lines.contains(where: { $0.contains("安全验证") || $0.contains("请登录") }),
              attribute(AXUIElementCreateApplication(browser.processIdentifier),"AXFocusedWindow").map({ CFEqual($0,window) }) == true,
              attribute(window,"AXTitle") as? String == title else { return nil }
        if layout.head == "颜色" {
            guard let quote = singleColor(lines,id:id,layout:layout) else { return nil }
            return Page(quote:quote,current:nil,filters:[:])
        }
        if filters.isEmpty {
            guard !lines.contains("颜色"), let quote = parse(lines,id:id) else { return nil }
            return Page(quote:quote,current:nil,filters:[:])
        }
        guard !invalid, validFilters(buttons.map { $0.0 },filters),
              let quote = paired(lines,id:id,layout:layout),
              quantities.count == quote.rows.count, quantities.allSatisfy({ $0 == "0" }) else { return nil }
        return Page(quote:quote,current:lines[0],filters:Dictionary(uniqueKeysWithValues:buttons))
    }
}
