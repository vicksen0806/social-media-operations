import AppKit
import Foundation

@main struct CodexSkillsTests {
    @MainActor static func main() async throws {
        let fixture = #"""
        {"result":{"data":[{"skills":[
          {"name":"demo-video","path":"/demo/A&B/SKILL.md","description":"口播示例","enabled":true,"interface":{"displayName":"Test <Label>"}},
          {"name":"demo-video","path":"/demo/A&B/SKILL.md","description":"Duplicate","enabled":true},
          {"name":"demo-video","path":"/demo/other/SKILL.md","description":"Other","enabled":true},
          {"name":"example:music","path":"/demo/plugins/music/SKILL.md","description":"BGM","enabled":true},
          {"name":"disabled","path":"/demo/disabled/SKILL.md","description":"","enabled":false},
          {"name":"invalid","path":"file:///demo/SKILL.md","description":"","enabled":true}
        ]}]}}
        """#
        let skills = try CodexSkills.decode(Data(fixture.utf8))
        precondition(skills.count == 3 && skills[0].id != skills[1].id)
        precondition(skills[0].matches("口播 video") && !skills[0].matches("字幕"))
        precondition(!PersonalSkillLibrary.eligible(skills[2]))
        testTagCaption()
        try testLibrary()
        try await testSync()
        precondition(skills[0].title == "Test <Label>")
        precondition(skills[0].mentionHTML.contains("A&amp;B") && skills[0].mentionHTML.contains("&lt;Label&gt;"))
        precondition(skills[2].invocation == "$example:music ")
        precondition(skills[2].mentionHTML.contains("skill-mention-path=\"/demo/plugins/music/SKILL.md\""))
        for (role, classes, label, expected) in [
            ("AXTextArea", ["ProseMirror"], "Work with Codex", true),
            ("AXTextArea", ["ProseMirror"], "提出后续变更要求", true),
            ("AXTextField", ["ProseMirror"], "Search Codex", false),
            ("AXTextArea", ["ql-editor"], "Work with Codex", false),
            ("AXTextArea", ["ProseMirror"], "ChatGPT", false)
        ] { precondition(CodexComposer.accepts(role: role, classes: classes, label: label, layout: .thread, scheme: "app") == expected) }
        let home = CodexComposer.Layout(classes: ["group/home-composer-layout"])
        let thread = CodexComposer.Layout(classes: ["after:h-(--thread-composer-bottom-inset)"])
        precondition(home == .home && thread == .thread)
        precondition(CodexComposer.Layout(classes: ["fake-group/home-composer-layout"]) == nil)
        func matches(_ layout: CodexComposer.Layout?, _ label: String = "Do anything",
                     scheme: String? = "app", role: String = "AXTextArea", classes: [String] = ["ProseMirror"]) -> Bool {
            CodexComposer.accepts(role: role, classes: classes, label: label, layout: layout, scheme: scheme)
        }
        precondition(matches(home) && matches(thread, "Work with Codex"))
        precondition(!matches(nil) && !matches(thread) && !matches(home, "Do anything else"))
        precondition(!matches(home, "ChatGPT") && !matches(home, "ChatGPT with Codex"))
        precondition(!matches(home, scheme: "https") && !matches(thread, "Work with Codex", scheme: nil))
        precondition(!matches(home, role: "AXTextField") && !matches(home, classes: ["editor"]))
        print("Skill inventory, aliases, rich mention and editor checks passed")
        if CommandLine.arguments.contains("--local") {
            let board = NSPasteboard.withUniqueName()
            defer { board.releaseGlobally() }
            precondition(skills[0].copyMention(to: board))
            precondition(board.string(forType: .string) == skills[0].invocation)
            precondition(board.string(forType: .html) == skills[0].mentionHTML)
            let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: CodexSkills.bundleID)!
            let real = try await CodexSkills.load(app: app)
            precondition(!real.isEmpty && Set(real.map(\.id)).count == real.count)
            print("Enabled",real.count,"missing",real.filter { !FileManager.default.fileExists(atPath: $0.path) }.count,
                  "AX trusted",AXIsProcessTrusted())
            print(real.filter{$0.matches("口播")}.map(\.title))
        }
    }

    @MainActor static func testTagCaption() {
        let font = NSFont.systemFont(ofSize: 12)
        func fit(_ labels: [String], _ width: CGFloat) -> (String, String) {
            SkillTagCaption.fit(labels, width: width, font: font)
        }
        func width(_ value: String) -> CGFloat {
            ceil((value as NSString).size(withAttributes: [.font: font]).width)
        }
        let narrow: CGFloat = 110 - 14 - 4
        precondition(fit([], narrow) == ("标签", ""))
        precondition(fit(["11", "2"], narrow) == ("11、2", ""))
        let tags = ["视频", "拍摄", "字幕", "剪辑", "发布"]
        let all = tags.joined(separator: "、")
        precondition(fit(tags, 225 - 14 - 4) == (all, ""))
        precondition(fit(tags, width(all)) == (all, ""))
        let two = width("视频、拍摄") + width(" +3")
        precondition(fit(tags, two) == ("视频、拍摄", " +3"))
        precondition(fit(tags, two - 1) == ("视频", " +4"))
        let long = String(repeating: "非常长的标签", count: 8)
        precondition(fit([long], narrow) == (long, ""))
        precondition(fit([long] + tags, narrow) == (long, " +5"))
        print("Tag captions: full width, short names, exact fit, folding and reserved suffix passed")
    }

    static func testSync() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let ui = directory.appendingPathComponent("agents/openai.yaml")
        try FileManager.default.createDirectory(at: ui.deletingLastPathComponent(), withIntermediateDirectories: true)
        let skill = directory.appendingPathComponent("SKILL.md")
        let paths: Set = [skill.path]
        let missing = await SkillSourceSnapshot.capture(paths)
        try Data("first".utf8).write(to: skill)
        let added = await SkillSourceSnapshot.capture(paths)
        try Data("other".utf8).write(to: skill, options: .atomic)
        let replaced = await SkillSourceSnapshot.capture(paths)
        try Data("display".utf8).write(to: ui)
        let metadata = await SkillSourceSnapshot.capture(paths)
        try Data("ignore".utf8).write(to: directory.appendingPathComponent("other.txt"))
        let unchanged = await SkillSourceSnapshot.capture(paths)
        try FileManager.default.removeItem(at: skill)
        let removed = await SkillSourceSnapshot.capture(paths)
        precondition(missing != added && added != replaced && replaced != metadata)
        precondition(metadata == unchanged && removed != unchanged)
        print("Skill source changes, atomic replace, UI metadata and unrelated files passed")
    }

    static func testLibrary() throws {
        let fm = FileManager.default
        let home = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? fm.removeItem(at: home) }
        func sample(_ suffix: String) throws -> CodexSkill {
            let url = home.appendingPathComponent(suffix + "/SKILL.md")
            try fm.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data("sample".utf8).write(to: url)
            return CodexSkill(name: "demo", path: url.path, description: "", enabled: true, interface: nil)
        }
        let mine = try sample(".codex/skills/demo")
        let another = try sample(".agents/skills/other")
        let downloaded = try sample(".agents/skills/downloaded")
        let plugin = try sample(".codex/plugins/cache/demo")
        let system = try sample(".codex/skills/.system/demo")
        for skill in [mine,another] { precondition(PersonalSkillLibrary.eligible(skill, home: home)) }
        let alias = home.appendingPathComponent("alias")
        try fm.createSymbolicLink(at: alias, withDestinationURL: home)
        precondition(PersonalSkillLibrary.eligible(mine, home: alias))
        for skill in [plugin,system] { precondition(!PersonalSkillLibrary.eligible(skill, home: home)) }
        let file = home.appendingPathComponent("example/PersonalSkillTags.json")
        var model = try PersonalSkillLibrary.read(from: file)
        model.members = [mine.id, another.id]
        precondition(!model.includes(downloaded.id, filter: "全部"))
        precondition(PersonalSkillLibrary.builtIns == ["全部"])
        precondition(model.includes(mine.id, filter: "全部") && !model.includes(mine.id, filter: "未分类"))
        precondition(model.availableName("   ") == nil && model.availableName(" 全部 ") == nil)
        precondition(model.availableName(" 视频 ") == "视频")
        try fm.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        let legacy = try JSONSerialization.data(withJSONObject: [
            "members": [mine.id:"视频", another.id:""], "favorites": [mine.id], "categories": ["视频","工作"]
        ])
        let oldFile = file.deletingLastPathComponent().appendingPathComponent("PersonalSkills.json")
        try legacy.write(to: oldFile)
        model = try PersonalSkillLibrary.read(from: file)
        let unchanged = try Data(contentsOf: oldFile)
        precondition(legacy == unchanged)
        precondition(model.members == [mine.id, another.id] && !model.includes(mine.id, filter:"收藏"))
        precondition(model.tags(for: mine.id) == ["视频"] && model.tags(for: another.id).isEmpty && model.includes(another.id, filter:"全部"))
        precondition(model.availableName("视频") == nil)
        for category in ["视频", "工作"] {
            for path in [mine.id, another.id, mine.id, downloaded.id] {
                model.setTag(category, for: path, enabled: true)
            }
            precondition(model.orders[category] == [mine.id, another.id])
        }
        precondition(model.tags(for: mine.id) == ["视频", "工作"])
        precondition(model.includes(mine.id, filter:"全部") && !model.includes(mine.id, filter:"未分类"))
        model.move(another.id, before: mine.id, in: "视频")
        precondition(model.orders["视频"] == [another.id, mine.id])
        precondition(model.orders["工作"] == [mine.id, another.id])
        model.move(mine.id, before: nil, in: "工作")
        precondition(model.orders["工作"] == [another.id, mine.id])
        model.move(another.id, before: nil, in: "工作")
        model.move(mine.id, before: downloaded.id, in: "工作")
        model.move(another.id, before: another.id, in: "工作")
        model.setTag("全部", for: mine.id, enabled: true)
        precondition(model.orders["全部"] == nil && model.orders["工作"] == [mine.id, another.id])
        model.rename("视频", to: "工作")
        precondition(model.includes(mine.id, filter:"视频"))
        model.rename("视频", to: "剪辑")
        precondition(model.includes(mine.id, filter:"剪辑") && !model.includes(mine.id, filter:"视频"))
        precondition(model.orders["剪辑"] == [another.id, mine.id] && model.orders["视频"] == nil)
        precondition(model.tags(for: mine.id) == ["剪辑", "工作"])
        let beta4 = try JSONSerialization.data(withJSONObject: [
            "members": [mine.id, another.id], "favorites": [mine.id],
            "categories": ["剪辑", "工作"], "orders": ["剪辑": [another.id, mine.id], "工作": [mine.id, another.id]]
        ])
        try beta4.write(to: file)
        let imported = try PersonalSkillLibrary.read(from: file)
        precondition(imported == model && !imported.includes(mine.id, filter: "收藏"))
        try imported.save(to: file)
        let payload = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as! [String: Any]
        precondition(payload["favorites"] == nil)
        let saved = try PersonalSkillLibrary.read(from: file)
        let afterMigration = try Data(contentsOf: oldFile)
        precondition(model == saved && afterMigration == legacy)
        model.deleteCategory("剪辑")
        precondition(model.tags(for: mine.id) == ["工作"] && model.orders["工作"] == [mine.id, another.id])
        model.setTag("工作", for: mine.id, enabled: false)
        precondition(model.includes(mine.id, filter:"全部") && model.tags(for: mine.id).isEmpty)
        model.setTag("工作", for: mine.id, enabled: true)
        model.remove(mine.id)
        precondition(model.orders["工作"] == [another.id])
        precondition(!model.includes(mine.id, filter:"全部") && model.includes(another.id, filter:"全部"))
        precondition(fm.fileExists(atPath: mine.id))
        print("All-only default, Beta 3/4 migration, multiple tags, independent order, persistence and removal passed")
    }
}
