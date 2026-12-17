import Foundation
import KnotportHostRPC
import Observation
import SwiftUI
import UIKit

enum MainTab: String, CaseIterable, Identifiable, Sendable {
    case dashboard = "Dashboard"
    case chats = "Chat"
    case settings = "Settings"

    var id: Self { self }

    var symbol: String {
        switch self {
        case .chats: "bubble.left.and.bubble.right"
        case .dashboard: "rectangle.grid.2x2"
        case .settings: "gearshape"
        }
    }
}

@MainActor
@Observable
final class AppModel {
    let environment: KnotportAppEnvironment
    let api: CloudAPIClient
    let keychain: KeychainSessionStore
    let localStore: LocalMessageStore?
    let outbox: MessageSendOutbox
    private var realtimeLink: CloudRealtimeLink
    let hostRPC: any KnotportHostRPCBridge
    let privateP2P: any KnotportPrivateP2PBridge
    let gateways: GatewayCoordinator
    let notifications = PhoneNotifications()
    var accountContacts: [CloudContactSummary] = []
    var accountBots: [WireRegisteredBotSnapshot] = []
    var dashboardAlert: String?
    var chatAlert: String?
    var noticeRoute: PhoneNoticeRoute?
    var livePendingNotice: PhoneNotice?
    var visibleNotice: PhoneNotice?
    var activeGatewayId: String?
    @ObservationIgnored private var wireConversations: [String: WireConversationSnapshot] = [:]
    @ObservationIgnored private var wireLatest: [String: WireMessageSnapshot] = [:]
    @ObservationIgnored private var historyCursors: [String: Int64] = [:]
    @ObservationIgnored private var loadedHistory: Set<String> = []
    @ObservationIgnored private var visibleConversation: String?
    @ObservationIgnored private var requestedReadSequences: [String: Int64] = [:]
    @ObservationIgnored private var readSequences: [String: Int64] = [:]
    @ObservationIgnored private var syncGeneration = UUID()
    @ObservationIgnored private var refreshTask: Task<CloudNativeToken, Error>?
    @ObservationIgnored private var refreshIdentity: UUID?
    @ObservationIgnored private var syncPass: Task<CloudSyncPassOutcome, Never>?
    @ObservationIgnored private var syncPassIdentity: UUID?
    @ObservationIgnored private var recovery: ConnectivityRecoveryObserver?

    var selectedTab: MainTab = .chats
    var appearance: KnotportAppearance {
        didSet {
            guard !isAppearanceOverriddenByLaunchArgs else { return }
            UserDefaults.standard.set(appearance.rawValue, forKey: KnotportAppearance.storageKey)
        }
    }
    var providerFailoverEnabled: Bool = true
    var activeProviderLabel: String?
    var fallbackProviders: [String] = []

    var storedAccounts: [StoredAccountSession] = []
    var activeSession: StoredAccountSession?
    var showingSignInSheet: Bool = false
    var isPreviewMode: Bool

    var conversations: [ConversationSummary] = []
    var messagesByConversation: [String: [ChatMessage]] = [:]
    var bots: [BotSummary] = []
    var botDecisions: [BotDecisionCard] = []
    var botChatEntriesByBot: [String: [HostBotChatEntry]] = [:]
    var botChatUnread: [String: Int] = [:]
    private var workerSessionUnread: [String: Int] = [:]
    private var workerSessionActivityAt: [String: Date] = [:]
    private var visibleBotChat: String?
    var showMacConnectionInSettings = false
    var activeHostWorkers: [HostActiveWorkerSnapshot] = []
    var pendingBotCommandsCount: Int = 0
    var networkResources: [NetworkResourceSummary] = []
    var activityItems: [ActivityInboxItem] = []
    var myCardTopics: [ProfileCardTopic] = []
    var pairedMacNode: PairedMacNode?
    var savedMacHosts: [PairedMacNode] = []
    var privateSessionsByPeer: [String: PrivateP2PSessionState] = [:]
    var privateSessionsByBot: [String: PrivateP2PSessionState] = [:]
    var deviceP2PIdentity: DeviceP2PIdentityStatus?

    var initialPreviewChatRoute: String?
    var initialPreviewBotRoute: String?

    var syncState = CloudSyncLoopState(nextCursor: "")
    var authErrorMessage: String?
    var statusBanner: String?

    /// Tracks peer bots where the owner has already granted or restricted first-time `@Bot` mentions.
    var resolvedBotMentionPermissions: [String: WireMentionableBy] = [:]

    private let isAppearanceOverriddenByLaunchArgs: Bool
    private var syncTask: Task<Void, Never>?
    private var realtimeTask: Task<Void, Never>?
    private var hostTransportTask: Task<Void, Never>?
    private var privateIncomingTask: Task<Void, Never>?
    private let syncWake = CoalescingWakeSignal()

    init(
        environment: KnotportAppEnvironment = .current,
        previewData: Bool = KnotportAppEnvironment.isPreviewDataEnabled,
        hostRPC: (any KnotportHostRPCBridge)? = nil,
        privateP2P: (any KnotportPrivateP2PBridge)? = nil,
        gatewayFactory: @escaping GatewayCoordinator.ConnectionFactory = { PairedGatewayConnection(profile: $0) }
    ) {
        self.environment = environment
        let api = CloudAPIClient(baseURL: environment.cloudBaseURL)
        self.api = api
        self.gateways = GatewayCoordinator(api: api, bundleIdentifier: environment.bundleIdentifier, factory: gatewayFactory)
        self.keychain = KeychainSessionStore(service: environment.keychainService)
        self.localStore = try? LocalMessageStore(
            storeName: environment.swiftDataStoreName,
            inMemory: previewData
        )
        self.outbox = MessageSendOutbox()
        self.realtimeLink = CloudRealtimeLink()
        self.hostRPC = hostRPC ?? LiveHostRPCBridge(environment: environment, previewMode: previewData)
        self.privateP2P = privateP2P ?? LivePrivateP2PBridge(environment: environment, previewMode: previewData)
        self.isPreviewMode = previewData

        if KnotportAppEnvironment.isPreviewDarkEnabled {
            self.isAppearanceOverriddenByLaunchArgs = true
            self.appearance = .dark
        } else if previewData {
            self.isAppearanceOverriddenByLaunchArgs = true
            self.appearance = .light
        } else {
            self.isAppearanceOverriddenByLaunchArgs = false
            let savedAppearance = UserDefaults.standard.string(forKey: KnotportAppearance.storageKey)
            self.appearance = savedAppearance.flatMap(KnotportAppearance.init(rawValue:)) ?? .system
        }

        if previewData {
            loadPreviewDataset(signedOut: KnotportAppEnvironment.isPreviewSignedOutEnabled)
            applyPreviewLaunchRouting()
        } else {
            restoreSavedSessions()
        }

        if previewData { startBridgeObservers() }
        gateways.notice = { [weak self] notice in self?.receiveStreamNotice(notice) }
        gateways.eventApplied = { [weak self] _, _ in self?.routePendingNotice() }
        recovery = ConnectivityRecoveryObserver { [weak self] in self?.recoverConnections() }
    }

    var isSignedIn: Bool {
        activeSession != nil
    }

    var isDirectModeWithoutAccount: Bool {
        !isSignedIn
    }

    var chatInboxCandidates: [ChatInboxCandidate] {
        let peopleAndGroups = conversations.map(ChatInboxCandidate.conversation)
        let directBots = bots.map { bot in
            let latest = botChatEntriesByBot[bot.id]?
                .filter { !$0.isWorkerMessage }
                .max { $0.createdAt < $1.createdAt }
            return ChatInboxCandidate.bot(bot, latest: latest, unread: botChatUnread[bot.id, default: 0])
        }
        return peopleAndGroups + directBots
    }

    var totalUnreadChats: Int {
        ChatInboxCandidate.inbox(from: chatInboxCandidates, pinnedBotId: pinnedSuperBotId).reduce(0) { $0 + $1.badgeCount }
    }

    func enterBotChat(_ botId: String) {
        visibleBotChat = botId
        botChatUnread[botId] = 0
    }

    func leaveBotChat(_ botId: String) {
        if visibleBotChat == botId {
            visibleBotChat = nil
        }
    }

    func openMacConnectionSettings() {
        showMacConnectionInSettings = true
        selectedTab = .settings
    }

    var pendingApprovalCount: Int {
        if !isPreviewMode {
            return gateways.nodes.reduce(0) { count, node in
                count + node.attention.filter { $0.attention?.isOpen == true && $0.attention?.decisionType == "approval" }.count
            }
        }
        return botDecisions.count { $0.resolvedOptionLabel == nil }
    }

    var pendingRequestCount: Int {
        activityItems.count { !$0.isResolved && ($0.kind == .contactRequest || $0.kind == .groupInvite) }
    }

    var pendingQuestionCount: Int {
        isPreviewMode ? 0 : max(0, gateways.openAttentionCount - pendingApprovalCount)
    }

    var unresolvedActivityCount: Int {
        pendingApprovalCount + pendingQuestionCount + pendingRequestCount
    }

    var inviteLinkString: String {
        let handle = activeSession?.knotportId ?? ""
        return "https://knotport.com/@\(handle)"
    }

    // MARK: - Boot & Auth

