import AppKit
import ServiceManagement
import SwiftUI
import XPC

@MainActor
private enum SystemTimeZoneService {
    enum ConnectionError: LocalizedError {
        case unavailable

        var errorDescription: String? {
            "无法与当前版本的时区助手建立连接。请点「重新连接时区服务」后再试。"
        }
    }

    static var service: SMAppService {
        SMAppService.daemon(plistName: helperIdentifier + ".plist")
    }

    private static var helperIdentifier: String {
        Bundle.main.object(forInfoDictionaryKey: "StudioTimeZoneHelperIdentifier") as? String ?? ""
    }

    private static func apply(_ zone: DistributionTimeZone) async throws {
        guard let requirement = Bundle.main.object(forInfoDictionaryKey: "StudioTimeZoneHelperRequirement") as? String,
              !helperIdentifier.isEmpty else {
            throw DistributionError.message("时区服务的签名信息缺失。")
        }

        let connection = xpc_connection_create_mach_service(
            helperIdentifier, nil, UInt64(XPC_CONNECTION_MACH_SERVICE_PRIVILEGED)
        )
        guard xpc_connection_set_peer_code_signing_requirement(connection, requirement) == 0 else {
            throw DistributionError.message("无法验证时区服务的签名。")
        }
        xpc_connection_set_event_handler(connection) { _ in }
        xpc_connection_activate(connection)
        let timeout = Task {
            do { try await Task.sleep(for: .seconds(10)) }
            catch { return }
            xpc_connection_cancel(connection)
        }
        defer {
            timeout.cancel()
            xpc_connection_cancel(connection)
        }

        let request = xpc_dictionary_create(nil, nil, 0)
        xpc_dictionary_set_string(request, "zone", zone.rawValue)
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            xpc_connection_send_message_with_reply(connection, request, nil) { reply in
                guard xpc_get_type(reply) == XPC_TYPE_DICTIONARY else {
                    continuation.resume(throwing: ConnectionError.unavailable)
                    return
                }
                if xpc_dictionary_get_bool(reply, "completed") {
                    continuation.resume()
                } else {
                    continuation.resume(throwing: DistributionError.message("macOS 未能设置系统时区。请检查「日期与时间」设置后重试。"))
                }
            }
        }
    }

    static func ensure(_ zone: DistributionTimeZone) async throws {
        NSTimeZone.resetSystemTimeZone()
        guard DistributionTimeZone.current != zone else { return }
        guard service.status == .enabled else {
            throw DistributionError.message("请先启用并授权系统时区切换。")
        }
        try Task.checkCancellation()
        try await apply(zone)
        for _ in 0..<16 {
            NSTimeZone.resetSystemTimeZone()
            if DistributionTimeZone.current == zone { return }
            try await Task.sleep(for: .milliseconds(250))
        }
        throw DistributionError.message("未确认系统已切到" + zone.title + "。")
    }
}

struct SystemTimeZoneControl: View {
    @Binding var switching: Bool
    private var service: SMAppService { SystemTimeZoneService.service }

    @State private var current = DistributionTimeZone.current
    @State private var serviceStatus: SMAppService.Status = .notRegistered
    @State private var needsReconnect = false
    @State private var alert: String?

    var body: some View {
        HStack(spacing: 8) {
            Text("系统时区")
            Picker("系统时区", selection: Binding(
                get: { current },
                set: { if let zone = $0 { switchTo(zone) } }
            )) {
                ForEach(DistributionTimeZone.allCases, id: \.self) { zone in
                    Text(zone.title).tag(Optional(zone))
                }
            }
            .labelsHidden()
            .pickerStyle(.segmented)
            .fixedSize()
            .disabled(switching || serviceStatus != .enabled)
            if serviceStatus != .enabled {
                Button(serviceStatus == .requiresApproval ? "打开授权设置" : "启用一键切换", action: enableService)
                    .disabled(switching)
            } else if needsReconnect {
                Button("重新连接时区服务", action: reconnectService)
                    .disabled(switching)
            }
            if switching {
                ProgressView().controlSize(.small).accessibilityLabel("正在切换系统时区")
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .NSSystemTimeZoneDidChange)) { _ in
            refresh()
        }
        .onAppear { serviceStatus = service.status }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            refresh()
            serviceStatus = service.status
        }
        .alert("系统时区", isPresented: Binding(
            get: { alert != nil },
            set: { if !$0 { alert = nil } }
        )) {
            Button("关闭", role: .cancel) {}
        } message: {
            Text(alert ?? "")
        }
    }

    private func refresh() {
        NSTimeZone.resetSystemTimeZone()
        current = DistributionTimeZone.current
    }

    private func enableService() {
        do {
            if service.status != .enabled && service.status != .requiresApproval {
                try service.register()
            }
            serviceStatus = service.status
            if serviceStatus == .requiresApproval {
                SMAppService.openSystemSettingsLoginItems()
            }
        } catch {
            serviceStatus = service.status
            if serviceStatus == .requiresApproval {
                SMAppService.openSystemSettingsLoginItems()
            } else {
                alert = "无法启用时区服务。\n\(error.localizedDescription)"
            }
        }
    }

    private func reconnectService() {
        guard !switching else { return }
        switching = true
        Task {
            defer {
                switching = false
                serviceStatus = service.status
            }
            do {
                if service.status == .enabled {
                    try await service.unregister()
                }
                enableService()
                needsReconnect = false
            } catch {
                alert = "无法重新连接时区服务。\n\(error.localizedDescription)"
            }
        }
    }

    private func switchTo(_ zone: DistributionTimeZone) {
        guard !switching else { return }
        refresh()
        guard current != zone else { return }
        switching = true
        Task {
            defer {
                switching = false
                serviceStatus = service.status
            }
            do {
                try await SystemTimeZoneService.ensure(zone)
                needsReconnect = false
                refresh()
                if current != zone {
                    alert = "系统仍未使用\(zone.title)。请检查「日期与时间」设置后重试。"
                }
            } catch {
                refresh()
                if current != zone {
                    if error is SystemTimeZoneService.ConnectionError {
                        needsReconnect = true
                    }
                    alert = "切换到\(zone.title)失败。\n\(error.localizedDescription)"
                }
            }
        }
    }
}
