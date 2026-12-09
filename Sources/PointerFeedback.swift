import AppKit
import SwiftUI

extension View {
    func pointerFeedback(link: Bool = false, editableImage: Bool = false, radius: CGFloat = 6) -> some View {
        modifier(ControlPointerFeedback(link: link, editableImage: editableImage, radius: radius))
    }

    func textInsertionPointer() -> some View {
        modifier(TextInsertionPointer())
    }
}

private struct ControlPointerFeedback: ViewModifier {
    let link: Bool
    let editableImage: Bool
    let radius: CGFloat
    @Environment(\.isEnabled) private var enabled
    @Environment(\.controlActiveState) private var activeState
    @State private var inside = false

    func body(content: Content) -> some View {
        let hovered = inside && enabled && activeState != .inactive
        return content
            .overlay(alignment: .bottomTrailing) {
                if hovered {
                    RoundedRectangle(cornerRadius: radius).fill(Color.primary.opacity(0.075))
                        .allowsHitTesting(false)
                    if editableImage {
                        Image(systemName: "pencil").font(.system(size: 10, weight: .bold))
                            .foregroundStyle(.white).padding(4).background(.black.opacity(0.72), in: Circle())
                            .padding(3).accessibilityHidden(true).allowsHitTesting(false)
                    }
                }
            }
            .onHover { inside = $0 }
            .modifier(LinkPointer(active: link && enabled))
            .onDisappear { inside = false }
    }
}

private struct LinkPointer: ViewModifier {
    let active: Bool
    @ViewBuilder func body(content: Content) -> some View {
        if #available(macOS 15, *) {
            content.pointerStyle(active ? .link : nil)
        } else {
            content.background { if active { LegacyControlCursor(cursor: .pointingHand).accessibilityHidden(true) } }
        }
    }
}

private struct TextInsertionPointer: ViewModifier {
    @Environment(\.isEnabled) private var enabled

    @ViewBuilder func body(content: Content) -> some View {
        if #available(macOS 15, *) {
            content.pointerStyle(enabled ? .horizontalText : nil)
        } else {
            content.background { if enabled { LegacyControlCursor(cursor: .iBeam).accessibilityHidden(true) } }
        }
    }
}

// Cursor rectangles follow the window's hit area without changing the global cursor stack.
private struct LegacyControlCursor: NSViewRepresentable {
    let cursor: NSCursor

    final class Region: NSView {
        var cursor: NSCursor = .arrow

        override func resetCursorRects() {
            super.resetCursorRects()
            if !visibleRect.isEmpty { addCursorRect(visibleRect, cursor: cursor) }
        }
        override func hitTest(_ point: NSPoint) -> NSView? { nil }
    }

    func makeNSView(context: Context) -> Region { Region() }
    func updateNSView(_ view: Region, context: Context) {
        view.cursor = cursor
        view.window?.invalidateCursorRects(for: view)
    }
}
