import Foundation

struct TopicTraffic: Codable, Sendable {
    let requested: String
    let actual: String?
    let kind: String
    let value: Double?
    let label: String
    let status: String

    var needsReview: Bool {
        if kind == "tag", status == "notProvided", actual != nil { return false }
        return status != "ok" || !["views", "platform"].contains(kind) || actual == nil || value == nil
    }
    var displayText: String {
        let prefix = kind == "tag" ? "" : "#"
        let title = prefix + requested + (actual.flatMap { $0 == requested ? nil : " → " + prefix + $0 } ?? "")
        let suffix: String
        switch status {
        case "skipped": suffix = " · 已跳过"
        case "low": suffix = kind == "platform" ? " · 平台数值偏低" : " · 数量偏低"
        case "unconfirmed", "notProvided": suffix = ""
        case "unknown": suffix = " · 待核"
        default: suffix = kind == "platform" ? " · 平台未标口径" : kind == "views" ? "" : " · 仅活跃度"
        }
        return title + "  " + label + suffix
    }

    var json: [String: Any] {
        ["requested": requested, "actual": actual as Any? ?? NSNull(),
         "value": value as Any? ?? NSNull(), "kind": kind, "label": label,
         "status": status, "needsReview": needsReview]
    }

    static func parse(_ lines: [String]) -> (notes: [String], rows: [TopicTraffic]) {
        var notes = [String](), rows = [TopicTraffic]()
        for line in lines {
            guard line.hasPrefix("METRIC ") else { notes.append(line); continue }
            guard let row = try? JSONDecoder().decode(Self.self, from: Data(line.dropFirst(7).utf8)),
                  !row.requested.isEmpty, row.value.map({ $0 >= 0 && $0.isFinite }) ?? true else {
                notes.append("话题流量回读异常，请核对")
                continue
            }
            rows.removeAll { $0.requested == row.requested }
            rows.append(row)
        }
        return (notes, rows)
    }

    static func report(_ requested: [String], _ rows: [TopicTraffic]) -> [TopicTraffic] {
        var remaining = rows, report = [TopicTraffic]()
        for name in requested where !report.contains(where: { $0.requested == name }) {
            if let index = remaining.firstIndex(where: { $0.requested == name }) {
                report.append(remaining.remove(at: index))
            } else {
                report.append(Self(requested: name, actual: nil, kind: "unknown", value: nil,
                                   label: "未确认关联", status: "unconfirmed"))
            }
        }
        return report + remaining
    }
}

struct TopicReceiptError: LocalizedError {
    let message: String
    let rows: [TopicTraffic]
    var errorDescription: String? { message }
}
