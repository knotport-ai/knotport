import Foundation

/// Option B Knotport Network taxonomy: two top-level pillars (Content & Service).
/// Raw database publishing is deliberately excluded and never exposed in UI.
enum NetworkPillar: String, CaseIterable, Identifiable, Codable, Sendable {
    case service
    case content

    var id: String { rawValue }

    var label: String {
        switch self {
        case .service: "Service"
        case .content: "Content"
        }
    }

    var pluralLabel: String {
        switch self {
        case .service: "Services"
        case .content: "Content"
        }
    }

    var sectionHeader: String {
        switch self {
        case .service: "Services · UCP & MCP"
        case .content: "Content · Hosted snapshots"
        }
    }
}

enum NetworkCategory: String, CaseIterable, Identifiable, Codable, Sendable {
    // Content pillar
    case pageSite = "page_site"
    case docsKnowledge = "docs_knowledge"
    case filesMedia = "files_media"

    // Service pillar
    case storeCommerce = "store_commerce"
    case bookingAppointment = "booking_appointment"
    case saasAPI = "saas_api"
    case skillMCP = "skill_mcp"

    var id: String { rawValue }

    var pillar: NetworkPillar {
        switch self {
        case .pageSite, .docsKnowledge, .filesMedia:
            .content
        case .storeCommerce, .bookingAppointment, .saasAPI, .skillMCP:
            .service
        }
    }

    var label: String {
        switch self {
        case .pageSite: "Page / Site"
        case .docsKnowledge: "Docs & Knowledge"
        case .filesMedia: "Files & Media"
        case .storeCommerce: "Store / Commerce"
        case .bookingAppointment: "Booking & Appointment"
        case .saasAPI: "SaaS & API"
        case .skillMCP: "Skill & MCP"
        }
    }

    var shortTag: String {
        switch self {
        case .pageSite: "Site"
        case .docsKnowledge: "Docs"
        case .filesMedia: "Files"
        case .storeCommerce: "Store"
        case .bookingAppointment: "Booking"
        case .saasAPI: "API"
        case .skillMCP: "Skill"
        }
    }

    var systemImage: String {
        switch self {
        case .pageSite: "globe"
        case .docsKnowledge: "book.closed"
        case .filesMedia: "doc.on.doc"
        case .storeCommerce: "bag"
        case .bookingAppointment: "calendar.badge.clock"
        case .saasAPI: "server.rack"
        case .skillMCP: "puzzlepiece.extension"
        }
    }

    /// Maps backend `resource_kind` into Option B categories while excluding raw `database`.
    static func fromWireResourceKind(_ rawKind: String) -> NetworkCategory? {
        switch rawKind.lowercased() {
        case "website": .pageSite
        case "document_collection": .docsKnowledge
        case "files_media": .filesMedia
        case "service": .saasAPI
        case "bot_capability": .skillMCP
        case "store_commerce": .storeCommerce
        case "booking_appointment": .bookingAppointment
        case "database": nil
        default: nil
        }
    }
}

/// Combinable delivery interfaces a Network resource can expose.
enum DeliveryInterface: String, CaseIterable, Identifiable, Codable, Hashable, Sendable {
    case skill = "Skill"
    case mcp = "MCP"
    case ucp = "UCP"
    case web = "Web"

    var id: String { rawValue }
}

enum NetworkCustomDomainStatus: String, Codable, Hashable, Sendable {
    case none
    case pending
    case verified

    var label: String {
        switch self {
        case .none: "Not configured"
        case .pending: "DNS pending"
        case .verified: "Verified"
        }
    }
}

struct NetworkResourceAnalytics: Codable, Hashable, Sendable {
    let totalViews: Int
    let toolInvocations: Int
    let uniqueCallers: Int
    let dailyCounts: [Int]
    let updatedLabel: String
}

struct NetworkResourceSummary: Identifiable, Hashable, Sendable {
    let id: String
    let slug: String
    let title: String
    let summary: String
    let publisherName: String
    let publisherHandle: String
    let category: NetworkCategory
    let deliveryInterfaces: [DeliveryInterface]
    let visibilityLabel: String
    let isOwnedByCurrentUser: Bool
    let customDomain: String?
    let customDomainStatus: NetworkCustomDomainStatus
    let dnsTarget: String
    let snapshotHTML: String?
    let snapshotUpdatedLabel: String?
    let analytics: NetworkResourceAnalytics
    let updatedAt: Date

    var pillar: NetworkPillar { category.pillar }

    var isRestrictedVisibility: Bool {
        visibilityLabel
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .caseInsensitiveCompare("Public") != .orderedSame
    }

    var siteBrandName: String {
        let trimmed = publisherName.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? title : trimmed
    }

    var siteMonogram: String {
        let source = siteBrandName
        if let first = source.first(where: { $0.isLetter || $0.isNumber }) {
            return String(first).uppercased()
        }
        return "N"
    }

    /// Compact host/author label for Google-SERP style discovery breadcrumbs.
    var compactHostLabel: String {
        if let customDomain, !customDomain.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return customDomain
        }
        let cleanHandle = publisherHandle
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "@"))
        return cleanHandle.isEmpty ? "\(slug).knotport.net" : "\(cleanHandle).knotport.net"
    }

    /// Compact inline capability summary rendered on the breadcrumb line (never a separate pill row).
    var inlineCapabilitiesSummary: String {
        deliveryInterfaces.map(\.rawValue).joined(separator: " · ")
    }

    /// Compact single-line breadcrumb combining host/domain and Option B category.
    var compactBreadcrumbLine: String {
        "\(compactHostLabel) · \(category.label)"
    }
}

/// Ensures internal RPC method names (`ucp.*`, `com.knotport.*`, JSON-RPC codes)
/// never surface in user-facing UI or error banners.
enum NetworkErrorSanitizer {
    static func sanitize(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "Unable to complete this request right now." }

        let lowered = trimmed.lowercased()
        let forbiddenPatterns = [
            "ucp.",
            "com.knotport.",
            "json-rpc",
            "jsonrpc",
            "method_not_found",
            "rpc method",
            "database_publish",
        ]
        if forbiddenPatterns.contains(where: { lowered.contains($0) }) {
            return "This service is temporarily unavailable. Try again in a moment."
        }
        return trimmed
    }
}
