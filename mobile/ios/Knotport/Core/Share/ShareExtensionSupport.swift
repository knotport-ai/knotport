import Foundation
@preconcurrency import UniformTypeIdentifiers

enum SharePayload: Equatable, Sendable {
    private static let maximumByteCount = 16 * 1024

    case url(URL)
    case text(String)

    var messageBody: String {
        switch self {
        case .url(let url): url.absoluteString
        case .text(let text): text
        }
    }

    static func normalizedURL(_ value: String) -> SharePayload? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.utf8.count <= maximumByteCount,
              let components = URLComponents(string: trimmed),
              let scheme = components.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              components.host?.isEmpty == false,
              components.user == nil,
              components.password == nil,
              let url = URL(string: trimmed) else { return nil }
        return .url(url)
    }

    static func normalizedText(_ value: String) -> SharePayload? {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.utf8.count <= maximumByteCount else { return nil }
        return normalizedURL(trimmed) ?? .text(trimmed)
    }

    func body(with note: String) -> String {
        let note = note.trimmingCharacters(in: .whitespacesAndNewlines)
        return note.isEmpty ? messageBody : "\(note)\n\n\(messageBody)"
    }
}

enum SharePayloadError: LocalizedError, Equatable, Sendable {
    case unsupported

    var errorDescription: String? {
        "Knotport can share one web link or plain-text item at a time."
    }
}

enum SharePayloadLoader {
    private struct LoadedItem: @unchecked Sendable {
        let value: NSSecureCoding?
    }

    static func load(from context: NSExtensionContext) async throws -> SharePayload {
        let providers = context.inputItems
            .compactMap { $0 as? NSExtensionItem }
            .flatMap { $0.attachments ?? [] }
        return try await load(from: providers)
    }

    static func load(from providers: [NSItemProvider]) async throws -> SharePayload {
        if let provider = providers.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.url.identifier) }),
           let payload = await loadURL(from: provider) {
            return payload
        }
        if let provider = providers.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) }),
           let payload = await loadText(from: provider) {
            return payload
        }
        throw SharePayloadError.unsupported
    }

    private static func loadURL(from provider: NSItemProvider) async -> SharePayload? {
        let item = await loadItem(from: provider, typeIdentifier: UTType.url.identifier).value
        if let url = item as? URL { return SharePayload.normalizedURL(url.absoluteString) }
        if let url = item as? NSURL { return SharePayload.normalizedURL(url.absoluteString ?? "") }
        if let value = item as? String { return SharePayload.normalizedURL(value) }
        if let data = item as? Data, let value = String(data: data, encoding: .utf8) {
            return SharePayload.normalizedURL(value)
        }
        return nil
    }

    private static func loadText(from provider: NSItemProvider) async -> SharePayload? {
        let item = await loadItem(from: provider, typeIdentifier: UTType.plainText.identifier).value
        if let value = item as? String { return SharePayload.normalizedText(value) }
        if let value = item as? NSString { return SharePayload.normalizedText(value as String) }
        if let data = item as? Data, let value = String(data: data, encoding: .utf8) {
            return SharePayload.normalizedText(value)
        }
        return nil
    }

    private static func loadItem(from provider: NSItemProvider, typeIdentifier: String) async -> LoadedItem {
        await withCheckedContinuation { continuation in
            provider.loadItem(forTypeIdentifier: typeIdentifier, options: nil) { item, _ in
                continuation.resume(returning: LoadedItem(value: item))
            }
        }
    }
}

struct ShareConversationTarget: Identifiable, Hashable, Sendable {
    let id: String
    let title: String
    let subtitle: String
}

struct KnotportShareConfiguration: Equatable, Sendable {
    let baseURL: URL
    let appGroupIdentifier: String
    let credentialService: String
    let hostAppURLScheme: String

    static func read(from infoDictionary: [String: Any] = Bundle.main.infoDictionary ?? [:]) -> KnotportShareConfiguration? {
        guard let urlText = infoDictionary["KnotportCloudBaseURL"] as? String,
              let baseURL = URL(string: urlText),
              let appGroup = infoDictionary["KnotportShareAppGroup"] as? String,
              let credentialService = infoDictionary["KnotportShareCredentialService"] as? String,
              let scheme = infoDictionary["KnotportOAuthCallbackScheme"] as? String else {
            return nil
        }
        return KnotportShareConfiguration(
            baseURL: baseURL,
            appGroupIdentifier: appGroup,
            credentialService: credentialService,
            hostAppURLScheme: scheme
        )
    }
}