    func loadPreviewDataset(signedOut: Bool = false) {
        isPreviewMode = true
        if signedOut {
            storedAccounts = []
            activeSession = nil
        } else {
            storedAccounts = [PreviewData.primaryAccount, PreviewData.secondaryAccount]
            activeSession = PreviewData.primaryAccount
        }
        conversations = signedOut ? [] : PreviewData.makeConversations()
        messagesByConversation = signedOut ? [:] : PreviewData.makeMessagesByConversation()
        bots = PreviewData.makeBots()
        botDecisions = PreviewData.makeBotDecisions()
        networkResources = PreviewData.makeNetworkResources()
        activityItems = signedOut
            ? PreviewData.makeActivityItems().filter { $0.kind == .botDecision || $0.kind == .workerRun }
            : PreviewData.makeActivityItems()
        myCardTopics = PreviewData.myCardTopics
        botChatUnread = ["bot_release": 1]
        workerSessionUnread = ["worker-release-1": 7]
        workerSessionActivityAt = ["worker-release-1": Date()]
        botChatEntriesByBot = [
            "bot_release": [
                HostBotChatEntry(
                    id: "bot-msg-1",
                    senderIsOwner: false,
                    senderLabel: "Release Bot",
                    text: "Built Knotport Dev and Knotport targets cleanly on iOS 27 Simulator. Ready to publish the static release notes snapshot once you approve.",
                    createdAt: Date().addingTimeInterval(-360),
                    isQueuedOffline: false
                ),
                HostBotChatEntry(
                    id: "bot-msg-2",
                    senderIsOwner: true,
                    senderLabel: "You",
                    text: "Double-check the CSP headers and bundle isolation before tagging.",
                    createdAt: Date().addingTimeInterval(-240),
                    isQueuedOffline: false
                ),
                HostBotChatEntry(
                    id: "bot-msg-3",
                    senderIsOwner: false,
                    senderLabel: "Release Bot",
                    text: "Verified strict CSP (no inline scripts) and isolated ai.knotport.ios.dev vs ai.knotport.ios containers.",
                    createdAt: Date().addingTimeInterval(-120),
                    isQueuedOffline: false
                ),
            ]
        ]
        Task {
            if let session = activeSession {
                await bootstrapLiveBridges(
                    accountId: session.accountId,
                    accessToken: session.accessToken
                )
            } else {
                await bootstrapDirectHostBridgeOnly()
            }
            if let state = try? await hostRPC.refreshHostState() {
                applyHostState(state)
            }
            savedMacHosts = await hostRPC.listSavedHosts()
            if activeSession != nil {
                privateSessionsByPeer["acct_maya_0002"] = await privateP2P.sessionState(for: "acct_maya_0002", kind: .person)
                privateSessionsByBot["bot_release"] = await privateP2P.sessionState(for: "bot_release", kind: .bot)
                deviceP2PIdentity = await privateP2P.deviceIdentityStatus()
            }
        }
    }

    private func applyPreviewLaunchRouting() {
        if let tabArg = KnotportAppEnvironment.previewTabArgument {
            switch tabArg {
            case "chat", "chats": selectedTab = .chats
            case "dashboard", "bots": selectedTab = .dashboard
            case "settings", "me": selectedTab = .settings
            default: break
            }
        }
        if let chatArg = KnotportAppEnvironment.previewChatArgument {
            switch chatArg {
            case "group":
                selectedTab = .chats
                initialPreviewChatRoute = "conv-group-release"
            case "dm":
                selectedTab = .chats
                initialPreviewChatRoute = "conv-dm-maya"
            case "bot":
                selectedTab = .chats
                initialPreviewBotRoute = "bot_release"
            default:
                break
            }
        }
    }

    private func startBridgeObservers() {
        hostTransportTask?.cancel()
        hostTransportTask = Task { @MainActor [weak self] in
            guard let self else { return }
            let stream = await self.hostRPC.transportUpdates()
            for await node in stream {
                self.applyPairedNodeUpdate(node)
            }
        }

        privateIncomingTask?.cancel()
        privateIncomingTask = Task { @MainActor [weak self] in
            guard let self else { return }
            let stream = await self.privateP2P.incomingMessages()
            for await incoming in stream {
                self.handleIncomingPrivateMessage(incoming)
            }
        }
    }

    private func bootstrapDirectHostBridgeOnly() async {
        await hostRPC.start()
        pairedMacNode = await hostRPC.currentPairedNode()
        savedMacHosts = await hostRPC.listSavedHosts()
        pendingBotCommandsCount = await hostRPC.pendingCommandCount()
    }

    private func bootstrapLiveBridges(accountId: String, accessToken: String?) async {
        await bootstrapDirectHostBridgeOnly()
        await privateP2P.configure(accountId: accountId, accessToken: accessToken)
        deviceP2PIdentity = await privateP2P.deviceIdentityStatus()
    }

    func handleSceneDidBecomeActive() async {
        if isPreviewMode { return }
        recoverConnections()
        await notifications.refreshAuthorization()
    }

    private func recoverConnections() {
        guard !isPreviewMode, isSignedIn else { return }
        syncWake.wake()
        realtimeLink.reconnectNow()
        gateways.recover()
    }

    private func applyPairedNodeUpdate(_ node: PairedMacNode?) {
        pairedMacNode = node
        pendingBotCommandsCount = node?.pendingCommandsCount ?? 0
        if let failover = node?.providerFailoverEnabled {
            providerFailoverEnabled = failover
        }
        if let provider = node?.activeProviderLabel {
            activeProviderLabel = provider
        }
        if let fallbacks = node?.fallbackProviders, !fallbacks.isEmpty {
            fallbackProviders = fallbacks
        }
    }

    private func applyHostState(_ state: HostRPCBotState) {
        applyPairedNodeUpdate(state.node)
        activeHostWorkers = state.activeWorkers
        pendingBotCommandsCount = state.pendingCommandCount
        if let failover = state.providerFailoverEnabled {
            providerFailoverEnabled = failover
        }
        if let provider = state.activeProviderLabel {
            activeProviderLabel = provider
        }
        if !state.fallbackProviders.isEmpty {
            fallbackProviders = state.fallbackProviders
        }
        if !isPreviewMode {
            bots = state.bots
            botDecisions = state.decisions
        }
    }

    private func handleIncomingPrivateMessage(_ incoming: PrivateIncomingMessage) {
        if incoming.senderKind == .bot {
            let entry = HostBotChatEntry(
                id: incoming.messageID,
                senderIsOwner: false,
                senderLabel: bots.first { $0.id == incoming.senderPeerId }?.name ?? "Bot",
                text: incoming.body,
                createdAt: KnotportISO8601.parse(incoming.createdAt) ?? Date(),
                isQueuedOffline: false
            )
            var list = botChatEntriesByBot[incoming.senderPeerId] ?? []
            if !list.contains(where: { $0.id == entry.id }) {
                list.append(entry)
                botChatEntriesByBot[incoming.senderPeerId] = list
                if visibleBotChat != incoming.senderPeerId {
                    botChatUnread[incoming.senderPeerId, default: 0] += 1
                }
            }
            return
        }

        guard let conv = conversations.first(where: { $0.kind == .direct && $0.peerAccountId == incoming.senderPeerId }) else {
            return
        }
        let message = ChatMessage(
            id: incoming.messageID,
            conversationId: conv.id,
            authorKind: .peer,
            authorAccountId: incoming.senderPeerId,
            authorName: conv.title,
            authorSeed: conv.avatarSeed,
            kind: .text,
            text: incoming.body,
            createdAt: KnotportISO8601.parse(incoming.createdAt) ?? Date(),
            deliveryState: .delivered
        )
        appendLocalMessage(message, in: conv.id, previewText: incoming.body)
    }

    func restoreSavedSessions() {
        guard !isPreviewMode else { return }
        storedAccounts = (try? keychain.loadStoredAccounts()) ?? []
        activeSession = try? keychain.loadActiveSession()
        if let activeSession {
            loadCachedState(for: activeSession.accountId)
            startBackgroundSync()
        }
    }

    func signInWithPassword(email: String, password: String) async {
        authErrorMessage = nil
        do {
            let response = try await api.loginWithPassword(
                email: email, password: password, publicKey: keychain.loadOrCreateDevicePublicKey()
            )
            try activate(StoredAccountSession(
                accountId: response.account.accountId, knotportId: response.account.knotportId,
                displayName: response.account.resolvedName, email: response.account.primaryEmail,
                avatarSeed: response.account.avatar?.seed ?? response.account.accountId,
                accessToken: response.session.token, refreshToken: response.session.refreshToken,
                expiresAt: response.session.expiresAt, deviceId: response.session.deviceId
            ))
        } catch {
            authErrorMessage = error.localizedDescription
        }
    }

    func signInWithBrowser() async {
        authErrorMessage = nil
        do {
            let oauth = CloudOAuthSession(api: api)
            let result = try await oauth.authenticate(environment: environment, installationKey: keychain.installationSigningKey())
            guard let account = result.account else { throw CloudOAuthSessionError.invalidCallback }
            try activate(StoredAccountSession(
                accountId: account.accountId, knotportId: account.knotportId, displayName: account.resolvedName,
                email: account.primaryEmail, avatarSeed: account.avatar?.seed ?? account.accountId,
                accessToken: result.accessToken, refreshToken: result.refreshToken, expiresAt: result.expiresAt,
                deviceId: result.deviceId, nativeClientId: environment.oauthClientID
            ))
        } catch CloudOAuthSessionError.cancelled {
            return
        } catch {
            authErrorMessage = error.localizedDescription
        }
    }

    private func activate(_ session: StoredAccountSession) throws {
        try keychain.saveAccountSession(session)
        stopBackgroundSync()
        isPreviewMode = false
        showingSignInSheet = false
        restoreSavedSessions()
    }

    func switchAccount(to accountId: String) {
        if isPreviewMode {
            if let matched = storedAccounts.first(where: { $0.accountId == accountId }) { activeSession = matched }
            return
        }
        guard activeSession?.accountId != accountId, let next = try? keychain.switchActiveAccount(to: accountId) else { return }
        stopBackgroundSync()
        activeSession = next
        loadCachedState(for: next.accountId)
        startBackgroundSync()
    }

