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
        var accessError: String?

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
    private(set) var routeReports: [GatewayRouteReport] = []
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
        routeReports = []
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

    func threads(on id: String, query: GatewayThreadQuery) async throws -> GatewayThreadPage {
        guard let connection = connections[id], node(id)?.online == true else { throw GatewayClientError.offline }
        let page = try await connection.transport.threads(query)
        guard connections[id]?.identity == connection.identity else { throw CancellationError() }
        guard page.items.count <= query.limit,
              page.items.allSatisfy({ $0.botId == query.botId }) else { throw GatewayClientError.invalidData }
        return page
    }

    func thread(on id: String, conversationId: String) async throws -> GatewayThread {
        guard let connection = connections[id], node(id)?.online == true else { throw GatewayClientError.offline }
        let query = GatewayThreadRequest(conversationId: conversationId)
        let thread = try await connection.transport.thread(query)
        guard connections[id]?.identity == connection.identity else { throw CancellationError() }
        guard thread.conversationId == conversationId, thread.messages.count <= query.limit,
              thread.messages.allSatisfy({ $0.text.utf16.count <= 12_000 }) else { throw GatewayClientError.invalidData }
        return thread
    }

    func settleRoute(on id: String, former: String, choice: GatewaySettleRequest.Choice) async throws {
        guard UUID(uuidString: former)?.uuidString.lowercased() == former,
              let connection = connections[id], let host = node(id), host.online,
              host.projection.probe?.formerGateways?.contains(where: {
                  $0.gatewayId == former && $0.state == .asking
              }) == true else { throw GatewayClientError.unverified }
        let probe = try await connection.transport.settle(GatewaySettleRequest(gatewayId: former, choice: choice))
        try acceptProbe(probe, id: id, identity: connection.identity)
        if node(id)?.projection.cursor == nil { recover() }
    }

    func submit(
        to gatewayId: String,
        kind: GatewayCommand.Kind,
        title: String,
        botId: String? = nil,
        text: String? = nil,
        attention: GatewayRecord? = nil,
        answer: GatewayAnswer? = nil,
        conversationId: String? = nil,
        thread: GatewayThread? = nil
    ) async throws {
        guard let node = node(gatewayId), let probe = node.projection.probe,
              let connection = connections[gatewayId], accountId != nil else {
            throw GatewayClientError.unverified
        }
        if kind == .answerDecision {
            guard let attention, let item = attention.attention,
                  node.projection.attention[item.id]?.revision == attention.revision,
                  answer?.isValid(for: item) == true else { throw GatewayClientError.unsupported }
        }
        let now = GatewayClock.now
        let expiry = min(now + GatewayClock.maximumHold - 60_000, attention?.attention?.expiresAt ?? .max)
        guard expiry > now, text.map({ !$0.isEmpty && $0.utf16.count <= 16_000 }) ?? true else {
            throw GatewayClientError.unsupported
        }
        let operationKey = UUID().uuidString.lowercased()
        var command = GatewayCommand(
            clientOperationKey: operationKey, targetGatewayId: gatewayId,
            authorityEpoch: probe.authorityEpoch, expiresAt: expiry, type: kind,
            botId: botId, instruction: kind == .startTask ? text : nil,
            attentionId: attention?.attention?.id, expectedRevision: attention?.revision, answer: answer,
            text: kind == .messageBot ? text : nil, conversationId: kind == .messageBot ? conversationId : nil
        )
        if node.online { thread?.attachActiveTurn(to: &command) }
        let envelope = try GatewaySeal.command(command, probe: probe, profile: connection.profile, now: now)
        var item = GatewayPendingAction(envelope: envelope, title: title, attentionId: command.attentionId, botId: botId, authorityEpoch: probe.authorityEpoch)
        let current = generation
        if node.online { item.delivery = .live }
        try setAction(item)
        requestsInFlight.insert(operationKey)
        defer { if generation == current { requestsInFlight.remove(operationKey) } }
        if node.online {
            do {
                let receipt = try await connection.transport.submit(GatewaySubmission(delivery: .live, command: command))
                guard generation == current else { return }
                try acceptReceipt(receipt, for: item)
                return
            } catch GatewayClientError.invalidData {
                guard generation == current else { return }
                settle(operationKey, status: .outcomeUnknown)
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
        guard item.isCancellable else { return }
        if let envelopeId = item.envelopeId {
            do {
                try await api.cancelGatewayCommand(envelopeId, token: access)
            } catch let error as CloudAPIError where error.code == "envelope_begun" {
                if generation == current, var latest = actions[id], !latest.status.isTerminal {
                    latest.begun = true
                    try setAction(latest)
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
            applyDirectory(cache.directory ?? [], profiles: savedProfiles)
            // A paired Mac can accept a locally held envelope even when account sync is unavailable.
            for action in actions.values where !action.status.isTerminal &&
                (action.delivery == .unsent || action.delivery == .forwarding) &&
                action.attemptedEnqueue != true && node(action.gatewayId)?.online == true {
                guard generation == current, !Task.isCancelled else { return }
                guard requestsInFlight.insert(action.id).inserted else { continue }
                defer { if generation == current { requestsInFlight.remove(action.id) } }
                try? await enqueue(action.id, generation: current)
            }
            guard generation == current, !Task.isCancelled else { return }
            let credentials = try await token()
            async let reports = try? api.gatewayRoutes(token: credentials)
            let registrations = try await api.listGateways(token: credentials)
            guard generation == current, !Task.isCancelled else { return }
            applyDirectory(registrations, profiles: savedProfiles)
            directoryError = nil
            let hints = await reports
            guard generation == current, !Task.isCancelled else { return }
            routeReports = hints ?? []
            for action in actions.values where !action.status.isTerminal || action.status == .outcomeUnknown {
                guard generation == current, !Task.isCancelled else { return }
                guard requestsInFlight.insert(action.id).inserted else { continue }
                defer { if generation == current { requestsInFlight.remove(action.id) } }
                if let envelopeId = action.envelopeId {
                    if let receipt = try? await api.gatewayQueueReceipt(envelopeId, token: credentials),
                       generation == current {
                        try? applyQueueReceipt(receipt, id: action.id)
                    }
                } else if action.delivery == .unsent || action.delivery == .forwarding ||
                            (action.delivery == .live && node(action.gatewayId)?.online != true) {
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
        // Local pairing and Task access do not require account delivery enrollment.
        let local = cache.projections.values.compactMap { projection -> GatewayRegistration? in
            guard let probe = projection.probe,
                  profiles.contains(where: { $0.serverPublicKeyB64 == probe.encryptionKey }),
                  !registrations.contains(where: { $0.id == probe.gatewayId }) else { return nil }
            return Self.localRegistration(probe)
        }
        for registration in registrations + local {
            guard UUID(uuidString: registration.id)?.uuidString.lowercased() == registration.id,
                  (1...160).contains(registration.displayLabel.utf16.count),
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
            let resolvedProfile = profile.map { profileForCurrentRoute($0, registration, probe: projection.probe) }
            if let connected = connections[registration.id]?.profile,
               old[registration.id]?.registration.publicKey != registration.publicKey ||
               resolvedProfile == nil ||
               connected.id != resolvedProfile?.id ||
               connected.deviceId != resolvedProfile?.deviceId ||
               connected.deviceIdentityPublicKey != resolvedProfile?.deviceIdentityPublicKey ||
               connected.serverPublicKey != resolvedProfile?.serverPublicKey ||
               connected.relay?.routeId != resolvedProfile?.relay?.routeId ||
               connected.lanEndpoints != resolvedProfile?.lanEndpoints {
                disconnect(registration.id)
            }
            let online = old[registration.id]?.online == true
                && connections[registration.id] != nil && projection.probe != nil
            let transport = online ? old[registration.id]?.transport ?? .offline : .offline
            next.append(Node(
                registration: registration, projection: projection, online: online,
                transport: transport, profileId: profile?.id, accessError: old[registration.id]?.accessError
            ))
            if old[registration.id]?.registration.reachable != true, registration.reachable {
                connections[registration.id]?.wake.wake()
            }
        }
        for id in Array(connections.keys) where !seen.contains(id) { disconnect(id) }
        cache.directory = next.map(\.registration).filter { $0.localOnly != true }
        cache.projections = Dictionary(uniqueKeysWithValues: next.map { ($0.id, $0.projection) })
        nodes = next.sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
        saveCache()
        for node in nodes where connections[node.id] == nil {
            if let profile = matchingProfile(for: node.registration, stored: node.projection.probe, in: profiles) {
                connect(node.id, profile: profileForCurrentRoute(profile, node.registration, probe: node.projection.probe))
            }
        }
        let assigned = Set(nodes.compactMap(\.profileId))
        let available = Set(profiles.map(\.id))
        for id in Array(discovery.keys) where !available.contains(id) {
            discovery.removeValue(forKey: id)?.cancel()
        }
        for profile in profiles where !assigned.contains(profile.id) { discover(profile) }
    }

    private static func localRegistration(_ probe: GatewayProbe) -> GatewayRegistration {
        GatewayRegistration(
            gatewayId: probe.gatewayId, publicKey: probe.alertSigningKey, displayLabel: probe.displayName,
            reachable: false, routeId: nil, lastSeenAt: nil, leaseUntil: nil, localOnly: true
        )
    }

    private func profileForCurrentRoute(
        _ saved: PairedHostProfile, _ registration: GatewayRegistration, probe: GatewayProbe?
    ) -> PairedHostProfile {
        var profile = saved
        if let probe, probe.encryptionKey == saved.serverPublicKeyB64 {
            let routes = (probe.directEndpoints ?? []) + [probe.linkEndpoint].compactMap { $0 }
            for route in routes.prefix(9) {
                guard let url = URL(string: route), url.user == nil, url.password == nil,
                      PairingEndpointClassifier.isConnectableWebSocketURL(url),
                      !profile.lanEndpoints.contains(url) else { continue }
                profile.lanEndpoints.append(url)
            }
        }
        guard let relay = saved.relay, !relay.isMobileRelay, let route = registration.activeRoute, route != relay.routeId,
              registration.reachableTransports?.contains("privateMode") != false,
              KnotportRelayRoute.routeIdData(fromHex: route) != nil else { return profile }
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
            let probe: GatewayProbe?
            do {
                probe = try await transport.probe()
            } catch {
                probe = nil
                if let self, self.generation == current, !Task.isCancelled,
                   let hostError = error as? HostRPCError {
                    switch hostError {
                    case .hostRefused(code: "gateway_version_unsupported", userMessage: _):
                        self.directoryError = "Update Knotport on this iPhone and Mac to use the same gateway version."
                    case .hostRefused(code: "gateway_forbidden", userMessage: _):
                        self.directoryError = "Turn on Task access for this iPhone in Mobile settings on your Mac."
                    default: break
                    }
                }
            }
            await transport.stop()
            guard let self, self.generation == current, !Task.isCancelled else { return }
            self.discovery[profile.id] = nil
            guard let probe, probe.isSupported, probe.encryptionKey == profile.serverPublicKeyB64,
                  self.connections[probe.gatewayId] == nil else { return }
            if self.node(probe.gatewayId) == nil {
                self.nodes.append(Node(
                    registration: Self.localRegistration(probe),
                    projection: GatewayProjection(registeredKey: probe.alertSigningKey)
                ))
                self.nodes.sort { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
            }
            guard let node = self.node(probe.gatewayId),
                  probe.alertSigningKey == node.registration.publicKey else { return }
            self.updateNode(node.id) {
                $0.profileId = profile.id
                // Keep discovery and the next directory refresh bound to the same authenticated host.
                if $0.projection.probe == nil { $0.projection.probe = probe }
            }
            self.connect(node.id, profile: self.profileForCurrentRoute(profile, node.registration, probe: probe))
        }
    }

    private func matchingProfile(
        for registration: GatewayRegistration, stored: GatewayProbe?, in profiles: [PairedHostProfile]
    ) -> PairedHostProfile? {
        profiles.first { profile in
            if let stored { return stored.encryptionKey == profile.serverPublicKeyB64 }
            return profile.id.lowercased() == registration.id ||
                (registration.activeRoute != nil && profile.relay?.routeId == registration.activeRoute)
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
                    if self.node(id)?.projection.cursor == nil || self.node(id)?.projection.needsSnapshot == true {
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
                    self.wakeDirectory()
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
                case .reset: node.projection.needsSnapshot = true
                case .unverified: node.projection = GatewayProjection(registeredKey: node.registration.publicKey)
                default: break
                }
            }
            if let hostError = error as? HostRPCError {
                switch hostError {
                case .hostRefused(code: "gateway_version_unsupported", userMessage: _):
                    node.accessError = "Update Knotport on this iPhone and Mac to use the same gateway version."
                    node.projection = GatewayProjection(registeredKey: node.registration.publicKey)
                case .unauthorized, .hostRefused(code: "gateway_forbidden", userMessage: _):
                    node.accessError = "Check Task access for this iPhone in Mobile settings on your Mac."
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
        guard probe.isSupported, probe.gatewayId == id,
              probe.alertSigningKey == node.registration.publicKey,
              probe.encryptionKey == connection.profile.serverPublicKeyB64 else { throw GatewayClientError.unverified }
        let trusted = node.projection.probe
        let changed = trusted?.authorityEpoch != probe.authorityEpoch || trusted?.grantId != probe.grantId
        updateNode(id) {
            $0.accessError = nil
            if changed {
                $0.projection = GatewayProjection(registeredKey: node.registration.publicKey)
                $0.online = false
            }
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
                settle(key, status: status, resolution: resolution, resourceId: event.change.resourceId)
            }
            if event.change.type == .commandApplied,
               let key = event.change.clientOperationKey, let item = actions[key],
               item.gatewayId == id, item.envelope.deviceId == event.change.actor?.deviceId {
                settle(key, status: .applied, resourceId: event.change.resourceId)
            }
            updateNode(id) { $0.projection = projection }
            if let record = event.change.record, let attention = record.attention,
               let alertId = record.attentionEventId, let deadline = attention.alertDeadline {
                notice?(PhoneNotice(
                    eventId: alertId, kind: .gateway,
                    freshUntil: deadline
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
        guard let destination = node(item.gatewayId), let probe = destination.projection.probe,
              let paired = connections[item.gatewayId] else { return }
        guard probe.grantId.lowercased() == item.envelope.grantId,
              item.authorityEpoch == probe.authorityEpoch,
              paired.profile.deviceId == item.envelope.deviceId else {
            settle(id, status: item.attemptedEnqueue == true || item.delivery != .unsent ? .outcomeUnknown : .refused)
            return
        }
        if destination.online, item.attemptedEnqueue != true {
            item.delivery = .live
            try setAction(item)
            do {
                let response = try await paired.transport.submit(GatewaySubmission(delivery: .held, envelope: item.envelope))
                guard generation == current else { return }
                try acceptReceipt(response, for: item)
            } catch {
                guard generation == current else { return }
                // Preserve the same sealed operation for reconciliation after a lost reply.
                settle(id, status: .outcomeUnknown)
            }
            return
        }
        if item.attemptedEnqueue != true, let alternate = nodes.first(where: {
            $0.id != item.gatewayId && $0.online && $0.projection.probe?.gatewayKind == "cloud" &&
            $0.projection.probe?.forwardingGatewayId == item.gatewayId
        }), let connection = connections[alternate.id] {
            // A forwarded packet has no phone queue ID and cannot be cancelled locally.
            item.delivery = .forwarding
            try setAction(item)
            let receipt = try await connection.transport.forward(GatewayForwardRequest(envelope: item.envelope))
            guard generation == current else { return }
            guard receipt.targetGatewayId == item.gatewayId, receipt.clientOperationKey == item.id,
                  receipt.expiresAt == item.expiresAt else { throw GatewayClientError.invalidData }
            if var latest = actions[id], !latest.status.isTerminal {
                latest.delivery = .released
                try setAction(latest)
            }
            if receipt.status == .reconcile { recover() }
            return
        }
        guard destination.registration.localOnly != true, item.delivery != .forwarding else { return }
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

    private func acceptReceipt(_ receipt: GatewayReceipt, for item: GatewayPendingAction) throws {
        let envelope = item.envelope
        guard receipt.schemaVersion == 1, receipt.authorityEpoch == item.authorityEpoch, receipt.clientOperationKey == envelope.clientOperationKey,
              receipt.targetGatewayId == envelope.gatewayId, receipt.expiresAt == envelope.expiresAt,
              receipt.actor.deviceId == envelope.deviceId,
              receipt.actor.accountId == accountId || receipt.actor.accountId == "local-owner:\(envelope.gatewayId)" else {
            throw GatewayClientError.invalidData
        }
        settle(item.id, status: receipt.status, resolution: receipt.resolution,
               resourceId: receipt.resourceId, guidance: receipt.guidance)
    }

    private func settle(
        _ id: String, status: GatewayCommandStatus, resolution: GatewayResolution? = nil,
        resourceId: String? = nil, guidance: String? = nil
    ) {
        guard var item = actions[id] else { return }
        guard !item.status.isTerminal || item.status == .outcomeUnknown else { return }
        item.status = status
        item.resourceId = resourceId
        item.guidance = guidance
        item.answeredBy = resolution?.actor?.deviceLabel ?? resolution?.actor?.deviceId
        do { try setAction(item) }
        catch {
            // Keep the result with its cursor so the next cache write cannot skip the receipt.
            cache.actions[id] = item
            actions = cache.actions
            directoryError = GatewayClientError.persistence.localizedDescription
        }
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
