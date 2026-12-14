import CryptoKit
import Foundation
import Testing
@testable import KnotportHostRPC

@Suite("HostTransportSupervisor Dual-Path & Lifecycle")
struct HostTransportSupervisorTests {
    private func waitFor(
        timeout: Duration = .seconds(3),
        condition: @Sendable () async -> Bool
    ) async -> Bool {
        let deadline = ContinuousClock.now + timeout
        while ContinuousClock.now < deadline {
            if await condition() {
                return true
            }
            try? await Task.sleep(for: .milliseconds(15))
        }
        return await condition()
    }

    @Test("Transitions cleanly: LAN connect -> LAN drop -> Relay fallback -> LAN upgrade -> foreground hedge")
    func fullDualPathLifecycle() async throws {
        let deviceKey = Curve25519.Signing.PrivateKey()
        let env = SimulatedDesktopEnvironment(expectedDevicePublicKey: deviceKey.publicKey.rawRepresentation)
        let profile = await env.makeProfile(identityKey: deviceKey)

        let config = HostTransportConfiguration(
            directProbeTimeout: .milliseconds(400),
            relayConnectTimeout: .milliseconds(800),
            directUpgradeInterval: .seconds(60), // Driven explicitly in test for determinism
            heartbeatPingInterval: .seconds(30),
            silenceCutoffInterval: .seconds(60),
            foregroundProbeTimeout: .milliseconds(200),
            requestTimeout: .seconds(2),
            backoffBase: .milliseconds(40),
            backoffFloor: .milliseconds(20),
            backoffCeiling: .milliseconds(100)
        )

        let supervisor = HostTransportSupervisor(
            profile: profile,
            transport: env,
            configuration: config
        )

        // 1. LAN connect first
        await supervisor.start()
        let initialSnapshot = await supervisor.currentSnapshot()
        #expect(initialSnapshot.isConnected)
        #expect(initialSnapshot.path == .directLAN(env.lanURL))

        // 2. LAN becomes unreachable and active LAN socket drops -> automatic Relay fallback
        await env.setLANReachable(false)
        await env.dropActiveLANConnection()

        let fellBackToRelay = await waitFor {
            let snap = await supervisor.currentSnapshot()
            return snap.isConnected && snap.path == .relay(env.relayURL, routeId: env.hostRouteIdHex)
        }
        #expect(fellBackToRelay)

        // Verify RPC traffic flows encrypted over stateless knotport-relay
        let relayStatusData = try await supervisor.sendRequest(method: "status.get")
        #expect(!relayStatusData.isEmpty)

        // 3. LAN returns -> verified direct-LAN upgrade promotes path back to .directLAN
        await env.setLANReachable(true)
        let upgraded = await supervisor.triggerDirectUpgradeProbe()
        #expect(upgraded)

        let upgradedSnapshot = await supervisor.currentSnapshot()
        #expect(upgradedSnapshot.isConnected)
        #expect(upgradedSnapshot.path == .directLAN(env.lanURL))

        // 4. Foreground wake hedge detects a silently blackholed socket and recovers immediately
        await env.setDropResponsesSilently(true)
        let hedgeTask = Task {
            await supervisor.onAppDidBecomeActive()
        }
        // After the decisive foreground probe times out and tears down the dead socket, restore responses so reconnect succeeds.
        try? await Task.sleep(for: .milliseconds(250))
        await env.setDropResponsesSilently(false)
        await hedgeTask.value

        let recoveredAfterForeground = await waitFor {
            let snap = await supervisor.currentSnapshot()
            return snap.isConnected
        }
        #expect(recoveredAfterForeground)

        await supervisor.stop()
        #expect(await supervisor.currentSnapshot().phase == .disconnected)
    }

    @Test("Marks in-flight requests written to the wire as deliveryAmbiguous when connection drops")
    func tracksDeliveryAmbiguity() async throws {
        let deviceKey = Curve25519.Signing.PrivateKey()
        let env = SimulatedDesktopEnvironment(expectedDevicePublicKey: deviceKey.publicKey.rawRepresentation)
        let profile = await env.makeProfile(identityKey: deviceKey, includeRelay: false)

        let config = HostTransportConfiguration(
            directProbeTimeout: .milliseconds(300),
            heartbeatPingInterval: .seconds(30),
            silenceCutoffInterval: .seconds(60),
            requestTimeout: .seconds(2),
            backoffBase: .milliseconds(500),
            backoffFloor: .milliseconds(500)
        )

        let supervisor = HostTransportSupervisor(
            profile: profile,
            transport: env,
            configuration: config
        )
        await supervisor.start()
        #expect(await supervisor.currentSnapshot().isConnected)

        // Server drops socket right after receiving the encrypted request frame (simulating lost reply).
        await env.setDropConnectionOnNextRequest(true)
        await env.setLANReachable(false)

        do {
            _ = try await supervisor.sendRequest(
                method: "agent.send",
                params: Data("{\"botId\":\"bot-kordi\",\"text\":\"Ship it\"}".utf8)
            )
            Issue.record("Expected deliveryAmbiguous error when socket dropped after write")
        } catch let error as HostRPCError {
            #expect(error.isDeliveryAmbiguous)
        }

        // Subsequent send while offline must fail with hostOffline (NOT deliveryAmbiguous)
        do {
            _ = try await supervisor.sendRequest(method: "bots.list")
            Issue.record("Expected hostOffline error")
        } catch let error as HostRPCError {
            #expect(!error.isDeliveryAmbiguous)
            if case .hostOffline = error {
                // Expected
            } else {
                Issue.record("Unexpected error: \(error)")
            }
        }

        await supervisor.stop()
    }

