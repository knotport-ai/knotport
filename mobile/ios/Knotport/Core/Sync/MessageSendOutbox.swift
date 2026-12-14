import Foundation

@MainActor
final class MessageSendOutbox {
    typealias Resend = @MainActor (ConversationSummary, ChatMessage) async -> Void
    typealias Now = () -> ContinuousClock.Instant

    enum Verdict: Equatable, Sendable {
        case unknown(retryAfter: Duration?)
        case stored
        case rejected
    }

    private struct Entry {
        let conversation: ConversationSummary
        let message: ChatMessage
        let resend: Resend
        var policy: RealtimeReconnectPolicy
        var retryAfter: Duration?
        var holdUntil: ContinuousClock.Instant?
        var timer: Task<Void, Never>?
        var isSending = false
        var keptAgain = false
    }

    private static let transientURLErrors: Set<URLError.Code> = [
        .timedOut, .networkConnectionLost, .notConnectedToInternet, .cannotConnectToHost,
        .cannotFindHost, .dnsLookupFailed, .internationalRoamingOff, .callIsActive,
        .dataNotAllowed, .secureConnectionFailed, .resourceUnavailable,
    ]

    private let makePolicy: () -> RealtimeReconnectPolicy
    private let sleep: CoalescingWakeSignal.Sleep
    private let now: Now
    private var entries: [String: Entry] = [:]
    private var recovery: ConnectivityRecoveryObserver?

    init(
        makePolicy: @escaping () -> RealtimeReconnectPolicy = { RealtimeReconnectPolicy() },
        sleep: @escaping CoalescingWakeSignal.Sleep = { try await Task.sleep(for: $0) },
        now: @escaping Now = { ContinuousClock.now }
    ) {
        self.makePolicy = makePolicy
        self.sleep = sleep
        self.now = now
    }

    var queuedMessageIDs: Set<String> { Set(entries.keys) }

    static func verdict(for error: Error) -> Verdict {
        if error is CancellationError { return .unknown(retryAfter: nil) }
        if let error = error as? URLError {
            if error.code == .cancelled { return .unknown(retryAfter: nil) }
            return transientURLErrors.contains(error.code) ? .unknown(retryAfter: nil) : .rejected
        }
        guard let error = error as? CloudAPIError else { return .rejected }
        if error.code == "IDEMPOTENCY_KEY_REUSED" { return .stored }
        switch error.statusCode {
        case 0:
            return ["network_error", "proxy_unreachable"].contains(error.code) ? .unknown(retryAfter: nil) : .rejected
        case 408, 429, 500...599:
            return .unknown(retryAfter: CloudRetryAfter.delay(for: error))
        default:
            return .rejected
        }
    }

    @discardableResult
    func keep(
        _ message: ChatMessage,
        in conversation: ConversationSummary,
        after error: Error,
        resend: @escaping Resend
    ) -> Bool {
        let retryAfter: Duration?
        switch Self.verdict(for: error) {
        case .rejected: return false
        case .stored: return true
        case .unknown(let delay): retryAfter = delay
        }

        if var entry = entries[message.id] {
            entry.retryAfter = retryAfter
            if entry.isSending {
                entry.keptAgain = true
                entries[message.id] = entry
            } else {
                entries[message.id] = entry
                schedule(message.id)
            }
            return true
        }

        entries[message.id] = Entry(
            conversation: conversation,
            message: message,
            resend: resend,
            policy: makePolicy(),
            retryAfter: retryAfter
        )
        if recovery == nil {
            recovery = ConnectivityRecoveryObserver { [weak self] in self?.retryNow() }
        }
        schedule(message.id)
        return true
    }

    func resolve(messageID: String) {
        entries.removeValue(forKey: messageID)?.timer?.cancel()
    }

    func retryNow() {
        let current = now()
        for (id, entry) in entries where !entry.isSending {
            if let holdUntil = entry.holdUntil, current < holdUntil { continue }
            entry.timer?.cancel()
            Task { await fire(id) }
        }
    }

    func reset() {
        entries.values.forEach { $0.timer?.cancel() }
        entries.removeAll()
        recovery = nil
    }

    private func schedule(_ id: String) {
        guard var entry = entries[id] else { return }
        let delay = entry.policy.nextDelay(retryAfter: entry.retryAfter)
        entry.holdUntil = entry.retryAfter.map { now().advanced(by: $0) }
        entry.retryAfter = nil
        entry.timer?.cancel()
        entry.timer = Task { @MainActor [weak self, sleep] in
            do { try await sleep(delay) } catch { return }
            guard !Task.isCancelled else { return }
            await self?.fire(id)
        }
        entries[id] = entry
    }

    private func fire(_ id: String) async {
        guard var entry = entries[id], !entry.isSending else { return }
        entry.timer = nil
        entry.isSending = true
        entry.keptAgain = false
        entries[id] = entry
        await entry.resend(entry.conversation, entry.message)
        guard var updated = entries[id] else { return }
        updated.isSending = false
        if updated.keptAgain {
            updated.keptAgain = false
            entries[id] = updated
            schedule(id)
        } else {
            entries.removeValue(forKey: id)
        }
    }
}