    func removeAccountLocally(_ accountId: String) {
        localStore?.purgeAccount(accountId)
        gateways.removeAccount(accountId)
        if isPreviewMode {
            storedAccounts.removeAll { $0.accountId == accountId }
            if activeSession?.accountId == accountId { activeSession = storedAccounts.first }
            return
        }
        let wasActive = activeSession?.accountId == accountId
        if wasActive { stopBackgroundSync() }
        let next = try? keychain.removeAccountLocally(accountId)
        storedAccounts = (try? keychain.loadStoredAccounts()) ?? []
        guard wasActive else { return }
        activeSession = next
        if let next {
            loadCachedState(for: next.accountId)
            startBackgroundSync()
        } else {
            clearChatState()
            notifications.changeAccount(nil)
        }
    }

    func signOutCurrentAccount() {
        guard let current = activeSession else { return }
        if !isPreviewMode {
            Task {
                try? await api.removePhonePush(token: current.accessToken)
                if let refresh = current.refreshToken, let clientId = current.nativeClientId {
                    try? await api.revokeNativeSession(clientId: clientId, refreshToken: refresh)
                } else {
                    try? await api.logout(token: current.accessToken)
                }
            }
        }
        removeAccountLocally(current.accountId)
    }

    func accessToken(accountId: String, forceRefresh: Bool = false) async throws -> String {
        guard let session = activeSession, session.accountId == accountId else { throw CancellationError() }
        let expired = (KnotportISO8601.parse(session.expiresAt) ?? .distantFuture) <= .now.addingTimeInterval(45)
        guard forceRefresh || expired, let token = session.refreshToken, let clientId = session.nativeClientId else {
            return session.accessToken
        }
        if let refreshTask { return try await refreshTask.value.accessToken }
        let id = UUID()
        let generation = syncGeneration
        let task = Task { try await api.refreshNativeSession(clientId: clientId, refreshToken: token) }
        refreshTask = task
        refreshIdentity = id
        defer {
            if refreshIdentity == id { refreshTask = nil; refreshIdentity = nil }
        }
        let result = try await task.value
        guard syncGeneration == generation, activeSession?.accountId == accountId else { throw CancellationError() }
        guard result.deviceId == session.deviceId || session.deviceId == nil else {
            throw CloudOAuthSessionError.invalidCallback
        }
        let updated = StoredAccountSession(
            accountId: session.accountId, knotportId: session.knotportId, displayName: session.displayName,
            email: session.email, avatarSeed: session.avatarSeed, accessToken: result.accessToken,
            refreshToken: result.refreshToken, expiresAt: result.expiresAt, deviceId: result.deviceId,
            nativeClientId: session.nativeClientId
        )
        try keychain.saveAccountSession(updated)
        activeSession = updated
        storedAccounts = (try? keychain.loadStoredAccounts()) ?? [updated]
        return result.accessToken
    }

    // MARK: - Sync & Persistence

    private func clearChatState() {
        conversations = []
        messagesByConversation = [:]
        wireConversations = [:]
        wireLatest = [:]
        loadedHistory = []
        historyCursors = [:]
        visibleConversation = nil
        requestedReadSequences = [:]
        readSequences = [:]
        accountContacts = []
        accountBots = []
        bots = []
        botDecisions = []
        botChatEntriesByBot = [:]
        botChatUnread = [:]
        activityItems = []
        noticeRoute = nil
        livePendingNotice = nil
        visibleNotice = nil
        dashboardAlert = nil
        chatAlert = nil
        syncState = CloudSyncLoopState(nextCursor: "")
    }

    private func loadCachedState(for accountId: String) {
        clearChatState()
        guard let stored = localStore?.loadChatProjection(accountId: accountId) else { return }
        wireConversations = Dictionary(stored.conversations.map { ($0.id, $0) }, uniquingKeysWith: { _, latest in latest })
        readSequences = stored.readSequences ?? [:]
        wireLatest = Dictionary(stored.latest.map { ($0.conversationId, $0) }, uniquingKeysWith: { _, latest in latest })
        for id in wireConversations.keys {
            messagesByConversation[id] = localStore?.loadMessages(conversationId: id, accountId: accountId)
        }
        applyWireConversations(Array(wireConversations.values), latestMessages: Array(wireLatest.values), ownAccountId: accountId)
        syncState = CloudSyncLoopState(nextCursor: stored.cursor, lastStreamSequence: stored.sequence)
    }

    func startBackgroundSync() {
        guard !isPreviewMode, let session = activeSession else { return }
        let accountId = session.accountId
        let generation = syncGeneration
        notifications.upload = { [weak self] registration, accountId in
            guard let self else { throw CancellationError() }
            let token = try await self.accessToken(accountId: accountId)
            try await self.api.registerPhonePush(token: token, registration: registration)
        }
        notifications.changeAccount(accountId)
        gateways.start(accountId: accountId, token: { [weak self] in
            guard let self else { throw CancellationError() }
            return try await self.accessToken(accountId: accountId)
        }, profiles: { [weak self] in
            guard let bridge = self?.hostRPC as? LiveHostRPCBridge else { return [] }
            return try await bridge.gatewayProfiles(accountId: accountId)
        })

        syncTask = Task { [weak self] in
            guard let self else { return }
            await self.syncWake.runPasses(every: .seconds(15)) {
                await self.runSingleSyncPass(accountId: accountId, generation: generation)
            }
        }

        realtimeTask = Task { [weak self] in
            guard let self else { return }
            let link = CloudRealtimeLink()
            let linkSession = CloudRealtimeLink.Session(
                isReady: { [weak self] in
                    self?.syncGeneration == generation && !(self?.syncState.nextCursor.isEmpty ?? true)
                },
                cursor: { [weak self] in self?.syncState.nextCursor ?? "" },
                readSequence: { [weak self] in self?.syncState.lastStreamSequence ?? 0 },
                ticket: { [weak self] in
                    guard let self else { throw CancellationError() }
                    let token = try await self.accessToken(accountId: accountId)
                    return try await self.api.requestChatRealtimeConnection(token: token)
                },
                cloudWakeURL: { [weak self] in
                    guard let self, self.activeSession?.accountId == accountId,
                          let token = self.activeSession?.accessToken else { throw CancellationError() }
                    return try self.api.cloudWakeWebSocketURL(token: token)
                },
                connected: { [weak self] in self?.syncWake.wake() },
                event: { [weak self] _ in self?.syncWake.wake() },
                wakeSubject: { [weak self] _ in self?.syncWake.wake() },
                resyncRequired: { [weak self] _ in self?.syncWake.wake() },
                sessionEnded: { [weak self] end in
                    guard let self, self.syncGeneration == generation else { return }
                    if end == .accountDeleted { self.handleSessionEnded(end) }
                    else { self.syncWake.wake() }
                }
            )
            self.realtimeLink = link
            await link.run(linkSession)
        }

        Task { [weak self] in
            await self?.retrySavedMessages(accountId: accountId, generation: generation)
        }
        Task { [weak self] in
            await self?.refreshPeopleAndBots(accountId: accountId, generation: generation)
            await self?.notifications.refreshAuthorization(requestIfNeeded: true)
        }
    }

    private func retrySavedMessages(accountId: String, generation: UUID) async {
        let pending = messagesByConversation.values.flatMap { messages in
            messages.filter { $0.authorKind == .me && $0.deliveryState == .sending && $0.clientMessageId != nil }
        }
        for message in pending {
            guard generation == syncGeneration, !Task.isCancelled else { return }
            if let conversation = conversations.first(where: { $0.id == message.conversationId }) {
                await deliverMessage(message, in: conversation, accountId: accountId)
            }
        }
    }

    func stopBackgroundSync() {
        syncGeneration = UUID()
        syncTask?.cancel()
        realtimeTask?.cancel()
        refreshTask?.cancel()
        syncPass?.cancel()
        syncTask = nil
        realtimeTask = nil
        refreshTask = nil
        refreshIdentity = nil
        syncPass = nil
        syncPassIdentity = nil
        outbox.reset()
        gateways.stop()
    }

    private func runSingleSyncPass(accountId: String, generation: UUID) async -> CloudSyncPassOutcome {
        guard generation == syncGeneration else { return .stop }
        if let syncPass { return await syncPass.value }
        let identity = UUID()
        let pass = Task { [weak self] in
            await self?.performChatSync(accountId: accountId, generation: generation) ?? .stop
        }
        syncPass = pass
        syncPassIdentity = identity
        let result = await pass.value
        if syncPassIdentity == identity { syncPass = nil; syncPassIdentity = nil }
        return result
    }

