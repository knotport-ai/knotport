import Foundation

struct ShareExtensionAPI: Sendable {
    let configuration: KnotportShareConfiguration

    func sendMessage(
        conversationId: String,
        body: String,
        token: String,
        clientMessageId: UUID = UUID()
    ) async throws {
        let url = configuration.baseURL
            .appendingPathComponent("v2/chat/conversations")
            .appendingPathComponent(conversationId)
            .appendingPathComponent("messages")
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")

        struct Payload: Encodable {
            let client_message_id: String
            let body: String
            let body_format = "plain"
            let kind = "text"
        }
        request.httpBody = try JSONEncoder().encode(
            Payload(client_message_id: clientMessageId.uuidString.lowercased(), body: body)
        )
        let (_, response) = try await URLSession.shared.data(for: request)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            throw SharePayloadError.unsupported
        }
    }
}
