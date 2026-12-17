import CryptoKit
import Foundation

extension PairingRelayMetadata {
    /// The desktop mobile relay authenticates the carrier before the pinned E2EE handshake.
    func authenticateMobileSocket(_ connection: any WebSocketConnection) async throws {
        struct Hello: Decodable {
            let type: String
            let ok: Bool
            let credentialKind: String?
            let leaseExpiresAt: Int64?
        }
        struct Auth: Encodable {
            let type = "relay-auth"
            let v = 1
            let mode = "connect"
            let credential: String
        }
        guard let credential = resumeToken ?? inviteToken,
              resumeToken != nil || (inviteExpiresAt ?? .distantPast) > .now else {
            throw HostRPCError.hostOffline(reason: "The relay invitation has expired.")
        }
        let auth = try JSONEncoder().encode(Auth(credential: credential))
        try await connection.send(.text(String(decoding: auth, as: UTF8.self)))
        guard case .text(let text) = try await connection.receive() else {
            throw HostRPCError.invalidResponse
        }
        let hello = try JSONDecoder().decode(Hello.self, from: Data(text.utf8))
        guard hello.type == "relay-hello", hello.ok,
              hello.credentialKind == (resumeToken == nil ? "invite" : "resume"),
              let expiry = hello.leaseExpiresAt, expiry > Int64(Date.now.timeIntervalSince1970 * 1_000) else {
            throw HostRPCError.hostOffline(reason: "The mobile relay is unavailable.")
        }
    }
}

extension HostTransportSupervisor {
    /// Only a committed installation reported by the pinned Mac can replace the invitation.
    public func provisionMobileRelay(_ relay: PairingRelayMetadata) async throws -> PairingRelayMetadata? {
        struct Provision: Encodable {
            let reqId: String
            let newResumeTokenHash: String
        }
        struct Check: Encodable { let installReqId: String }
        struct Installation: Decodable, Equatable {
            let v: Int
            let reqId: String
            let currentVersion: Int
            let authorizationMode: String
            let resumeExpiresAt: Int64
            let graceExpiresAt: Int64?
        }
        struct Status: Decodable {
            let v: Int
            let reqId: String
            let state: String
            let result: Installation?
        }
        struct Endpoint: Decodable {
            let v: Int
            let cellUrl: String
            let relayHostId: String
            let e2eeFraming: Int
        }
        struct Endpoints: Decodable {
            let v: Int
            let installStatus: Status?
            let relay: Endpoint?
        }
        func base64URL(_ data: Data) -> String {
            data.base64EncodedString().replacingOccurrences(of: "+", with: "-")
                .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        }

        let token = base64URL(Data((0..<32).map { _ in UInt8.random(in: .min ... .max) }))
        let request = Provision(reqId: UUID().uuidString.lowercased(),
                                newResumeTokenHash: base64URL(Data(SHA256.hash(data: Data(token.utf8)))))
        let provision: Data
        do {
            provision = try await sendRequest(method: "pairing.provisionRelay", params: JSONEncoder().encode(request))
        } catch HostRPCError.hostRefused(let code, _) where code == "method_not_found" || code == "forbidden" {
            guard currentSnapshot().path.isDirect else { throw HostRPCError.invalidResponse }
            return nil
        }
        let installed = try JSONDecoder().decode(Installation.self, from: provision)
        let result = try await sendRequest(method: "pairing.getEndpoints",
                                           params: JSONEncoder().encode(Check(installReqId: request.reqId)))
        let endpoints = try JSONDecoder().decode(Endpoints.self, from: result)
        guard installed.v == 1, installed.reqId == request.reqId, installed.currentVersion > 0,
              installed.resumeExpiresAt > Int64(Date.now.timeIntervalSince1970 * 1_000),
              endpoints.v == 1, let status = endpoints.installStatus, status.v == 1,
              status.reqId == request.reqId, status.state == "committed", status.result == installed,
              let endpoint = endpoints.relay, endpoint.v == 1, endpoint.e2eeFraming == 2,
              endpoint.relayHostId == relay.relayHostId,
              PairingEndpointClassifier.isCanonicalHTTPSOrigin(endpoint.cellUrl),
              var url = URLComponents(string: endpoint.cellUrl) else {
            throw HostRPCError.invalidResponse
        }
        url.scheme = "wss"
        url.path = "/v1/connect/\(endpoint.relayHostId)"
        guard let address = url.url else { throw HostRPCError.invalidResponse }
        var saved = PairingRelayMetadata(relayURL: address, hostEndpointId: relay.hostEndpointId,
                                         relayHostId: relay.relayHostId)
        saved.resumeToken = token
        return saved
    }
}