    private func performChatSync(accountId: String, generation: UUID) async -> CloudSyncPassOutcome {
        do {
            let token = try await accessToken(accountId: accountId)
            if syncState.nextCursor.isEmpty {
                let bootstrap = try await api.bootstrapChat(token: token)
                guard syncGeneration == generation, !Task.isCancelled else { return .stop }
                wireConversations = Dictionary(bootstrap.conversations.map { ($0.id, $0) }, uniquingKeysWith: { _, latest in latest })
                wireLatest = Dictionary(bootstrap.latestMessages.map { ($0.conversationId, $0) }, uniquingKeysWith: { _, latest in latest })
                messagesByConversation = messagesByConversation.filter { wireConversations[$0.key] != nil }
                applyWireConversations(bootstrap.conversations, latestMessages: bootstrap.latestMessages, ownAccountId: accountId)
                for message in bootstrap.latestMessages { applyWireMessage(message, ownAccountId: accountId) }
                syncState = CloudSyncLoopState(nextCursor: bootstrap.nextCursor, lastStreamSequence: bootstrap.lastStreamSeq)
                gateways.wakeDirectory()
            } else {
                let pull = try await api.pullChatSync(cursor: syncState.nextCursor, token: token)
                guard syncGeneration == generation, !Task.isCancelled else { return .stop }
                applyWireSyncEvents(pull.events, ownAccountId: accountId)
                syncState = CloudSyncLoopState(nextCursor: pull.nextCursor, lastStreamSequence: pull.lastStreamSeq)
                persistChatProjection(accountId: accountId)
                routePendingNotice()
                return pull.hasMore ? .more : .idle
            }
            persistChatProjection(accountId: accountId)
            routePendingNotice()
            return .idle
        } catch {
            guard syncGeneration == generation, !Task.isCancelled else { return .stop }
            if let end = ServerSessionEnd(error) {
                if end == .signedOut, activeSession?.nativeClientId != nil {
                    do {
                        _ = try await accessToken(accountId: accountId, forceRefresh: true)
                        return .more
                    } catch let refreshError as CloudAPIError where refreshError.code == "invalid_grant" {
                        handleSessionEnded(end)
                        return .stop
                    } catch {
                        return .idle
                    }
                }
                handleSessionEnded(end)
                return .stop
            }
            if (error as? CloudAPIError)?.code == "invalid_grant" {
                handleSessionEnded(.signedOut)
                return .stop
            }
            if CloudSyncReloadPolicy.requiresFullReload(error) {
                syncState = CloudSyncLoopState(nextCursor: "")
                loadedHistory = []
                historyCursors = [:]
                gateways.wakeDirectory()
                return .more
            }
            return .idle
        }
    }

    private func persistChatProjection(accountId: String) {
        localStore?.saveChatProjection(
            cursor: syncState.nextCursor, sequence: syncState.lastStreamSequence,
            conversations: Array(wireConversations.values), latest: Array(wireLatest.values),
            readSequences: readSequences, accountId: accountId
        )
    }

    private func handleSessionEnded(_ end: ServerSessionEnd) {
        statusBanner = end == .accountDeleted
            ? "This account was deleted."
            : "Your session expired. Sign in again."
        if let accountId = activeSession?.accountId {
            removeAccountLocally(accountId)
        }
    }

    private func applyWireConversations(
        _ snapshots: [WireConversationSnapshot],
        latestMessages: [WireMessageSnapshot],
        ownAccountId: String
    ) {
        let latestByConv = Dictionary(latestMessages.map { ($0.conversationId, $0) }, uniquingKeysWith: { _, latest in latest })
        conversations = snapshots.map { snap in
            let latest = latestByConv[snap.id]
            let peer = snap.members.first { $0.accountId != ownAccountId }
            let title = snap.kind == .group
                ? (snap.groupTitle ?? "Group")
                : (peer?.displayName ?? peer?.accountId ?? "Direct chat")
            let mosaic: [KnotportAvatarDescriptor] = snap.members.map {
                KnotportAvatarDescriptor(name: $0.displayName ?? $0.accountId, seed: $0.accountId, kind: .person)
            } + snap.botMembers.map {
                KnotportAvatarDescriptor(name: $0.displayName, seed: $0.avatarDescriptor?.seed ?? $0.botId, kind: .bot)
            }
            let ownMember = snap.members.first { $0.accountId == ownAccountId }
            let read = max(readSequences[snap.id, default: 0], ownMember?.lastReadSequence ?? 0)
            readSequences[snap.id] = read
            let unread = latest?.senderAccountId == ownAccountId && snap.latestMessageSequence == read + 1
                ? 0 : max(0, Int(snap.latestMessageSequence - read))
            return ConversationSummary(
                id: snap.id,
                kind: snap.kind == .group ? .group : .direct,
                title: title,
                peerAccountId: snap.kind == .direct ? peer?.accountId : nil,
                avatarSeed: snap.kind == .direct ? (peer?.accountId ?? snap.id) : snap.id,
                mosaicMembers: snap.kind == .group ? mosaic : [],
                lastMessagePreview: latest?.body ?? (snap.kind == .direct ? "Connected on Knotport" : "New group"),
                lastActivityAt: KnotportISO8601.parse(latest?.createdAt ?? snap.updatedAt) ?? Date(),
                unreadCount: unread,
                isPinned: snap.preferences?.pinnedAt != nil,
                isMuted: snap.preferences?.mutedUntil != nil,
                isPrivateP2P: false,
                isNewlyConnectedEmptyDM: snap.kind == .direct && snap.latestMessageSequence == 0,
                membersCount: snap.members.count + snap.botMembers.count,
                botMentionTargets: snap.botMembers.map { bot in
                    let owner = snap.members.first { $0.accountId == bot.ownerAccountId }?.displayName ?? "Owner"
                    return ChatMentionTarget(
                        id: bot.botId,
                        displayName: bot.displayName,
                        kind: .bot,
                        seed: bot.avatarDescriptor?.seed ?? bot.botId,
                        ownerName: owner,
                        botId: bot.botId,
                        accountId: bot.ownerAccountId,
                        requiresFirstTimePermission: bot.ownerAccountId != ownAccountId && bot.mentionableBy == .owner
                    )
                },
                personMentionTargets: snap.members.filter { $0.accountId != ownAccountId }.map { member in
                    ChatMentionTarget(
                        id: member.accountId,
                        displayName: member.displayName ?? member.accountId,
                        kind: .person,
                        seed: member.accountId,
                        ownerName: nil,
                        botId: nil,
                        accountId: member.accountId,
                        requiresFirstTimePermission: false
                    )
                },
                threads: snap.kind == .group ? [
                    GroupThreadSummary(id: "main", title: "Main room", createdAt: Date(), messageCount: Int(snap.latestMessageSequence), unreadCount: unread)
                ] : [],
                activeThreadId: snap.kind == .group ? "main" : nil,
                lastReadSequence: read
            )
        }
    }

    private func applyWireSyncEvents(_ events: [WireSyncEventSnapshot], ownAccountId: String) {
        var peopleChanged = false
        var readVisible = false
        for event in events where event.streamSeq > syncState.lastStreamSequence {
            if event.type == "gateway.reachability.changed" || event.type == "gateway.forwarding.revoked" { gateways.wakeDirectory() }
            if event.type.hasPrefix("contact.") || event.type.hasPrefix("relationship.") { peopleChanged = true }
            if let snapshot = event.payload.conversation {
                upsertConversation(snapshot, ownAccountId: ownAccountId)
            } else if (event.type == "membership.removed" || event.type == "membership.left"),
                      event.payload.accountId == ownAccountId, let id = event.conversationId {
                wireConversations.removeValue(forKey: id)
                wireLatest.removeValue(forKey: id)
                messagesByConversation.removeValue(forKey: id)
                conversations.removeAll { $0.id == id }
            }
            if let cursor = event.payload.cursor, cursor.accountId == ownAccountId,
               let index = conversations.firstIndex(where: { $0.id == cursor.conversationId }) {
                let read = max(readSequences[cursor.conversationId, default: 0], cursor.lastReadSequence)
                readSequences[cursor.conversationId] = read
                conversations[index].lastReadSequence = read
                let latest = wireConversations[cursor.conversationId]?.latestMessageSequence ?? read
                conversations[index].unreadCount = max(0, Int(latest - read))
            }
            if let message = event.payload.message {
                applyWireMessage(message, ownAccountId: ownAccountId)
                if event.type == "message.created", message.senderAccountId != ownAccountId, message.senderKind == "person" {
                    if visibleConversation == message.conversationId {
                        readVisible = true
                    } else if conversations.first(where: { $0.id == message.conversationId })?.isMuted == false,
                              let date = KnotportISO8601.parse(message.createdAt) {
                        receiveStreamNotice(PhoneNotice(
                            eventId: message.id, kind: .chat,
                            freshUntil: Int64(date.timeIntervalSince1970 * 1_000) + GatewayClock.alertFreshness
                        ))
                    }
                }
            }
        }
        if readVisible, let visibleConversation { markConversationRead(visibleConversation) }
        if peopleChanged {
            let generation = syncGeneration
            Task { await refreshPeopleAndBots(accountId: ownAccountId, generation: generation) }
        }
    }

    private func upsertConversation(_ snapshot: WireConversationSnapshot, ownAccountId: String) {
        if snapshot.closedAt != nil || !snapshot.members.contains(where: { $0.accountId == ownAccountId && $0.membershipState == "active" }) {
            wireConversations.removeValue(forKey: snapshot.id)
            wireLatest.removeValue(forKey: snapshot.id)
            messagesByConversation.removeValue(forKey: snapshot.id)
        } else if (wireConversations[snapshot.id]?.version ?? 0) <= snapshot.version {
            wireConversations[snapshot.id] = snapshot
        }
        applyWireConversations(Array(wireConversations.values), latestMessages: Array(wireLatest.values), ownAccountId: ownAccountId)
    }

