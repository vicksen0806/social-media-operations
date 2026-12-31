import AppKit
import ApplicationServices

extension CodexSkill {
    var invocation: String { "$" + name + " " }

    // Match the desktop composer's ProseMirror skill node. Plain text remains usable on older clients.
    var mentionHTML: String {
        func escape(_ value: String) -> String {
            value.replacingOccurrences(of: "&", with: "&amp;")
                .replacingOccurrences(of: "\"", with: "&quot;")
                .replacingOccurrences(of: "<", with: "&lt;")
                .replacingOccurrences(of: ">", with: "&gt;")
        }
        let key = escape(name), href = escape(path)
        let label = escape(interface?.displayName ?? name)
        return """
        <meta charset="utf-8"><p data-pm-slice="1 1 []"><span skill-mention-name="\(key)" skill-mention-display-name="\(label)" skill-mention-path="\(href)" data-prompt-link-label="$\(key)" data-prompt-link-href="\(href)" title="\(label)">$\(key)</span> </p>
        """
    }

    @MainActor func copyMention(to board: NSPasteboard = .general) -> Bool {
        let item = NSPasteboardItem()
        guard item.setString(invocation, forType: .string),
              item.setString(mentionHTML, forType: .html) else { return false }
        board.clearContents()
        return board.writeObjects([item])
    }
}

@MainActor enum CodexComposer {
    static var targetedAccess: Bool {
        ProcessInfo.processInfo.isOperatingSystemAtLeast(.init(majorVersion: 27, minorVersion: 3, patchVersion: 0))
    }

    static var instructions: String {
        targetedAccess
            ? "在 System & App Protection Override 点「＋」，选本应用，再点 Choose Apps，只选 ChatGPT（Codex）。"
            : "请在「隐私与安全性 → 辅助功能」中允许本应用。"
    }

    // The target key is available at runtime on macOS 27.3, including builds made with an older SDK.
    static func hasAccess(prompt: Bool = false) -> Bool {
        var options: [String: Any] = ["AXTrustedCheckOptionPrompt": prompt]
        if targetedAccess { options["AXTrustedCheckOptionTargetBundleIdentifier"] = CodexSkills.bundleID }
        return AXIsProcessTrustedWithOptions(options as CFDictionary)
    }

    static func requestAccess() {
        guard !hasAccess(prompt: true) else { return }
        // macOS can record the request under Add → Recently Requested without showing any dialog.
        let pane = targetedAccess ? "com.apple.settings.PrivacySecurity.extension" : "com.apple.preference.security"
        if let url = URL(string: "x-apple.systempreferences:" + pane + "?Privacy_Accessibility") {
            NSWorkspace.shared.open(url)
        }
    }

    private static func read(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success else { return nil }
        return value
    }
    private static func element(_ node: AXUIElement, _ key: String) -> AXUIElement? {
        guard let value = read(node, key), CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
        return (value as! AXUIElement)
    }

    enum Layout {
        case home, thread

        init?(classes: [String]) {
            if classes.contains("group/home-composer-layout") { self = .home }
            else if classes.contains(where: { $0.contains("thread-composer") }) { self = .thread }
            else { return nil }
        }
    }

    static func accepts(role: String, classes: [String], label: String, layout: Layout?, scheme: String?) -> Bool {
        guard scheme == "app", let layout, role == "AXTextArea", classes.contains("ProseMirror"),
              !label.localizedCaseInsensitiveContains("ChatGPT") else { return false }
        if layout == .home && label.trimmingCharacters(in: .whitespacesAndNewlines)
            .caseInsensitiveCompare("Do anything") == .orderedSame { return true }
        return ["Codex", "Ask for follow-up changes", "提出后续变更要求", "要求提供后续变更"].contains {
            label.localizedCaseInsensitiveContains($0)
        }
    }

    private static func isComposer(_ node: AXUIElement) -> Bool {
        let role = read(node,"AXRole") as? String ?? ""
        guard role == "AXTextArea" else { return false }
        // Use the nearest composer layout and stop at the first web area, including embedded browsers.
        var parent = node, layout: Layout?
        for _ in 0..<48 {
            guard let next = element(parent,"AXParent") else { return false }
            parent = next
            if read(parent,"AXRole") as? String == "AXWebArea" {
                return accepts(role: role, classes: read(node,"AXDOMClassList") as? [String] ?? [],
                               label: read(node,"AXDescription") as? String ?? read(node,"AXTitle") as? String ?? "",
                               layout: layout, scheme: (read(parent,"AXURL") as? URL)?.scheme)
            }
            if layout == nil { layout = Layout(classes: read(parent,"AXDOMClassList") as? [String] ?? []) }
        }
        return false
    }

