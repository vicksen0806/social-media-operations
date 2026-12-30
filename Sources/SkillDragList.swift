import SwiftUI

// Keep row layout stable while dragging. Only the visual preview moves until mouse-up.
private struct SkillFrames: PreferenceKey {
    static let defaultValue: [String: CGRect] = [:]
    static func reduce(value: inout [String: CGRect], nextValue: () -> [String: CGRect]) {
        value.merge(nextValue(), uniquingKeysWith: { _, latest in latest })
    }
}

struct SkillDragList<Row: View>: View {
    let rows: [CodexSkill]
    let move: (String, String?) -> Void
    @ViewBuilder let row: (CodexSkill) -> Row

    private struct Drag {
        let id: String
        let position: CGPoint
    }
    @GestureState private var drag: Drag?
    @State private var frames: [String: CGRect] = [:]
    @Namespace private var space

    var body: some View {
        GeometryReader { viewport in
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(spacing: 5) {
                        ForEach(rows) { skill in
                            draggableRow(skill, size: viewport.size)
                                .id(skill.id)
                        }
                    }.padding(.trailing, 6)
                }
                .coordinateSpace(name: space)
                .onPreferenceChange(SkillFrames.self) { frames = $0 }
                .task(id: drag?.id) {
                    guard drag != nil else { return }
                    while !Task.isCancelled {
                        do { try await Task.sleep(for: .milliseconds(180)) } catch { return }
                        guard let drag else { return }
                        if drag.position.y < 22,
                           let above = rows.last(where: { (frames[$0.id]?.minY ?? 0) < -1 }) {
                            proxy.scrollTo(above.id, anchor: .top)
                        } else if drag.position.y > viewport.size.height - 22,
                                  let below = rows.first(where: { (frames[$0.id]?.maxY ?? 0) > viewport.size.height + 1 }) {
                            proxy.scrollTo(below.id, anchor: .bottom)
                        }
                    }
                }
            }
        }
    }

    private func destination(_ point: CGPoint, size: CGSize) -> Int? {
        guard point.x >= 0, point.x <= size.width, point.y >= 0, point.y <= size.height else { return nil }
        return rows.indices.min {
            abs((frames[rows[$0].id]?.midY ?? .infinity) - point.y) <
            abs((frames[rows[$1].id]?.midY ?? .infinity) - point.y)
        }
    }

    private func finish(_ id: String, at index: Int) {
        guard let start = rows.firstIndex(where: { $0.id == id }),
              rows.indices.contains(index), start != index else { return }
        let next = start < index ? index + 1 : index
        move(id, rows.indices.contains(next) ? rows[next].id : nil)
    }

    private func displacement(_ id: String, destination: Int?) -> CGFloat {
        guard let drag, let destination, let source = frames[drag.id], let current = frames[id],
              let target = frames[rows[destination].id] else { return 0 }
        if drag.id == id { return drag.position.y - current.midY }
        if current.midY > source.midY && current.midY <= target.midY { return -(source.height + 5) }
        if current.midY < source.midY && current.midY >= target.midY { return source.height + 5 }
        return 0
    }

    private func draggableRow(_ skill: CodexSkill, size: CGSize) -> some View {
        let active = drag?.id == skill.id
        let target = drag.flatMap { destination($0.position, size: size) }
        return HStack(spacing: 3) {
            Image(systemName: "line.3.horizontal")
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(active ? Color.accentColor : .secondary)
                .frame(width: 26, height: 48).contentShape(Rectangle())
                .accessibilityLabel("拖动排序 " + skill.title)
                .help("按住拖动，在此分类内排序")
                .gesture(DragGesture(minimumDistance: 3, coordinateSpace: .named(space))
                    .updating($drag) { value, state, _ in
                        state = Drag(id: skill.id, position: value.location)
                    }
                    .onEnded { value in
                        guard let index = destination(value.location, size: size) else { return }
                        finish(skill.id, at: index)
                    })
            row(skill)
        }
        .background(active ? Color(nsColor: .controlBackgroundColor) : .clear, in: RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).stroke(active ? Color.accentColor : .clear))
        .shadow(color: .black.opacity(active ? 0.13 : 0), radius: 5, y: 2)
        .offset(y: displacement(skill.id, destination: target))
        .animation(active ? nil : .easeOut(duration: 0.14), value: target)
        .background(GeometryReader { measured in
            Color.clear.preference(key: SkillFrames.self, value: [skill.id: measured.frame(in: .named(space))])
        })
        .zIndex(active ? 1 : 0)
    }
}