    private func applyWireMessage(_ msg: WireMessageSnapshot, ownAccountId: String) {
        guard wireConversations[msg.conversationId] != nil else { return }
        let conversation = conversations.first { $0.id == msg.conversationId }
        let peer = conversation?.personMentionTargets.first { $0.accountId == msg.senderAccountId }
        let senderBot = conversation?.botMentionTargets.first { $0.botId == msg.senderBotId }
        let mapped = ChatMessage(
            id: msg.id, clientMessageId: msg.clientMessageId, conversationId: msg.conversationId,
            conversationSequence: msg.conversationSequence,
            authorKind: msg.senderKind == "bot" ? .bot : (msg.senderKind == "system" ? .system : (msg.senderAccountId == ownAccountId ? .me : .peer)),
            authorAccountId: msg.senderAccountId,
            authorName: msg.senderAccountId == ownAccountId ? (activeSession?.displayName ?? "Me")
                : (senderBot?.displayName ?? peer?.displayName ?? "Member"),
            authorSeed: msg.senderBotId ?? msg.senderAccountId,
            kind: msg.senderKind == "bot" ? .botReply : (msg.senderKind == "system" ? .event : .text),
            text: msg.body,
            createdAt: KnotportISO8601.parse(msg.createdAt) ?? Date(),
            deliveryState: .delivered, replyToMessageId: msg.replyToMessageId
        )
        var list = messagesByConversation[msg.conversationId] ?? []
        list.removeAll { $0.id == msg.id || ($0.clientMessageId != nil && $0.clientMessageId == msg.clientMessageId) }
        if msg.deletedAt == nil {
            list.append(mapped)
            localStore?.upsertMessages([mapped], accountId: ownAccountId)
        } else {
            localStore?.removeMessage(msg.id, accountId: ownAccountId)
        }
        if let optimistic = msg.clientMessageId, optimistic != msg.id {
            localStore?.removeMessage(optimistic, accountId: ownAccountId)
        }
        messagesByConversation[msg.conversationId] = list.sorted {
            ($0.conversationSequence ?? .max, $0.createdAt, $0.id) < ($1.conversationSequence ?? .max, $1.createdAt, $1.id)
        }
        if msg.conversationSequence >= (wireLatest[msg.conversationId]?.conversationSequence ?? 0) {
            wireLatest[msg.conversationId] = msg.deletedAt == nil ? msg : nil
            if let index = conversations.firstIndex(where: { $0.id == msg.conversationId }) {
                conversations[index].lastMessagePreview = msg.deletedAt == nil ? msg.body : "Message deleted"
                conversations[index].lastActivityAt = mapped.createdAt
                conversations[index].isNewlyConnectedEmptyDM = false
            }
        }
    }

    func refreshPeopleAndBots(accountId: String, generation: UUID) async {
        guard let token = try? await accessToken(accountId: accountId) else { return }
        async let contacts = try? api.fetchContacts(token: token)
        async let registered = try? api.fetchBots(token: token)
        async let requests = try? api.contactRequests(token: token)
        let (people, botCards, contactRequests) = await (contacts, registered, requests)
        guard syncGeneration == generation else { return }
        if let people { accountContacts = people }
        if let botCards {
            accountBots = botCards.filter { $0.ownerAccountId == accountId && $0.agentKind != "worker" }
            bots = accountBots.map {
                BotSummary(
                    id: $0.botId, name: $0.displayName, ownerName: activeSession?.displayName ?? "",
                    seed: $0.avatarDescriptor?.seed ?? $0.botId, agentKind: $0.agentKind,
                    status: .waiting, activeWorkerSummary: "", lastActivityLabel: "",
                    hostOnline: $0.hostOnline, items: [], files: []
                )
            }
        }
        if let contactRequests {
            activityItems = contactRequests.filter { $0.direction == "incoming" }.map {
                ActivityInboxItem(
                    id: $0.id, kind: .contactRequest, title: "Contact request",
                    subtitle: $0.message ?? "Wants to connect with you", actorName: $0.counterpart.resolvedName,
                    actorSeed: $0.counterpart.id, actorKind: .person, timestampLabel: ""
                )
            }
        }
    }

    func openPersonChat(_ accountId: String) async throws -> ConversationSummary {
        guard let own = activeSession?.accountId else { throw CancellationError() }
        if let existing = conversations.first(where: { $0.peerAccountId == accountId }) { return existing }
        let snapshot = try await api.openDirectChat(
            peer: accountId, operationId: UUID().uuidString.lowercased(), token: try await accessToken(accountId: own)
        )
        guard activeSession?.accountId == own else { throw CancellationError() }
        upsertConversation(snapshot, ownAccountId: own)
        guard let result = conversations.first(where: { $0.id == snapshot.id }) else { throw GatewayClientError.invalidData }
        return result
    }

    func createAccountGroup(title: String, people: Set<String>, botIds: Set<String>, operationId: String) async throws -> ConversationSummary {
        guard let own = activeSession?.accountId else { throw CancellationError() }
        let snapshot = try await api.createGroup(
            title: title, people: people.sorted(), bots: botIds.sorted(), operationId: operationId,
            token: try await accessToken(accountId: own)
        )
        guard activeSession?.accountId == own else { throw CancellationError() }
        upsertConversation(snapshot, ownAccountId: own)
        guard let result = conversations.first(where: { $0.id == snapshot.id }) else { throw GatewayClientError.invalidData }
        return result
    }

    func requestPerson(_ handle: String) async throws -> ConversationSummary? {
        guard let own = activeSession?.accountId else { throw CancellationError() }
        let token = try await accessToken(accountId: own)
        let profile = try await api.fetchPerson(handle: handle, token: token)
        if accountContacts.contains(where: { $0.id == profile.accountId }) {
            return try await openPersonChat(profile.accountId)
        }
        let request = try await api.requestContact(peer: profile.accountId, token: token)
        guard activeSession?.accountId == own else { throw CancellationError() }
        if request.status == "accepted" { return try await openPersonChat(profile.accountId) }
        return nil
    }

    func openConversation(_ id: String) async {
        visibleConversation = id
        if !isPreviewMode { await loadConversationHistory(id) }
        guard visibleConversation == id else { return }
        markConversationRead(id)
    }

    func leaveConversation(_ id: String) {
        if visibleConversation == id { visibleConversation = nil }
    }

    func canLoadOlderHistory(_ id: String) -> Bool { historyCursors[id] != nil }

    func loadConversationHistory(_ id: String, older: Bool = false) async {
        guard let own = activeSession?.accountId, !isPreviewMode else { return }
        if !older && loadedHistory.contains(id) { return }
        let before = older ? historyCursors[id] : nil
        if older && before == nil { return }
        let generation = syncGeneration
        do {
            let page = try await api.fetchMessages(conversationId: id, beforeSequence: before, token: try await accessToken(accountId: own))
            guard syncGeneration == generation, !Task.isCancelled else { return }
            for message in page.messages { applyWireMessage(message, ownAccountId: own) }
            historyCursors[id] = page.hasMore ? page.nextBeforeSequence : nil
            loadedHistory.insert(id)
            routePendingNotice()
        } catch {
            if syncGeneration == generation && !Task.isCancelled { chatAlert = error.localizedDescription }
        }
    }

    // MARK: - Chat Actions

    func messages(for conversationId: String, threadId: String? = nil) -> [ChatMessage] {
        let all = messagesByConversation[conversationId] ?? []
        guard let threadId else { return all }
        return all.filter { $0.threadId == nil || $0.threadId == threadId }
    }

    func sendTextMessage(
        in conversationId: String,
        body: String,
        threadId: String? = nil,
        replyTo: ChatMessage? = nil
    ) {
        let trimmed = body.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let clientMessageId = UUID().uuidString.lowercased()
        guard let me = activeSession ?? (isPreviewMode ? PreviewData.primaryAccount : nil) else { return }
        let message = ChatMessage(
            id: clientMessageId,
            clientMessageId: clientMessageId,
            conversationId: conversationId,
            threadId: threadId,
            authorKind: .me,
            authorAccountId: me.accountId,
            authorName: me.displayName,
            authorSeed: me.avatarSeed,
            kind: .text,
            text: trimmed,
            createdAt: Date(),
            deliveryState: isPreviewMode ? .sent : .sending,
            replyToMessageId: replyTo?.id,
            replyToPreviewText: replyTo?.text,
            replyToAuthorName: replyTo?.senderHeaderLabel
        )
        appendLocalMessage(message, in: conversationId, previewText: trimmed)

        if let conv = conversations.first(where: { $0.id == conversationId }),
           conv.kind == .direct,
           conv.isPrivateP2P,
           let peerId = conv.peerAccountId {
            Task {
                do {
                    let receipt = try await privateP2P.sendPrivateMessage(
                        to: peerId,
                        kind: .person,
                        body: trimmed,
                        messageId: clientMessageId
                    )
                    if var list = messagesByConversation[conversationId],
                       let idx = list.firstIndex(where: { $0.id == message.id }) {
                        list[idx].deliveryState = receipt.deliveredToPeer ? .delivered : .sent
                        messagesByConversation[conversationId] = list
                    }
                    if receipt.peerOffline {
                        statusBanner = "Private peer is offline."
                    }
                } catch {
                    if var list = messagesByConversation[conversationId],
                       let idx = list.firstIndex(where: { $0.id == message.id }) {
                        list[idx].deliveryState = .failed
                        messagesByConversation[conversationId] = list
                    }
                    statusBanner = error.localizedDescription
                }
            }
            return
        }

        if !isPreviewMode, let conv = conversations.first(where: { $0.id == conversationId }) {
            Task { await deliverMessage(message, in: conv, accountId: me.accountId) }
        }
    }

    private func deliverMessage(_ message: ChatMessage, in conversation: ConversationSummary, accountId: String) async {
        let generation = syncGeneration
        do {
            let confirmed = try await api.sendMessage(
                conversationId: conversation.id, clientMessageId: message.clientMessageId ?? message.id,
                body: message.text, replyToMessageId: message.replyToMessageId,
                token: try await accessToken(accountId: accountId)
            )
            guard generation == syncGeneration else { return }
            outbox.resolve(messageID: message.id)
            applyWireMessage(confirmed, ownAccountId: accountId)
            syncWake.wake()
        } catch {
            guard generation == syncGeneration else { return }
            let kept = outbox.keep(message, in: conversation, after: error) { [weak self] conv, msg in
                await self?.deliverMessage(msg, in: conv, accountId: accountId)
            }
            if !kept, let idx = messagesByConversation[conversation.id]?.firstIndex(where: { $0.id == message.id }) {
                messagesByConversation[conversation.id]?[idx].deliveryState = .failed
            }
        }
    }

