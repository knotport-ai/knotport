import Foundation

struct CloudChatRealtimeConnection: Equatable, Sendable {
    let url: URL
    let deviceId: String
}

/// Async HTTP client aligned with `knotport-server` (`/v1/cloud/*`, `/v2/chat/*`, `/v1/network/*`).
final class CloudAPIClient: Sendable {
    let baseURL: URL
    private let session: URLSession

    init(
        baseURL: URL = KnotportAppEnvironment.current.cloudBaseURL,
        session: URLSession = .shared
    ) {
        self.baseURL = baseURL
        self.session = session
    }

    // MARK: - Auth

    func loginWithPassword(email: String, password: String, publicKey: Data? = nil) async throws -> CloudAuthResponse {
        struct LoginBody: Encodable {
            let email: String
            let password: String
            let device: Device?
        }
        struct Device: Encodable {
            let displayName = "iPhone"
            let platform = "ios"
            let keyAlgorithm = "p256"
            let publicKey: String
        }
        return try await sendJSON(
            method: "POST",
            path: "/v1/cloud/auth/login",
            body: LoginBody(email: email, password: password, device: publicKey.map { Device(publicKey: $0.base64URL) }),
            token: nil
        )
    }

    func nativeAuthorizationURL(
        clientId: String, callback: URL, challenge: String, state: String
    ) throws -> URL {
        try buildURL(path: "/v1/cloud/auth/app/authorize", queryItems: [
            URLQueryItem(name: "client_id", value: clientId),
            URLQueryItem(name: "redirect_uri", value: callback.absoluteString),
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "state", value: state)
        ])
    }

    func exchangeNativeCode(_ fields: [String: String]) async throws -> CloudNativeToken {
        try await sendJSON(method: "POST", path: "/v1/cloud/auth/app/token", body: fields, token: nil)
    }

    func refreshNativeSession(clientId: String, refreshToken: String) async throws -> CloudNativeToken {
        try await exchangeNativeCode(["grant_type": "refresh_token", "client_id": clientId, "refresh_token": refreshToken])
    }

    func revokeNativeSession(clientId: String, refreshToken: String) async throws {
        let _: EmptyJSONResponse = try await sendJSON(
            method: "POST", path: "/v1/cloud/auth/app/revoke",
            body: ["client_id": clientId, "token": refreshToken], token: nil
        )
    }

    func fetchMe(token: String) async throws -> CloudAccount {
        struct MeEnvelope: Decodable { let account: CloudAccount }
        let response: MeEnvelope = try await sendJSON(
            method: "GET",
            path: "/v1/cloud/auth/me",
            token: token
        )
        return response.account
    }

    func logout(token: String) async throws {
        let _: EmptyJSONResponse = try await sendJSON(
            method: "POST",
            path: "/v1/cloud/auth/logout",
            body: EmptyJSONBody(),
            token: token
        )
    }

    // MARK: - Contacts & Bots

    func fetchContacts(token: String) async throws -> [CloudContactSummary] {
        struct ContactsEnvelope: Decodable { let contacts: [CloudContactSummary] }
        let response: ContactsEnvelope = try await sendJSON(
            method: "GET",
            path: "/v1/cloud/contacts",
            token: token
        )
        return response.contacts
    }

    func fetchBots(token: String) async throws -> [WireRegisteredBotSnapshot] {
        struct BotsEnvelope: Decodable { let bots: [WireRegisteredBotSnapshot] }
        let response: BotsEnvelope = try await sendJSON(
            method: "GET",
            path: "/v1/cloud/bots",
            token: token
        )
        return response.bots
    }

    // MARK: - Chat v2 (/v2/chat/*, snake_case)

    func openDirectChat(peer: String, operationId: String, token: String) async throws -> WireConversationSnapshot {
        try await createConversation([
            "kind": "direct", "peer_account_id": peer, "client_operation_id": operationId
        ], token: token)
    }

    func createGroup(
        title: String, people: [String], bots: [String], operationId: String, token: String
    ) async throws -> WireConversationSnapshot {
        struct Group: Encodable {
            let kind = "group"
            let group_title: String
            let member_account_ids: [String]
            let bot_ids: [String]
            let client_operation_id: String
        }
        return try await createConversation(Group(
            group_title: title, member_account_ids: people, bot_ids: bots, client_operation_id: operationId
        ), token: token)
    }

    private struct ConversationReply: Decodable { let conversation: WireConversationSnapshot }

    private func createConversation(
        _ body: some Encodable, token: String
    ) async throws -> WireConversationSnapshot {
        let result: ConversationReply = try await sendJSON(method: "POST", path: "/v2/chat/conversations", body: body, token: token)
        return result.conversation
    }

    func fetchPerson(handle: String, token: String) async throws -> CloudAccount {
        guard let component = handle.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "@_-. "))),
              !component.contains("/") else { throw CloudAPIError(code: "invalid_handle", message: "Enter a Knotport ID.") }
        return try await sendJSON(method: "GET", path: "/v1/cloud/accounts/\(component)/profile", token: token)
    }

    func requestContact(peer: String, token: String) async throws -> CloudContactRequestSummary {
        struct Reply: Decodable { let request: CloudContactRequestSummary }
        let result: Reply = try await sendJSON(
            method: "POST", path: "/v1/cloud/contacts/requests", body: ["peerAccountId": peer], token: token
        )
        return result.request
    }

    func contactRequests(token: String) async throws -> [CloudContactRequestSummary] {
        struct Reply: Decodable { let requests: [CloudContactRequestSummary] }
        let result: Reply = try await sendJSON(method: "GET", path: "/v1/cloud/contacts/requests", token: token)
        return result.requests
    }

    func resolveContactRequest(_ id: String, accepted: Bool, token: String) async throws {
        let action = accepted ? "accept" : "reject"
        let _: EmptyJSONResponse = try await sendJSON(
            method: "POST", path: "/v1/cloud/contacts/requests/\(id)/\(action)", token: token
        )
    }

    func bootstrapChat(token: String) async throws -> WireBootstrapResponse {
        try await sendJSON(
            method: "GET",
            path: "/v2/chat/conversations",
            token: token
        )
    }

    func pullChatSync(cursor: String?, limit: Int = 500, token: String) async throws -> WireSyncPullResponse {
        var queryItems: [URLQueryItem] = [URLQueryItem(name: "limit", value: String(limit))]
        if let cursor, !cursor.isEmpty {
            queryItems.append(URLQueryItem(name: "cursor", value: cursor))
        }
        return try await sendJSON(
            method: "GET",
            path: "/v2/chat/sync",
            queryItems: queryItems,
            token: token
        )
    }

    func fetchMessages(
        conversationId: String,
        beforeSequence: Int64? = nil,
        limit: Int = 50,
        token: String
    ) async throws -> WireMessageHistoryPage {
        var queryItems = [URLQueryItem(name: "limit", value: String(limit))]
        if let beforeSequence {
            queryItems.append(URLQueryItem(name: "before_sequence", value: String(beforeSequence)))
        }
        return try await sendJSON(
            method: "GET",
            path: "/v2/chat/conversations/\(conversationId)/messages",
            queryItems: queryItems,
            token: token
        )
    }

    func sendMessage(
        conversationId: String,
        clientMessageId: String,
        body: String,
        replyToMessageId: String? = nil,
        mentions: [WireMention] = [],
        token: String
    ) async throws -> WireMessageSnapshot {
        struct SendRequest: Encodable {
            let clientMessageId: String
            let body: String
            let bodyFormat = "plain"
            let kind = "text"
            let replyToMessageId: String?
            let mentions: [WireMention]

            enum CodingKeys: String, CodingKey {
                case body, kind, mentions
                case clientMessageId = "client_message_id"
                case bodyFormat = "body_format"
                case replyToMessageId = "reply_to_message_id"
            }
        }
        struct SendEnvelope: Decodable { let message: WireMessageSnapshot }
        let response: SendEnvelope = try await sendJSON(
            method: "POST",
            path: "/v2/chat/conversations/\(conversationId)/messages",
            body: SendRequest(
                clientMessageId: clientMessageId,
                body: body,
                replyToMessageId: replyToMessageId,
                mentions: mentions
            ),
            token: token
        )
        return response.message
    }

    func advanceReadCursor(
        conversationId: String,
        sequence: Int64,
        clientOperationId: String = UUID().uuidString.lowercased(),
        token: String
    ) async throws -> WireConversationCursorSnapshot {
        struct CursorRequest: Encodable {
            let clientOperationId: String
            let sequence: Int64
            enum CodingKeys: String, CodingKey {
                case sequence
                case clientOperationId = "client_operation_id"
            }
        }
        struct CursorEnvelope: Decodable { let cursor: WireConversationCursorSnapshot }
        let response: CursorEnvelope = try await sendJSON(
            method: "POST",
            path: "/v2/chat/conversations/\(conversationId)/read",
            body: CursorRequest(clientOperationId: clientOperationId, sequence: sequence),
            token: token
        )
        return response.cursor
    }

    func requestChatRealtimeConnection(token: String) async throws -> CloudChatRealtimeConnection {
        let ticket: WireRealtimeTicketResponse = try await sendJSON(
            method: "POST",
            path: "/v2/chat/realtime/ticket",
            body: EmptyJSONBody(),
            token: token
        )
        let wsURL = try webSocketURL(
            path: "/v2/chat/realtime",
            queryItems: [URLQueryItem(name: "ticket", value: ticket.ticket)]
        )
        return CloudChatRealtimeConnection(url: wsURL, deviceId: ticket.deviceId)
    }

    func cloudWakeWebSocketURL(token: String) throws -> URL {
        try webSocketURL(
            path: "/v1/cloud/ws",
            queryItems: [URLQueryItem(name: "token", value: token)]
        )
    }

    // MARK: - Phone delivery

    func gatewayRoutes(token: String) async throws -> [GatewayRouteReport] {
        try await sendJSON(method: "GET", path: "/v1/cloud/account/gateway-routes", token: token)
    }

    func listGateways(token: String) async throws -> [GatewayRegistration] {
        try await sendJSON(method: "GET", path: "/v1/cloud/phone/gateways", token: token)
    }

    func enqueueGatewayCommand(_ envelope: GatewayHeldEnvelope, token: String) async throws -> GatewayQueueReceipt {
        try await sendJSON(method: "POST", path: "/v1/cloud/phone/envelopes", body: envelope, token: token)
    }

    func gatewayQueueReceipt(_ envelopeId: String, token: String) async throws -> GatewayQueueReceipt {
        guard UUID(uuidString: envelopeId) != nil else { throw GatewayClientError.invalidData }
        return try await sendJSON(method: "GET", path: "/v1/cloud/phone/envelopes/\(envelopeId)", token: token)
    }

    func cancelGatewayCommand(_ envelopeId: String, token: String) async throws {
        guard UUID(uuidString: envelopeId) != nil else { throw GatewayClientError.invalidData }
        let _: EmptyJSONResponse = try await sendJSON(
            method: "DELETE", path: "/v1/cloud/phone/envelopes/\(envelopeId)", token: token
        )
    }

    func registerPhonePush(token: String, registration: PhonePushRegistration) async throws {
        let _: EmptyJSONResponse = try await sendJSON(
            method: "PUT", path: "/v1/cloud/phone/push-registration", body: registration, token: token
        )
    }

    func removePhonePush(token: String) async throws {
        let _: EmptyJSONResponse = try await sendJSON(
            method: "DELETE", path: "/v1/cloud/phone/push-registration", token: token
        )
    }

    // MARK: - Network Discovery & Analytics (/v1/network/*)

    func verifyResourceDomain(resourceId: String, token: String) async throws -> NetworkCustomDomainStatus {
        struct VerifyResponse: Decodable {
            let status: String
        }
        let response: VerifyResponse = try await sendJSON(
            method: "POST",
            path: "/v1/network/resources/\(resourceId)/verify-domain",
            body: EmptyJSONBody(),
            token: token
        )
        return NetworkCustomDomainStatus(rawValue: response.status) ?? .pending
    }

    func fetchSnapshotHTML(resourceId: String, token: String?) async throws -> String {
        let url = try buildURL(path: "/v1/network/snapshots/\(resourceId)", queryItems: [])
        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        if let token {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            throw CloudAPIError(code: "snapshot_unavailable", message: "Snapshot preview is unavailable.")
        }
        return String(decoding: data, as: UTF8.self)
    }

    // MARK: - Transport Helpers

    func webSocketURL(path: String, queryItems: [URLQueryItem]) throws -> URL {
        guard var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) else {
            throw CloudAPIError(code: "invalid_url", message: "Invalid realtime URL.")
        }
        components.scheme = (components.scheme?.lowercased() == "https") ? "wss" : "ws"
        components.path = path
        components.queryItems = queryItems.isEmpty ? nil : queryItems
        guard let url = components.url else {
            throw CloudAPIError(code: "invalid_url", message: "Invalid realtime URL.")
        }
        return url
    }

    private func buildURL(path: String, queryItems: [URLQueryItem]) throws -> URL {
        guard var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false) else {
            throw CloudAPIError(code: "invalid_url", message: "Invalid API URL.")
        }
        components.path = path
        components.queryItems = queryItems.isEmpty ? nil : queryItems
        guard let url = components.url else {
            throw CloudAPIError(code: "invalid_url", message: "Invalid API URL.")
        }
        return url
    }

    private func sendJSON<Response: Decodable>(
        method: String,
        path: String,
        queryItems: [URLQueryItem] = [],
        token: String?
    ) async throws -> Response {
        try await execute(method: method, path: path, queryItems: queryItems, bodyData: nil, token: token)
    }

    private func sendJSON<Body: Encodable, Response: Decodable>(
        method: String,
        path: String,
        queryItems: [URLQueryItem] = [],
        body: Body,
        token: String?
    ) async throws -> Response {
        let data = try JSONEncoder().encode(body)
        return try await execute(method: method, path: path, queryItems: queryItems, bodyData: data, token: token)
    }

    private func execute<Response: Decodable>(
        method: String,
        path: String,
        queryItems: [URLQueryItem],
        bodyData: Data?,
        token: String?
    ) async throws -> Response {
        let url = try buildURL(path: path, queryItems: queryItems)
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let bodyData {
            request.httpBody = bodyData
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        if let token, !token.isEmpty {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }

        let (data, response): (Data, URLResponse)
        do {
            (data, response) = try await session.data(for: request)
        } catch {
            throw CloudAPIError(
                code: "network_error",
                message: "Could not reach Knotport server.",
                statusCode: 0,
                fromServer: false
            )
        }

        guard let http = response as? HTTPURLResponse else {
            throw CloudAPIError(code: "invalid_response", message: "Unexpected response.")
        }

        guard (200...299).contains(http.statusCode) else {
            throw Self.decodeServerError(statusCode: http.statusCode, headers: http.allHeaderFields, body: data)
        }

        if Response.self == EmptyJSONResponse.self, let empty = EmptyJSONResponse() as? Response {
            return empty
        }
        return try JSONDecoder().decode(Response.self, from: data)
    }

    static func decodeServerError(
        statusCode: Int,
        headers: [AnyHashable: Any],
        body: Data
    ) -> CloudAPIError {
        let retryHeader = (headers["Retry-After"] as? String).flatMap(Int.init)
        if let object = try? JSONSerialization.jsonObject(with: body) as? [String: Any] {
            let nested = object["error"] as? [String: Any]
            let details = nested?["details"] as? [String: Any]
            let code = (nested?["code"] as? String)
                ?? (object["errorCode"] as? String)
                ?? (object["error"] as? String)
                ?? "http_\(statusCode)"
            let rawMessage = (nested?["message"] as? String)
                ?? (object["message"] as? String)
                ?? (object["error_description"] as? String)
                ?? "Request failed (\(statusCode))."
            let retrySeconds = (object["retryAfterSeconds"] as? Int) ?? retryHeader
            let bootstrapRequired = (details?["bootstrap_required"] as? Bool) ?? false
            return CloudAPIError(
                code: code,
                message: NetworkErrorSanitizer.sanitize(rawMessage),
                statusCode: statusCode,
                fromServer: true,
                retryAfterSeconds: retrySeconds,
                bootstrapRequired: bootstrapRequired
            )
        }
        return CloudAPIError(
            code: "http_\(statusCode)",
            message: "Request failed (\(statusCode)).",
            statusCode: statusCode,
            fromServer: true,
            retryAfterSeconds: retryHeader
        )
    }
}

private struct EmptyJSONBody: Encodable {}
private struct EmptyJSONResponse: Decodable {}
