import Foundation

struct MuseScheduleHold: Codable {
    let attemptID: UUID
    let startedAt: Date
    let scheduleID: UUID?
    var messageIDs: [String] = []
    var turnID: String?
    var receiptState = "waitingForReceipt"
    var missedCycles = 0
    var notified = false

    var summary: String {
        switch receiptState {
        case "pending": "Muse 仍显示发送中"
        case "registered", "received": "仍在等待 Muse 回复"
        case "deliveryUnconfirmed": "Muse 报告未确认送达"
        case "receiptMissing": "暂时无法读到原消息"
        default: "提交结果待核对"
        }
    }
}
