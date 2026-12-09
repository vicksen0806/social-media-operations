import Foundation

struct DistributionSchedule: Encodable, Sendable {
    let timestamp: Double
    let year: Int
    let month: Int
    let day: Int
    let hour: Int
    let minute: Int
    var minimumLead: TimeInterval? = nil

    init(date: Date, timeZone: TimeZone) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let rounded = calendar.dateInterval(of: .minute, for: date)?.start ?? date
        timestamp = rounded.timeIntervalSince1970
        year = calendar.component(.year, from: rounded)
        month = calendar.component(.month, from: rounded)
        day = calendar.component(.day, from: rounded)
        hour = calendar.component(.hour, from: rounded)
        minute = calendar.component(.minute, from: rounded)
    }
}

enum DistributionSchedulePreset: String, CaseIterable, Sendable {
    case domestic = "国内"
    case overseas = "国外"
    case custom = "自定义"

    var zone: DistributionTimeZone? {
        switch self {
        case .domestic: .beijing
        case .overseas: .newYork
        case .custom: nil
        }
    }

    var localTimeZone: TimeZone {
        if let zone, let timeZone = TimeZone(identifier: zone.rawValue) { return timeZone }
        return .autoupdatingCurrent
    }

    func nextDate(after now: Date, leadTime: TimeInterval = 0) -> Date? {
        guard self != .custom else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = localTimeZone
        let earliest = now.addingTimeInterval(leadTime)
        let firstDay = calendar.startOfDay(for: earliest)
        for offset in 0..<8 {
            guard let day = calendar.date(byAdding: .day, value: offset, to: firstDay) else { continue }
            if let candidate = slot(on: day, calendar: calendar),
               candidate >= earliest, candidate > now {
                return candidate
            }
        }
        return nil
    }

    func nearbySlot(at now: Date) -> Date? {
        guard self != .custom else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = localTimeZone
        guard let date = slot(on: now, calendar: calendar), abs(date.timeIntervalSince(now)) <= 2 * 3600 else { return nil }
        return date
    }

    private func slot(on day: Date, calendar: Calendar) -> Date? {
        let weekday = calendar.component(.weekday, from: day)
        let time: (hour: Int, minute: Int)
        if self == .domestic {
            switch weekday {
            case 2: time = (20, 45)
            case 6: time = (20, 0)
            case 7: time = (16, 0)
            default: time = (20, 30)
            }
        } else {
            switch weekday {
            case 6: time = (18, 0)
            case 7: time = (16, 0)
            default: time = (19, 0)
            }
        }
        return calendar.date(bySettingHour: time.hour, minute: time.minute, second: 0, of: day)
    }
}

enum DistributionTimeZone: String, CaseIterable, Sendable {
    case beijing = "Asia/Shanghai"
    case newYork = "America/New_York"

    var title: String { self == .beijing ? "北京时间" : "纽约时间" }

    static var current: Self? { Self(rawValue: TimeZone.current.identifier) }
}
