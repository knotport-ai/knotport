import Foundation
import Testing
@testable import Knotport

@Suite("Environment Isolation")
struct EnvironmentIsolationTests {
    @Test("Dev and production environments keep independent bundle IDs, callbacks, and storage containers")
    func dualEnvironmentIsolation() throws {
        let dev = try KnotportAppEnvironment.configured(
            infoDictionary: [
                "KnotportDistributionChannel": "dev",
                "KnotportCloudBaseURL": "http://127.0.0.1:27081",
                "KnotportOAuthCallbackScheme": "knotport-gateway-dev",
                "KnotportShareAppGroup": "group.ai.knotport.gatewaydev.share",
                "KnotportShareCredentialService": "ai.knotport.gatewaydev.share-session",
            ],
            bundleIdentifier: "ai.knotport.ios.gatewaydev"
        )

        let prod = try KnotportAppEnvironment.configured(
            infoDictionary: [
                "KnotportDistributionChannel": "production",
                "KnotportCloudBaseURL": "https://api.knotport.com",
                "KnotportOAuthCallbackScheme": "knotport",
                "KnotportShareAppGroup": "group.ai.knotport.share",
                "KnotportShareCredentialService": "ai.knotport.share-session",
            ],
            bundleIdentifier: "ai.knotport.ios"
        )

        #expect(dev.bundleIdentifier != prod.bundleIdentifier)
        #expect(dev.keychainService != prod.keychainService)
        #expect(dev.swiftDataStoreName != prod.swiftDataStoreName)
        #expect(dev.oauthCallbackURL.absoluteString == "knotport-gateway-dev://oauth/callback")
        #expect(prod.oauthCallbackURL.absoluteString == "knotport://oauth/callback")
        #expect(dev.shareAppGroup != prod.shareAppGroup)
    }

    @Test("Production rejects insecure HTTP API origins")
    func productionRejectsPlaintextHTTP() {
        #expect(throws: KnotportAppEnvironmentError.invalidSetting("KnotportCloudBaseURL")) {
            _ = try KnotportAppEnvironment.configured(
                infoDictionary: [
                    "KnotportDistributionChannel": "production",
                    "KnotportCloudBaseURL": "http://127.0.0.1:27081",
                    "KnotportOAuthCallbackScheme": "knotport",
                    "KnotportShareAppGroup": "group.ai.knotport.share",
                    "KnotportShareCredentialService": "ai.knotport.share-session",
                ],
                bundleIdentifier: "ai.knotport.ios"
            )
        }
    }

    @Test("Appearance supports Light, Dark, and System only")
    func appearanceOptions() {
        let labels = KnotportAppearance.allCases.map(\.label)
        #expect(labels == ["System", "Light", "Dark"])
    }
}