    @Test("Exponential backoff policy respects floor, exponential progression, and ceiling")
    func backoffPolicyBounds() {
        let policy = ReconnectBackoffPolicy(
            base: .milliseconds(500),
            floor: .milliseconds(250),
            ceiling: .seconds(30),
            randomUnit: { 1.0 }
        )

        #expect(policy.delay(forAttempt: 1) == .milliseconds(500))
        #expect(policy.delay(forAttempt: 2) == .milliseconds(1000))
        #expect(policy.delay(forAttempt: 3) == .milliseconds(2000))
        #expect(policy.delay(forAttempt: 10) == .milliseconds(30_000))

        let flooredPolicy = ReconnectBackoffPolicy(
            base: .milliseconds(500),
            floor: .milliseconds(250),
            ceiling: .seconds(30),
            randomUnit: { 0.0 }
        )
        #expect(flooredPolicy.delay(forAttempt: 1) == .milliseconds(250))
    }

    @Test("Liveness watchdog terminates silent sockets past cutoff and fails over to Relay")
    func livenessWatchdogTriggersFailover() async throws {
        let deviceKey = Curve25519.Signing.PrivateKey()
        let env = SimulatedDesktopEnvironment(expectedDevicePublicKey: deviceKey.publicKey.rawRepresentation)
        let profile = await env.makeProfile(identityKey: deviceKey)

        let config = HostTransportConfiguration(
            directProbeTimeout: .milliseconds(250),
            relayConnectTimeout: .milliseconds(500),
            directUpgradeInterval: .seconds(60),
            heartbeatPingInterval: .milliseconds(60),
            silenceCutoffInterval: .milliseconds(140),
            foregroundProbeTimeout: .milliseconds(60),
            requestTimeout: .seconds(1),
            backoffBase: .milliseconds(40),
            backoffFloor: .milliseconds(20)
        )

        let supervisor = HostTransportSupervisor(
            profile: profile,
            transport: env,
            configuration: config
        )
        await supervisor.start()
        #expect(await supervisor.currentSnapshot().path == .directLAN(env.lanURL))

        // Blackhole all responses on LAN so watchdog trips silence cutoff, then restore responses for Relay failover.
        await env.setLANReachable(false)
        await env.setDropResponsesSilently(true)
        try? await Task.sleep(for: .milliseconds(220))
        await env.setDropResponsesSilently(false)

        let failedOver = await waitFor(timeout: .seconds(3)) {
            let snap = await supervisor.currentSnapshot()
            return snap.isConnected && snap.path == .relay(env.relayURL, routeId: env.hostRouteIdHex)
        }
        #expect(failedOver)

        await supervisor.stop()
    }

    @Test("Establishes a .tailscale direct connection path for Tailscale MagicDNS endpoints")
    func connectsOverTailscaleDirectPath() async throws {
        let deviceKey = Curve25519.Signing.PrivateKey()
        let tailscaleURL = URL(string: "ws://macbook-pro.tailnet.ts.net:6768")!
        let env = SimulatedDesktopEnvironment(
            lanURL: tailscaleURL,
            expectedDevicePublicKey: deviceKey.publicKey.rawRepresentation
        )
        let profile = await env.makeProfile(identityKey: deviceKey, includeRelay: false)

        let config = HostTransportConfiguration(
            directProbeTimeout: .milliseconds(400),
            heartbeatPingInterval: .seconds(30),
            silenceCutoffInterval: .seconds(60),
            requestTimeout: .seconds(2)
        )

        let supervisor = HostTransportSupervisor(
            profile: profile,
            transport: env,
            configuration: config
        )

        await supervisor.start()
        let snapshot = await supervisor.currentSnapshot()
        #expect(snapshot.isConnected)
        #expect(snapshot.path == .tailscale(tailscaleURL))
        #expect(snapshot.path.isTailscale)
        #expect(snapshot.path.isDirect)

        let reply = try await supervisor.sendRequest(method: "status.get")
        #expect(!reply.isEmpty)

        await supervisor.stop()
    }
}
