import SwiftUI

struct BotDetailView: View {
    enum Segment: String, CaseIterable, Identifiable {
        case chat = "Chat"
        case items = "Items"
        var id: Self { self }
    }

    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let botId: String

    @State private var segment: Segment = .chat
    @State private var draft = ""
    @State private var showingInfoSheet = false
    @State private var showingPrivateVerification = false

    private var bot: BotSummary? {
        model.bots.first { $0.id == botId }
    }

    private var pendingDecisions: [BotDecisionCard] {
        model.botDecisions.filter { $0.botId == botId && $0.resolvedOptionLabel == nil }
    }

    private var chatEntries: [HostBotChatEntry] {
        model.botChatEntriesByBot[botId] ?? []
    }

    private var botPrivateState: PrivateP2PSessionState {
        model.privateSessionsByBot[botId] ?? .standard
    }

    var body: some View {
        ZStack {
            KnotportTheme.chatCanvasGradient.ignoresSafeArea()

            if let bot {
                switch segment {
                case .chat:
                    botChatSection(bot)
                case .items:
                    botItemsSection(bot)
                        .padding(.top, 92)
                }
            }
        }
        .overlay(alignment: .top) {
            if let bot {
                VStack(spacing: 6) {
                    KnotportFloatingDetailHeader(
                        title: bot.name,
                        subtitle: botPrivateState.isPrivateActive ? "\(bot.status.rawValue) · Private" : bot.status.rawValue,
                        showsPrivateLock: botPrivateState.isPrivateActive,
                        subtitleTint: botPrivateState.isPrivateActive ? KnotportTheme.privateBadge : nil,
                        onBack: { dismiss() },
                        onTapTitle: { showingInfoSheet = true }
                    ) {
                        Button {
                            showingInfoSheet = true
                        } label: {
                            KnotportAvatarView(
                                descriptor: KnotportAvatarDescriptor(name: bot.name, seed: bot.seed, kind: .bot),
                                size: 28
                            )
                            .frame(width: 38, height: 38)
                        }
                        .buttonStyle(.plain)
                        .knotportGlassCircle(interactive: true)
                        .accessibilityLabel("\(bot.name) info")
                    }

                    Picker("Bot view", selection: $segment) {
                        ForEach(Segment.allCases) { item in
                            Text(item.rawValue).tag(item)
                        }
                    }
                    .pickerStyle(.segmented)
                    .padding(.horizontal, 14)
                }
            }
        }
        .background(InteractivePopGestureEnabler().frame(width: 0, height: 0))
        .toolbar(.hidden, for: .navigationBar)
        .toolbar(.hidden, for: .tabBar)
        .onAppear { model.enterBotChat(botId) }
        .onDisappear { model.leaveBotChat(botId) }
        .task(id: botId) {
            await model.loadBotDetail(botId: botId)
        }
        .sheet(isPresented: $showingInfoSheet) {
            if let bot {
                BotInfoSheet(
                    bot: bot,
                    isPrivateActive: botPrivateState.isPrivateActive,
                    onTogglePrivate: {
                        Task { await model.toggleBotPrivateMode(for: bot.id) }
                    },
                    onOpenPrivateVerification: {
                        showingInfoSheet = false
                        showingPrivateVerification = true
                    }
                )
            }
        }
        .sheet(isPresented: $showingPrivateVerification) {
            if let bot {
                PrivateSessionVerificationSheet(
                    peerId: bot.id,
                    peerName: bot.name,
                    peerKind: .bot,
                    conversationId: nil
                )
            }
        }
    }

