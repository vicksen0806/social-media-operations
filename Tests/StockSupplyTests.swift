// Compile with Sources/StockSupply.swift and the Stock.offer helper from Sources/Stock.swift.
import Foundation

@main struct SupplyChecks {
    static func main() {
        let colors = ["灰", "蓝"]
        precondition(StockSupply.validFilters(colors, colors))
        precondition(!StockSupply.validFilters(["灰", "灰"], ["灰", "灰"]))
        precondition(!StockSupply.validFilters(["蓝", "灰"], colors))
        for label in ["代发下单", "加采购车", "确认", "立即购买", ""] {
            precondition(!StockSupply.validFilters([label], [label]))
        }
        let lines = ["灰", "选择商品规格", "1个包邮", "颜色", "规格", "M", "¥8", "库存20个"]
        let page = StockSupply.parse(lines,id:"123")
        precondition(page?.rows.first?.stock == "20")
        precondition(StockSupply.parse(lines + lines.suffix(3),id:"123") == nil)
        precondition(StockSupply.parse(Array(lines.dropLast()),id:"123") == nil)
        precondition(StockSupply.parse(lines.filter { $0 != "1个包邮" },id:"123") == nil)
        print("Supply panel checks passed")
    }
}
