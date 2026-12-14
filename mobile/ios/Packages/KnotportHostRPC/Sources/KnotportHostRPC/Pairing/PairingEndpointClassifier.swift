import Foundation

/// Network locality classification for a Knotport host endpoint hostname.
public enum PairingEndpointKind: String, Codable, Equatable, Sendable {
    case loopback
    case tailscale
    case lan
    case publicAddress = "public"
    case custom
}

/// Classifies and validates host WebSocket endpoints matching Desktop's pairing address rules.
public enum PairingEndpointClassifier {
    private static let loopbackHosts: Set<String> = [
        "localhost",
        "localhost.localdomain",
        "localhost6",
        "localhost6.localdomain6",
        "ip6-localhost",
        "ip6-loopback",
        "127.0.0.1",
        "::1"
    ]

    public static func classifyHostname(_ hostname: String) -> PairingEndpointKind {
        let normalized = normalizeHostname(hostname)
        if let embeddedIPv4 = extractEmbeddedIPv4(from: normalized) {
            return classifyHostname(embeddedIPv4)
        }
        if loopbackHosts.contains(normalized)
            || normalized.hasSuffix(".localhost")
            || normalized.hasPrefix("127.")
        {
            return .loopback
        }
        if isTailscaleIPv4(normalized)
            || isTailscaleIPv6(normalized)
            || isTailscaleMagicDNS(normalized)
        {
            return .tailscale
        }
        if isPrivateIPv4(normalized)
            || isPrivateIPv6(normalized)
            || isLocalBonjourHostname(normalized)
        {
            return .lan
        }
        return (normalized.contains(".") || normalized.contains(":")) ? .publicAddress : .custom
    }

    /// Normalizes a user-entered LAN or Tailscale host address into a connectable WebSocket URL.
    /// Accepts `ws://`, `wss://`, bare `host:port`, `[ipv6]:port`, or bare hostname (defaulting to port 6768).
    public static func normalizeDirectEndpointInput(
        _ input: String,
        defaultPort: Int = 6768,
        defaultScheme: String = "ws"
    ) -> URL? {
        let trimmed = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty,
              !trimmed.contains(where: \.isWhitespace),
              (1...65_535).contains(defaultPort)
        else {
            return nil
        }

        let scheme = (defaultScheme.lowercased() == "wss") ? "wss" : "ws"
        let hasScheme = trimmed.contains("://")

        let candidateString: String
        if hasScheme {
            candidateString = trimmed
        } else if trimmed.hasPrefix("[") {
            guard let closeBracket = trimmed.firstIndex(of: "]") else { return nil }
            let afterBracket = trimmed[trimmed.index(after: closeBracket)...]
            if afterBracket.isEmpty {
                candidateString = "\(scheme)://\(trimmed):\(defaultPort)"
            } else if afterBracket.hasPrefix(":") {
                candidateString = "\(scheme)://\(trimmed)"
            } else {
                return nil
            }
        } else {
            let colonCount = trimmed.count { $0 == ":" }
            if colonCount == 0 {
                candidateString = "\(scheme)://\(trimmed):\(defaultPort)"
            } else if colonCount == 1 {
                candidateString = "\(scheme)://\(trimmed)"
            } else {
                // Bare IPv6 address without brackets
                candidateString = "\(scheme)://[\(trimmed)]:\(defaultPort)"
            }
        }

        guard let components = URLComponents(string: candidateString),
              let parsedScheme = components.scheme?.lowercased(),
              parsedScheme == "ws" || parsedScheme == "wss",
              components.user == nil,
              components.password == nil,
              components.query == nil,
              components.fragment == nil,
              components.path.isEmpty || components.path == "/",
              let host = components.host,
              !host.isEmpty
        else {
            return nil
        }

        var normalizedComponents = URLComponents()
        normalizedComponents.scheme = parsedScheme
        normalizedComponents.host = host
        if let port = components.port {
            guard (1...65_535).contains(port) else { return nil }
            normalizedComponents.port = port
        } else if hasScheme {
            // Preserve explicit ws://host or wss://host without port unless host lacked port in bare input.
            normalizedComponents.port = defaultPort
        } else {
            normalizedComponents.port = defaultPort
        }

        guard let url = normalizedComponents.url, isConnectableWebSocketURL(url) else {
            return nil
        }
        return url
    }

    public static func classifyEndpoint(_ url: URL) -> PairingEndpointKind {
        guard let host = url.host, !host.isEmpty else {
            return .custom
        }
        return classifyHostname(host)
    }

    public static func isConnectableWebSocketURL(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased(), scheme == "ws" || scheme == "wss" else {
            return false
        }
        guard let host = url.host, !host.isEmpty else {
            return false
        }
        if url.fragment != nil && !(url.fragment?.isEmpty ?? true) {
            return false
        }
        if let port = url.port, port <= 0 || port > 65_535 {
            return false
        }
        let normalized = normalizeHostname(host)
        if normalized == "0.0.0.0" || normalized == "::" {
            return false
        }
        if let embedded = extractEmbeddedIPv4(from: normalized), embedded == "0.0.0.0" {
            return false
        }
        return true
    }

