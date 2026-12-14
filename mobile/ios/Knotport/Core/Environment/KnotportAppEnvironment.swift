import Foundation

enum KnotportDistributionChannel: String, Equatable, Sendable {
    case dev
    case production
}

enum KnotportAppEnvironmentError: LocalizedError, Equatable, Sendable {
    case missingSetting(String)
    case invalidSetting(String)

    var errorDescription: String? {
        switch self {
        case .missingSetting(let key):
            "The required iOS build setting \(key) is missing."
        case .invalidSetting(let key):
            "The iOS build setting \(key) does not match its distribution channel."
        }
    }
}

struct KnotportAppEnvironment: Equatable, Sendable {
    static let devBundleIdentifier = "ai.knotport.ios.gatewaydev"
    static let productionBundleIdentifier = "ai.knotport.ios"
    static let devDefaultBaseURL = URL(string: "http://127.0.0.1:1")!

    let channel: KnotportDistributionChannel
    let bundleIdentifier: String
    let cloudBaseURL: URL
    let oauthCallbackURL: URL
    let shareAppGroup: String
    let shareCredentialService: String

    var oauthClientID: String { channel == .dev ? "knotport-ios-dev" : "knotport-ios" }

    var keychainService: String { bundleIdentifier }
    var swiftDataStoreName: String {
        channel == .dev ? "KnotportDevCache" : "KnotportCache"
    }
    var userDefaultsSuiteName: String {
        channel == .dev ? "ai.knotport.ios.gatewaydev.preferences" : "ai.knotport.ios.preferences"
    }

    static var isPreviewDataEnabled: Bool {
        ProcessInfo.processInfo.arguments.contains("--preview-data")
    }

    static var isPreviewDarkEnabled: Bool {
        ProcessInfo.processInfo.arguments.contains("--preview-dark")
    }

    static var isPreviewSignedOutEnabled: Bool {
        ProcessInfo.processInfo.arguments.contains("--preview-signed-out")
    }

    static var isPreviewTailscaleEnabled: Bool {
        ProcessInfo.processInfo.arguments.contains("--preview-tailscale")
    }

    static var previewTabArgument: String? {
        argumentValue(prefix: "--preview-tab=")
    }

    static var previewChatArgument: String? {
        argumentValue(prefix: "--preview-chat=")
    }

    private static func argumentValue(prefix: String) -> String? {
        guard let arg = ProcessInfo.processInfo.arguments.first(where: { $0.hasPrefix(prefix) }) else {
            return nil
        }
        let value = String(arg.dropFirst(prefix.count)).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        return value.isEmpty ? nil : value
    }

    static var current: KnotportAppEnvironment {
        do {
            return try configured(
                infoDictionary: Bundle.main.infoDictionary ?? [:],
                bundleIdentifier: Bundle.main.bundleIdentifier
            )
        } catch {
            #if DEV
            return KnotportAppEnvironment(
                channel: .dev,
                bundleIdentifier: devBundleIdentifier,
                cloudBaseURL: devDefaultBaseURL,
                oauthCallbackURL: URL(string: "knotport-gateway-dev://oauth/callback")!,
                shareAppGroup: "group.ai.knotport.gatewaydev.share",
                shareCredentialService: "ai.knotport.gatewaydev.share-session"
            )
            #else
            preconditionFailure("Unsafe Knotport iOS environment: \(error.localizedDescription)")
            #endif
        }
    }

    static func configured(
        infoDictionary: [String: Any],
        bundleIdentifier: String?
    ) throws -> KnotportAppEnvironment {
        let channelValue = try setting("KnotportDistributionChannel", in: infoDictionary)
        guard let channel = KnotportDistributionChannel(rawValue: channelValue) else {
            throw KnotportAppEnvironmentError.invalidSetting("KnotportDistributionChannel")
        }

        let baseURLValue = try setting("KnotportCloudBaseURL", in: infoDictionary)
        guard let baseURL = URL(string: baseURLValue) else {
            throw KnotportAppEnvironmentError.invalidSetting("KnotportCloudBaseURL")
        }

        let callbackScheme = try setting("KnotportOAuthCallbackScheme", in: infoDictionary)
        guard let callbackURL = URL(string: "\(callbackScheme)://oauth/callback"),
              let bundleIdentifier,
              !bundleIdentifier.isEmpty else {
            throw KnotportAppEnvironmentError.missingSetting("CFBundleIdentifier")
        }

        let shareAppGroup = try setting("KnotportShareAppGroup", in: infoDictionary)
        let shareCredentialService = try setting("KnotportShareCredentialService", in: infoDictionary)

        switch channel {
        case .dev:
            guard bundleIdentifier == devBundleIdentifier else {
                throw KnotportAppEnvironmentError.invalidSetting("CFBundleIdentifier")
            }
            guard callbackScheme == "knotport-gateway-dev" else {
                throw KnotportAppEnvironmentError.invalidSetting("KnotportOAuthCallbackScheme")
            }
            guard permitsAPIBaseURL(baseURL, channel: .dev) else {
                throw KnotportAppEnvironmentError.invalidSetting("KnotportCloudBaseURL")
            }
        case .production:
            guard bundleIdentifier == productionBundleIdentifier else {
                throw KnotportAppEnvironmentError.invalidSetting("CFBundleIdentifier")
            }
            guard callbackScheme == "knotport" else {
                throw KnotportAppEnvironmentError.invalidSetting("KnotportOAuthCallbackScheme")
            }
            guard permitsAPIBaseURL(baseURL, channel: .production) else {
                throw KnotportAppEnvironmentError.invalidSetting("KnotportCloudBaseURL")
            }
        }

        return KnotportAppEnvironment(
            channel: channel,
            bundleIdentifier: bundleIdentifier,
            cloudBaseURL: baseURL,
            oauthCallbackURL: callbackURL,
            shareAppGroup: shareAppGroup,
            shareCredentialService: shareCredentialService
        )
    }

    static func permitsAPIBaseURL(_ url: URL, channel: KnotportDistributionChannel) -> Bool {
        guard let scheme = url.scheme?.lowercased(),
              let host = url.host?.lowercased(),
              !host.isEmpty else {
            return false
        }
        switch channel {
        case .production:
            return scheme == "https"
        case .dev:
            if scheme == "https" { return true }
            return scheme == "http" && (host == "127.0.0.1" || host == "localhost" || host.hasSuffix(".local"))
        }
    }

    private static func setting(_ key: String, in dictionary: [String: Any]) throws -> String {
        guard let value = dictionary[key] as? String else {
            throw KnotportAppEnvironmentError.missingSetting(key)
        }
        let normalized = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !normalized.isEmpty, !normalized.contains("$(") else {
            throw KnotportAppEnvironmentError.invalidSetting(key)
        }
        return normalized
    }
}
