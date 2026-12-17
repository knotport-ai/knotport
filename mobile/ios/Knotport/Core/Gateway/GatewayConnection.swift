import Foundation
import KnotportHostRPC

protocol GatewayConnection: Sendable {
    func start() async
    func stop() async
    func recover() async
    func path() async -> HostConnectionPath
    func probe() async throws -> GatewayProbe
    func snapshot() async throws -> GatewaySnapshot
    func threads(_ query: GatewayThreadQuery) async throws -> GatewayThreadPage
    func thread(_ query: GatewayThreadRequest) async throws -> GatewayThread
    func settle(_ input: GatewaySettleRequest) async throws -> GatewayProbe
    func forward(_ input: GatewayForwardRequest) async throws -> GatewayForwardReceipt
    func events(after cursor: GatewayCursor) async -> AsyncThrowingStream<GatewayFrame, Error>
    func submit(_ request: GatewaySubmission) async throws -> GatewayReceipt
}

struct PairedGatewayConnection: GatewayConnection {
    let supervisor: HostTransportSupervisor

    init(profile: PairedHostProfile) {
        supervisor = HostTransportSupervisor(profile: profile)
    }

    func start() async { await supervisor.start() }
    func stop() async { await supervisor.stop() }
    func recover() async { await supervisor.onAppDidBecomeActive() }
    func path() async -> HostConnectionPath { await supervisor.currentSnapshot().path }

    func probe() async throws -> GatewayProbe { try await request("gateway.probe", GatewayRead()) }
    func snapshot() async throws -> GatewaySnapshot { try await request("gateway.snapshot", GatewayRead()) }
    func submit(_ request: GatewaySubmission) async throws -> GatewayReceipt {
        try await self.request("gateway.submit", request)
    }

    func threads(_ query: GatewayThreadQuery) async throws -> GatewayThreadPage {
        try await request("gateway.threads", query)
    }
    func thread(_ query: GatewayThreadRequest) async throws -> GatewayThread {
        try await request("gateway.thread", query)
    }
    func settle(_ input: GatewaySettleRequest) async throws -> GatewayProbe {
        try await request("gateway.settleGateway", input)
    }
    func forward(_ input: GatewayForwardRequest) async throws -> GatewayForwardReceipt {
        try await request("gateway.forward", input)
    }

    func events(after cursor: GatewayCursor) async -> AsyncThrowingStream<GatewayFrame, Error> {
        do {
            let data = try JSONEncoder().encode(GatewayEventsRequest(after: cursor))
            let stream = await supervisor.subscribe(method: "gateway.events", params: data)
            return AsyncThrowingStream { continuation in
                let relay = Task {
                    do {
                        for try await frame in stream {
                            try Task.checkCancellation()
                            continuation.yield(try JSONDecoder().decode(GatewayFrame.self, from: frame))
                        }
                        continuation.finish()
                    } catch {
                        continuation.finish(throwing: error)
                    }
                }
                continuation.onTermination = { _ in relay.cancel() }
            }
        } catch {
            return AsyncThrowingStream { $0.finish(throwing: error) }
        }
    }

    private func request<Response: Decodable & Sendable, Input: Encodable>(
        _ method: String,
        _ input: Input
    ) async throws -> Response {
        let params = try JSONEncoder().encode(input)
        let bytes = try await supervisor.sendRequest(method: method, params: params, timeout: .seconds(8))
        return try JSONDecoder().decode(Response.self, from: bytes)
    }
}
