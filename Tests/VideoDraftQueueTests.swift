// swiftc -swift-version 6 Sources/VideoDraftQueue.swift Tests/VideoDraftQueueTests.swift -o /tmp/test-queue
@main struct QueueChecks {
    @MainActor static func main() async {
        var count = 0, peak = 0
        var prepared = Set<Int>(), finished = Set<Int>()
        let lanes = Array(0..<8)
        await VideoDraftQueue.run(lanes, prepare: { lane -> [Int] in
            count += 1
            peak = max(peak, count)
            try? await Task.sleep(for: .milliseconds(10))
            count -= 1
            precondition(prepared.insert(lane).inserted)
            // Two accounts on one lane have processing left. Other lanes
            // must still get a turn before either account starts waiting.
            return lane == 1 ? [101,102] : []
        }, finish: { job in
            precondition(prepared.count == lanes.count && count == 0)
            precondition(finished.insert(job).inserted)
        })
        precondition(peak == 4 && finished == [101,102])
        let cancelled = Task { @MainActor in
            await VideoDraftQueue.run(lanes, prepare: { lane -> [Int] in
                return [lane]
            }, finish: { _ in preconditionFailure("should not resume") })
        }
        cancelled.cancel()
        await cancelled.value
        print("PASS 8 lanes, limit 4, deferred accounts, cancellation")
    }
}