    func sendVoiceMessage(
        in conversationId: String,
        attachment: VoiceMessageAttachment,
        threadId: String? = nil
    ) {
        let me = activeSession ?? PreviewData.primaryAccount
        let message = ChatMessage(
            id: UUID().uuidString.lowercased(),
            conversationId: conversationId,
            threadId: threadId,
            authorKind: .me,
            authorAccountId: me.accountId,
            authorName: me.displayName,
            authorSeed: me.avatarSeed,
            kind: .voice,
            text: "",
            createdAt: Date(),
            deliveryState: .sent,
            voiceAttachment: attachment
        )
        appendLocalMessage(message, in: conversationId, previewText: "Voice message (\(attachment.formattedDuration))")
    }

    func transcribeVoiceBubble(
        messageId: String,
        in conversationId: String,
        using recorder: VoiceMessageRecorder
    ) async {
        guard var list = messagesByConversation[conversationId],
              let idx = list.firstIndex(where: { $0.id == messageId }),
              let attachment = list[idx].voiceAttachment else { return }

        list[idx].voiceAttachment?.isTranscribing = true
        messagesByConversation[conversationId] = list

        do {
            let transcript = try await recorder.transcribeExistingVoiceMessage(attachment)
            if var updated = messagesByConversation[conversationId],
               let index = updated.firstIndex(where: { $0.id == messageId }) {
                updated[index].voiceAttachment?.transcript = transcript
                updated[index].voiceAttachment?.isTranscribing = false
                messagesByConversation[conversationId] = updated
            }
        } catch {
            if var updated = messagesByConversation[conversationId],
               let index = updated.firstIndex(where: { $0.id == messageId }) {
                updated[index].voiceAttachment?.isTranscribing = false
                messagesByConversation[conversationId] = updated
            }
        }
    }

    func handoffMessageToBot(
        _ sourceMessage: ChatMessage,
        targetBot: BotSummary,
        in conversationId: String,
        threadId: String? = nil
    ) {
        if !isPreviewMode {
            let text = sourceMessage.text
            guard !text.isEmpty else { return }
            Task {
                await sendBotChatMessage(
                    botId: targetBot.id,
                    text: "Follow up on this message from \(sourceMessage.authorName):\n\(text)"
                )
            }
            return
        }
        let me = activeSession ?? PreviewData.primaryAccount
        let card = HandoffCardPayload(
            handoffId: "ho-\(UUID().uuidString.prefix(6).lowercased())",
            senderName: me.displayName,
            senderSeed: me.avatarSeed,
            senderKind: .person,
            receiverBotName: targetBot.name,
            receiverBotSeed: targetBot.seed,
            subject: "Follow up on message from \(sourceMessage.authorName)",
            brief: sourceMessage.text.isEmpty ? "Review attached voice note and draft a summary." : sourceMessage.text,
            workingSeconds: 4,
            sanitizedToolStep: "Inspecting workspace context",
            isCompleted: false
        )
        let message = ChatMessage(
            id: UUID().uuidString.lowercased(),
            conversationId: conversationId,
            threadId: threadId,
            authorKind: .me,
            authorAccountId: me.accountId,
            authorName: me.displayName,
            authorSeed: me.avatarSeed,
            kind: .handoff,
            text: card.subject,
            createdAt: Date(),
            deliveryState: .sent,
            handoff: card
        )
        appendLocalMessage(message, in: conversationId, previewText: "Handed off to \(targetBot.name)")
    }

    func togglePin(messageId: String, in conversationId: String) {
        guard var list = messagesByConversation[conversationId],
              let idx = list.firstIndex(where: { $0.id == messageId }) else { return }
        list[idx].isPinned.toggle()
        messagesByConversation[conversationId] = list
    }

    func deleteMessages(_ messageIds: Set<String>, in conversationId: String) {
        guard var list = messagesByConversation[conversationId] else { return }
        list.removeAll { messageIds.contains($0.id) }
        messagesByConversation[conversationId] = list
    }

    func forwardMessages(_ messages: [ChatMessage], to targetConversationId: String) {
        for msg in messages {
            let body = msg.text.isEmpty ? "Forwarded voice message" : "Forwarded from \(msg.senderHeaderLabel):\n\(msg.text)"
            sendTextMessage(in: targetConversationId, body: body)
        }
    }

    func createGroup(title: String, selectedBotIds: Set<String>) -> ConversationSummary {
        let cleanTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
        let me = activeSession ?? PreviewData.primaryAccount
        let chosenBots = bots.filter { selectedBotIds.contains($0.id) }
        let mosaic = [KnotportAvatarDescriptor(name: me.displayName, seed: me.avatarSeed, kind: .person)]
            + chosenBots.map { KnotportAvatarDescriptor(name: $0.name, seed: $0.seed, kind: .bot) }
        let mainThread = GroupThreadSummary(id: "thread-\(UUID().uuidString.prefix(6))", title: "Main room", createdAt: Date(), messageCount: chosenBots.count, unreadCount: 0)
        let conv = ConversationSummary(
            id: "conv-grp-\(UUID().uuidString.prefix(8).lowercased())",
            kind: .group,
            title: cleanTitle.isEmpty ? "New group" : cleanTitle,
            peerAccountId: nil,
            avatarSeed: UUID().uuidString,
            mosaicMembers: mosaic,
            lastMessagePreview: chosenBots.first.map { "\(me.displayName) invited \($0.name)" } ?? "Group created",
            lastActivityAt: Date(),
            unreadCount: 0,
            isPinned: false,
            isMuted: false,
            isPrivateP2P: false,
            isNewlyConnectedEmptyDM: false,
            membersCount: 1 + chosenBots.count,
            botMentionTargets: chosenBots.map {
                ChatMentionTarget(
                    id: $0.id,
                    displayName: $0.name,
                    kind: .bot,
                    seed: $0.seed,
                    ownerName: $0.ownerName,
                    botId: $0.id,
                    accountId: me.accountId,
                    requiresFirstTimePermission: false
                )
            },
            personMentionTargets: [],
            threads: [mainThread],
            activeThreadId: mainThread.id,
            lastReadSequence: 0
        )
        conversations.insert(conv, at: 0)
        messagesByConversation[conv.id] = chosenBots.map { bot in
            ChatMessage(
                id: UUID().uuidString.lowercased(),
                conversationId: conv.id,
                threadId: mainThread.id,
                authorKind: .system,
                authorAccountId: me.accountId,
                authorName: "System",
                authorSeed: "system",
                kind: .event,
                text: "\(me.displayName) invited \(bot.name)",
                createdAt: Date(),
                deliveryState: .read
            )
        }
        return conv
    }

