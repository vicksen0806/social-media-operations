import AppKit
import SwiftUI

struct SkillTagCaption: View {
    let labels: [String]

    // The width is the actual space left after the icon and its spacing.
    static func fit(_ labels: [String], width: CGFloat, font: NSFont) -> (text: String, suffix: String) {
        guard let first = labels.first else { return ("标签", "") }
        func measure(_ value: String) -> CGFloat {
            ceil((value as NSString).size(withAttributes: [.font: font]).width)
        }
        let full = labels.joined(separator: "、")
        if labels.count == 1 || measure(full) <= width { return (full, "") }

        // If even the first label is too long, truncate only its text in the view.
        var best = (first, " +\(labels.count - 1)")
        var prefix = first
        for index in 1..<labels.count {
            let used = measure(prefix)
            if used > width { break }
            let suffix = " +\(labels.count - index)"
            if used + measure(suffix) <= width { best = (prefix, suffix) }
            prefix += "、" + labels[index]
        }
        return best
    }

    var body: some View {
        let font = NSFont.systemFont(ofSize: 12)
        HStack(spacing: 4) {
            Image(systemName: labels.isEmpty ? "tag" : "tag.fill")
                .frame(width: 14)
                .accessibilityHidden(true)
            GeometryReader { geometry in
                let caption = Self.fit(labels, width: geometry.size.width, font: font)
                HStack(spacing: 0) {
                    Text(verbatim: caption.text).truncationMode(.tail)
                    if !caption.suffix.isEmpty {
                        Text(verbatim: caption.suffix).fixedSize()
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
            }
            .frame(height: 18)
        }
        .font(Font(font))
        .lineLimit(1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(labels.isEmpty ? "标签" : labels.joined(separator: "、"))
    }
}
