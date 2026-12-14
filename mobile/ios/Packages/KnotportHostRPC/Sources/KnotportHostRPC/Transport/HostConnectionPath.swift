import Foundation

/// Active transport path between the iOS app and the paired Mac host.
public enum HostConnectionPath: Codable, Equatable, Hashable, Sendable {
    case directLAN(URL)
    case tailscale(URL)
    case relay(URL, routeId: String)
    case offline(reason: String?)

    /// Classifies a direct WebSocket URL into `.tailscale` or `.directLAN`.
    public static func direct(for url: URL) -> HostConnectionPath {
        if PairingEndpointClassifier.classifyEndpoint(url) == .tailscale {
            return .tailscale(url)
        }
        return .directLAN(url)
    }

    public var isDirectLAN: Bool {
        if case .directLAN = self { return true }
        return false
    }

    public var isTailscale: Bool {
        if case .tailscale = self { return true }
        return false
    }

    public var isDirect: Bool {
        isDirectLAN || isTailscale
    }

    public var isRelay: Bool {
        if case .relay = self { return true }
        return false
    }

    public var isOffline: Bool {
        if case .offline = self { return true }
        return false
    }
}

/// Lifecycle phase reported by `HostTransportSupervisor`.
public enum HostConnectionPhase: Equatable, Sendable {
    case disconnected
    case connecting(HostConnectionPath)
    case connected(HostConnectionPath)
    case reconnecting(attempt: Int, nextRetryAt: Date?, lastReason: String?)
    case offline(reason: String?)
}

/// Point-in-time snapshot emitted by `HostTransportSupervisor` for UI and telemetry consumers.
public struct HostTransportSnapshot: Equatable, Sendable {
    public let hostId: String
    public let phase: HostConnectionPhase
    public let path: HostConnectionPath
    public let lastActivityAt: Date?
    public let reconnectAttempt: Int
    public let pendingRequestCount: Int

    public init(
        hostId: String,
        phase: HostConnectionPhase,
        path: HostConnectionPath,
        lastActivityAt: Date? = nil,
        reconnectAttempt: Int = 0,
        pendingRequestCount: Int = 0
    ) {
        self.hostId = hostId
        self.phase = phase
        self.path = path
        self.lastActivityAt = lastActivityAt
        self.reconnectAttempt = reconnectAttempt
        self.pendingRequestCount = pendingRequestCount
    }

    public var isConnected: Bool {
        if case .connected = phase { return true }
        return false
    }
}

/// Tunable timeouts and policies for `HostTransportSupervisor`.
public struct HostTransportConfiguration: Equatable, Sendable {
    /// Timeout when probing a direct LAN endpoint before falling back to relay.
    public var directProbeTimeout: Duration
    /// Timeout when establishing a relay connection.
    public var relayConnectTimeout: Duration
    /// Interval between background direct-LAN upgrade probes while running on Relay.
    public var directUpgradeInterval: Duration
    /// Interval between heartbeat/liveness probes (25s default).
    public var heartbeatPingInterval: Duration
    /// Maximum authenticated silence before terminating a suspected dead socket (60s default).
    public var silenceCutoffInterval: Duration
    /// Decisive liveness probe timeout when the app returns to the foreground.
    public var foregroundProbeTimeout: Duration
    /// Default per-RPC request timeout.
    public var requestTimeout: Duration
    /// Reconnect exponential backoff base delay.
    public var backoffBase: Duration
    /// Minimum reconnect backoff delay floor (prevents tight spin loops).
    public var backoffFloor: Duration
    /// Maximum reconnect backoff ceiling.
    public var backoffCeiling: Duration
    /// Client capability flags advertised in `e2ee_auth`.
    public var clientCapabilities: [String]
    /// Whether relay WebSocket sockets wrap E2EE frames in stateless `knotport-relay` v0x01 framing.
    public var useRelayV1Framing: Bool

    public init(
        directProbeTimeout: Duration = .seconds(4),
        relayConnectTimeout: Duration = .seconds(12),
        directUpgradeInterval: Duration = .seconds(15),
        heartbeatPingInterval: Duration = .seconds(25),
        silenceCutoffInterval: Duration = .seconds(60),
        foregroundProbeTimeout: Duration = .seconds(4),
        requestTimeout: Duration = .seconds(30),
        backoffBase: Duration = .milliseconds(500),
        backoffFloor: Duration = .milliseconds(250),
        backoffCeiling: Duration = .seconds(30),
        clientCapabilities: [String] = [],
        useRelayV1Framing: Bool = true
    ) {
        self.directProbeTimeout = directProbeTimeout
        self.relayConnectTimeout = relayConnectTimeout
        self.directUpgradeInterval = directUpgradeInterval
        self.heartbeatPingInterval = heartbeatPingInterval
        self.silenceCutoffInterval = silenceCutoffInterval
        self.foregroundProbeTimeout = foregroundProbeTimeout
        self.requestTimeout = requestTimeout
        self.backoffBase = backoffBase
        self.backoffFloor = backoffFloor
        self.backoffCeiling = backoffCeiling
        self.clientCapabilities = clientCapabilities
        self.useRelayV1Framing = useRelayV1Framing
    }
}

/// Full-jitter exponential backoff calculator matching Orca's `RelayRetryDelays` discipline.
public struct ReconnectBackoffPolicy: Sendable {
    public let baseSeconds: Double
    public let floorSeconds: Double
    public let ceilingSeconds: Double
    private let randomUnit: @Sendable () -> Double

    public init(
        base: Duration = .milliseconds(500),
        floor: Duration = .milliseconds(250),
        ceiling: Duration = .seconds(30),
        randomUnit: @escaping @Sendable () -> Double = { Double.random(in: 0..<1) }
    ) {
        self.baseSeconds = Self.seconds(from: base)
        self.floorSeconds = Self.seconds(from: floor)
        self.ceilingSeconds = Self.seconds(from: ceiling)
        self.randomUnit = randomUnit
    }

    public func delay(forAttempt attempt: Int) -> Duration {
        let exponent = max(0, min(attempt - 1, 16))
        let cap = min(ceilingSeconds, baseSeconds * pow(2.0, Double(exponent)))
        let jittered = cap * min(max(randomUnit(), 0.0), 1.0)
        let bounded = max(floorSeconds, min(ceilingSeconds, jittered))
        return .milliseconds(Int64((bounded * 1000.0).rounded()))
    }

    public static func seconds(from duration: Duration) -> Double {
        let (seconds, attoseconds) = duration.components
        return Double(seconds) + (Double(attoseconds) / 1e18)
    }
}