    private func activeWorkerStrip(for bot: BotSummary) -> some View {
        HStack(spacing: 8) {
            KnotportAvatarView(
                descriptor: KnotportAvatarDescriptor(name: bot.name, seed: bot.seed, kind: .bot),
                size: 26
            )
            VStack(alignment: .leading, spacing: 1) {
                Text(bot.activeWorkerSummary)
                    .knotportFont(.rowSubtitle)
                    .foregroundStyle(.primary)
                    .lineLimit(1)
                Text("\(bot.agentKind.capitalized) · \(bot.hostOnline ? "Host online" : "Host offline")")
                    .knotportFont(.timestamp)
                    .foregroundStyle(.secondary)
            }
            Spacer()
            BotStatusPill(status: bot.status)
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 8)
        .background(KnotportTheme.cardSurface.opacity(0.88), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(KnotportTheme.hairline.opacity(0.7), lineWidth: 0.5)
        }
    }

    private func botChatSection(_ bot: BotSummary) -> some View {
        ZStack(alignment: .bottom) {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    activeWorkerStrip(for: bot)
                        .padding(.bottom, 10)

                    if !pendingDecisions.isEmpty {
                        KnotportSectionHeader(title: "Needs you")
                            .padding(.bottom, 5)
                        ForEach(pendingDecisions) { decision in
                            BotDecisionQuickReplyCard(decision: decision) { option in
                                model.resolveBotDecision(decisionId: decision.id, option: option)
                            }
                            .padding(.bottom, 10)
                        }
                    }

                    ForEach(Array(chatEntries.enumerated()), id: \.element.id) { index, msg in
                        let prev = index > 0 ? chatEntries[index - 1] : nil
                        let next = index + 1 < chatEntries.count ? chatEntries[index + 1] : nil
                        let isFirstInCluster = prev.map { $0.senderIsOwner != msg.senderIsOwner || $0.senderLabel != msg.senderLabel } ?? true
                        let isLastInCluster = next.map { $0.senderIsOwner != msg.senderIsOwner || $0.senderLabel != msg.senderLabel } ?? true
                        let topSpacing: CGFloat = index == 0 ? 0 : (isFirstInCluster ? 8 : 3)

                        Group {
                            if msg.senderIsOwner {
                                VStack(alignment: .trailing, spacing: 2) {
                                    HStack {
                                        Spacer(minLength: 48)
                                        Text(msg.text)
                                            .knotportFont(.messageBody)
                                            .foregroundStyle(KnotportTheme.ownText)
                                            .padding(.horizontal, 11)
                                            .padding(.vertical, 7)
                                            .background(KnotportTheme.ownBubble, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                                    }
                                    if msg.isQueuedOffline {
                                        Text("Queued · Sends when Mac reconnects")
                                            .knotportFont(.timestamp)
                                            .foregroundStyle(.secondary)
                                    }
                                }
                            } else {
                                HStack(alignment: .bottom, spacing: 6) {
                                    if isLastInCluster {
                                        KnotportAvatarView(
                                            descriptor: KnotportAvatarDescriptor(name: bot.name, seed: bot.seed, kind: .bot),
                                            size: 28
                                        )
                                    } else {
                                        Color.clear.frame(width: 28, height: 1)
                                    }
                                    VStack(alignment: .leading, spacing: 2.5) {
                                        if isFirstInCluster {
                                            Text(msg.senderLabel)
                                                .knotportFont(.timestamp, weight: .medium)
                                                .foregroundStyle(KnotportTheme.agentMention)
                                                .padding(.leading, 4)
                                        }
                                        Text(msg.text)
                                            .knotportFont(.messageBody)
                                            .foregroundStyle(KnotportTheme.peerText)
                                            .padding(.horizontal, 11)
                                            .padding(.vertical, 7)
                                            .background(KnotportTheme.botBubble, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
                                            .overlay {
                                                RoundedRectangle(cornerRadius: 16, style: .continuous)
                                                    .stroke(KnotportTheme.hairline.opacity(0.65), lineWidth: 0.5)
                                            }
                                    }
                                    Spacer(minLength: 36)
                                }
                            }
                        }
                        .padding(.top, topSpacing)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.top, 96)
                .padding(.bottom, 86)
            }

            HStack(alignment: .bottom, spacing: 8) {
                Button {
                    if botPrivateState.isPrivateActive {
                        showingPrivateVerification = true
                    } else {
                        Task { await model.toggleBotPrivateMode(for: bot.id) }
                    }
                } label: {
                    Image(systemName: botPrivateState.isPrivateActive ? "lock.fill" : "lock.open")
                        .font(.system(size: 14, weight: .medium))
                        .foregroundStyle(botPrivateState.isPrivateActive ? KnotportTheme.privateBadge : .primary)
                        .frame(width: 36, height: 36)
                }
                .buttonStyle(.plain)
                .knotportGlassCircle(interactive: true)
                .accessibilityLabel(botPrivateState.isPrivateActive ? "Private session details" : "Enable private bot mode")

                TextField("Message \(bot.name)", text: $draft, axis: .vertical)
                    .knotportFont(.messageBody)
                    .lineLimit(1...4)
                    .padding(.horizontal, 13)
                    .padding(.vertical, 8)
                    .frame(minHeight: 36)
                    .knotportGlassComposer(cornerRadius: 18)

                Button {
                    let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !text.isEmpty else { return }
                    draft = ""
                    Task { await model.sendBotChatMessage(botId: bot.id, text: text) }
                } label: {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 14, weight: .bold))
                        .foregroundStyle(
                            draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                                ? Color.secondary
                                : KnotportTheme.accentForeground
                        )
                        .frame(width: 36, height: 36)
                        .background {
                            if !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                                Circle().fill(KnotportTheme.accent)
                            }
                        }
                }
                .buttonStyle(.plain)
                .modifier(
                    BotSendGlassModifier(
                        isEmpty: draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                    )
                )
                .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(.horizontal, 12)
            .padding(.bottom, 8)
        }
    }

    private func botItemsSection(_ bot: BotSummary) -> some View {
        List {
            ForEach(bot.items) { item in
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(item.title)
                            .knotportFont(.rowTitle)
                            .foregroundStyle(.primary)
                        Spacer()
                        BotStatusPill(status: item.status)
                    }
                    Text(item.detail)
                        .knotportFont(.rowSubtitle)
                        .foregroundStyle(.secondary)
                    Text(item.updatedLabel)
                        .knotportFont(.timestamp)
                        .foregroundStyle(.tertiary)
                }
                .padding(.vertical, 3)
                .listRowBackground(KnotportTheme.canvas)
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
    }


}

