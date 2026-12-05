import AppKit
import SwiftUI

struct AIHotspot: Codable, Identifiable, Sendable {
    var id = UUID()
    var title: String
    var sources: [HotspotSource]
    var firstSeen: Date
    var changed: Date
    var angles: [String] = []
    var hook = ""
    var summary = ""
    var checked: Date?

    var latest: Date { sources.map(\.published).max() ?? changed }
    var isOfficialRelease: Bool {
        sources.contains { $0.kind == .release }
    }

    func ranking(at now: Date) -> Double {
        let hours = max(0, now.timeIntervalSince(latest) / 3600)
        let recency = 18 / (1 + hours / 8) + (hours <= 4 ? 5 : 0)
        let publishers = Set(sources.map(\.publisher)).count
        let signal = sources.map { source -> Double in
            if source.kind == .trend { return 14 }
            return min(16, log1p(Double(max(0, source.comments ?? 0))) * 3)
        }.max() ?? 0
        return recency + min(8, Double(publishers) * 2) + signal
    }
}

struct HotspotSnapshot: Codable, Sendable {
    var events: [AIHotspot] = []
    var coverage: [HotspotCoverage] = []
    var scanned: Date?
    var lastVisit: Date?

    mutating func ingest(_ rows: [HotspotSource], now: Date, keepDetectionTime: Bool = false) {
        var byURL: [String: Int] = [:]
        var byTitle: [String: Int] = [:]
        var features: [String: TitleFeatures] = [:]
        for (index, event) in events.enumerated() {
            for source in event.sources {
                byURL[source.id] = index
                if let target = source.originKey { byURL[target] = index }
                let title = TitleFeatures(source.title)
                byTitle[title.key] = index
                features[source.title] = title
            }
        }
        for row in rows.sorted(by: { $0.published < $1.published }) {
            let title = features[row.title] ?? TitleFeatures(row.title)
            features[row.title] = title
            let match = byURL[row.id] ?? row.originKey.flatMap { byURL[$0] }
                ?? (title.key.count > 10 ? byTitle[title.key] : nil)
                ?? closeMatch(for: row, title: title, features: features)
            let index = match ?? events.count
            if match == nil {
                let arrival = keepDetectionTime ? row.observed : now
                events.append(AIHotspot(title: row.title, sources: [], firstSeen: arrival, changed: arrival))
            }
            if let oldIndex = events[index].sources.firstIndex(where: { $0.id == row.id }) {
                let old = events[index].sources[oldIndex]
                guard old.kind == row.kind || row.kind == .release else { continue }
                var refreshed = row
                if refreshed.originLink == nil { refreshed.originLink = old.originLink }
                if old.early == true {
                    refreshed.early = true
                    if row.early != true { refreshed.observedEarly = old.observedEarly ?? old.observed }
                }
                if row.observed < old.observed, row.kind == old.kind {
                    refreshed = old
                    if row.early == true {
                        refreshed.early = true
                        refreshed.observedEarly = row.observedEarly ?? row.observed
                    }
                }
                events[index].sources[oldIndex] = refreshed
            } else {
                if row.published > events[index].latest && !events[index].sources.isEmpty {
                    events[index].changed = now
                }
                events[index].sources.append(row)
            }
            byURL[row.id] = index
            if let target = row.originKey { byURL[target] = index }
            byTitle[title.key] = index
        }
    }

    private struct TitleFeatures {
        let key: String
        let words: Set<String>
        let bigrams: Set<String>
        let versions: [String]

        init(_ title: String) {
            let normalized = HotspotSnapshot.normalized(title)
            key = normalized.replacingOccurrences(of: #"[^\p{L}\p{N}]+"#, with: "", options: .regularExpression)
            words = HotspotSnapshot.words(normalized)
            bigrams = HotspotSnapshot.bigramSet(normalized)
            versions = HotspotSnapshot.versionNumbers(normalized)
        }
    }

