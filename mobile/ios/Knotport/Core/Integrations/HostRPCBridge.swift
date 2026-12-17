import CryptoKit
import Foundation
import KnotportHostRPC
import SwiftUI

enum MacNodeTransport: String, Codable, Hashable, Sendable {
    case lan = "LAN"
    case tailscale = "Tailscale"
    case relay = "Relay"
    case offline = "Offline"

    var pillTitle: String {
        "Mac · \(rawValue)"
    }

    var systemImage: String {
        switch self {
        case .lan: "wifi"
        case .tailscale: "network"
        case .relay: "cloud"
        case .offline: "bolt.slash"
        }
    }

    var tintColor: Color {
        switch self {
        case .lan: KnotportTheme.statusActive
        case .tailscale: KnotportTheme.privateBadge
        case .relay: KnotportTheme.signalBlue
        case .offline: .secondary
        }
    }
}

enum HostCommandDeliveryState: String, Codable, Hashable, Sendable {
    case sent
    case queuedOffline
    case deliveryAmbiguous

    init(packageStatus: BotCommandDeliveryStatus) {
        switch packageStatus {
        case .sent: self = .sent
        case .queuedOffline: self = .queuedOffline
        case .deliveryAmbiguous: self = .deliveryAmbiguous
        }
    }
}

struct ParsedPairingPreview: Equatable, Sendable {
    let hostId: String
    let displayName: String
    let lanEndpointCount: Int
    let hasRelay: Bool
    let endpointSummary: String
}

struct PairedMacNode: Identifiable, Hashable, Sendable {
    let id: String
    let name: String
    let transport: MacNodeTransport
    let latencyMs: Int?
    let runningWorkersCount: Int
    let lastHeartbeatLabel: String
    var endpointDisplay: String? = nil
    var providerFailoverEnabled: Bool? = nil
    var activeProviderLabel: String? = nil
    var fallbackProviders: [String] = []
    var pendingCommandsCount: Int = 0
}

struct HostBotChatEntry: Identifiable, Hashable, Sendable {
    let id: String
    let senderIsOwner: Bool
    let senderLabel: String
    let text: String
    let createdAt: Date
    let isQueuedOffline: Bool
    var isWorkerMessage: Bool = false
}

struct HostActiveWorkerSnapshot: Identifiable, Hashable, Sendable {
    let id: String
    let botId: String?
    let title: String
    let agent: String
    let statusLabel: String
    let summary: String
    let isNeedsYou: Bool
}

struct HostBotDetailSnapshot: Equatable, Sendable {
    let messages: [HostBotChatEntry]
    let items: [BotWorkspaceItem]
    let files: [Knotport.BotFileEntry]
    let decisions: [BotDecisionCard]
}

struct HostRPCBotState: Equatable, Sendable {
    let node: PairedMacNode?
    let bots: [Knotport.BotSummary]
    let decisions: [BotDecisionCard]
    let activeWorkers: [HostActiveWorkerSnapshot]
    let providerFailoverEnabled: Bool?
    let activeProviderLabel: String?
    let fallbackProviders: [String]
    let pendingCommandCount: Int
}

/// Live integration seam backed by the `KnotportHostRPC` Swift package.
protocol KnotportHostRPCBridge: Sendable {
    func start() async
    func stop() async
    func handleAppDidBecomeActive() async
    func currentPairedNode() async -> PairedMacNode?
    func listSavedHosts() async -> [PairedMacNode]
    func selectHost(id: String) async throws -> PairedMacNode
    func reconnectPairedNode() async throws -> PairedMacNode
    func pairMac(pairingToken: String) async throws -> PairedMacNode
    func connectDirectHost(
        endpointInput: String,
        displayName: String?,
        pairingCodeOrToken: String?
    ) async throws -> PairedMacNode
    func unpairMac() async throws
    func refreshHostState() async throws -> HostRPCBotState
    func fetchBotDetail(botId: String) async throws -> HostBotDetailSnapshot
    func sendBotMessage(botId: String, text: String) async throws -> HostCommandDeliveryState
    func replyToBotDecision(
        botId: String,
        decisionId: String,
        optionId: String,
        optionIndex: Int?,
        customReply: String?,
        questionId: String?
    ) async throws -> HostCommandDeliveryState
    func pendingCommandCount() async -> Int
    func flushPendingCommands() async -> Int
    nonisolated func validatePairingURI(_ raw: String) throws -> ParsedPairingPreview
    nonisolated func validateDirectEndpoint(_ raw: String) -> (url: URL, kind: PairingEndpointKind)?
    func transportUpdates() async -> AsyncStream<PairedMacNode?>
}

