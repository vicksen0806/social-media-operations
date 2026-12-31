import SwiftUI

enum LaunchAutomation {
    static func run(_ arguments: [String]) throws -> Int32 {
        guard let resources = Bundle.main.resourceURL, let tool = Bundle.main.executableURL,
              FileManager.default.isExecutableFile(atPath: "/usr/bin/python3") else {
            throw DistributionError.message("找不到应用资源或系统 Python 3。")
        }
        let entry = resources.appendingPathComponent("Automation/media.py")
        guard FileManager.default.isReadableFile(atPath: entry.path) else {
            throw DistributionError.message("应用内缺少上新脚本。")
        }
        // Use only bundled modules. Inherit the terminal streams for long-running tasks.
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
        let bootstrap = "import os,runpy,sys;sys.argv.pop(0);sys.path.insert(0,os.path.dirname(sys.argv[0]));runpy.run_path(sys.argv[0],run_name='__main__')"
        process.arguments = ["-I", "-B", "-c", bootstrap, entry.path, tool.path] + arguments
        try process.run()
        process.waitUntilExit()
        return process.terminationReason == .exit ? process.terminationStatus : 1
    }
}

struct AutomationCatalog: View {
    private let groups = [
        ("应用检查", "版本识别、执行结果校验"),
        ("商品采集", "1688 链接解析、商品查重、网页保存与单店铺货"),
        ("素材提取", "主图、详情图、规格图、配色与参数提取，图片去重和缺图检查"),
        ("商品审图", "主图和详情图顺序、规格图配对、尺寸及版本校验，生成本地审图页"),
        ("本地归档", "自动编号、原图与成品归档、文件格式和完整性检查"),
        ("Safari 页面", "账号与店铺核验、标签页复用、加载和过期检测"),
        ("千帆商品", "已下架列表刷新、双货号匹配、规格绑定、换图与缺图规格下架、价格和库存核验"),
        ("小红书笔记", "图片、文案和话题填稿，AI 合成内容声明与核验"),
        ("审核交接", "核对待审状态，切回原千帆编辑页")
    ]
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text("以下脚本由 AI 调用，无需手动运行。")
                    .foregroundStyle(.secondary)
                GroupBox {
                    VStack(spacing: 0) {
                        ForEach(groups.indices, id: \.self) { index in
                            if index > 0 { Divider() }
                            HStack(alignment: .firstTextBaseline, spacing: 12) {
                                Text(groups[index].0).fontWeight(.medium).frame(width: 94, alignment: .leading)
                                Text(groups[index].1).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                            }.frame(maxWidth: .infinity, alignment: .leading).padding(10)
                        }
                    }
                }
            }.padding(.vertical, 8).padding(.trailing, 10)
        }
    }
}
