// Run with swiftc Sources/TopicTraffic.swift Tests/TopicTrafficTests.swift -o <temporary executable>
import Foundation

@main struct TopicTrafficTests {
    static func main() throws {
        let counter = #"METRIC {"requested":"城市构图","actual":"城市构图","kind":"platform","value":12340000000,"label":"123.4亿","status":"ok"}"#
        let native = TopicTraffic.parse([counter]).rows[0]
        precondition(!native.needsReview && native.displayText.contains("123.4亿 · 平台未标口径"))
        let exact = #"METRIC {"requested":"开店","actual":"开店","kind":"views","value":20000,"label":"2万浏览","status":"ok"}"#
        let tag = #"METRIC {"requested":"货源","actual":"货源","kind":"tag","value":null,"label":"平台未提供","status":"notProvided"}"#
        let swapped = #"METRIC {"requested":"a","actual":"abc","kind":"posts","value":1700,"label":"1.7K posts","status":"ok"}"#
        let low = #"METRIC {"requested":"b","actual":null,"kind":"views","value":21,"label":"21次播放","status":"skipped"}"#
        let parsed = TopicTraffic.parse([tag, exact, exact, "已关联", swapped, low, "METRIC {"])
        precondition(parsed.notes.count == 2 && parsed.notes.first == "已关联")
        let rows = TopicTraffic.report(["开店", "a", "b", "货源", "缺失"], parsed.rows)
        precondition(rows.count == 5 && rows.map(\.needsReview) == [false,true,true,false,true])
        precondition(rows[1].displayText.contains("#a → #abc") && rows[1].displayText.contains("仅活跃度"))
        precondition(rows[2].displayText.contains("已跳过"))
        precondition(rows[3].displayText == "货源  平台未提供")
        precondition(rows[4].status == "unconfirmed")
        let data = try JSONSerialization.data(withJSONObject: ["results":[["target":"test:first","topicTraffic":rows.map(\.json)]]])
        let decoded = try JSONSerialization.jsonObject(with: data) as! [String:[[String:Any]]]
        let traffic = decoded["results"]![0]["topicTraffic"] as! [[String:Any]]
        precondition(traffic[3]["value"] is NSNull && traffic[4]["actual"] is NSNull)
        precondition(traffic[0]["value"] as? Int == 20000)
        print("Topic traffic CLI JSON and display text passed")
    }
}
