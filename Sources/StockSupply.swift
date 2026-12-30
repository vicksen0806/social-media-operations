import Cocoa
import ApplicationServices

/// Read the visible price chooser only. No clicks, input, or requests for system permission.
enum StockSupply {
    struct Row: Codable {
        let label, price, stock, unit: String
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

    static func read(_ id: String) -> Data? {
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
        return try? JSONEncoder().encode(quote)
    }
}
