import Foundation

struct RealtimeReconnectPolicy: Sendable {
    static let initialDelay: Duration = .seconds(1)
    static let maximumDelay: Duration = .seconds(60)
    static let stableConnection: Duration = .seconds(30)

    typealias RandomUnit = @Sendable () -> Double
    typealias Now = @Sendable () -> ContinuousClock.Instant

    private let random: RandomUnit
    private let now: Now
    private(set) var failedAttempts = 0
    private var openedAt: ContinuousClock.Instant?

    init(
        random: @escaping RandomUnit = { Double.random(in: 0..<1) },
        now: @escaping Now = { ContinuousClock.now }
    ) {
        self.random = random
        self.now = now
    }

    var ceiling: Duration {
        let doubled = Self.initialDelay * (1 << min(failedAttempts, 16))
        return min(doubled, Self.maximumDelay)
    }

    mutating func nextDelay(retryAfter: Duration? = nil) -> Duration {
        let unit = min(max(random(), 0), 1)
        let jittered = Self.scaled(ceiling, by: unit)
        failedAttempts += 1
        guard let retryAfter, retryAfter > .zero else { return jittered }
        return retryAfter + jittered
    }

    mutating func connectionOpened() {
        openedAt = now()
    }

    mutating func connectionClosed() {
        defer { openedAt = nil }
        guard let openedAt, openedAt.duration(to: now()) >= Self.stableConnection else { return }
        failedAttempts = 0
    }

    private static func scaled(_ duration: Duration, by unit: Double) -> Duration {
        let components = duration.components
        let seconds = Double(components.seconds) + Double(components.attoseconds) / 1e18
        return .seconds(seconds * unit)
    }
}

enum CloudRetryAfter {
    static func delay(for error: Error) -> Duration? {
        guard let error = error as? CloudAPIError,
              error.statusCode == 429 || error.statusCode == 503,
              let seconds = error.retryAfterSeconds, seconds > 0 else { return nil }
        return .seconds(seconds)
    }
}