    public static func isCanonicalHTTPSOrigin(_ value: String, maxLength: Int = 2048) -> Bool {
        guard value.utf8.count <= maxLength else {
            return false
        }
        guard let components = URLComponents(string: value),
              components.scheme?.lowercased() == "https",
              let host = components.host, !host.isEmpty,
              components.user == nil,
              components.password == nil,
              components.query == nil,
              components.fragment == nil,
              components.path.isEmpty
        else {
            return false
        }
        // Reconstruct canonical origin to ensure no trailing slash or non-canonical casing.
        var canonical = "https://\(host.lowercased())"
        if let port = components.port, port != 443 {
            canonical += ":\(port)"
        }
        return value == canonical
    }

    public static func isValidRelayWebSocketURL(_ url: URL, maxLength: Int = 2048) -> Bool {
        guard url.absoluteString.utf8.count <= maxLength,
              let scheme = url.scheme?.lowercased(),
              scheme == "wss" || scheme == "ws",
              let host = url.host, !host.isEmpty
        else {
            return false
        }
        return true
    }

    private static func normalizeHostname(_ hostname: String) -> String {
        var result = hostname.lowercased()
        if result.hasPrefix("[") && result.hasSuffix("]") {
            result = String(result.dropFirst().dropLast())
        }
        if result.hasSuffix(".") {
            result = String(result.dropLast())
        }
        return result
    }

    private static func parseIPv4Octets(_ hostname: String) -> [Int]? {
        let parts = hostname.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 4 else { return nil }
        var octets: [Int] = []
        octets.reserveCapacity(4)
        for part in parts {
            guard !part.isEmpty, part.allSatisfy(\.isASCII), part.allSatisfy(\.isNumber),
                  let value = Int(part), (0...255).contains(value)
            else {
                return nil
            }
            octets.append(value)
        }
        return octets
    }

    private static func isTailscaleIPv4(_ hostname: String) -> Bool {
        // CGNAT 100.64.0.0/10
        guard let octets = parseIPv4Octets(hostname) else { return false }
        return octets[0] == 100 && (64...127).contains(octets[1])
    }

    private static func isTailscaleIPv6(_ hostname: String) -> Bool {
        // Tailscale ULA prefix fd7a:115c:a1e0::/48
        guard hostname.contains(":") else { return false }
        let withoutZone = hostname.split(separator: "%", maxSplits: 1).first.map(String.init) ?? hostname
        let parts = withoutZone.split(separator: ":", omittingEmptySubsequences: false)
        guard parts.count >= 4,
              parts[0].count <= 4, parts[1].count <= 4, parts[2].count <= 4,
              let h0 = UInt16(parts[0], radix: 16),
              let h1 = UInt16(parts[1], radix: 16),
              let h2 = UInt16(parts[2], radix: 16)
        else {
            return false
        }
        return h0 == 0xfd7a && h1 == 0x115c && h2 == 0xa1e0
    }

    private static func isTailscaleMagicDNS(_ hostname: String) -> Bool {
        // Matches *.ts.net (requires at least one host label before .ts.net)
        let suffix = ".ts.net"
        guard hostname.hasSuffix(suffix), hostname.count > suffix.count else {
            return false
        }
        let prefix = hostname.dropLast(suffix.count)
        return !prefix.isEmpty && !prefix.hasSuffix(".") && !prefix.hasPrefix(".")
    }

    private static func isLocalBonjourHostname(_ hostname: String) -> Bool {
        let suffix = ".local"
        guard hostname.hasSuffix(suffix), hostname.count > suffix.count else {
            return false
        }
        let prefix = hostname.dropLast(suffix.count)
        return !prefix.isEmpty && !prefix.hasSuffix(".") && !prefix.hasPrefix(".")
    }

    private static func isPrivateIPv4(_ hostname: String) -> Bool {
        guard let octets = parseIPv4Octets(hostname) else { return false }
        if octets[0] == 10 { return true }
        if octets[0] == 172 && (16...31).contains(octets[1]) { return true }
        if octets[0] == 192 && octets[1] == 168 { return true }
        return false
    }

    private static func isPrivateIPv6(_ hostname: String) -> Bool {
        guard hostname.contains(":") else { return false }
        guard let firstPart = hostname.split(separator: ":", omittingEmptySubsequences: false).first,
              !firstPart.isEmpty,
              let firstHextet = UInt16(firstPart, radix: 16)
        else {
            return false
        }
        return (firstHextet & 0xfe00) == 0xfc00 || (firstHextet & 0xffc0) == 0xfe80
    }

    private static func extractEmbeddedIPv4(from hostname: String) -> String? {
        // Matches ::ffff:aabb:ccdd or ::aabb:ccdd
        let prefix: String
        if hostname.hasPrefix("::ffff:") {
            prefix = String(hostname.dropFirst(7))
        } else if hostname.hasPrefix("::") {
            prefix = String(hostname.dropFirst(2))
        } else {
            return nil
        }
        // Dotted-quad form ::ffff:127.0.0.1
        if parseIPv4Octets(prefix) != nil {
            return prefix
        }
        let hexParts = prefix.split(separator: ":", omittingEmptySubsequences: false)
        guard hexParts.count == 2,
              let high = UInt16(hexParts[0], radix: 16),
              let low = UInt16(hexParts[1], radix: 16)
        else {
            return nil
        }
        return "\(high >> 8).\(high & 0xff).\(low >> 8).\(low & 0xff)"
    }
}
