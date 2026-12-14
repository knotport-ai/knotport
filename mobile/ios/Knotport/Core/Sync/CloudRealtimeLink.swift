import Foundation

struct CloudRealtimeConnectFrame: Encodable, Sendable {
    let type = "connect"
    let protocolVersion = 2
    let deviceId: String
    let cursor: String

    enum CodingKeys: String, CodingKey {
        case type, cursor
        case protocolVersion = "protocol_version"
        case deviceId = "device_id"
    }
}

struct CloudRealtimeHeartbeatFrame: Encodable, Sendable {
    let type = "heartbeat"
    let lastAppliedSequence: Int64

    enum CodingKeys: String, CodingKey {
        case type
        case lastAppliedSequence = "last_applied_seq"
    }
}

struct CloudRealtimeServerFrame: Decodable, Sendable {
    let type: String
    let streamSequence: Int64?
    let cursor: String?
    let event: WireSyncEventSnapshot?
    let reason: String?

    enum CodingKeys: String, CodingKey {
        case type, cursor, event, reason
        case streamSequence = "stream_seq"
    }
}

struct CloudWakeEnvelopeFrame: Decodable, Sendable {
    let subject: String
}

/// Manages the `/v2/chat/realtime` durable event wake socket alongside optional
/// `/v1/cloud/ws` NATS wake notifications.
@MainActor
final class CloudRealtimeLink {
    struct Session {
        var isReady: @MainActor () -> Bool
        var cursor: @MainActor () -> String
        var readSequence: @MainActor () -> Int64
        var ticket: @MainActor () async throws -> CloudChatRealtimeConnection
        var cloudWakeURL: @MainActor () throws -> URL
        var connected: @MainActor () -> Void
        var event: @MainActor (CloudRealtimeServerFrame) -> Void
        var wakeSubject: @MainActor (String) -> Void = { _ in }
        var resyncRequired: @MainActor (_ reason: String?) -> Void
        var sessionEnded: @MainActor (ServerSessionEnd) -> Void = { _ in }
    }

    struct SessionEndedByServer: Error {
        let end: ServerSessionEnd
    }

    static let heartbeatInterval: Duration = .seconds(25)
    static let silenceLimit: Duration = .seconds(60)

    private var policy: RealtimeReconnectPolicy
    private let sleep: CoalescingWakeSignal.Sleep
    private let wakes: CoalescingWakeSignal
    private var session: Session?
    private var lastReceivedSequence: Int64 = 0
    private var lastFrameAt = ContinuousClock.now

    init(
        policy: RealtimeReconnectPolicy = RealtimeReconnectPolicy(),
        sleep: @escaping CoalescingWakeSignal.Sleep = { try await Task.sleep(for: $0) }
    ) {
        self.policy = policy
        self.sleep = sleep
        wakes = CoalescingWakeSignal(sleep: sleep)
    }

    func reconnectNow() {
        wakes.wake()
    }

    func run(_ session: Session) async {
        self.session = session
        let recovery = ConnectivityRecoveryObserver { [weak self] in self?.reconnectNow() }
        let wakeTask = Task { @MainActor [weak self] in
            await self?.runCloudWakeLoop(session)
        }
        defer {
            wakeTask.cancel()
            withExtendedLifetime(recovery) {}
            self.session = nil
        }

        while !Task.isCancelled {
            guard session.isReady() else {
                try? await sleep(.milliseconds(100))
                continue
            }
            var retryAfter: Duration?
            do {
                try await connectChatSocket(try await session.ticket(), session)
            } catch {
                if Task.isCancelled { return }
                if let end = (error as? SessionEndedByServer)?.end ?? ServerSessionEnd(error) {
                    session.sessionEnded(end)
                    if end == .accountDeleted { return }
                }
                retryAfter = CloudRetryAfter.delay(for: error)
            }
            policy.connectionClosed()
            let delay = policy.nextDelay(retryAfter: retryAfter)
            if retryAfter == nil {
                await wakes.wait(upTo: delay)
            } else {
                try? await sleep(delay)
            }
        }
    }

