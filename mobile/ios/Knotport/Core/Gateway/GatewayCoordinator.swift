import Foundation
import KnotportHostRPC
import Observation

@MainActor
@Observable
final class GatewayCoordinator {
    struct Node: Identifiable {
        let registration: GatewayRegistration
        var projection: GatewayProjection
        var online = false
        var transport: MacNodeTransport = .offline
        var profileId: String?

        var id: String { registration.id }
        var name: String { projection.probe?.displayName ?? registration.displayLabel }
        var tasks: [GatewayTask] {
            projection.tasks.values.compactMap(\.task).sorted { ($0.createdAt, $0.id) > ($1.createdAt, $1.id) }
        }
        var attention: [GatewayRecord] {
            projection.attention.values.sorted {
                ($0.attention?.occurredAt ?? 0) > ($1.attention?.occurredAt ?? 0)
            }
        }
        var lastUpdatedAt: Int64? { projection.lastUpdatedAt ?? registration.lastSeenAt }
    }

    typealias ConnectionFactory = @MainActor (PairedHostProfile) -> any GatewayConnection
    typealias Token = @MainActor () async throws -> String
    typealias Profiles = @MainActor () async throws -> [PairedHostProfile]

    private(set) var nodes: [Node] = []
    private(set) var actions: [String: GatewayPendingAction] = [:]
    private(set) var directoryError: String?
    var notice: ((PhoneNotice) -> Void)?
    var eventApplied: ((String, GatewayEvent) -> Void)?

    @ObservationIgnored private let api: CloudAPIClient
    @ObservationIgnored private let store: GatewayCacheStore
    @ObservationIgnored private let factory: ConnectionFactory
    @ObservationIgnored private var accountId: String?
    @ObservationIgnored private var token: Token?
    @ObservationIgnored private var profiles: Profiles?
    @ObservationIgnored private var generation = UUID()
    @ObservationIgnored private var cache = GatewayCache()
    @ObservationIgnored private let refreshSignal = CoalescingWakeSignal()
    @ObservationIgnored private var directoryTask: Task<Void, Never>?
    @ObservationIgnored private var leaseTask: Task<Void, Never>?
    @ObservationIgnored private var connections: [String: Connection] = [:]
    @ObservationIgnored private var requestsInFlight: Set<String> = []
    @ObservationIgnored private var directoryRequest: UUID?
    @ObservationIgnored private var discovery: [String: Task<Void, Never>] = [:]

    private struct Connection {
        let identity: UUID
        let profile: PairedHostProfile
        let transport: any GatewayConnection
        let wake: CoalescingWakeSignal
        var task: Task<Void, Never>?
    }

    init(api: CloudAPIClient, bundleIdentifier: String, factory: @escaping ConnectionFactory = {
        PairedGatewayConnection(profile: $0)
    }) {
        self.api = api
        store = GatewayCacheStore(bundleIdentifier: bundleIdentifier)
        self.factory = factory
    }

