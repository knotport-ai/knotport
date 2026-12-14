import CryptoKit
import Foundation

/// Deterministic 32-byte opaque routing identifier for `knotport-relay`:
/// `SHA-256(b"knotport-p2p-route/v1\0" || canonical_endpoint_id_utf8)`.
public struct RelayRoute: Sendable, Hashable, CustomStringConvertible {
    public static let domainSeparator = Data("knotport-p2p-route/v1\0".utf8)
    public static let byteCount = 32

    public let bytes: Data
    public let hexString: String

    public var description: String { hexString }

    public init(bytes: Data) throws {
        guard bytes.count == Self.byteCount else {
            throw RelayProtocolError.invalidRouteIDLength(bytes.count)
        }
        self.bytes = bytes
        self.hexString = P2PCrypto.encodeHex(bytes)
    }

    public init(hex: String) throws {
        let decoded = try P2PCrypto.decodeHex(hex, expectedLength: Self.byteCount, label: "route_id")
        self.bytes = decoded
        self.hexString = P2PCrypto.encodeHex(decoded)
    }

    public static func derive(for endpointID: EndpointID) -> RelayRoute {
        var hasher = SHA256()
        hasher.update(data: domainSeparator)
        hasher.update(data: Data(endpointID.canonical.utf8))
        let digest = Data(hasher.finalize())
        return RelayRoute(uncheckedBytes: digest)
    }

    public static func derive(forRawEndpointID raw: String) throws -> RelayRoute {
        let parsed = try EndpointID(parsing: raw)
        return derive(for: parsed)
    }

    private init(uncheckedBytes: Data) {
        self.bytes = uncheckedBytes
        self.hexString = P2PCrypto.encodeHex(uncheckedBytes)
    }
}