    private static func findEditor(in window: AXUIElement) -> AXUIElement? {
        var editors = [AXUIElement](), remaining = 3500
        func visit(_ node: AXUIElement, _ depth: Int) {
            guard remaining > 0, depth < 60, editors.count < 2 else { return }
            remaining -= 1
            let role = read(node,"AXRole") as? String ?? ""
            if role == "AXWebArea", (read(node,"AXURL") as? URL)?.scheme != "app" { return }
            if role == "AXTextArea" {
                if isComposer(node) { editors.append(node) }
                return
            }
            if ["AXToolbar","AXStaticText","AXImage","AXButton","AXLink","AXTextField","AXMenuBar"].contains(role) { return }
            for child in read(node,"AXChildren") as? [AXUIElement] ?? [] { visit(child, depth + 1) }
        }
        visit(window, 0)
        return remaining > 0 && editors.count == 1 ? editors[0] : nil
    }

    private static func safeCaret(_ node: AXUIElement) -> Bool {
        guard let raw = read(node,"AXSelectedTextRange"), CFGetTypeID(raw) == AXValueGetTypeID() else { return false }
        var range = CFRange()
        return AXValueGetValue(raw as! AXValue, .cfRange, &range) && range.length == 0 && range.location >= 0
    }

    private static func snapshot(_ board: NSPasteboard) -> [NSPasteboardItem]? {
        var saved = [NSPasteboardItem]()
        for item in board.pasteboardItems ?? [] {
            let duplicate = NSPasteboardItem()
            guard !item.types.contains(where: { $0.rawValue == "org.nspasteboard.ConcealedType" }) else { return nil }
            for type in item.types {
                guard let data = item.data(forType: type), duplicate.setData(data, forType: type) else { return nil }
            }
            saved.append(duplicate)
        }
        return saved
    }

    static func insert(_ skill: CodexSkill) async -> String {
        guard FileManager.default.fileExists(atPath: skill.path) else { return "技能文件已变更，请刷新列表。" }
        guard hasAccess() else {
            requestAccess()
            return "请完成授权后再点一次。也可以用右侧按钮复制引用。"
        }
        guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: CodexSkills.bundleID).first,
              app.isActive || app.activate(options: []) else { return "请先打开目标 Codex 对话。" }
        let ax = AXUIElementCreateApplication(app.processIdentifier)
        AXUIElementSetMessagingTimeout(ax, 0.4)
        for _ in 0..<20 where !app.isActive { try? await Task.sleep(for: .milliseconds(50)) }
        let failure = "无法确认目标，请点一下 Codex 聊天框后重试，或用右侧复制按钮。"
        guard app.isActive, let window = element(ax,"AXFocusedWindow") else { return failure }
        let target: AXUIElement
        if let focused = element(ax,"AXFocusedUIElement"), isComposer(focused) {
            target = focused
        } else {
            guard let editor = findEditor(in: window), app.isActive,
                  let current = element(ax,"AXFocusedWindow"), CFEqual(current, window),
                  AXUIElementSetAttributeValue(editor, "AXFocused" as CFString, kCFBooleanTrue) == .success
            else { return failure }
            target = editor
            try? await Task.sleep(for: .milliseconds(100))
        }
        func ready() -> Bool {
            guard app.isActive, let current = element(ax,"AXFocusedWindow"), CFEqual(current, window),
                  let focused = element(ax,"AXFocusedUIElement"), CFEqual(focused, target) else { return false }
            return safeCaret(target)
        }
        guard ready() else { return "请确认聊天框已聚焦且没有选中文字，再试一次。" }
        let board = NSPasteboard.general, original = board.changeCount
        guard let saved = snapshot(board), original == board.changeCount,
              let down = CGEvent(keyboardEventSource: nil, virtualKey: 9, keyDown: true),
              let up = CGEvent(keyboardEventSource: nil, virtualKey: 9, keyDown: false)
        else { return "无法安全暂存剪贴板，请用右侧复制按钮。" }
        let before = read(target, "AXNumberOfCharacters") as? Int
        guard ready(), original == board.changeCount else { return failure }
        let copied = skill.copyMention(to: board)
        let token = board.changeCount
        defer {
            if board.changeCount == token {
                board.clearContents()
                if !saved.isEmpty { board.writeObjects(saved) }
            }
        }
        guard copied, ready(), board.changeCount == token else { return failure }
        // Command-V only. Never confirm a suggestion or submit a message.
        for event in [down, up] {
            event.flags = .maskCommand
            event.postToPid(app.processIdentifier)
        }
        for _ in 0..<12 {
            try? await Task.sleep(for: .milliseconds(80))
            if let before, let after = read(target, "AXNumberOfCharacters") as? Int, after > before {
                return "已在聊天框插入「\(skill.title)」，未发送。"
            }
        }
        return "已尝试粘贴，未能确认结果。请先查看聊天框，避免重复插入。"
    }
}
