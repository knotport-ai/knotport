import Foundation
import Testing
@testable import Knotport

@Suite("Network Option B Taxonomy")
struct NetworkTaxonomyTests {
    @Test("Option B exposes Content and Service pillars and never exposes raw Database publishing")
    func optionBTaxonomyInvariants() {
        let categories = NetworkCategory.allCases
        #expect(categories.count == 7)
        #expect(categories.filter { $0.pillar == .content }.map(\.label) == [
            "Page / Site",
            "Docs & Knowledge",
            "Files & Media",
        ])
        #expect(categories.filter { $0.pillar == .service }.map(\.label) == [
            "Store / Commerce",
            "Booking & Appointment",
            "SaaS & API",
            "Skill & MCP",
        ])
        #expect(NetworkCategory.fromWireResourceKind("database") == nil)
        #expect(NetworkCategory.fromWireResourceKind("website") == .pageSite)
        #expect(NetworkCategory.fromWireResourceKind("bot_capability") == .skillMCP)
    }

    @Test("NetworkErrorSanitizer strips internal RPC method names")
    func sanitizesInternalRPCNames() {
        #expect(!NetworkErrorSanitizer.sanitize("RPC method ucp.orders.list failed").contains("ucp."))
        #expect(!NetworkErrorSanitizer.sanitize("com.knotport.internal error").contains("com.knotport."))
        #expect(NetworkErrorSanitizer.sanitize("Domain verification pending.") == "Domain verification pending.")
    }

    @Test("Google-SERP compact Network rows format breadcrumb, inline capabilities, and single-line summaries")
    func compactNetworkRowInvariants() {
        let resources = PreviewData.makeNetworkResources()
        #expect(resources.count >= 6)
        for resource in resources {
            #expect(!resource.compactHostLabel.isEmpty)
            #expect(!resource.compactHostLabel.contains("@"))
            #expect(resource.compactBreadcrumbLine.contains(resource.category.label))
            #expect(!resource.inlineCapabilitiesSummary.isEmpty)
            #expect(!resource.summary.isEmpty)
        }
        let roast = resources.first { $0.id == "res-coffee-store" }
        #expect(roast?.compactBreadcrumbLine == "roast.knotport.net · Store / Commerce")
        #expect(roast?.inlineCapabilitiesSummary == "UCP · MCP · Web")
    }
}