    func start(accountId: String, token: @escaping Token, profiles: @escaping Profiles) {
        stop()
        self.accountId = accountId
        self.token = token
        self.profiles = profiles
        cache = store.load(accountId: accountId)
        actions = cache.actions
        let current = generation
        directoryTask = Task { [weak self] in
            guard let self else { return }
            await refreshSignal.runPasses(every: .seconds(15)) {
                await self.refresh(generation: current)
                return .idle
            }
        }
        leaseTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled, let self else { return }
                self.checkDeadlines()
            }
        }
    }

    func stop() {
        generation = UUID()
        directoryTask?.cancel()
        leaseTask?.cancel()
        directoryTask = nil
        directoryRequest = nil
        leaseTask = nil
        for id in Array(connections.keys) { disconnect(id) }
        for task in discovery.values { task.cancel() }
        discovery = [:]
        nodes = []
        actions = [:]
        requestsInFlight = []
        directoryError = nil
        cache = GatewayCache()
        token = nil
        profiles = nil
        accountId = nil
    }

    func removeAccount(_ accountId: String) {
        store.remove(accountId: accountId)
    }

    func recover() {
        refreshSignal.wake()
        for connection in connections.values {
            connection.wake.wake()
            Task { await connection.transport.recover() }
        }
    }

    func wakeDirectory() { refreshSignal.wake() }

    func refreshed() async { await refresh(generation: generation) }

    func node(_ id: String) -> Node? { nodes.first { $0.id == id } }

    func targetForBot(_ botId: String) -> String? {
        let matching = nodes.filter { $0.tasks.contains { $0.botId == botId } && $0.projection.probe != nil }
        if matching.count == 1 { return matching.first?.id }
        let verified = nodes.filter { $0.projection.probe != nil && $0.projection.probe?.gatewayKind != "cloud" }
        return matching.isEmpty && verified.count == 1 ? verified.first?.id : nil
    }

    var openAttentionCount: Int {
        nodes.reduce(0) { count, node in count + node.attention.filter { $0.attention?.isOpen == true }.count }
    }

    func submit(
        to gatewayId: String,
        kind: GatewayCommand.Kind,
        title: String,
        botId: String? = nil,
        text: String? = nil,
        attention: GatewayRecord? = nil,
        answer: GatewayAnswer? = nil
    ) async throws {
        guard let node = node(gatewayId), let probe = node.projection.probe,
              let connection = connections[gatewayId], accountId != nil else {
            throw GatewayClientError.unverified
        }
        let now = GatewayClock.now
        let expiry = min(now + GatewayClock.maximumHold - 60_000, attention?.attention?.expiresAt ?? .max)
        guard expiry > now, text.map({ !$0.isEmpty && $0.utf16.count <= 16_000 }) ?? true else {
            throw GatewayClientError.unsupported
        }
        let operationKey = UUID().uuidString.lowercased()
        let command = GatewayCommand(
            clientOperationKey: operationKey, targetGatewayId: gatewayId,
            authorityEpoch: probe.authorityEpoch, expiresAt: expiry, type: kind,
            botId: botId, instruction: kind == .startTask ? text : nil,
            attentionId: attention?.attention?.id, expectedRevision: attention?.revision, answer: answer,
            text: kind == .messageBot ? text : nil
        )
        let envelope = try GatewaySeal.command(command, probe: probe, profile: connection.profile, now: now)
        var item = GatewayPendingAction(envelope: envelope, title: title, attentionId: command.attentionId, botId: botId)
        let current = generation
        if node.online { item.delivery = .live }
        try setAction(item)
        requestsInFlight.insert(operationKey)
        defer { if generation == current { requestsInFlight.remove(operationKey) } }
        if node.online {
            do {
                let receipt = try await connection.transport.submit(GatewaySubmission(delivery: .live, command: command))
                guard generation == current else { return }
                try validate(receipt, for: envelope, accountId: accountId)
                if receipt.status != .applied, receipt.status != .accepted {
                    settle(operationKey, status: receipt.status, resolution: receipt.resolution)
                }
                return
            } catch let error as HostRPCError {
                guard generation == current, actions[operationKey]?.status.isTerminal == false else { return }
                switch error {
                case .hostRefused(let code, _) where code == "gateway_unavailable" || code == "gateway_busy":
                    updateNode(gatewayId) { $0.online = false }
                    recover()
                case .hostRefused, .unauthorized:
                    settle(operationKey, status: .refused)
                    return
                default:
                    break
                }
            } catch {
                guard generation == current, actions[operationKey]?.status.isTerminal == false else { return }
            }
        }
        guard generation == current, var latest = actions[operationKey], !latest.status.isTerminal else { return }
        latest.delivery = .unsent
        try setAction(latest)
        do { try await enqueue(operationKey, generation: current) }
        catch { wakeDirectory() }
    }

    func cancel(_ id: String) async throws {
        guard let token, var item = actions[id], item.isCancellable,
              !requestsInFlight.contains(id) else { return }
        let current = generation
        requestsInFlight.insert(id)
        defer { if generation == current { requestsInFlight.remove(id) } }
        let access = try await token()
        guard generation == current else { return }
        if item.envelopeId == nil && item.attemptedEnqueue == true {
            try await enqueue(id, generation: current)
            guard generation == current, let updated = actions[id], !updated.status.isTerminal else { return }
            item = updated
        }
        if let envelopeId = item.envelopeId {
            do {
                try await api.cancelGatewayCommand(envelopeId, token: access)
            } catch let error as CloudAPIError where error.code == "envelope_begun" {
                if generation == current {
                    item.begun = true
                    try setAction(item)
                }
                return
            }
            guard generation == current, actions[id]?.status.isTerminal == false else { return }
        }
        item.status = .cancelled
        try setAction(item)
    }

    private func refresh(generation current: UUID) async {
        guard let token, let profiles, directoryRequest == nil else { return }
        let identity = UUID()
        directoryRequest = identity
        defer { if directoryRequest == identity { directoryRequest = nil } }
        do {
            let savedProfiles = try await profiles()
            guard generation == current, !Task.isCancelled else { return }
            if nodes.isEmpty, let cached = cache.directory { applyDirectory(cached, profiles: savedProfiles) }
            let credentials = try await token()
            let registrations = try await api.listGateways(token: credentials)
            guard generation == current, !Task.isCancelled else { return }
            applyDirectory(registrations, profiles: savedProfiles)
            directoryError = nil
            for action in actions.values where !action.status.isTerminal || action.status == .outcomeUnknown {
                guard generation == current, !Task.isCancelled else { return }
                guard requestsInFlight.insert(action.id).inserted else { continue }
                defer { if generation == current { requestsInFlight.remove(action.id) } }
                if let envelopeId = action.envelopeId {
                    if let receipt = try? await api.gatewayQueueReceipt(envelopeId, token: credentials),
                       generation == current {
                        try? applyQueueReceipt(receipt, id: action.id)
                    }
                } else if action.delivery == .unsent || (action.delivery == .live && node(action.gatewayId)?.online != true) {
                    try? await enqueue(action.id, generation: current)
                }
            }
        } catch is CancellationError {
            return
        } catch {
            guard generation == current else { return }
            directoryError = error.localizedDescription
        }
    }

    private func applyDirectory(_ registrations: [GatewayRegistration], profiles: [PairedHostProfile]) {
        let old = Dictionary(uniqueKeysWithValues: nodes.map { ($0.id, $0) })
        var next: [Node] = []
        var seen: Set<String> = []
        for registration in registrations {
            guard UUID(uuidString: registration.id) != nil,
                  Data(base64Encoded: registration.publicKey)?.count == 32,
                  seen.insert(registration.id).inserted else { continue }
            let stored = cache.projections[registration.id]
            var projection = stored?.registeredKey == registration.publicKey
                ? stored ?? GatewayProjection(registeredKey: registration.publicKey)
                : GatewayProjection(registeredKey: registration.publicKey)
            let profile = matchingProfile(for: registration, stored: projection.probe, in: profiles)
            if projection.probe?.encryptionKey != profile?.serverPublicKeyB64 {
                projection = GatewayProjection(registeredKey: registration.publicKey)
            }
            let resolvedProfile = profile.map { profileForCurrentRoute($0, registration) }
            if let connected = connections[registration.id]?.profile,
               resolvedProfile == nil ||
               connected.id != resolvedProfile?.id ||
               connected.deviceId != resolvedProfile?.deviceId ||
               connected.deviceIdentityPublicKey != resolvedProfile?.deviceIdentityPublicKey ||
               connected.serverPublicKey != resolvedProfile?.serverPublicKey ||
               (registration.routeId != nil && connected.relay?.routeId != resolvedProfile?.relay?.routeId) {
                disconnect(registration.id)
            }
            let online = old[registration.id]?.online == true
                && connections[registration.id] != nil && projection.probe != nil
            let transport = online ? old[registration.id]?.transport ?? .offline : .offline
            next.append(Node(registration: registration, projection: projection, online: online, transport: transport, profileId: profile?.id))
            if old[registration.id]?.registration.reachable != true, registration.reachable {
                connections[registration.id]?.wake.wake()
            }
        }
        for id in Array(connections.keys) where !seen.contains(id) { disconnect(id) }
        cache.directory = next.map(\.registration)
        cache.projections = Dictionary(uniqueKeysWithValues: next.map { ($0.id, $0.projection) })
        nodes = next.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
        saveCache()
        for node in nodes where connections[node.id] == nil {
            if let profile = matchingProfile(for: node.registration, stored: node.projection.probe, in: profiles) {
                connect(node.id, profile: profileForCurrentRoute(profile, node.registration))
            }
        }
        if nodes.contains(where: { $0.profileId == nil }) {
            let assigned = Set(nodes.compactMap(\.profileId))
            for profile in profiles where !assigned.contains(profile.id) { discover(profile) }
        }
    }

    private func profileForCurrentRoute(_ saved: PairedHostProfile, _ registration: GatewayRegistration) -> PairedHostProfile {
        guard let relay = saved.relay, let route = registration.routeId, route != relay.routeId,
              registration.reachableTransports?.contains("privateMode") != false,
              KnotportRelayRoute.routeIdData(fromHex: route) != nil else { return saved }
        var profile = saved
        profile.relay = PairingRelayMetadata(
            relayURL: relay.relayURL, hostEndpointId: relay.hostEndpointId, routeId: route,
            relayHostId: relay.relayHostId, inviteToken: relay.inviteToken, inviteExpiresAt: relay.inviteExpiresAt
        )
        return profile
    }

    private func discover(_ profile: PairedHostProfile) {
        guard discovery[profile.id] == nil else { return }
        let current = generation
        let transport = factory(profile)
        discovery[profile.id] = Task { [weak self] in
            await transport.start()
            let probe = try? await transport.probe()
            await transport.stop()
            guard let self, self.generation == current, !Task.isCancelled else { return }
            self.discovery[profile.id] = nil
            guard let probe, let node = self.node(probe.gatewayId),
                  self.connections[node.id] == nil, probe.schemaVersion == 1,
                  probe.alertSigningKey == node.registration.publicKey,
                  probe.encryptionKey == profile.serverPublicKeyB64,
                  probe.leaseExpiresAt > GatewayClock.now,
                  probe.authorityEpoch > 0, UUID(uuidString: probe.grantId) != nil else { return }
            self.updateNode(node.id) {
                $0.profileId = profile.id
                $0.projection.probe = probe
            }
            self.connect(node.id, profile: self.profileForCurrentRoute(profile, node.registration))
        }
    }

    private func matchingProfile(
        for registration: GatewayRegistration, stored: GatewayProbe?, in profiles: [PairedHostProfile]
    ) -> PairedHostProfile? {
        profiles.first { profile in
            profile.id.lowercased() == registration.id ||
            (registration.routeId != nil && profile.relay?.routeId == registration.routeId) ||
            stored?.encryptionKey == profile.serverPublicKeyB64
        }
    }

    private func connect(_ id: String, profile: PairedHostProfile) {
        let identity = UUID()
        let transport = factory(profile)
        let wake = CoalescingWakeSignal()
        var connection = Connection(identity: identity, profile: profile, transport: transport, wake: wake)
        connection.task = Task { [weak self] in
            var delay = 1
            while !Task.isCancelled {
                await transport.start()
                do {
                    guard let self else { break }
                    let probe = try await transport.probe()
                    try self.acceptProbe(probe, id: id, identity: identity)
                    if self.node(id)?.projection.cursor == nil {
                        let snapshot = try await transport.snapshot()
                        try self.acceptSnapshot(snapshot, probe: probe, id: id, identity: identity)
                    }
                    guard self.connections[id]?.identity == identity,
                          let cursor = self.node(id)?.projection.cursor else { break }
                    let path = await transport.path()
                    guard self.connections[id]?.identity == identity, !Task.isCancelled else { break }
                    self.updateNode(id) {
                        $0.online = true
                        switch path {
                        case .directLAN: $0.transport = .lan
                        case .tailscale: $0.transport = .tailscale
                        case .relay: $0.transport = .relay
                        case .offline: $0.transport = .offline
                        }
                    }
                    delay = 1
                    for try await frame in await transport.events(after: cursor) {
                        try Task.checkCancellation()
                        try self.apply(frame, id: id, identity: identity)
                    }
                    throw GatewayClientError.offline
                } catch {
                    if let self, self.connections[id]?.identity == identity {
                        self.markDisconnected(id, error: error)
                    }
                    await transport.stop()
                }
                if !Task.isCancelled { await wake.wait(upTo: .seconds(delay)) }
                delay = min(delay * 2, 30)
            }
            await transport.stop()
        }
        connections[id] = connection
    }

    private func disconnect(_ id: String) {
        guard let connection = connections.removeValue(forKey: id) else { return }
        connection.task?.cancel()
        connection.wake.wake()
        Task { await connection.transport.stop() }
    }

    private func markDisconnected(_ id: String, error: any Error) {
        updateNode(id) { node in
            node.online = false
            if let gatewayError = error as? GatewayClientError {
                switch gatewayError {
                case .reset: node.projection.cursor = nil
                case .unverified: node.projection = GatewayProjection(registeredKey: node.registration.publicKey)
                default: break
                }
            }
            if let hostError = error as? HostRPCError {
                switch hostError {
                case .unauthorized, .hostRefused(code: "gateway_forbidden", userMessage: _),
                     .hostRefused(code: "gateway_version_unsupported", userMessage: _):
                    node.projection = GatewayProjection(registeredKey: node.registration.publicKey)
                default: break
                }
            }
        }
    }

    private func acceptProbe(_ probe: GatewayProbe, id: String, identity: UUID) throws {
        guard let node = node(id), let connection = connections[id], connection.identity == identity else {
            throw CancellationError()
        }
        guard probe.schemaVersion == 1, probe.gatewayId == id, probe.authorityEpoch > 0,
              probe.alertSigningKey == node.registration.publicKey,
              probe.encryptionKey == connection.profile.serverPublicKeyB64,
              UUID(uuidString: probe.grantId) != nil,
              probe.leaseExpiresAt > GatewayClock.now else { throw GatewayClientError.unverified }
        let trusted = node.projection.probe
        let changed = trusted?.authorityEpoch != probe.authorityEpoch || trusted?.grantId != probe.grantId
        updateNode(id) {
            if changed { $0.projection.cursor = nil; $0.online = false }
            $0.projection.probe = probe
            $0.projection.lastUpdatedAt = GatewayClock.now
        }
    }

    private func acceptSnapshot(_ snapshot: GatewaySnapshot, probe: GatewayProbe, id: String, identity: UUID) throws {
        guard connections[id]?.identity == identity, var projection = node(id)?.projection else {
            throw CancellationError()
        }
        try projection.replace(with: snapshot, verifiedBy: probe, now: GatewayClock.now)
        updateNode(id) { $0.projection = projection }
    }

    private func apply(_ frame: GatewayFrame, id: String, identity: UUID) throws {
        guard connections[id]?.identity == identity else { throw CancellationError() }
        switch frame.type {
        case .reset:
            throw GatewayClientError.reset
        case .end:
            throw GatewayClientError.offline
        case .lease:
            guard let probe = frame.probe else { throw GatewayClientError.invalidData }
            try acceptProbe(probe, id: id, identity: identity)
            guard node(id)?.projection.cursor != nil else { throw GatewayClientError.reset }
            updateNode(id) { $0.online = true }
        case .event:
            guard let event = frame.event, var projection = node(id)?.projection else {
                throw GatewayClientError.invalidData
            }
            guard try projection.apply(event, now: GatewayClock.now) else { return }
            // Store a receipt before persisting the cursor that acknowledges it.
            if event.change.type == .commandReceipt,
               let key = event.change.clientOperationKey, let item = actions[key],
               item.gatewayId == id, item.envelope.deviceId == event.change.deviceId,
               let status = event.change.status {
                let resolution = item.attentionId.flatMap { projection.attention[$0]?.attention?.recordedResolution }
                settle(key, status: status, resolution: resolution)
            }
            if event.change.type == .commandApplied,
               let key = event.change.clientOperationKey, let item = actions[key],
               item.gatewayId == id, item.envelope.deviceId == event.change.actor?.deviceId {
                settle(key, status: .applied)
            }
            updateNode(id) { $0.projection = projection }
            if let record = event.change.record, let attention = record.attention,
               let alertId = record.attentionEventId, attention.isOpen || attention.kind == .information {
                notice?(PhoneNotice(
                    eventId: alertId, kind: .gateway,
                    freshUntil: min(attention.occurredAt + GatewayClock.alertFreshness, attention.expiresAt ?? .max)
                ))
            }
            eventApplied?(id, event)
        }
    }

    private func checkDeadlines() {
        let now = GatewayClock.now
        for node in nodes where node.online && (node.projection.probe?.leaseExpiresAt ?? 0) <= now {
            updateNode(node.id) { $0.online = false }
            let profile = connections[node.id]?.profile
            disconnect(node.id)
            if let profile { connect(node.id, profile: profile) }
        }
        for item in actions.values where !item.status.isTerminal && item.expiresAt <= now {
            settle(item.id, status: item.delivery == .unsent && item.attemptedEnqueue != true ? .expired : .outcomeUnknown)
        }
    }

    private func enqueue(_ id: String, generation current: UUID) async throws {
        guard let token, var item = actions[id], !item.status.isTerminal,
              item.expiresAt > GatewayClock.now else { return }
        item.attemptedEnqueue = true
        try setAction(item)
        let access = try await token()
        guard generation == current else { return }
        let receipt = try await api.enqueueGatewayCommand(item.envelope, token: access)
        guard generation == current else { return }
        try applyQueueReceipt(receipt, id: id)
    }

    private func applyQueueReceipt(_ receipt: GatewayQueueReceipt, id: String) throws {
        guard var item = actions[id], !item.status.isTerminal || item.status == .outcomeUnknown else { return }
        guard receipt.expiresAt == item.expiresAt, UUID(uuidString: receipt.envelopeId) != nil,
              item.envelopeId == nil || receipt.envelopeId == item.envelopeId else { throw GatewayClientError.invalidData }
        item.delivery = receipt.held ? .queued : .released
        item.envelopeId = receipt.envelopeId
        item.begun = receipt.begun
        switch receipt.disposition {
        case .cancelled: item.status = .cancelled
        case .refused, .revoked: item.status = .refused
        case .expired:
            item.status = receipt.begun != true ? .expired : .outcomeUnknown
        case .acknowledged, .completed, nil:
            // The queue acknowledges transport. The gateway stream confirms the command effect.
            break
        }
        try setAction(item)
    }

    private func validate(_ receipt: GatewayReceipt, for envelope: GatewayHeldEnvelope, accountId: String?) throws {
        guard receipt.schemaVersion == 1, receipt.clientOperationKey == envelope.clientOperationKey,
              receipt.targetGatewayId == envelope.gatewayId, receipt.expiresAt == envelope.expiresAt,
              receipt.actor.deviceId == envelope.deviceId, receipt.actor.accountId == accountId else {
            throw GatewayClientError.invalidData
        }
    }

    private func settle(_ id: String, status: GatewayCommandStatus, resolution: GatewayResolution? = nil) {
        guard var item = actions[id] else { return }
        guard !item.status.isTerminal || item.status == .outcomeUnknown else { return }
        item.status = status
        item.answeredBy = resolution?.actor?.deviceLabel ?? resolution?.actor?.deviceId
        try? setAction(item)
    }

    private func setAction(_ item: GatewayPendingAction) throws {
        guard let accountId else { throw CancellationError() }
        var replacement = cache
        replacement.actions[item.id] = item
        try store.save(replacement, accountId: accountId)
        cache = replacement
        actions = replacement.actions
    }

    private func updateNode(_ id: String, update: (inout Node) -> Void) {
        guard let index = nodes.firstIndex(where: { $0.id == id }) else { return }
        update(&nodes[index])
        cache.projections[id] = nodes[index].projection
        saveCache()
    }

    private func saveCache() {
        if let accountId {
            do { try store.save(cache, accountId: accountId) }
            catch { directoryError = GatewayClientError.persistence.localizedDescription }
        }
    }
}
