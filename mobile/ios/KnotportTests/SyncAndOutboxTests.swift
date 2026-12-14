import Foundation
import Testing
@testable import Knotport

@Suite("Sync, Outbox, and Session Lifecycle")
struct SyncAndOutboxTests {
    @Test("MessageSendOutbox distinguishes stored idempotency replays, transient retries, and rejections")
    @MainActor
    func outboxVerdicts() {
        let reused = CloudAPIError(code: "IDEMPOTENCY_KEY_REUSED", message: "Already stored", statusCode: 409, fromServer: true)
        #expect(MessageSendOutbox.verdict(for: reused) == .stored)

        let rateLimited = CloudAPIError(
            code: "rate_limited",
            message: "Slow down",
            statusCode: 429,
            fromServer: true,
            retryAfterSeconds: 4
        )
        #expect(MessageSendOutbox.verdict(for: rateLimited) == .unknown(retryAfter: .seconds(4)))

        let blocked = CloudAPIError(code: "CHAT_BLOCKED", message: "Blocked", statusCode: 403, fromServer: true)
        #expect(MessageSendOutbox.verdict(for: blocked) == .rejected)
    }

    @Test("ServerSessionEnd detects 401 session termination and WebSocket close code 4410")
    func serverSessionEndDetection() {
        let deletedErr = CloudAPIError(code: "account_deleted", message: "", statusCode: 401, fromServer: true)
        #expect(ServerSessionEnd(deletedErr) == .accountDeleted)

        let signedOutErr = CloudAPIError(code: "invalid_session", message: "", statusCode: 401, fromServer: true)
        #expect(ServerSessionEnd(signedOutErr) == .signedOut)

        #expect(ServerSessionEnd(realtimeCloseCode: 4410) == .accountDeleted)
        #expect(ServerSessionEnd(realtimeCloseCode: 1000) == nil)
    }

    @Test("RealtimeReconnectPolicy doubles backoff up to maximum ceiling")
    func reconnectPolicyCeiling() {
        var policy = RealtimeReconnectPolicy(random: { 0.5 })
        #expect(policy.ceiling == .seconds(1))
        _ = policy.nextDelay()
        #expect(policy.ceiling == .seconds(2))
        _ = policy.nextDelay()
        #expect(policy.ceiling == .seconds(4))
        for _ in 0..<10 {
            _ = policy.nextDelay()
        }
        #expect(policy.ceiling == RealtimeReconnectPolicy.maximumDelay)
    }
}