struct BotDecisionQuickReplyCard: View {
    let decision: BotDecisionCard
    let onSelect: (BotDecisionOption) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                KnotportAvatarView(
                    descriptor: KnotportAvatarDescriptor(name: decision.botName, seed: decision.botSeed, kind: .bot),
                    size: 26
                )
                VStack(alignment: .leading, spacing: 1) {
                    Text(decision.title)
                        .knotportFont(.rowTitle)
                        .foregroundStyle(.primary)
                    Text(decision.botName)
                        .knotportFont(.timestamp)
                        .foregroundStyle(.secondary)
                }
            }

            Text(decision.summary)
                .knotportFont(.rowSubtitle)
                .foregroundStyle(.secondary)

            HStack(spacing: 8) {
                ForEach(decision.options) { option in
                    Button {
                        onSelect(option)
                    } label: {
                        Text(option.label)
                            .knotportFont(.glassPill)
                            .foregroundStyle(option.isPrimary ? KnotportTheme.accentForeground : .primary)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 6)
                            .background(
                                option.isPrimary ? KnotportTheme.accent : KnotportTheme.subtleFill,
                                in: Capsule()
                            )
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(KnotportTheme.cardSurface, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .stroke(KnotportTheme.statusNeedsYou.opacity(0.35), lineWidth: 0.75)
        }
    }
}

private struct BotSendGlassModifier: ViewModifier {
    let isEmpty: Bool

    func body(content: Content) -> some View {
        if isEmpty {
            content.knotportGlassCircle(interactive: true)
        } else {
            content
        }
    }
}