    func addPersonContact(handle: String) {
        let clean = handle.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "@", with: "")
        guard !clean.isEmpty else { return }
        let conv = ConversationSummary(
            id: "conv-dm-\(UUID().uuidString.prefix(8).lowercased())",
            kind: .direct,
            title: clean.capitalized,
            peerAccountId: "acct_\(clean.lowercased())",
            avatarSeed: "seed-\(clean.lowercased())",
            mosaicMembers: [],
            lastMessagePreview: "Connected on Knotport",
            lastActivityAt: Date(),
            unreadCount: 0,
            isPinned: false,
            isMuted: false,
            isPrivateP2P: false,
            isNewlyConnectedEmptyDM: true,
            membersCount: 2,
            botMentionTargets: [],
            personMentionTargets: [],
            threads: [],
            activeThreadId: nil,
            lastReadSequence: 0
        )
        conversations.insert(conv, at: 0)
        messagesByConversation[conv.id] = []
    }

    // MARK: - Group Threads

    func createThread(in conversationId: String, title: String) -> GroupThreadSummary? {
        let clean = title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty,
              let idx = conversations.firstIndex(where: { $0.id == conversationId }) else { return nil }
        let thread = GroupThreadSummary(
            id: "thread-\(UUID().uuidString.prefix(8).lowercased())",
            title: clean,
            createdAt: Date(),
            messageCount: 0,
            unreadCount: 0
        )
        conversations[idx].threads.append(thread)
        conversations[idx].activeThreadId = thread.id
        return thread
    }

    func renameThread(in conversationId: String, threadId: String, newTitle: String) {
        let clean = newTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty,
              let cIdx = conversations.firstIndex(where: { $0.id == conversationId }),
              let tIdx = conversations[cIdx].threads.firstIndex(where: { $0.id == threadId }) else { return }
        conversations[cIdx].threads[tIdx].title = clean
    }

    func deleteThread(in conversationId: String, threadId: String) {
        guard let cIdx = conversations.firstIndex(where: { $0.id == conversationId }),
              conversations[cIdx].threads.count > 1 else { return }
        conversations[cIdx].threads.removeAll { $0.id == threadId }
        if conversations[cIdx].activeThreadId == threadId {
            conversations[cIdx].activeThreadId = conversations[cIdx].threads.first?.id
        }
        messagesByConversation[conversationId]?.removeAll { $0.threadId == threadId }
    }

    func setActiveThread(in conversationId: String, threadId: String) {
        guard let idx = conversations.firstIndex(where: { $0.id == conversationId }) else { return }
        conversations[idx].activeThreadId = threadId
    }

    // MARK: - Bot Decisions, HostRPC, P2P, Network

    func refreshPairedMacState() async {
        if !isPreviewMode { await gateways.refreshed(); return }
        do {
            let state = try await hostRPC.refreshHostState()
            applyHostState(state)
        } catch {
            pairedMacNode = await hostRPC.currentPairedNode()
            pendingBotCommandsCount = await hostRPC.pendingCommandCount()
        }
    }

    func loadBotDetail(botId: String) async {
        do {
            let detail = try await hostRPC.fetchBotDetail(botId: botId)
            if !detail.messages.isEmpty || !isPreviewMode {
                if !isPreviewMode || (botChatEntriesByBot[botId]?.isEmpty ?? true) {
                    botChatEntriesByBot[botId] = detail.messages
                }
            }
            if let idx = bots.firstIndex(where: { $0.id == botId }) {
                if !detail.items.isEmpty || !isPreviewMode {
                    bots[idx].items = detail.items
                }
                if !detail.files.isEmpty || !isPreviewMode {
                    bots[idx].files = detail.files
                }
            }
            for decision in detail.decisions where !botDecisions.contains(where: { $0.id == decision.id }) {
                botDecisions.append(decision)
            }
        } catch {
            // Keep cached/preview bot detail when host is offline.
        }
        privateSessionsByBot[botId] = await privateP2P.sessionState(for: botId, kind: .bot)
    }

    func sendBotChatMessage(botId: String, text: String) async {
        if !isPreviewMode {
            guard let gateway = gateways.targetForBot(botId) ?? currentGateway?.id else {
                chatAlert = "Choose a Mac for this bot."
                return
            }
            do {
                let title = bots.first { $0.id == botId }?.name ?? "Bot"
                try await gateways.submit(to: gateway, kind: .messageBot, title: "Message to \(title)", botId: botId, text: text)
            } catch { chatAlert = error.localizedDescription }
            return
        }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        let entryId = UUID().uuidString.lowercased()
        let optimistic = HostBotChatEntry(
            id: entryId,
            senderIsOwner: true,
            senderLabel: "You",
            text: trimmed,
            createdAt: Date(),
            isQueuedOffline: false
        )
        var list = botChatEntriesByBot[botId] ?? []
        list.append(optimistic)
        botChatEntriesByBot[botId] = list

        do {
            let status: HostCommandDeliveryState
            if privateSessionsByBot[botId]?.isPrivateActive == true {
                _ = try await privateP2P.sendPrivateMessage(
                    to: botId,
                    kind: .bot,
                    body: trimmed,
                    messageId: entryId
                )
                status = .sent
            } else {
                status = try await hostRPC.sendBotMessage(botId: botId, text: trimmed)
            }
            pendingBotCommandsCount = await hostRPC.pendingCommandCount()
            if status == .queuedOffline,
               var updated = botChatEntriesByBot[botId],
               let idx = updated.firstIndex(where: { $0.id == entryId }) {
                let current = updated[idx]
                updated[idx] = HostBotChatEntry(
                    id: current.id,
                    senderIsOwner: current.senderIsOwner,
                    senderLabel: current.senderLabel,
                    text: current.text,
                    createdAt: current.createdAt,
                    isQueuedOffline: true
                )
                botChatEntriesByBot[botId] = updated
                statusBanner = "Mac is offline. Message queued to send on reconnect."
            }
        } catch {
            statusBanner = error.localizedDescription
        }
    }

    func resolveBotDecision(decisionId: String, option: BotDecisionOption) {
        guard let idx = botDecisions.firstIndex(where: { $0.id == decisionId }) else { return }
        let decision = botDecisions[idx]
        let optionIndex = decision.options.firstIndex(where: { $0.id == option.id })
        botDecisions[idx].resolvedOptionLabel = option.label
        if let actIdx = activityItems.firstIndex(where: { $0.decisionId == decisionId }) {
            activityItems[actIdx].isResolved = true
        }
        if let botIdx = bots.firstIndex(where: { $0.id == decision.botId }) {
            let remaining = botDecisions.contains { $0.botId == decision.botId && $0.resolvedOptionLabel == nil }
            bots[botIdx].status = remaining ? .needsYou : .inProgress
        }
        Task {
            do {
                let delivery = try await hostRPC.replyToBotDecision(
                    botId: decision.botId,
                    decisionId: decisionId,
                    optionId: option.id,
                    optionIndex: optionIndex,
                    customReply: option.label,
                    questionId: nil
                )
                pendingBotCommandsCount = await hostRPC.pendingCommandCount()
                if delivery == .queuedOffline {
                    statusBanner = "Mac is offline. Decision queued to send on reconnect."
                }
            } catch {
                statusBanner = error.localizedDescription
            }
        }
    }

    func resolveActivityRequest(_ itemId: String, accepted: Bool) {
        if !isPreviewMode {
            guard let own = activeSession?.accountId else { return }
            let generation = syncGeneration
            Task {
                do {
                    try await api.resolveContactRequest(itemId, accepted: accepted, token: accessToken(accountId: own))
                    await refreshPeopleAndBots(accountId: own, generation: generation)
                } catch {
                    if generation == syncGeneration { dashboardAlert = error.localizedDescription }
                }
            }
            return
        }
        guard let idx = activityItems.firstIndex(where: { $0.id == itemId }) else { return }
        activityItems[idx].isResolved = true
        statusBanner = accepted ? "Request accepted." : "Request declined."
    }

    func reconnectPairedMac() async {
        if !isPreviewMode { gateways.recover(); return }
        do {
            let updated = try await hostRPC.reconnectPairedNode()
            applyPairedNodeUpdate(updated)
            await refreshPairedMacState()
        } catch {
            statusBanner = error.localizedDescription
        }
    }

    @discardableResult
    func pairMac(code: String, directEndpoint: URL? = nil) async -> Bool {
        if !isPreviewMode {
            guard let own = activeSession?.accountId, let bridge = hostRPC as? LiveHostRPCBridge else {
                showingSignInSheet = true
                return false
            }
            do {
                _ = try await bridge.pairGateway(
                    code: code, accountId: own, installationKey: keychain.installationSigningKey(),
                    directEndpoint: directEndpoint
                )
                guard activeSession?.accountId == own else { return false }
                gateways.recover()
                dashboardAlert = "Paired. If tasks don’t appear, check Task access in Mobile settings on your Mac."
                return true
            } catch {
                statusBanner = error.localizedDescription
                return false
            }
        }
        do {
            let node = try await hostRPC.pairMac(pairingToken: code)
            applyPairedNodeUpdate(node)
            savedMacHosts = await hostRPC.listSavedHosts()
            statusBanner = "Paired with \(node.name)."
            await refreshPairedMacState()
            return true
        } catch {
            statusBanner = error.localizedDescription
            return false
        }
    }

    func connectDirectMac(
        endpointInput: String,
        displayName: String? = nil,
        pairingCodeOrToken: String? = nil
    ) async {
        do {
            let node = try await hostRPC.connectDirectHost(
                endpointInput: endpointInput,
                displayName: displayName,
                pairingCodeOrToken: pairingCodeOrToken
            )
            applyPairedNodeUpdate(node)
            savedMacHosts = await hostRPC.listSavedHosts()
            statusBanner = "Connected to \(node.name) (\(node.transport.rawValue))."
            await refreshPairedMacState()
        } catch {
            statusBanner = error.localizedDescription
        }
    }

    func selectSavedMacHost(_ hostId: String) async {
        if !isPreviewMode { activeGatewayId = hostId; return }
        do {
            let node = try await hostRPC.selectHost(id: hostId)
            applyPairedNodeUpdate(node)
            savedMacHosts = await hostRPC.listSavedHosts()
            await refreshPairedMacState()
        } catch {
            statusBanner = error.localizedDescription
        }
    }

    func unpairMac() async {
        if !isPreviewMode {
            guard let accountId = activeSession?.accountId, let profileId = currentGateway?.profileId,
                  let bridge = hostRPC as? LiveHostRPCBridge else { return }
            do {
                try await bridge.forgetGatewayProfile(id: profileId, accountId: accountId)
                await gateways.refreshed()
            } catch { statusBanner = error.localizedDescription }
            return
        }
        do {
            try await hostRPC.unpairMac()
            pairedMacNode = nil
            savedMacHosts = await hostRPC.listSavedHosts()
            activeHostWorkers = []
            pendingBotCommandsCount = 0
            statusBanner = "Unpaired Mac host."
        } catch {
            statusBanner = error.localizedDescription
        }
    }

    func registerP2PDeviceKeys() async {
        do {
            deviceP2PIdentity = try await privateP2P.registerDeviceKeys()
            statusBanner = "Device keys synced with P2P directory."
        } catch {
            deviceP2PIdentity = await privateP2P.deviceIdentityStatus()
            statusBanner = error.localizedDescription
        }
    }

    func togglePrivateMode(for conversationId: String) async {
        guard let idx = conversations.firstIndex(where: { $0.id == conversationId }),
              let peerId = conversations[idx].peerAccountId else { return }
        if conversations[idx].isPrivateP2P {
            await privateP2P.disablePrivateMode(for: peerId, kind: .person)
            privateSessionsByPeer[peerId] = .standard
            conversations[idx].isPrivateP2P = false
        } else {
            do {
                let state = try await privateP2P.enablePrivateMode(for: peerId, kind: .person)
                privateSessionsByPeer[peerId] = state
                conversations[idx].isPrivateP2P = state.isPrivateActive
            } catch {
                statusBanner = error.localizedDescription
            }
        }
    }

    func toggleBotPrivateMode(for botId: String) async {
        if privateSessionsByBot[botId]?.isPrivateActive == true {
            await privateP2P.disablePrivateMode(for: botId, kind: .bot)
            privateSessionsByBot[botId] = .standard
        } else {
            do {
                let state = try await privateP2P.enablePrivateMode(for: botId, kind: .bot)
                privateSessionsByBot[botId] = state
            } catch {
                statusBanner = error.localizedDescription
            }
        }
    }

    func verifyPeerPrivateKey(
        peerId: String,
        kind: PrivatePeerKind,
        acceptKeyChange: Bool = false
    ) async {
        do {
            let state = try await privateP2P.verifyPeer(
                for: peerId,
                kind: kind,
                acceptKeyChange: acceptKeyChange
            )
            switch kind {
            case .person:
                privateSessionsByPeer[peerId] = state
            case .bot:
                privateSessionsByBot[peerId] = state
            }
            statusBanner = "Safety number marked as verified."
        } catch {
            statusBanner = error.localizedDescription
        }
    }

    func verifyCustomDomain(for resourceId: String) async {
        guard let idx = networkResources.firstIndex(where: { $0.id == resourceId }) else { return }
        if isPreviewMode {
            let current = networkResources[idx]
            networkResources[idx] = NetworkResourceSummary(
                id: current.id,
                slug: current.slug,
                title: current.title,
                summary: current.summary,
                publisherName: current.publisherName,
                publisherHandle: current.publisherHandle,
                category: current.category,
                deliveryInterfaces: current.deliveryInterfaces,
                visibilityLabel: current.visibilityLabel,
                isOwnedByCurrentUser: current.isOwnedByCurrentUser,
                customDomain: current.customDomain,
                customDomainStatus: .verified,
                dnsTarget: current.dnsTarget,
                snapshotHTML: current.snapshotHTML,
                snapshotUpdatedLabel: current.snapshotUpdatedLabel,
                analytics: current.analytics,
                updatedAt: Date()
            )
            return
        }
        if let token = activeSession?.accessToken,
           let status = try? await api.verifyResourceDomain(resourceId: resourceId, token: token) {
            let current = networkResources[idx]
            networkResources[idx] = NetworkResourceSummary(
                id: current.id,
                slug: current.slug,
                title: current.title,
                summary: current.summary,
                publisherName: current.publisherName,
                publisherHandle: current.publisherHandle,
                category: current.category,
                deliveryInterfaces: current.deliveryInterfaces,
                visibilityLabel: current.visibilityLabel,
                isOwnedByCurrentUser: current.isOwnedByCurrentUser,
                customDomain: current.customDomain,
                customDomainStatus: status,
                dnsTarget: current.dnsTarget,
                snapshotHTML: current.snapshotHTML,
                snapshotUpdatedLabel: current.snapshotUpdatedLabel,
                analytics: current.analytics,
                updatedAt: Date()
            )
        }
    }

    func markConversationRead(_ conversationId: String) {
        guard let idx = conversations.firstIndex(where: { $0.id == conversationId }) else { return }
        if isPreviewMode { conversations[idx].unreadCount = 0; return }
        guard let own = activeSession?.accountId,
              let sequence = messagesByConversation[conversationId]?.compactMap(\.conversationSequence).max(),
              sequence > conversations[idx].lastReadSequence,
              sequence > requestedReadSequences[conversationId, default: 0] else { return }
        requestedReadSequences[conversationId] = sequence
        let generation = syncGeneration
        Task {
            defer {
                if generation == syncGeneration && requestedReadSequences[conversationId] == sequence {
                    requestedReadSequences[conversationId] = nil
                }
            }
            do {
                let read = try await api.advanceReadCursor(
                    conversationId: conversationId, sequence: sequence, token: try await accessToken(accountId: own)
                )
                guard generation == syncGeneration,
                      let row = conversations.firstIndex(where: { $0.id == conversationId }) else { return }
                let newRead = max(readSequences[conversationId, default: 0], read.lastReadSequence)
                readSequences[conversationId] = newRead
                conversations[row].lastReadSequence = newRead
                let latest = wireConversations[conversationId]?.latestMessageSequence ?? sequence
                conversations[row].unreadCount = max(0, Int(latest - newRead))
                persistChatProjection(accountId: own)
                syncWake.wake()
            } catch {
                if generation == syncGeneration { syncWake.wake() }
            }
        }
    }

    private func appendLocalMessage(_ message: ChatMessage, in conversationId: String, previewText: String) {
        var list = messagesByConversation[conversationId] ?? []
        list.append(message)
        messagesByConversation[conversationId] = list
        if let idx = conversations.firstIndex(where: { $0.id == conversationId }) {
            conversations[idx].lastMessagePreview = previewText
            conversations[idx].lastActivityAt = message.createdAt
            conversations[idx].isNewlyConnectedEmptyDM = false
        }
        if let accountId = activeSession?.accountId {
            localStore?.upsertMessages([message], accountId: accountId)
        }
    }
}


