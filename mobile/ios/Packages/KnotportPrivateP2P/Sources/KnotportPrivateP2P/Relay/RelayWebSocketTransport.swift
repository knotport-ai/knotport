import Foundation

/// WebSocket message exchanged over `ws_p2p_route`.
public enum RelayWebSocketMessage: Sendable, Equatable {
    case binary(Data)
    case text(String)
}

/// Abstract bidirectional WebSocket connection for `RelayClient`, enabling deterministic mock tests.
public protocol RelayWebSocketConnection: Sendable {
    func send(_ message: RelayWebSocketMessage) async throws
    func receive() async throws -> RelayWebSocketMessage
    func close(code: Int, reason: Data?) async
}

/// Factory opening a `RelayWebSocketConnection` for a given `ws://` or `wss://` URL.
public protocol RelayWebSocketTransport: Sendable {
    func connect(url: URL) async throws -> any RelayWebSocketConnection
}

/// Default `URLSessionWebSocketTask`-backed connection for iOS 17+ and macOS 14+.
final class URLSessionRelayWebSocketConnection: RelayWebSocketConnection, @unchecked Sendable {
    private let task: URLSessionWebSocketTask

    init(task: URLSessionWebSocketTask) {
        self.task = task
    }

    func send(_ message: RelayWebSocketMessage) async throws {
        let wsMessage: URLSessionWebSocketTask.Message =
            switch message {
            case .binary(let data): .data(data)
            case .text(let string): .string(string)
            }
        try await task.send(wsMessage)
    }

    func receive() async throws -> RelayWebSocketMessage {
        let message = try await task.receive()
        switch message {
        case .data(let data):
            return .binary(data)
        case .string(let string):
            return .text(string)
        @unknown default:
            return .binary(Data())
        }
    }

    func close(code: Int, reason: Data?) async {
        let closeCode = URLSessionWebSocketTask.CloseCode(rawValue: code) ?? .normalClosure
        task.cancel(with: closeCode, reason: reason)
    }
}

/// Production WebSocket transport backed by Apple's `URLSession`.
public struct URLSessionRelayWebSocketTransport: RelayWebSocketTransport {
    private let session: URLSession
    private let maxFrameBytes: Int

    public init(
        session: URLSession = .shared,
        maxFrameBytes: Int = RelayWireFrame.defaultMaxFrameBytes
    ) {
        self.session = session
        self.maxFrameBytes = maxFrameBytes
    }

    public func connect(url: URL) async throws -> any RelayWebSocketConnection {
        let task = session.webSocketTask(with: url)
        task.maximumMessageSize = maxFrameBytes
        task.resume()
        return URLSessionRelayWebSocketConnection(task: task)
    }
}