    private func runCloudWakeLoop(_ session: Session) async {
        var wakePolicy = RealtimeReconnectPolicy()
        while !Task.isCancelled {
            guard session.isReady(), let url = try? session.cloudWakeURL() else {
                try? await sleep(.milliseconds(250))
                continue
            }
            let socket = URLSession.shared.webSocketTask(with: url)
            socket.resume()
            wakePolicy.connectionOpened()
            do {
                while !Task.isCancelled {
                    let message = try await socket.receive()
                    let data: Data
                    switch message {
                    case .string(let text): data = Data(text.utf8)
                    case .data(let raw): data = raw
                    @unknown default: continue
                    }
                    if let envelope = try? JSONDecoder().decode(CloudWakeEnvelopeFrame.self, from: data) {
                        session.wakeSubject(envelope.subject)
                    }
                }
            } catch {
                if let end = ServerSessionEnd(realtimeCloseCode: socket.closeCode.rawValue) {
                    session.sessionEnded(end)
                    if end == .accountDeleted { return }
                }
            }
            socket.cancel(with: .goingAway, reason: nil)
            wakePolicy.connectionClosed()
            try? await sleep(wakePolicy.nextDelay())
        }
    }

    private func connectChatSocket(_ connection: CloudChatRealtimeConnection, _ session: Session) async throws {
        let socket = URLSession.shared.webSocketTask(with: connection.url)
        lastReceivedSequence = session.readSequence()
        socket.resume()
        defer { socket.cancel(with: .goingAway, reason: nil) }
        do {
            try await exchange(over: socket, connection, session)
        } catch {
            if let end = ServerSessionEnd(realtimeCloseCode: socket.closeCode.rawValue) {
                throw SessionEndedByServer(end: end)
            }
            throw error
        }
    }

    private func exchange(
        over socket: URLSessionWebSocketTask,
        _ connection: CloudChatRealtimeConnection,
        _ session: Session
    ) async throws {
        try await Self.send(
            CloudRealtimeConnectFrame(deviceId: connection.deviceId, cursor: session.cursor()),
            over: socket
        )
        policy.connectionOpened()
        lastFrameAt = .now
        session.connected()

        let heartbeat = Task { @MainActor [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: Self.heartbeatInterval)
                guard let self, !Task.isCancelled else { return }
                guard lastFrameAt.duration(to: .now) < Self.silenceLimit else {
                    socket.cancel(with: .goingAway, reason: nil)
                    return
                }
                let applied = min(self.session?.readSequence() ?? 0, lastReceivedSequence)
                try? await Self.send(CloudRealtimeHeartbeatFrame(lastAppliedSequence: applied), over: socket)
            }
        }
        defer { heartbeat.cancel() }

        while !Task.isCancelled {
            guard let frame = try await Self.receive(from: socket) else { continue }
            lastFrameAt = .now
            wakes.discardPending()
            switch frame.type {
            case "event":
                if let streamSequence = frame.streamSequence {
                    lastReceivedSequence = max(lastReceivedSequence, streamSequence)
                }
                session.event(frame)
            case "resync_required":
                session.resyncRequired(frame.reason)
                return
            default:
                continue
            }
        }
    }

    private static func receive(from socket: URLSessionWebSocketTask) async throws -> CloudRealtimeServerFrame? {
        let message = try await withTaskCancellationHandler {
            try await socket.receive()
        } onCancel: {
            socket.cancel(with: .goingAway, reason: nil)
        }
        let data: Data
        switch message {
        case .string(let value): data = Data(value.utf8)
        case .data(let value): data = value
        @unknown default: return nil
        }
        return try JSONDecoder().decode(CloudRealtimeServerFrame.self, from: data)
    }

    private static func send<Frame: Encodable>(_ frame: Frame, over socket: URLSessionWebSocketTask) async throws {
        let data = try JSONEncoder().encode(frame)
        try await socket.send(.string(String(decoding: data, as: UTF8.self)))
    }
}
