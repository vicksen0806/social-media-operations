import AppKit
import SwiftUI

struct SystemTimeZoneControl: View {
    private enum Zone: String, CaseIterable, Sendable {
        case beijing = "Asia/Shanghai"
        case newYork = "America/New_York"

        var title: String {
            switch self {
            case .beijing: "北京时间"
            case .newYork: "纽约时间"
            }
        }

        static var current: Self? {
            Self(rawValue: TimeZone.current.identifier)
        }

        func apply() throws -> Bool {
            let script = """
            try
                do shell script "/usr/sbin/systemsetup -settimezone \(rawValue)" with administrator privileges
                return "success"
            on error number -128
                return "cancelled"
            end try
            """
            let tool = Process()
            let output = Pipe()
            tool.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
            tool.arguments = ["-e", script]
            tool.standardOutput = output
            tool.standardError = output
            try tool.run()
            let data = output.fileHandleForReading.readDataToEndOfFile()
            tool.waitUntilExit()
            let message = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            guard tool.terminationStatus == 0 else { throw DistributionError.message(message) }
            return message == "success"
        }
    }

    @State private var current = Zone.current
    @State private var switching = false
    @State private var alert: String?

    var body: some View {
        HStack(spacing: 8) {
            Text("系统时区")
            Picker("系统时区", selection: Binding(
                get: { current },
                set: { if let zone = $0 { switchTo(zone) } }
            )) {
                ForEach(Zone.allCases, id: \.self) { zone in
                    Text(zone.title).tag(Optional(zone))
                }
            }
            .labelsHidden()
            .pickerStyle(.segmented)
            .fixedSize()
            .disabled(switching)
            if switching {
                ProgressView().controlSize(.small).accessibilityLabel("正在切换系统时区")
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .NSSystemTimeZoneDidChange)) { _ in
            refresh()
        }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            refresh()
        }
        .alert("系统时区", isPresented: Binding(
            get: { alert != nil },
            set: { if !$0 { alert = nil } }
        )) {
            Button("打开日期与时间") {
                guard let url = URL(string: "x-apple.systempreferences:com.apple.Date-Time-Settings.extension") else { return }
                NSWorkspace.shared.open(url)
            }
            Button("关闭", role: .cancel) {}
        } message: {
            Text(alert ?? "")
        }
    }

    private func refresh() {
        NSTimeZone.resetSystemTimeZone()
        current = Zone.current
    }

    private func switchTo(_ zone: Zone) {
        guard !switching else { return }
        refresh()
        guard current != zone else { return }
        switching = true
        Task {
            defer { switching = false }
            let result = await Task.detached(priority: .userInitiated) {
                Result { try zone.apply() }
            }.value
            refresh()
            if case .success(false) = result { return }
            let preferences = URL(fileURLWithPath: "/Library/Preferences/com.apple.timezone.auto.plist")
            let locationEnabled = NSDictionary(contentsOf: preferences)?["Active"] as? Bool == true
            if current == zone {
                if locationEnabled {
                    alert = "已切换为\(zone.title)。若要保留此时区，请关闭「使用当前位置自动设置时区」。"
                }
            } else if locationEnabled {
                alert = "系统仍未使用\(zone.title)。请关闭「使用当前位置自动设置时区」后重试。"
            } else if case .failure(let error) = result {
                alert = "切换到\(zone.title)失败。\n\(error.localizedDescription)"
            } else {
                alert = "系统仍未使用\(zone.title)。请检查「日期与时间」设置后重试。"
            }
        }
    }
}
