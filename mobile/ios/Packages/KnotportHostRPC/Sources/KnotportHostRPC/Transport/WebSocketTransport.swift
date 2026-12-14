import Foundation

/// A single WebSocket frame sent or received over a transport connection.
public enum WebSocketMessage: Equatable, Sendable {
    case text(String)
    case binary(Data)
}

/// Standard WebSocket close codes used by Knotport transports.
public enum WebSocketCloseCode: Int, Equatable, Sendable {
    case normalClosure = 1000
    case goingAway = 1001
    case protocolError = 1002
    case abnormalClosure = 1006
    case tryAgainLater = 1013
    case unauthorized = 4001
    case handshakeTimeout = 4002
    case tooManyDecryptFailures = 4003
}

/// Errors thrown by `WebSocketTransport` and `WebSocketConnection` implementations.
public enum WebSocketTransportError: Error, LocalizedError, Equatable, Sendable {
    case connectionFailed(String)
    case closed(code: Int?, reason: String?)
    case unsupportedMessageType
    case pingFailed(String)

    public var errorDescription: String? {
        switch self {
        case .connectionFailed:
            return "Unable to connect to the Mac host."
        case .closed:
            return "Connection to the Mac host was closed."
        case .unsupportedMessageType:
            return "Received an unsupported WebSocket frame."
        case .pingFailed:
            return "Host connection health check failed."
        }
    }
}

/// Abstraction over an active WebSocket connection for production `URLSessionWebSocketTask` and deterministic mocks.
public protocol WebSocketConnection: Sendable {
    func send(_ message: WebSocketMessage) async throws
    func receive() async throws -> WebSocketMessage
    func sendPing() async throws
    func close(code: WebSocketCloseCode, reason: String?) async
}

/// Factory abstraction that opens new `WebSocketConnection` instances.
public protocol WebSocketTransport: Sendable {
    func connect(to url: URL, headers: [String: String]) async throws -> any WebSocketConnection
}

public extension WebSocketTransport {
    func connect(to url: URL) async throws -> any WebSocketConnection {
        try await connect(to: url, headers: [:])
    }
}

/// Production `WebSocketTransport` backed by Apple's `URLSessionWebSocketTask`.
public final class URLSessionWebSocketTransport: WebSocketTransport, @unchecked Sendable {
    private let session: URLSession
    private let maxMessageSize: Int

    public init(
        configuration: URLSessionConfiguration = .default,
        maxMessageSize: Int = 8 * 1024 * 1024
    ) {
        self.session = URLSession(configuration: configuration)
        self.maxMessageSize = maxMessageSize
    }

    public init(
        session: URLSession,
        maxMessageSize: Int = 8 * 1024 * 1024
    ) {
        self.session = session
        self.maxMessageSize = maxMessageSize
    }

    public func connect(to url: URL, headers: [String: String]) async throws -> any WebSocketConnection {
        var request = URLRequest(url: url)
        for (header, value) in headers {
            request.setValue(value, forHTTPHeaderField: header)
        }
        let task = session.webSocketTask(with: request)
        task.maximumMessageSize = maxMessageSize
        task.resume()
        return URLSessionWebSocketConnection(task: task)
    }
}

/// Production `WebSocketConnection` wrapping `URLSessionWebSocketTask`.
public final class URLSessionWebSocketConnection: WebSocketConnection, @unchecked Sendable {
    private let task: URLSessionWebSocketTask

    public init(task: URLSessionWebSocketTask) {
        self.task = task
    }

    public func send(_ message: WebSocketMessage) async throws {
        let wsMessage: URLSessionWebSocketTask.Message = switch message {
        case .text(let string): .string(string)
        case .binary(let data): .data(data)
        }
        do {
            try await task.send(wsMessage)
        } catch {
            throw WebSocketTransportError.closed(code: nil, reason: error.localizedDescription)
        }
    }

    public func receive() async throws -> WebSocketMessage {
        do {
            let received = try await task.receive()
            switch received {
            case .string(let text):
                return .text(text)
            case .data(let data):
                return .binary(data)
            @unknown default:
                throw WebSocketTransportError.unsupportedMessageType
            }
        } catch let error as WebSocketTransportError {
            throw error
        } catch {
            let closeCode = task.closeCode == .invalid ? nil : task.closeCode.rawValue
            throw WebSocketTransportError.closed(code: closeCode, reason: error.localizedDescription)
        }
    }

    public func sendPing() async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            task.sendPing { error in
                if let error {
                    continuation.resume(throwing: WebSocketTransportError.pingFailed(error.localizedDescription))
                } else {
                    continuation.resume(returning: ())
                }
            }
        }
    }

    public func close(code: WebSocketCloseCode, reason: String?) async {
        let urlCloseCode = URLSessionWebSocketTask.CloseCode(rawValue: code.rawValue) ?? .normalClosure
        let reasonData = reason.flatMap { $0.data(using: .utf8) }
        task.cancel(with: urlCloseCode, reason: reasonData)
    }
}
