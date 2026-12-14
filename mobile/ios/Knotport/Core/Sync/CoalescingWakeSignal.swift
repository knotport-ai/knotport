import Foundation

@MainActor
final class CoalescingWakeSignal {
    typealias Sleep = @Sendable (Duration) async throws -> Void

    private let sleep: Sleep
    private(set) var isPending = false
    private var waiter: (id: UUID, continuation: CheckedContinuation<Void, Never>, timer: Task<Void, Never>)?

    init(sleep: @escaping Sleep = { try await Task.sleep(for: $0) }) {
        self.sleep = sleep
    }

    var isWaiting: Bool { waiter != nil }

    func wake() {
        if let waiter { finish(waiter.id) } else { isPending = true }
    }

    func discardPending() {
        isPending = false
    }

    func wait(upTo timeout: Duration) async {
        if isPending {
            isPending = false
            return
        }
        guard !Task.isCancelled else { return }
        if let existing = waiter { finish(existing.id) }
        let id = UUID()
        await withTaskCancellationHandler {
            await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
                let timer = Task { @MainActor [weak self, sleep] in
                    try? await sleep(timeout)
                    self?.finish(id)
                }
                waiter = (id, continuation, timer)
            }
        } onCancel: {
            Task { @MainActor [weak self] in self?.finish(id) }
        }
    }

    private func finish(_ id: UUID) {
        guard let current = waiter, current.id == id else { return }
        waiter = nil
        current.timer.cancel()
        current.continuation.resume()
    }
}

enum CloudSyncPassOutcome: Equatable, Sendable {
    case stop
    case more
    case idle
}

extension CoalescingWakeSignal {
    func runPasses(
        every interval: Duration,
        _ pass: @MainActor () async -> CloudSyncPassOutcome
    ) async {
        while !Task.isCancelled {
            switch await pass() {
            case .stop: return
            case .more: continue
            case .idle: await wait(upTo: interval)
            }
        }
    }
}