    private func closeMatch(for row: HotspotSource, title: TitleFeatures, features: [String: TitleFeatures]) -> Int? {
        let words = title.words
        let characters = title.bigrams
        guard words.count >= 5 || characters.count >= 10 else { return nil }
        return events.indices.reversed().first { index in
            let event = events[index]
            guard abs(event.latest.timeIntervalSince(row.published)) < 172_800 else { return false }
            return event.sources.prefix(4).contains { source in
                guard let candidate = features[source.title], candidate.versions == title.versions else { return false }
                let otherWords = candidate.words
                if words.count >= 5, otherWords.count >= 5,
                   Double(words.intersection(otherWords).count) / Double(words.union(otherWords).count) >= 0.78 {
                    return true
                }
                let otherCharacters = candidate.bigrams
                return characters.count >= 10 && otherCharacters.count >= 10 &&
                    Double(characters.intersection(otherCharacters).count) / Double(characters.union(otherCharacters).count) >= 0.72
            }
        }
    }

    private static func normalized(_ title: String) -> String {
        let folded = title.folding(options: [.caseInsensitive, .widthInsensitive], locale: Locale(identifier: "en_US_POSIX"))
        if folded.range(of: #"\p{Han}"#, options: .regularExpression) == nil { return folded }
        return folded.applyingTransform(StringTransform("Traditional-Simplified"), reverse: false) ?? folded
    }

    private static func words(_ title: String) -> Set<String> {
        let ignore: Set<String> = ["the", "and", "for", "with", "from", "this", "that", "how", "what", "into"]
        return Set(title.components(separatedBy: CharacterSet.alphanumerics.inverted)
            .filter { $0.count >= 2 && !ignore.contains($0) })
    }

    private static func bigramSet(_ title: String) -> Set<String> {
        guard let regex = try? NSRegularExpression(pattern: #"\p{Han}+"#) else { return [] }
        let matches = regex.matches(in: title, range: NSRange(title.startIndex..., in: title))
        return Set(matches.flatMap { match -> [String] in
            guard let range = Range(match.range, in: title) else { return [] }
            let run = title[range]
            return zip(run, run.dropFirst()).map { String([$0, $1]) }
        })
    }

    private static func versionNumbers(_ title: String) -> [String] {
        title.components(separatedBy: CharacterSet.decimalDigits.inverted).filter { !$0.isEmpty }
    }

    mutating func apply(_ groups: [HotspotBrainstorm.Group], reviewed: Set<UUID>, now: Date) {
        var remaining = Dictionary(uniqueKeysWithValues: events.map { ($0.id, $0) })
        var claimed = Set<UUID>()
        for group in groups {
            let ids = Set(group.ids.compactMap(UUID.init(uuidString:))).intersection(reviewed)
            guard !ids.isEmpty, ids.isDisjoint(with: claimed) else { continue }
            let matching = ids.compactMap { remaining[$0] }.sorted {
                $0.firstSeen == $1.firstSeen ? $0.id.uuidString < $1.id.uuidString : $0.firstSeen < $1.firstSeen
            }
            guard var main = matching.first else { continue }
            claimed.formUnion(ids)
            var links = Set(main.sources.map(\.id))
            for duplicate in matching.dropFirst() {
                main.sources.append(contentsOf: duplicate.sources.filter { links.insert($0.id).inserted })
                main.changed = max(main.changed, duplicate.changed)
                remaining.removeValue(forKey: duplicate.id)
            }
            if !group.title.isEmpty { main.title = group.title }
            if !group.summary.isEmpty { main.summary = group.summary }
            if !group.angles.isEmpty { main.angles = group.angles }
            if !group.hook.isEmpty { main.hook = group.hook }
            remaining[main.id] = main
        }
        events = remaining.values.map { event in
            var event = event
            if reviewed.contains(event.id) { event.checked = now }
            return event
        }
    }
}

@MainActor
final class AIHotspotStore: ObservableObject {
    @Published private(set) var snapshot: HotspotSnapshot
    @Published private(set) var refreshing = false
    @Published private(set) var status = ""
    @Published private(set) var storageError = false
    @Published private(set) var previousVisit: Date?
    @Published private(set) var wireChannels: [String: String] = [:]
    @Published private(set) var wireRunning = false
    private var wireReads: [String: Bool] = [:]
    private var wireRevision: Date?
    private var hasOpened = false
    private var task: Task<Void, Never>?
    private let file: URL

    init() {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        file = support.appendingPathComponent("Studio/AIHotspots/snapshot.json")
        let restored = try? JSONDecoder().decode(HotspotSnapshot.self, from: Data(contentsOf: file))
        var cache = restored ?? HotspotSnapshot()
        for index in cache.events.indices {
            cache.events[index].sources.removeAll { $0.kind == .trend && !AIHotspotSources.isAI($0.title) }
        }
        cache.events.removeAll { $0.sources.isEmpty }
        snapshot = cache
        previousVisit = cache.lastVisit
    }

    func syncWire() {
        guard hasOpened else { return }
        let active = HotspotWireFiles.modification(HotspotWireFiles.pulse).map { Date().timeIntervalSince($0) < HotspotSchedule.freshness } ?? false
        if active != wireRunning { wireRunning = active }
        guard let revision = HotspotWireFiles.modification(HotspotWireFiles.state), wireRevision != revision else { return }
        wireRevision = revision
        let live = HotspotWireFiles.load()
        if live.channels != wireChannels { wireChannels = live.channels }
        var incoming = [HotspotSource]()
        for source in live.sources {
            let early = source.early == true
            if wireReads[source.id] == nil || (early && wireReads[source.id] == false) {
                wireReads[source.id] = early
                incoming.append(source)
            }
        }
        let retained = Set(live.sources.map(\.id))
        wireReads = wireReads.filter { retained.contains($0.key) }
        guard !incoming.isEmpty else { return }
        snapshot.ingest(incoming, now: Date(), keepDetectionTime: true)
        save()
    }

    func open() {
        previousVisit = snapshot.lastVisit
        snapshot.lastVisit = Date()
        save()
        let first = !hasOpened
        if first {
            for event in snapshot.events {
                for source in event.sources { wireReads[source.id] = source.early == true }
            }
        }
        hasOpened = true
        syncWire()
        refreshIfDue()
    }

    func refreshIfDue() {
        guard hasOpened,
              Date().timeIntervalSince(snapshot.scanned ?? .distantPast) >= HotspotSchedule.interval else { return }
        refresh()
    }

    func refresh() {
        guard task == nil else { return }
        refreshing = true
        status = "正在扫描公开来源…"
        task = Task {
            defer { refreshing = false; status = ""; task = nil }
            let now = Date()
            let since = max(now.addingTimeInterval(-7 * 86_400),
                            min(now.addingTimeInterval(-48 * 3600), snapshot.scanned ?? now))
            let feeds = await AIHotspotSources.scan(now: now, since: since)
            snapshot.coverage = feeds.map(\.coverage)
            snapshot.events.removeAll { $0.latest < now.addingTimeInterval(-30 * 86_400) }
            snapshot.ingest(feeds.flatMap(\.sources), now: now)
            snapshot.scanned = now
            save()
            status = "正在扩展联网搜索、合并同题并生成脑暴角度…"
            do {
                let result = try await HotspotBrainstorm.scan(events: snapshot.events, now: now, since: since)
                let before = Set(snapshot.events.map(\.id))
                snapshot.ingest(result.sources, now: now)
                var assigned = Set<String>()
                let groups = result.groups.map { group in
                    var group = group
                    let sourceIDs = Set(group.links.compactMap(HotspotSource.publicURL).map { url in
                        HotspotSource(title: "", url: url, publisher: "", kind: .web, published: now, observed: now).id
                    })
                    for event in snapshot.events where !event.sources.allSatisfy({ !sourceIDs.contains($0.id) }) {
                        if assigned.insert(event.id.uuidString).inserted { group.ids.append(event.id.uuidString) }
                    }
                    return group
                }
                let reviewed = result.reviewed.union(Set(snapshot.events.map(\.id)).subtracting(before))
                snapshot.apply(groups, reviewed: reviewed, now: now)
                snapshot.coverage.append(.init(name: "Codex 联网扩搜与脑暴", count: result.searched ? result.sources.count : nil))
            } catch {
                snapshot.coverage.append(.init(name: "Codex 联网扩搜与脑暴", count: nil))
            }
            save()
        }
    }

    private func save() {
        do {
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try JSONEncoder().encode(snapshot).write(to: file, options: .atomic)
            storageError = false
        } catch {
            storageError = true
        }
    }
}
