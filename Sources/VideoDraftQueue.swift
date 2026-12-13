// A platform that is only waiting on processing must not hold up another
// account in its lane, or a platform waiting for one of the four slots.
enum VideoDraftQueue {
    @MainActor static func run<Lane: Sendable, Pending: Sendable>(
        _ lanes: [Lane],
        prepare: @escaping @MainActor @Sendable (Lane) async -> [Pending],
        finish: @escaping @MainActor @Sendable (Pending) async -> Void
    ) async {
        let limit = 4
        let pending = await withTaskGroup(of: [Pending].self) { group in
            var pending: [Pending] = []
            for (index, lane) in lanes.enumerated() {
                if index >= limit, let completed = await group.next() { pending += completed }
                guard !Task.isCancelled else { break }
                group.addTask { await prepare(lane) }
            }
            for await completed in group { pending += completed }
            return pending
        }
        // Independent Safari accounts can finish together. Keep the batch
        // and its shared foreground lock alive until every receipt is back.
        await withTaskGroup(of: Void.self) { group in
            for (index, job) in pending.enumerated() {
                if index >= limit { await group.next() }
                guard !Task.isCancelled else { break }
                group.addTask { await finish(job) }
            }
        }
    }
}