/// Production and preview adapter wrapping `PairingCodeParser`, `PairedHostStore`,
/// `HostTransportSupervisor`, `KnotportHostRPCClient`, and `PendingBotCommandQueue`.
actor LiveHostRPCBridge: KnotportHostRPCBridge {
    private let parser = PairingCodeParser()
    private let hostStore: any PairedHostStore
    private let offlineQueue: PendingBotCommandQueue
    private let transportFactory: @Sendable () -> any WebSocketTransport
    private let transportConfiguration: HostTransportConfiguration
    private let isPreviewMode: Bool
    private let useSimulatedPreviewTransport: Bool

    private var activeProfile: PairedHostProfile?
    private var supervisor: HostTransportSupervisor?
    private var rpcClient: KnotportHostRPCClient?
    private var stateObserverTask: Task<Void, Never>?

    private var latestSnapshot: HostTransportSnapshot?
    private var lastHostSnapshot: HostSnapshot?
    private var lastActiveWorkers: [ActiveWorkerSummary] = []
    private var lastLatencyMs: Int?
    private var subscribers: [UUID: AsyncStream<PairedMacNode?>.Continuation] = [:]

    init(
        environment: KnotportAppEnvironment = .current,
        previewMode: Bool = false
    ) {
        self.isPreviewMode = previewMode
        self.useSimulatedPreviewTransport = previewMode
        self.transportFactory = { URLSessionWebSocketTransport() }
        self.transportConfiguration = HostTransportConfiguration()

        if previewMode {
            self.hostStore = InMemoryPairedHostStore(initialHosts: Self.makePreviewHostProfiles())
            self.offlineQueue = PendingBotCommandQueue(store: InMemoryPendingBotCommandStore())
        } else {
            #if DEV && targetEnvironment(simulator)
            if environment.cloudBaseURL.host() == "127.0.0.1",
               ProcessInfo.processInfo.environment["KNOTPORT_CONTRACT_PAIRINGS"] != nil {
                self.hostStore = InMemoryPairedHostStore()
            } else {
                self.hostStore = KeychainPairedHostStore(service: "\(environment.keychainService).paired-hosts")
            }
            #else
            self.hostStore = KeychainPairedHostStore(service: "\(environment.keychainService).paired-hosts")
            #endif
            let queueURL = Self.defaultOfflineQueueURL(for: environment)
            self.offlineQueue = PendingBotCommandQueue(store: FilePendingBotCommandStore(fileURL: queueURL))
        }
    }

    init(
        hostStore: any PairedHostStore,
        offlineQueue: PendingBotCommandQueue = PendingBotCommandQueue(),
        transportFactory: @escaping @Sendable () -> any WebSocketTransport = { URLSessionWebSocketTransport() },
        transportConfiguration: HostTransportConfiguration = HostTransportConfiguration(),
        previewMode: Bool = false,
        useSimulatedPreviewTransport: Bool = false
    ) {
        self.hostStore = hostStore
        self.offlineQueue = offlineQueue
        self.transportFactory = transportFactory
        self.transportConfiguration = transportConfiguration
        self.isPreviewMode = previewMode
        self.useSimulatedPreviewTransport = useSimulatedPreviewTransport
    }

    // MARK: - Lifecycle

    func start() async {
        guard activeProfile == nil else { return }
        guard let hosts = try? await hostStore.listHosts(),
              let initialProfile = preferredInitialProfile(from: hosts)
        else {
            publishNodeUpdate(nil)
            return
        }
        await attachProfile(initialProfile, shouldStartSupervisor: !useSimulatedPreviewTransport)
    }

    private func preferredInitialProfile(from hosts: [PairedHostProfile]) -> PairedHostProfile? {
        guard !hosts.isEmpty else { return nil }
        if useSimulatedPreviewTransport,
           KnotportAppEnvironment.isPreviewTailscaleEnabled,
           let tailscaleHost = hosts.first(where: { profile in
               profile.lanEndpoints.contains { PairingEndpointClassifier.classifyEndpoint($0) == .tailscale }
           })
        {
            return tailscaleHost
        }
        return useSimulatedPreviewTransport ? hosts.first : hosts.last
    }

    func stop() async {
        stateObserverTask?.cancel()
        stateObserverTask = nil
        if let rpcClient {
            await rpcClient.stopAutoFlush()
        }
        if let supervisor {
            await supervisor.stop()
        }
        rpcClient = nil
        supervisor = nil
    }

    func handleAppDidBecomeActive() async {
        guard !useSimulatedPreviewTransport else { return }
        if supervisor == nil {
            await start()
            return
        }
        await supervisor?.onAppDidBecomeActive()
        if let snapshot = await supervisor?.currentSnapshot() {
            latestSnapshot = snapshot
            await publishCurrentNode()
        }
    }

    func transportUpdates() async -> AsyncStream<PairedMacNode?> {
        let id = UUID()
        let initial = await currentPairedNode()
        return AsyncStream { continuation in
            continuation.yield(initial)
            self.subscribers[id] = continuation
            continuation.onTermination = { [weak self] _ in
                Task { await self?.removeSubscriber(id) }
            }
        }
    }

    // MARK: - Pairing

    nonisolated func validatePairingURI(_ raw: String) throws -> ParsedPairingPreview {
        let offer = try parser.parse(raw)
        let tailscaleCount = offer.lanEndpoints.count { PairingEndpointClassifier.classifyEndpoint($0) == .tailscale }
        let lanCount = offer.lanEndpoints.count - tailscaleCount
        var parts: [String] = []
        if tailscaleCount > 0 {
            parts.append("\(tailscaleCount) Tailscale")
        }
        if lanCount > 0 {
            parts.append("\(lanCount) LAN")
        }
        if offer.relay != nil {
            parts.append("Relay ready")
        }
        return ParsedPairingPreview(
            hostId: offer.hostId,
            displayName: offer.displayName,
            lanEndpointCount: offer.lanEndpoints.count,
            hasRelay: offer.relay != nil,
            endpointSummary: parts.isEmpty ? "Direct host" : parts.joined(separator: " · ")
        )
    }

    nonisolated func validateDirectEndpoint(_ raw: String) -> (url: URL, kind: PairingEndpointKind)? {
        guard let url = PairingEndpointClassifier.normalizeDirectEndpointInput(raw) else {
            return nil
        }
        let kind = PairingEndpointClassifier.classifyEndpoint(url)
        return (url, kind)
    }

    func currentPairedNode() async -> PairedMacNode? {
        if activeProfile == nil {
            if let hosts = try? await hostStore.listHosts(),
               let stored = preferredInitialProfile(from: hosts)
            {
                await attachProfile(stored, shouldStartSupervisor: false)
            }
        }
        guard let profile = activeProfile else { return nil }
        return await buildPairedMacNode(for: profile)
    }

    func listSavedHosts() async -> [PairedMacNode] {
        guard let hosts = try? await hostStore.listHosts() else { return [] }
        var nodes: [PairedMacNode] = []
        nodes.reserveCapacity(hosts.count)
        for profile in hosts {
            if profile.id == activeProfile?.id {
                nodes.append(await buildPairedMacNode(for: profile))
            } else {
                nodes.append(Self.buildSavedHostSummary(for: profile))
            }
        }
        return nodes
    }

    func selectHost(id: String) async throws -> PairedMacNode {
        guard let profile = try await hostStore.host(id: id) else {
            throw HostRPCError.hostOffline(reason: "Saved Mac host not found.")
        }
        await attachProfile(profile, shouldStartSupervisor: !useSimulatedPreviewTransport)
        let node = await buildPairedMacNode(for: profile)
        publishNodeUpdate(node)
        return node
    }

    func connectDirectHost(
        endpointInput: String,
        displayName: String?,
        pairingCodeOrToken: String?
    ) async throws -> PairedMacNode {
        guard let url = PairingEndpointClassifier.normalizeDirectEndpointInput(endpointInput) else {
            throw HostRPCError.invalidRequest("Enter a valid LAN or Tailscale WebSocket address.")
        }

        let profile: PairedHostProfile
        if let code = pairingCodeOrToken?.trimmingCharacters(in: .whitespacesAndNewlines),
           !code.isEmpty,
           let parsedOffer = try? parser.parse(code)
        {
            var mergedEndpoints = [url]
            for ep in parsedOffer.lanEndpoints where ep != url {
                mergedEndpoints.append(ep)
            }
            var base = PairedHostProfile.fromOffer(parsedOffer)
            base.lanEndpoints = mergedEndpoints
            if let displayName, !displayName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                base.displayName = displayName.trimmingCharacters(in: .whitespacesAndNewlines)
            }
            profile = base
        } else {
            profile = PairedHostProfile.directManual(
                endpoint: url,
                displayName: displayName,
                deviceToken: pairingCodeOrToken
            )
        }

        try await hostStore.saveHost(profile)
        await attachProfile(profile, shouldStartSupervisor: !useSimulatedPreviewTransport)
        let node = await buildPairedMacNode(for: profile)
        publishNodeUpdate(node)
        return node
    }

    func reconnectPairedNode() async throws -> PairedMacNode {
        if activeProfile == nil {
            guard let stored = try await hostStore.listHosts().last else {
                throw HostRPCError.hostOffline(reason: "No paired Mac configured.")
            }
            await attachProfile(stored, shouldStartSupervisor: !useSimulatedPreviewTransport)
        }
        guard let profile = activeProfile else {
            throw HostRPCError.hostOffline(reason: "No paired Mac configured.")
        }

        if useSimulatedPreviewTransport {
            let node = await buildPairedMacNode(for: profile)
            publishNodeUpdate(node)
            return node
        }

        let startedAt = ContinuousClock.now
        if supervisor == nil || rpcClient == nil {
            await attachProfile(profile, shouldStartSupervisor: true)
        } else if let supervisor {
            await rpcClient?.stopAutoFlush()
            await supervisor.stop()
            await supervisor.start()
            _ = await supervisor.triggerDirectUpgradeProbe()
            latestSnapshot = await supervisor.currentSnapshot()
            if latestSnapshot?.isConnected == true {
                let elapsed = ContinuousClock.now - startedAt
                lastLatencyMs = max(1, Int(Self.milliseconds(from: elapsed)))
                _ = await rpcClient?.flushPendingCommands()
            }
            await rpcClient?.startAutoFlush()
        }

        if latestSnapshot?.isConnected == true, lastLatencyMs == nil {
            let elapsed = ContinuousClock.now - startedAt
            lastLatencyMs = max(1, Int(Self.milliseconds(from: elapsed)))
        }

        let node = await buildPairedMacNode(for: profile)
        publishNodeUpdate(node)
        return node
    }

    func pairMac(pairingToken: String) async throws -> PairedMacNode {
        let offer = try parser.parse(pairingToken)
        let profile = PairedHostProfile.fromOffer(offer)
        try await hostStore.saveHost(profile)
        await attachProfile(profile, shouldStartSupervisor: !useSimulatedPreviewTransport)
        let node = await buildPairedMacNode(for: profile)
        publishNodeUpdate(node)
        return node
    }

    func gatewayProfiles(accountId: String) async throws -> [PairedHostProfile] {
        try await hostStore.listHosts().filter { $0.ownerAccountId == accountId && $0.deviceToken == nil }
    }

    func pairGateway(
        code: String,
        accountId: String,
        installationKey: Curve25519.Signing.PrivateKey,
        directEndpoint: URL? = nil
    ) async throws -> PairedHostProfile {
        let offer = try parser.parse(code)
        guard offer.scope == .mobile else { throw GatewayClientError.unverified }
        var temporary = PairedHostProfile.fromOffer(
            offer,
            identityKey: installationKey,
            clientEndpointId: "person:\(accountId):\(installationKey.publicKey.rawRepresentation.base64URL)"
        )
        if let directEndpoint {
            temporary.lanEndpoints = [directEndpoint] + temporary.lanEndpoints.filter { $0 != directEndpoint }
        }
        var profile = temporary
        let pairingConnection = HostTransportSupervisor(
            profile: temporary,
            transport: transportFactory(),
            configuration: transportConfiguration,
            registeringDeviceKey: true
        )
        await pairingConnection.start()
        do {
            if let relay = temporary.relay, relay.isMobileRelay {
                profile.relay = try await pairingConnection.provisionMobileRelay(relay)
            }
            profile.deviceId = try await pairingConnection.registerPairedDeviceKey(label: "iPhone")
        } catch {
            await pairingConnection.stop()
            throw error
        }
        await pairingConnection.stop()
        profile.deviceToken = nil
        profile.ownerAccountId = accountId
        profile.clientEndpointId = "person:\(accountId):\(profile.deviceId)"
        try await hostStore.saveHost(profile)
        return profile
    }

    func forgetGatewayProfile(id: String, accountId: String) async throws {
        guard let profile = try await hostStore.host(id: id), profile.ownerAccountId == accountId else { return }
        try await hostStore.removeHost(id: id)
    }

    func unpairMac() async throws {
        await stop()
        if let profile = activeProfile {
            try await hostStore.removeHost(id: profile.id)
        }
        activeProfile = nil
        latestSnapshot = nil
        lastHostSnapshot = nil
        lastActiveWorkers = []
        lastLatencyMs = nil
        publishNodeUpdate(nil)
    }

    // MARK: - Live RPC Operations

    func refreshHostState() async throws -> HostRPCBotState {
        let queuedCount = await offlineQueue.count()
        if useSimulatedPreviewTransport {
            let node = await currentPairedNode()
            return HostRPCBotState(
                node: node,
                bots: PreviewData.makeBots(),
                decisions: PreviewData.makeBotDecisions(),
                activeWorkers: Self.makePreviewWorkers(),
                providerFailoverEnabled: true,
                activeProviderLabel: "Claude Opus",
                fallbackProviders: ["Codex", "Gemini"],
                pendingCommandCount: queuedCount
            )
        }

        guard let rpcClient else {
            throw HostRPCError.hostOffline(reason: "No paired Mac is connected.")
        }

        let startedAt = ContinuousClock.now
        let snapshot = try await rpcClient.fetchHostSnapshot()
        let elapsed = ContinuousClock.now - startedAt
        lastLatencyMs = max(1, Int(Self.milliseconds(from: elapsed)))
        lastHostSnapshot = snapshot

        async let fetchedBotsTask = rpcClient.listBots()
        async let fetchedWorkersTask = (try? rpcClient.listActiveWorkers()) ?? []

        let packageBots = try await fetchedBotsTask
        let packageWorkers = await fetchedWorkersTask
        lastActiveWorkers = packageWorkers

        var mappedBots: [Knotport.BotSummary] = []
        var allDecisions: [BotDecisionCard] = []

        for pkgBot in packageBots {
            let workerForBot = packageWorkers.first { $0.botId == pkgBot.id }
            let itemPage = try? await rpcClient.listBotItems(botId: pkgBot.id)
            let files = (try? await rpcClient.listBotFiles(botId: pkgBot.id)) ?? []

            let botDecisions = (itemPage?.openItems ?? [])
                .filter(\.needsOwnerDecision)
                .map { Self.mapDecisionCard(item: $0, bot: pkgBot) }
            allDecisions.append(contentsOf: botDecisions)

            let mappedItems = (itemPage?.openItems ?? []).map(Self.mapWorkspaceItem)
            let mappedFiles = files.map(Self.mapFileEntry)
            mappedBots.append(
                Self.mapBotSummary(
                    pkgBot,
                    worker: workerForBot,
                    hostOnline: !snapshot.connectionPath.isOffline,
                    items: mappedItems,
                    files: mappedFiles
                )
            )
        }

        let mappedWorkers = packageWorkers.map(Self.mapWorkerSnapshot)
        let node = await currentPairedNode()
        publishNodeUpdate(node)

        return HostRPCBotState(
            node: node,
            bots: mappedBots,
            decisions: allDecisions,
            activeWorkers: mappedWorkers,
            providerFailoverEnabled: snapshot.autoFailover?.enabled,
            activeProviderLabel: snapshot.autoFailover?.activeProvider,
            fallbackProviders: snapshot.autoFailover?.fallbackProviders ?? [],
            pendingCommandCount: await offlineQueue.count()
        )
    }

    func fetchBotDetail(botId: String) async throws -> HostBotDetailSnapshot {
        if useSimulatedPreviewTransport {
            let previewBot = PreviewData.makeBots().first { $0.id == botId }
            let previewDecisions = PreviewData.makeBotDecisions().filter { $0.botId == botId }
            return HostBotDetailSnapshot(
                messages: [
                    HostBotChatEntry(
                        id: "bot-welcome-\(botId)",
                        senderIsOwner: false,
                        senderLabel: previewBot?.name ?? "Bot",
                        text: previewBot?.activeWorkerSummary ?? "Ready on your paired Mac.",
                        createdAt: Date().addingTimeInterval(-120),
                        isQueuedOffline: false
                    )
                ],
                items: previewBot?.items ?? [],
                files: previewBot?.files ?? [],
                decisions: previewDecisions
            )
        }

        guard let rpcClient else {
            throw HostRPCError.hostOffline(reason: "No paired Mac is connected.")
        }

        async let historyTask = rpcClient.fetchBotChatHistory(botId: botId)
        async let itemsTask = rpcClient.listBotItems(botId: botId)
        async let filesTask = rpcClient.listBotFiles(botId: botId)

        let history = try await historyTask
        let itemPage = try await itemsTask
        let files = (try? await filesTask) ?? []

        let mappedMessages = history.messages.map { msg in
            HostBotChatEntry(
                id: msg.id,
                senderIsOwner: msg.sender == .owner,
                senderLabel: msg.sender == .owner ? "You" : (msg.sender == .worker ? "Worker" : "Bot"),
                text: msg.text,
                createdAt: msg.createdAt,
                isQueuedOffline: false,
                isWorkerMessage: msg.sender == .worker
            )
        }
        let mappedItems = itemPage.openItems.map(Self.mapWorkspaceItem)
        let mappedFiles = files.map(Self.mapFileEntry)
        let stubBot = KnotportHostRPC.BotSummary(id: botId, name: "Bot")
        let decisions = itemPage.openItems
            .filter(\.needsOwnerDecision)
            .map { Self.mapDecisionCard(item: $0, bot: stubBot) }

        return HostBotDetailSnapshot(
            messages: mappedMessages,
            items: mappedItems,
            files: mappedFiles,
            decisions: decisions
        )
    }

    func sendBotMessage(botId: String, text: String) async throws -> HostCommandDeliveryState {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            throw HostRPCError.invalidRequest("Enter a message before sending.")
        }

        if useSimulatedPreviewTransport {
            return .sent
        }

        guard let rpcClient else {
            let hostId = activeProfile?.id ?? "unpaired-mac"
            let command = PendingBotCommand(
                hostId: hostId,
                kind: .sendBotMessage(botId: botId, text: trimmed, attachments: [])
            )
            try await offlineQueue.enqueue(command)
            await publishCurrentNode()
            return .queuedOffline
        }

        let receipt = try await rpcClient.sendBotMessage(
            botId: botId,
            text: trimmed,
            queueIfOffline: true
        )
        await publishCurrentNode()
        return HostCommandDeliveryState(packageStatus: receipt.status)
    }

    func replyToBotDecision(
        botId: String,
        decisionId: String,
        optionId: String,
        optionIndex: Int? = nil,
        customReply: String? = nil,
        questionId: String? = nil
    ) async throws -> HostCommandDeliveryState {
        if useSimulatedPreviewTransport {
            return .sent
        }

        let resolvedIndex = optionIndex ?? Int(optionId)
        let resolvedReply = customReply ?? (resolvedIndex == nil ? optionId : nil)

        guard let rpcClient else {
            let hostId = activeProfile?.id ?? "unpaired-mac"
            let command = PendingBotCommand(
                hostId: hostId,
                kind: .submitItemDecision(
                    itemId: decisionId,
                    optionIndex: resolvedIndex,
                    customReply: resolvedReply,
                    questionId: questionId
                )
            )
            try await offlineQueue.enqueue(command)
            await publishCurrentNode()
            return .queuedOffline
        }

        let receipt = try await rpcClient.submitItemDecision(
            itemId: decisionId,
            optionIndex: resolvedIndex,
            customReply: resolvedReply,
            questionId: questionId,
            queueIfOffline: true
        )
        await publishCurrentNode()
        return HostCommandDeliveryState(packageStatus: receipt.status)
    }

    func pendingCommandCount() async -> Int {
        await offlineQueue.count()
    }

    func flushPendingCommands() async -> Int {
        guard let rpcClient else { return 0 }
        let report = await rpcClient.flushPendingCommands()
        await publishCurrentNode()
        return report.flushedIds.count
    }

    // MARK: - Internal Helpers

    private func attachProfile(_ profile: PairedHostProfile, shouldStartSupervisor: Bool) async {
        await stop()
        activeProfile = profile

        let transport = transportFactory()
        let newSupervisor = HostTransportSupervisor(
            profile: profile,
            transport: transport,
            configuration: transportConfiguration
        )
        let newClient = KnotportHostRPCClient(
            supervisor: newSupervisor,
            offlineQueue: offlineQueue
        )

        supervisor = newSupervisor
        rpcClient = newClient
        latestSnapshot = await newSupervisor.currentSnapshot()

        if shouldStartSupervisor {
            stateObserverTask = Task { [weak self] in
                let stream = await newSupervisor.stateStream()
                for await snapshot in stream {
                    await self?.handleTransportSnapshot(snapshot)
                }
            }
            await newSupervisor.start()
            latestSnapshot = await newSupervisor.currentSnapshot()
            if latestSnapshot?.isConnected == true {
                _ = await newClient.flushPendingCommands()
            }
            await newClient.startAutoFlush()
        }
    }

    private func handleTransportSnapshot(_ snapshot: HostTransportSnapshot) async {
        latestSnapshot = snapshot
        await publishCurrentNode()
    }

    private func publishCurrentNode() async {
        guard let profile = activeProfile else {
            publishNodeUpdate(nil)
            return
        }
        let node = await buildPairedMacNode(for: profile)
        publishNodeUpdate(node)
    }

    private func publishNodeUpdate(_ node: PairedMacNode?) {
        for continuation in subscribers.values {
            continuation.yield(node)
        }
    }

    private func removeSubscriber(_ id: UUID) {
        subscribers.removeValue(forKey: id)
    }

    private func buildPairedMacNode(for profile: PairedHostProfile) async -> PairedMacNode {
        let queuedCount = await offlineQueue.count()
        let primaryEndpointDisplay = profile.lanEndpoints.first.map(Self.displayEndpoint)
        if useSimulatedPreviewTransport {
            let previewTransport: MacNodeTransport = Self.classifiedDirectTransport(for: profile)
            return PairedMacNode(
                id: profile.id,
                name: profile.displayName,
                transport: previewTransport,
                latencyMs: previewTransport == .tailscale ? 14 : 6,
                runningWorkersCount: 2,
                lastHeartbeatLabel: "Just now",
                endpointDisplay: primaryEndpointDisplay,
                providerFailoverEnabled: true,
                activeProviderLabel: "Claude Opus",
                fallbackProviders: ["Codex", "Gemini"],
                pendingCommandsCount: queuedCount
            )
        }

        let transport: MacNodeTransport
        var activeEndpointDisplay = primaryEndpointDisplay
        if let snapshot = latestSnapshot {
            if snapshot.isConnected {
                switch snapshot.path {
                case .directLAN(let url):
                    transport = .lan
                    activeEndpointDisplay = Self.displayEndpoint(url)
                case .tailscale(let url):
                    transport = .tailscale
                    activeEndpointDisplay = Self.displayEndpoint(url)
                case .relay(let url, _):
                    transport = .relay
                    activeEndpointDisplay = Self.displayEndpoint(url)
                case .offline:
                    transport = .offline
                }
            } else {
                transport = .offline
            }
        } else {
            transport = .offline
        }

        let activeWorkersCount = lastActiveWorkers.filter {
            $0.state == .working || $0.state == .needsYou
        }.count

        let heartbeatLabel: String
        if let activity = latestSnapshot?.lastActivityAt {
            heartbeatLabel = Self.relativeTimestamp(activity)
        } else if transport == .offline {
            heartbeatLabel = "Offline"
        } else {
            heartbeatLabel = "Just now"
        }

        return PairedMacNode(
            id: profile.id,
            name: lastHostSnapshot?.machineName ?? profile.displayName,
            transport: transport,
            latencyMs: transport == .offline ? nil : lastLatencyMs,
            runningWorkersCount: activeWorkersCount,
            lastHeartbeatLabel: heartbeatLabel,
            endpointDisplay: activeEndpointDisplay,
            providerFailoverEnabled: lastHostSnapshot?.autoFailover?.enabled,
            activeProviderLabel: lastHostSnapshot?.autoFailover?.activeProvider,
            fallbackProviders: lastHostSnapshot?.autoFailover?.fallbackProviders ?? [],
            pendingCommandsCount: queuedCount
        )
    }

    private static func buildSavedHostSummary(for profile: PairedHostProfile) -> PairedMacNode {
        let transport = classifiedDirectTransport(for: profile)
        return PairedMacNode(
            id: profile.id,
            name: profile.displayName,
            transport: transport,
            latencyMs: transport == .tailscale ? 14 : 6,
            runningWorkersCount: 0,
            lastHeartbeatLabel: "Saved",
            endpointDisplay: profile.lanEndpoints.first.map(displayEndpoint)
        )
    }

    private static func classifiedDirectTransport(for profile: PairedHostProfile) -> MacNodeTransport {
        if let first = profile.lanEndpoints.first {
            return PairingEndpointClassifier.classifyEndpoint(first) == .tailscale ? .tailscale : .lan
        }
        return profile.relay != nil ? .relay : .offline
    }

    private static func displayEndpoint(_ url: URL) -> String {
        guard let host = url.host, !host.isEmpty else { return url.absoluteString }
        if let port = url.port {
            return "\(host):\(port)"
        }
        return host
    }

    private static func makePreviewHostProfiles() -> [PairedHostProfile] {
        let macBookKey = Curve25519.KeyAgreement.PrivateKey().publicKey.rawRepresentation
        let macBookSigning = Curve25519.Signing.PrivateKey()
        let macStudioKey = Curve25519.KeyAgreement.PrivateKey().publicKey.rawRepresentation
        let macStudioSigning = Curve25519.Signing.PrivateKey()
        let now = Date()

        let lanProfile = PairedHostProfile(
            id: "mac-book-home",
            displayName: "Alex's MacBook Pro",
            lanEndpoints: [URL(string: "ws://192.168.1.24:6768")!],
            relay: PairingRelayMetadata(
                relayURL: URL(string: "wss://relay.knotport.com/v1/p2p")!,
                hostEndpointId: "person:acct_alex_0001:mac-book-home"
            ),
            serverPublicKey: macBookKey,
            deviceId: "ios-preview-device",
            deviceIdentityPrivateKey: macBookSigning.rawRepresentation,
            deviceIdentityPublicKey: macBookSigning.publicKey.rawRepresentation,
            deviceToken: nil,
            clientEndpointId: "person:acct_alex_0001:ios-preview-device",
            pairedAt: now.addingTimeInterval(-3_600)
        )

        let tailscaleProfile = PairedHostProfile(
            id: "mac-studio-tailscale",
            displayName: "Mac Studio",
            lanEndpoints: [URL(string: "ws://mac-studio.tailnet.ts.net:6768")!],
            relay: nil,
            serverPublicKey: macStudioKey,
            deviceId: "ios-preview-device",
            deviceIdentityPrivateKey: macStudioSigning.rawRepresentation,
            deviceIdentityPublicKey: macStudioSigning.publicKey.rawRepresentation,
            deviceToken: nil,
            clientEndpointId: "person:local:ios-preview-device",
            pairedAt: now.addingTimeInterval(-1_800)
        )

        return [lanProfile, tailscaleProfile]
    }

    private static func makePreviewWorkers() -> [HostActiveWorkerSnapshot] {
        [
            HostActiveWorkerSnapshot(
                id: "worker-release-1",
                botId: "bot_release",
                title: "Verify iOS 27 Simulator build",
                agent: "Claude",
                statusLabel: "Needs you",
                summary: "Waiting for approval to publish static release notes snapshot",
                isNeedsYou: true
            ),
            HostActiveWorkerSnapshot(
                id: "worker-arch-1",
                botId: "bot_architect",
                title: "Audit /v2/chat sync invariants",
                agent: "Codex",
                statusLabel: "Working",
                summary: "Checking cursor durability across reconnects",
                isNeedsYou: false
            ),
        ]
    }

    private static func defaultOfflineQueueURL(for environment: KnotportAppEnvironment) -> URL {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        let folder = environment.channel == .dev ? "KnotportDev" : "Knotport"
        return base
            .appendingPathComponent(folder, isDirectory: true)
            .appendingPathComponent("pending-bot-commands.json")
    }

    private static func mapBotSummary(
        _ bot: KnotportHostRPC.BotSummary,
        worker: ActiveWorkerSummary?,
        hostOnline: Bool,
        items: [BotWorkspaceItem],
        files: [Knotport.BotFileEntry]
    ) -> Knotport.BotSummary {
        let status: Knotport.BotStatus = switch bot.status {
        case .working: .inProgress
        case .needsYou: .needsYou
        case .idle, .paused, .offline: .waiting
        }
        return Knotport.BotSummary(
            id: bot.id,
            name: bot.name,
            ownerName: "You",
            seed: bot.id,
            agentKind: worker?.agent ?? bot.role ?? "claude",
            status: status,
            activeWorkerSummary: worker?.summary ?? worker?.title ?? (bot.status == .working ? "Working on Mac" : "Idle on paired Mac"),
            lastActivityLabel: bot.lastActivityAt.map(relativeTimestamp) ?? "Live",
            hostOnline: hostOnline && bot.status != .offline,
            items: items,
            files: files
        )
    }

    private static func mapDecisionCard(
        item: BotItemSummary,
        bot: KnotportHostRPC.BotSummary
    ) -> BotDecisionCard {
        let options: [BotDecisionOption]
        if item.quickReplyOptions.isEmpty {
            options = [
                BotDecisionOption(id: "0", label: "Approve", isPrimary: true),
                BotDecisionOption(id: "1", label: "Hold", isPrimary: false),
            ]
        } else {
            options = item.quickReplyOptions.map { option in
                BotDecisionOption(
                    id: String(option.index),
                    label: option.label,
                    isPrimary: option.index == 0 || option.style == "primary"
                )
            }
        }
        return BotDecisionCard(
            id: item.id,
            botId: item.botId,
            botName: bot.name,
            botSeed: bot.id,
            title: item.questionPrompt ?? item.title,
            summary: item.summary ?? item.title,
            options: options,
            resolvedOptionLabel: nil,
            createdAt: item.updatedAt ?? Date()
        )
    }

    private static func mapWorkspaceItem(_ item: BotItemSummary) -> BotWorkspaceItem {
        let status: Knotport.BotStatus = switch item.status {
        case .needsYou: .needsYou
        case .working, .open: .inProgress
        case .waiting, .done, .cancelled, .snoozed: .waiting
        }
        return BotWorkspaceItem(
            id: item.id,
            title: item.title,
            status: status,
            updatedLabel: item.updatedAt.map(relativeTimestamp) ?? "Recent",
            detail: item.summary ?? item.questionPrompt ?? ""
        )
    }

    private static func mapFileEntry(_ file: KnotportHostRPC.BotFileEntry) -> Knotport.BotFileEntry {
        let ext = URL(fileURLWithPath: file.name).pathExtension
        let kindLabel = file.isDirectory ? "Folder" : (ext.isEmpty ? "File" : ext.uppercased())
        let sizeLabel: String
        if let bytes = file.byteSize {
            sizeLabel = ByteCountFormatter.string(fromByteCount: bytes, countStyle: .file)
        } else {
            sizeLabel = file.isDirectory ? "Directory" : "—"
        }
        return Knotport.BotFileEntry(
            id: file.id,
            name: file.name,
            kindLabel: kindLabel,
            sizeLabel: sizeLabel,
            modifiedLabel: file.modifiedAt.map(relativeTimestamp) ?? "Recent"
        )
    }

    private static func mapWorkerSnapshot(_ worker: ActiveWorkerSummary) -> HostActiveWorkerSnapshot {
        let statusLabel: String = switch worker.state {
        case .working: "Working"
        case .needsYou: "Needs you"
        case .completed: "Completed"
        case .failed: "Failed"
        case .stopped: "Stopped"
        case .unknown: "Active"
        }
        return HostActiveWorkerSnapshot(
            id: worker.id,
            botId: worker.botId,
            title: worker.title,
            agent: (worker.agent ?? "agent").capitalized,
            statusLabel: statusLabel,
            summary: worker.summary ?? worker.title,
            isNeedsYou: worker.state == .needsYou
        )
    }

    private static func relativeTimestamp(_ date: Date) -> String {
        let delta = max(0, Int(Date().timeIntervalSince(date)))
        if delta < 60 { return "Just now" }
        if delta < 3_600 { return "\(delta / 60)m ago" }
        if delta < 86_400 { return "\(delta / 3_600)h ago" }
        return "\(delta / 86_400)d ago"
    }

    private static func milliseconds(from duration: Duration) -> Double {
        let (seconds, attoseconds) = duration.components
        return (Double(seconds) * 1000.0) + (Double(attoseconds) / 1e15)
    }
}
