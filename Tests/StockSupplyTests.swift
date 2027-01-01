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
        let layout = StockSupply.Layout(head:"颜色", filters:[], labels:["示例甲【2个/组】", "示例乙"])
        let grid = ["选择商品规格", "1件包邮", "颜色", "示例乙", "¥8.50", "库存2个", "示例甲【2个/组】", "¥7", "库存10个"]
        precondition(StockSupply.singleColor(grid,id:"123",layout:layout)?.singleAxis == "颜色")
        for bad in [Array(grid.dropLast(3)), grid + ["规格"], grid + Array(grid.suffix(3)),
                    grid.map { $0 == "示例乙" ? "示例丙" : $0 }, grid.filter { $0 != "1件包邮" }] {
            precondition(StockSupply.singleColor(bad,id:"123",layout:layout) == nil)
        }
        precondition(!StockSupply.Layout(head:"颜色",filters:["示例乙"],labels:layout.labels).valid)
        let threshold = [layout.labels[0], "选择商品规格", "¥", "3", ".50", "≥1个", "颜色",
                         layout.labels[0], "¥6.5", "库存10个", layout.labels[1], "¥6.5", "库存2个"]
        let literal = StockSupply.singleColor(threshold,id:"123",layout:layout)
        precondition(literal?.shipping == "≥1个" && literal?.rows.map({ $0.price }) == ["6.5", "6.5"])
        precondition(StockSupply.parse(threshold,id:"123",heading:"颜色") == nil)
        for (index, old) in [(0,"其他"),(2,"价格"),(3,"3.5"),(4,".00元"),(5,"≥2个"),(6,"规格"),
                             (7,layout.labels[1]),(8,"¥3.5"),(9,"库存10件"),(11,"¥7"),(12,"库存未知")] {
            var changed = threshold
            changed[index] = old
            precondition(StockSupply.singleColor(changed,id:"123",layout:layout) == nil)
        }
        precondition(StockSupply.singleColor(threshold + ["¥6.5"],id:"123",layout:layout) == nil)
        let forward = StockSupply.Layout(head:"颜色|规格",filters:colors,labels:[])
        let reverse = StockSupply.Layout(head:"规格|颜色",filters:colors,labels:[])
        let swapped = ["灰", "选择商品规格", "1个包邮", "规格", "颜色", "M", "¥8", "库存20个"]
        precondition(StockSupply.paired(lines,id:"123",layout:forward)?.rows.first?.color == "灰")
        precondition(StockSupply.paired(swapped,id:"123",layout:reverse)?.rows.first?.color == "M")
        precondition(StockSupply.paired(swapped,id:"123",layout:reverse)?.rows.first?.label == "灰")
        precondition(StockSupply.paired(lines,id:"123",layout:reverse) == nil)
        precondition(StockSupply.paired(swapped,id:"123",layout:forward) == nil)
        print("Supply panel checks passed")
    }
}
