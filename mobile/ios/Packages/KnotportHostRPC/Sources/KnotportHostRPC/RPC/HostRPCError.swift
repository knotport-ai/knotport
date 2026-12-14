import Foundation

/// Typed errors surfaced by `HostTransportSupervisor` and `KnotportHostRPCClient`.
/// User-facing `errorDescription` values are intentionally sanitized and never expose
/// raw internal RPC method names or low-level wire identifiers.
public enum HostRPCError: Error, LocalizedError, Equatable, Sendable {
    /// Host is unreachable or asleep before the request was written to the wire.
    case hostOffline(reason: String?)
    /// The request was written to the wire, then the connection dropped before a reply arrived.
    /// Callers must treat execution status as unknown rather than blindly retrying non-idempotent writes.
    case deliveryAmbiguous(requestId: String)
    /// Request exceeded its deadline without a reply.
    case timedOut
    /// Request was cancelled by the caller.
    case cancelled
    /// Authentication or device authorization was rejected by the paired Mac.
    case unauthorized(revoked: Bool)
    /// Host refused the request with a structured error code.
    case hostRefused(code: String, userMessage: String?)
    /// Response payload could not be decoded into the expected Swift model.
    case invalidResponse
    /// Client-side validation failed before sending the request.
    case invalidRequest(String)
    /// Underlying E2EE or transport protocol failure.
    case transportFailure(String)

    /// Indicates whether the request may have already executed on the Mac host.
    public var isDeliveryAmbiguous: Bool {
        if case .deliveryAmbiguous = self { return true }
        return false
    }

    public var isOfflineOrTransient: Bool {
        switch self {
        case .hostOffline, .timedOut, .transportFailure:
            return true
        case .deliveryAmbiguous, .cancelled, .unauthorized, .hostRefused, .invalidResponse, .invalidRequest:
            return false
        }
    }

    public var errorDescription: String? {
        switch self {
        case .hostOffline(let reason):
            if let reason, !reason.isEmpty {
                return Self.sanitizeUserMessage(reason, fallback: "Your Mac is currently offline.")
            }
            return "Your Mac is currently offline."
        case .deliveryAmbiguous:
            return "Connection dropped after sending your request. Check whether it already took effect before retrying."
        case .timedOut:
            return "Your Mac took too long to respond. Please try again."
        case .cancelled:
            return "The request was cancelled."
        case .unauthorized(let revoked):
            return revoked
                ? "This iPhone was unpaired from your Mac. Scan a new pairing code to reconnect."
                : "Could not authenticate with your Mac. Check pairing status and try again."
        case .hostRefused(let code, let userMessage):
            return Self.mapRefusalToUserMessage(code: code, rawMessage: userMessage)
        case .invalidResponse:
            return "Received an unexpected response from your Mac."
        case .invalidRequest(let detail):
            return Self.sanitizeUserMessage(detail, fallback: "This request could not be sent.")
        case .transportFailure:
            return "Lost secure connection to your Mac. Reconnecting automatically."
        }
    }

    /// Maps an RPC wire error code and optional host message into a safe user-facing description.
    public static func mapRefusalToUserMessage(code: String, rawMessage: String?) -> String {
        switch code {
        case "unauthorized", "forbidden":
            return "You do not have permission to perform this action on your Mac."
        case "not_found":
            return "That item or conversation could not be found on your Mac."
        case "method_not_found", "unsupported_method":
            return "Your Mac needs a newer version of Knotport to support this action."
        case "conflict", "precondition_failed":
            return "This item changed on your Mac. Refresh and try again."
        case "rate_limited":
            return "Too many requests right now. Please wait a moment and try again."
        case "invalid_params", "bad_request":
            return "Some details in this request were not accepted by your Mac."
        case "unavailable", "host_offline", "peer_offline":
            return "Your Mac is temporarily unavailable. Try again in a moment."
        default:
            if let rawMessage {
                return sanitizeUserMessage(rawMessage, fallback: "Your Mac could not complete that request.")
            }
            return "Your Mac could not complete that request."
        }
    }

    /// Strips any accidental internal dotted RPC method names (e.g. `bots.items.owner.list`) from user-facing text.
    public static func sanitizeUserMessage(_ message: String, fallback: String) -> String {
        let trimmed = message.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return fallback }
        if containsInternalMethodIdentifier(trimmed) {
            return fallback
        }
        return trimmed
    }

    private static let knownInternalMethodPrefixes: [String] = [
        "bots.",
        "orchestration.",
        "files.",
        "status.",
        "accounts.",
        "agent.",
        "nativeChat.",
        "runtime.",
        "pairing.",
        "mobileRelay.",
        "session.",
        "terminal.",
        "worktree.",
        "git.",
        "github.",
        "gitlab.",
        "linear.",
        "notifications.",
        "settings.",
        "ui."
    ]

    private static func containsInternalMethodIdentifier(_ text: String) -> Bool {
        let lower = text.lowercased()
        for prefix in knownInternalMethodPrefixes {
            if lower.contains(prefix.lowercased()) {
                return true
            }
        }
        return false
    }
}
