import Foundation

/// Participant category for a universal 1:1 Private Mode endpoint.
public enum EndpointKind: String, Codable, Sendable, Hashable, CaseIterable {
    case person
    case bot
    case agent
}

/// Errors thrown when parsing or constructing a canonical `EndpointID`.
public enum EndpointIDError: Error, Sendable, Equatable, LocalizedError {
    case invalidLength
    case surroundingWhitespace
    case missingKindPrefix
    case unknownKind(String)
    case missingDeviceSeparator
    case invalidSegment(String)

    public var errorDescription: String? {
        switch self {
        case .invalidLength:
            "endpoint_id must be 5..=256 characters."
        case .surroundingWhitespace:
            "endpoint_id must not contain surrounding whitespace."
        case .missingKindPrefix:
            "endpoint_id must start with '<kind>:'."
        case .unknownKind(let kind):
            "endpoint_id kind '\(kind)' must be one of 'person', 'bot', or 'agent'."
        case .missingDeviceSeparator:
            "endpoint_id must follow '<kind>:<subject_id>:<device_id>'."
        case .invalidSegment(let segment):
            "endpoint_id segment '\(segment)' must be 1..=128 ASCII [A-Za-z0-9._-] characters."
        }
    }
}

/// Canonical universal endpoint identifier for 1:1 Private Mode:
/// - `person:<account_id>:<device_id>`
/// - `bot:<bot_id>:<device_id>`
/// - `agent:<agent_id>:<device_id>`
///
/// Legacy `<kind>:<subject_id>@<device_id>` inputs are accepted on parse and
/// normalized to `<kind>:<subject_id>:<device_id>`.
public struct EndpointID: Sendable, Hashable, CustomStringConvertible, LosslessStringConvertible {
    public let kind: EndpointKind
    public let subjectID: String
    public let deviceID: String
    public let canonical: String

    public var description: String { canonical }

    public init(kind: EndpointKind, subjectID: String, deviceID: String) throws {
        guard Self.isSafeSegment(subjectID) else {
            throw EndpointIDError.invalidSegment(subjectID)
        }
        guard Self.isSafeSegment(deviceID) else {
            throw EndpointIDError.invalidSegment(deviceID)
        }
        let formatted = "\(kind.rawValue):\(subjectID):\(deviceID)"
        guard (5...256).contains(formatted.utf8.count) else {
            throw EndpointIDError.invalidLength
        }
        self.kind = kind
        self.subjectID = subjectID
        self.deviceID = deviceID
        self.canonical = formatted
    }

    public init(parsing raw: String) throws {
        guard raw.trimmingCharacters(in: .whitespacesAndNewlines) == raw else {
            throw EndpointIDError.surroundingWhitespace
        }
        guard (5...256).contains(raw.utf8.count) else {
            throw EndpointIDError.invalidLength
        }
        guard let firstColon = raw.firstIndex(of: ":") else {
            throw EndpointIDError.missingKindPrefix
        }
        let kindString = String(raw[..<firstColon])
        guard let kind = EndpointKind(rawValue: kindString) else {
            throw EndpointIDError.unknownKind(kindString)
        }
        let rest = raw[raw.index(after: firstColon)...]
        let subject: Substring
        let device: Substring
        if let colonIndex = rest.firstIndex(of: ":") {
            subject = rest[..<colonIndex]
            device = rest[rest.index(after: colonIndex)...]
        } else if let atIndex = rest.firstIndex(of: "@") {
            subject = rest[..<atIndex]
            device = rest[rest.index(after: atIndex)...]
        } else {
            throw EndpointIDError.missingDeviceSeparator
        }

        try self.init(kind: kind, subjectID: String(subject), deviceID: String(device))
    }

    public init?(_ description: String) {
        try? self.init(parsing: description)
    }

    private static func isSafeSegment(_ segment: String) -> Bool {
        let utf8 = segment.utf8
        guard !utf8.isEmpty && utf8.count <= 128 else {
            return false
        }
        return utf8.allSatisfy { byte in
            (byte >= 0x30 && byte <= 0x39) // 0-9
                || (byte >= 0x41 && byte <= 0x5A) // A-Z
                || (byte >= 0x61 && byte <= 0x7A) // a-z
                || byte == 0x2E // .
                || byte == 0x5F // _
                || byte == 0x2D // -
        }
    }
}

extension EndpointID: Codable {
    public init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = try container.decode(String.self)
        do {
            try self.init(parsing: raw)
        } catch {
            throw DecodingError.dataCorruptedError(
                in: container,
                debugDescription: error.localizedDescription
            )
        }
    }

    public func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        try container.encode(canonical)
    }
}