extension AppModel {
    var currentGateway: GatewayCoordinator.Node? {
        gateways.nodes.first { $0.id == activeGatewayId } ?? gateways.nodes.first
    }

    var macStatus: PairedMacNode? {
        if isPreviewMode { return pairedMacNode }
        return currentGateway.map(gatewayStatus)
    }

    var savedMacStatuses: [PairedMacNode] {
        if isPreviewMode { return savedMacHosts.filter { $0.id != pairedMacNode?.id } }
        return gateways.nodes.filter { $0.id != currentGateway?.id }.map(gatewayStatus)
    }

    private func gatewayStatus(_ gateway: GatewayCoordinator.Node) -> PairedMacNode {
        PairedMacNode(
            id: gateway.id, name: gateway.name, transport: gateway.online ? gateway.transport : .offline,
            latencyMs: nil, runningWorkersCount: gateway.tasks.filter { $0.status == .running }.count,
            lastHeartbeatLabel: gateway.lastUpdatedAt.map { GatewayClock.date($0).formatted(.relative(presentation: .named)) } ?? "Never",
            pendingCommandsCount: gateways.actions.values.filter { $0.gatewayId == gateway.id && !$0.status.isTerminal }.count
        )
    }

    var pinnedSuperBotId: String? {
        if isPreviewMode { return bots.first { $0.name.caseInsensitiveCompare("Super") == .orderedSame }?.id }
        return accountBots.first { $0.isDefaultAgent && $0.displayName.caseInsensitiveCompare("Super") == .orderedSame }?.id
            ?? accountBots.first { $0.displayName.caseInsensitiveCompare("Super") == .orderedSame }?.id
    }

    func receiveStreamNotice(_ notice: PhoneNotice) {
        guard !isPreviewMode, UIApplication.shared.applicationState == .active,
              notifications.claim(notice) else { return }
        present(notice)
    }

    @discardableResult
    func receivePush(_ notice: PhoneNotice, tapped: Bool, presentedBySystem: Bool = false) async -> Bool {
        guard let accountId = activeSession?.accountId else { return false }
        if let deadline = notice.freshUntil, deadline <= GatewayClock.now { return false }
        if presentedBySystem || tapped { notifications.remember(notice) }
        if tapped {
            livePendingNotice = PhoneNotice(
                eventId: notice.eventId, kind: notice.kind,
                freshUntil: notice.freshUntil ?? GatewayClock.now + GatewayClock.alertFreshness
            )
        }
        gateways.recover()
        let generation = syncGeneration
        if notice.kind == .chat {
            for _ in 0..<8 {
                if await runSingleSyncPass(accountId: accountId, generation: generation) != .more { break }
            }
        } else {
            await gateways.refreshed()
        }
        guard generation == syncGeneration else { return false }
        routePendingNotice()
        if !presentedBySystem, !tapped, let verified = verifiedNotice(notice), notifications.claim(verified) {
            present(verified)
        }
        return noticeRoute != nil || verifiedNotice(notice) != nil
    }

    private func verifiedNotice(_ notice: PhoneNotice) -> PhoneNotice? {
        let deadline: Int64
        switch notice.kind {
        case .chat:
            guard let message = messagesByConversation.values.lazy.flatMap({ $0 }).first(where: { $0.id.lowercased() == notice.eventId }),
                  message.authorKind == .peer else { return nil }
            deadline = Int64(message.createdAt.timeIntervalSince1970 * 1_000) + GatewayClock.alertFreshness
        case .gateway:
            guard let match = attentionMatching(notice.eventId), let attention = match.record.attention else { return nil }
            guard let freshUntil = attention.alertDeadline else { return nil }
            deadline = freshUntil
        }
        let verified = PhoneNotice(eventId: notice.eventId, kind: notice.kind, freshUntil: min(deadline, notice.freshUntil ?? .max))
        return verified.isFresh ? verified : nil
    }

    private func attentionMatching(_ eventId: String) -> (gatewayId: String, record: GatewayRecord)? {
        for gateway in gateways.nodes {
            if let record = gateway.attention.first(where: { $0.attentionEventId?.lowercased() == eventId }) {
                return (gateway.id, record)
            }
        }
        return nil
    }

    private func present(_ notice: PhoneNotice) {
        visibleNotice = notice
    }

    func routePendingNotice() {
        guard let notice = livePendingNotice else { return }
        guard notice.isFresh else { livePendingNotice = nil; return }
        guard verifiedNotice(notice) != nil else { return }
        switch notice.kind {
        case .gateway:
            guard let match = attentionMatching(notice.eventId), let id = match.record.attention?.id else { return }
            selectedTab = .dashboard
            noticeRoute = .attention(gatewayId: match.gatewayId, attentionId: id)
        case .chat:
            guard let match = messagesByConversation.first(where: { _, messages in
                messages.contains { $0.id.lowercased() == notice.eventId }
            }) else { return }
            selectedTab = .chats
            noticeRoute = .conversation(match.key)
        }
        livePendingNotice = nil
    }
}
