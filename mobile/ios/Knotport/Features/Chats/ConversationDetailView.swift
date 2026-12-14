import SwiftUI
import UIKit

struct ConversationDetailView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let conversationId: String

    @State private var draft = ""
    @State private var replyTarget: ChatMessage?
    @State private var revealedTimestampMessageIDs: Set<String> = []
    @State private var expandedHandoffIDs: Set<String> = []
    @State private var isMultiSelectMode = false
    @State private var selectedMessageIDs: Set<String> = []
    @State private var showingMentionPicker = false
    @State private var pendingMentionPermissionTarget: ChatMentionTarget?
    @State private var showingInfoSheet = false
    @State private var showingThreadsSheet = false
    @State private var showingPrivateVerification = false
    @State private var forwardMessages: [ChatMessage]?
    @State private var handoffSourceMessage: ChatMessage?
    @State private var reportTargetMessage: ChatMessage?
    @State private var toastNotice: String?

    @State private var voiceRecorder = VoiceMessageRecorder()
    @State private var voicePlayer = VoiceMessagePlayer()

    private var conversation: ConversationSummary? {
        model.conversations.first { $0.id == conversationId }
    }

    private var activeThread: GroupThreadSummary? {
        guard let conversation, conversation.kind == .group else { return nil }
        return conversation.threads.first { $0.id == conversation.activeThreadId } ?? conversation.threads.first
    }

    private var visibleMessages: [ChatMessage] {
        model.messages(for: conversationId, threadId: activeThread?.id)
    }

    private var pinnedMessage: ChatMessage? {
        visibleMessages.last(where: \.isPinned)
    }

    private var mentionTargets: [ChatMentionTarget] {
        guard let conversation else { return [] }
        return conversation.botMentionTargets + conversation.personMentionTargets
    }

    private func isSameCluster(_ lhs: ChatMessage, _ rhs: ChatMessage) -> Bool {
        guard lhs.kind != .event, rhs.kind != .event else { return false }
        return lhs.authorKind == rhs.authorKind
            && lhs.authorAccountId == rhs.authorAccountId
            && lhs.authorName == rhs.authorName
    }

    var body: some View {
        ZStack {
            KnotportTheme.chatCanvasGradient.ignoresSafeArea()

            ScrollViewReader { proxy in
                ScrollView {
                    LazyVStack(spacing: 0) {
                        if let pinned = pinnedMessage {
                            pinnedBanner(pinned)
                                .padding(.bottom, 8)
                        }

                        if let toastNotice {
                            Text(toastNotice)
                                .knotportFont(.badge)
                                .foregroundStyle(.secondary)
                                .padding(.horizontal, 12)
                                .padding(.vertical, 5)
                                .knotportGlassCapsule(interactive: false)
                                .padding(.bottom, 8)
                        }

                        if let conversation, visibleMessages.isEmpty {
                            friendshipEmptyState(for: conversation)
                        } else {
                            let messages = visibleMessages
                            if model.canLoadOlderHistory(conversationId) {
                                Button("Load earlier messages") {
                                    Task { await model.loadConversationHistory(conversationId, older: true) }
                                }
                                .knotportFont(.glassPill)
                            }
                            ForEach(Array(messages.enumerated()), id: \.element.id) { index, message in
                                let prev = index > 0 ? messages[index - 1] : nil
                                let next = index + 1 < messages.count ? messages[index + 1] : nil
                                let isFirstInCluster = prev.map { !isSameCluster($0, message) } ?? true
                                let isLastInCluster = next.map { !isSameCluster(message, $0) } ?? true
                                let topSpacing: CGFloat = index == 0 ? 0 : (isFirstInCluster ? 8 : 3)

                                messageRow(
                                    message,
                                    isFirstInCluster: isFirstInCluster,
                                    isLastInCluster: isLastInCluster
                                )
                                .padding(.top, topSpacing)
                                .id(message.id)
                            }
                        }
                    }
                    .padding(.horizontal, 12)
                    .padding(.top, 56)
                    .padding(.bottom, 92)
                }
                .onChange(of: visibleMessages.last?.id, initial: true) { _, latest in
                    if let lastID = latest {
                        withAnimation(.easeOut(duration: 0.2)) {
                            proxy.scrollTo(lastID, anchor: .bottom)
                        }
                    }
                }
            }
        }
        .overlay(alignment: .top) {
            if let conversation {
                KnotportFloatingDetailHeader(
                    title: conversation.title,
                    subtitle: conversation.kind == .group
                        ? (activeThread?.title ?? "\(conversation.membersCount) members")
                        : (conversation.isPrivateP2P ? "Private · E2EE" : "Direct chat"),
                    showsPrivateLock: conversation.isPrivateP2P,
                    subtitleTint: conversation.isPrivateP2P ? KnotportTheme.privateBadge : nil,
                    onBack: { dismiss() },
                    onTapTitle: { showingInfoSheet = true }
                ) {
                    Button {
                        showingInfoSheet = true
                    } label: {
                        Group {
                            if conversation.kind == .group {
                                BotGroupMosaic(members: conversation.mosaicMembers, size: 28)
                            } else {
                                KnotportAvatarView(
                                    descriptor: KnotportAvatarDescriptor(
                                        name: conversation.title,
                                        seed: conversation.avatarSeed,
                                        kind: .person
                                    ),
                                    size: 28
                                )
                            }
                        }
                        .frame(width: 38, height: 38)
                    }
                    .buttonStyle(.plain)
                    .knotportGlassCircle(interactive: true)
                    .accessibilityLabel("\(conversation.title) info")
                }
            }
        }
        .overlay(alignment: .bottom) {
            VStack(spacing: 6) {
                if showingMentionPicker, !mentionTargets.isEmpty {
                    mentionPickerTray
                }
                if isMultiSelectMode {
                    multiSelectActionBar
                } else {
                    floatingComposer
                }
            }
            .padding(.horizontal, 12)
            .padding(.bottom, 8)
        }
        .background(InteractivePopGestureEnabler().frame(width: 0, height: 0))
        .toolbar(.hidden, for: .navigationBar)
        .toolbar(.hidden, for: .tabBar)
        .task(id: conversationId) { await model.openConversation(conversationId) }
        .onDisappear { model.leaveConversation(conversationId) }
        .sheet(isPresented: $showingInfoSheet) {
            if let conversation {
                ConversationInfoSheet(
                    conversation: conversation,
                    onOpenThreads: {
                        showingInfoSheet = false
                        showingThreadsSheet = true
                    },
                    onOpenPrivateVerification: {
                        showingInfoSheet = false
                        showingPrivateVerification = true
                    }
                )
            }
        }
        .sheet(isPresented: $showingThreadsSheet) {
            if let conversation {
                GroupThreadsSheet(conversation: conversation)
            }
        }
        .sheet(isPresented: $showingPrivateVerification) {
            if let conversation, let peerId = conversation.peerAccountId {
                PrivateSessionVerificationSheet(
                    peerId: peerId,
                    peerName: conversation.title,
                    peerKind: .person,
                    conversationId: conversation.id
                )
            }
        }
        .sheet(item: Binding(
            get: { forwardMessages.map(ForwardSelection.init(messages:)) },
            set: { forwardMessages = $0?.messages }
        )) { selection in
            ForwardMessageSheet(messages: selection.messages)
        }
        .sheet(item: $handoffSourceMessage) { message in
            HandoffToAgentSheet(
                sourceMessage: message,
                conversationId: conversationId,
                threadId: activeThread?.id
            )
        }
        .confirmationDialog(
            "Allow mentions for \(pendingMentionPermissionTarget?.displayName ?? "Bot")?",
            isPresented: Binding(
                get: { pendingMentionPermissionTarget != nil },
                set: { if !$0 { pendingMentionPermissionTarget = nil } }
            ),
            titleVisibility: .visible
        ) {
            Button("Allow member") {
                if let target = pendingMentionPermissionTarget, let botId = target.botId {
                    model.resolvedBotMentionPermissions[botId] = .members
                    insertMention(target)
                }
                pendingMentionPermissionTarget = nil
            }
            Button("Owner only") {
                if let target = pendingMentionPermissionTarget, let botId = target.botId {
                    model.resolvedBotMentionPermissions[botId] = .owner
                    showNotice("Restricted \(target.displayName) mentions to owner only.")
                }
                pendingMentionPermissionTarget = nil
            }
            Button("Cancel", role: .cancel) {
                pendingMentionPermissionTarget = nil
            }
        } message: {
            Text("Choose whether members in this conversation can mention this Bot.")
        }
        .alert(
            "Report message?",
            isPresented: Binding(
                get: { reportTargetMessage != nil },
                set: { if !$0 { reportTargetMessage = nil } }
            )
        ) {
            Button("Report", role: .destructive) {
                reportTargetMessage = nil
                showNotice("Message reported for review.")
            }
            Button("Cancel", role: .cancel) {
                reportTargetMessage = nil
            }
        } message: {
            Text("This sends the message metadata to Knotport moderation.")
        }
    }

    // MARK: - Message Rows

    @ViewBuilder
    private func messageRow(
        _ message: ChatMessage,
        isFirstInCluster: Bool,
        isLastInCluster: Bool
    ) -> some View {
        if message.kind == .event {
            Text(message.text)
                .knotportFont(.timestamp, weight: .medium)
                .foregroundStyle(.secondary)
                .padding(.horizontal, 10)
                .padding(.vertical, 3.5)
                .background(KnotportTheme.cardSurface.opacity(0.75), in: Capsule())
                .overlay {
                    Capsule().stroke(KnotportTheme.hairline.opacity(0.55), lineWidth: 0.5)
                }
                .frame(maxWidth: .infinity)
                .padding(.vertical, 3)
        } else {
            HStack(alignment: .bottom, spacing: 6) {
                if isMultiSelectMode {
                    Button {
                        toggleSelection(message.id)
                    } label: {
                        Image(systemName: selectedMessageIDs.contains(message.id) ? "checkmark.circle.fill" : "circle")
                            .font(.system(size: 18))
                            .foregroundStyle(selectedMessageIDs.contains(message.id) ? KnotportTheme.signalBlue : .secondary)
                    }
                    .buttonStyle(.plain)
                    .padding(.bottom, 6)
                }

                if message.authorKind == .me {
                    Spacer(minLength: 48)
                } else if isLastInCluster {
                    KnotportAvatarView(
                        descriptor: KnotportAvatarDescriptor(
                            name: message.authorName,
                            seed: message.authorSeed,
                            kind: message.authorKind == .bot ? .bot : .person
                        ),
                        size: 28
                    )
                } else {
                    Color.clear.frame(width: 28, height: 1)
                }

                VStack(alignment: message.authorKind == .me ? .trailing : .leading, spacing: 2.5) {
                    if message.authorKind != .me && isFirstInCluster {
                        Text(message.senderHeaderLabel)
                            .knotportFont(.timestamp, weight: .medium)
                            .foregroundStyle(message.authorKind == .bot ? KnotportTheme.agentMention : .secondary)
                            .padding(.leading, 4)
                    }

                    if message.kind == .handoff, let handoff = message.handoff {
                        handoffCardView(handoff)
                    } else if message.kind == .voice, let voice = message.voiceAttachment {
                        voiceBubbleView(message: message, attachment: voice)
                    } else {
                        textBubbleView(message)
                    }

                    if revealedTimestampMessageIDs.contains(message.id) {
                        HStack(spacing: 4) {
                            Text(Self.messageTimeString(message.createdAt))
                                .knotportFont(.timestamp)
                                .foregroundStyle(.secondary)
                            if message.authorKind == .me {
                                Text("· \(message.deliveryState.rawValue.capitalized)")
                                    .knotportFont(.timestamp)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .padding(.horizontal, 4)
                        .transition(.opacity)
                    }
                }
                .contentShape(Rectangle())
                .onTapGesture {
                    if isMultiSelectMode {
                        toggleSelection(message.id)
                    } else {
                        withAnimation(.easeInOut(duration: 0.16)) {
                            if revealedTimestampMessageIDs.contains(message.id) {
                                revealedTimestampMessageIDs.remove(message.id)
                            } else {
                                revealedTimestampMessageIDs.insert(message.id)
                            }
                        }
                    }
                }
                .gesture(
                    DragGesture(minimumDistance: 24)
                        .onEnded { value in
                            if abs(value.translation.width) > 28 {
                                withAnimation(.easeInOut(duration: 0.16)) {
                                    _ = revealedTimestampMessageIDs.insert(message.id)
                                }
                            }
                        }
                )
                .contextMenu {
                    messageContextMenu(for: message)
                }

                if message.authorKind != .me {
                    Spacer(minLength: 36)
                }
            }
        }
    }

    private func textBubbleView(_ message: ChatMessage) -> some View {
        let isOwn = message.authorKind == .me
        return VStack(alignment: .leading, spacing: 5) {
            if let replyText = message.replyToPreviewText {
                inlineReplyBlock(
                    authorName: message.replyToAuthorName ?? "Reply",
                    snippet: replyText,
                    isOwn: isOwn
                )
            }

            Text(message.text)
                .knotportFont(.messageBody)
                .foregroundStyle(isOwn ? KnotportTheme.ownText : KnotportTheme.peerText)
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 7)
        .background(
            isOwn ? KnotportTheme.ownBubble : (message.authorKind == .bot ? KnotportTheme.botBubble : KnotportTheme.peerBubble),
            in: RoundedRectangle(cornerRadius: 16, style: .continuous)
        )
        .overlay {
            if !isOwn {
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .stroke(KnotportTheme.hairline.opacity(0.65), lineWidth: 0.5)
            }
        }
    }

    private func inlineReplyBlock(authorName: String, snippet: String, isOwn: Bool) -> some View {
        HStack(spacing: 6) {
            RoundedRectangle(cornerRadius: 1)
                .fill(isOwn ? Color.white.opacity(0.75) : KnotportTheme.signalBlue)
                .frame(width: 2)
            VStack(alignment: .leading, spacing: 1) {
                Text(authorName)
                    .knotportFont(.badge, weight: .semibold)
                    .foregroundStyle(isOwn ? KnotportTheme.ownText.opacity(0.92) : KnotportTheme.signalBlue)
                    .lineLimit(1)
                Text(snippet)
                    .knotportFont(.compactSnippet)
                    .foregroundStyle(isOwn ? KnotportTheme.ownText.opacity(0.75) : .secondary)
                    .lineLimit(1)
            }
        }
        .padding(.horizontal, 7)
        .padding(.vertical, 4.5)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            isOwn ? Color.white.opacity(0.11) : KnotportTheme.signalBlue.opacity(0.08),
            in: RoundedRectangle(cornerRadius: 8, style: .continuous)
        )
    }

    private func voiceBubbleView(message: ChatMessage, attachment: VoiceMessageAttachment) -> some View {
        let isOwn = message.authorKind == .me
        let isPlayingThis = voicePlayer.activeMessageId == message.id && voicePlayer.isPlaying
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Button {
                    voicePlayer.togglePlayback(for: message.id, attachment: attachment)
                } label: {
                    Image(systemName: isPlayingThis ? "pause.fill" : "play.fill")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(isOwn ? KnotportTheme.ownText : .primary)
                        .frame(width: 26, height: 26)
                        .background(
                            (isOwn ? Color.white.opacity(0.16) : KnotportTheme.subtleFill),
                            in: Circle()
                        )
                }
                .buttonStyle(.plain)

                WaveformBarsView(
                    samples: attachment.waveformSamples,
                    progress: isPlayingThis ? voicePlayer.progress : 0,
                    activeColor: isOwn ? KnotportTheme.ownText : KnotportTheme.accent,
                    inactiveColor: (isOwn ? KnotportTheme.ownText : Color.secondary).opacity(0.32)
                )
                .frame(width: 118, height: 22)

                Text(attachment.formattedDuration)
                    .knotportFont(.timestamp, weight: .medium)
                    .foregroundStyle(isOwn ? KnotportTheme.ownText.opacity(0.85) : .secondary)

                Button {
                    Task {
                        await model.transcribeVoiceBubble(
                            messageId: message.id,
                            in: conversationId,
                            using: voiceRecorder
                        )
                    }
                } label: {
                    if attachment.isTranscribing {
                        ProgressView()
                            .controlSize(.mini)
                    } else {
                        Text("Aa")
                            .knotportFont(.timestamp, weight: .semibold)
                            .foregroundStyle(isOwn ? KnotportTheme.ownText : KnotportTheme.signalBlue)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 3)
                            .background(
                                (isOwn ? Color.white.opacity(0.16) : KnotportTheme.signalBlue.opacity(0.12)),
                                in: Capsule()
                            )
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Transcribe voice message")
            }

            if let transcript = attachment.transcript, !transcript.isEmpty {
                Text(transcript)
                    .knotportFont(.rowSubtitle)
                    .foregroundStyle(isOwn ? KnotportTheme.ownText.opacity(0.9) : .secondary)
                    .padding(.top, 2)
            }
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 7)
        .background(
            isOwn ? KnotportTheme.ownBubble : KnotportTheme.peerBubble,
            in: RoundedRectangle(cornerRadius: 16, style: .continuous)
        )
        .overlay {
            if !isOwn {
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .stroke(KnotportTheme.hairline.opacity(0.65), lineWidth: 0.5)
            }
        }
    }

    private func handoffCardView(_ handoff: HandoffCardPayload) -> some View {
        let isExpanded = expandedHandoffIDs.contains(handoff.handoffId)
        return VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                KnotportAvatarView(
                    descriptor: KnotportAvatarDescriptor(
                        name: handoff.senderName,
                        seed: handoff.senderSeed,
                        kind: handoff.senderKind
                    ),
                    size: 22
                )
                VStack(alignment: .leading, spacing: 1) {
                    Text(handoff.subject)
                        .knotportFont(.rowTitle)
                        .foregroundStyle(.primary)
                        .lineLimit(2)
                    Text("Handed off to \(handoff.receiverBotName)")
                        .knotportFont(.timestamp)
                        .foregroundStyle(.secondary)
                }
                Spacer(minLength: 4)
                Button {
                    withAnimation(.easeInOut(duration: 0.18)) {
                        if isExpanded {
                            expandedHandoffIDs.remove(handoff.handoffId)
                        } else {
                            expandedHandoffIDs.insert(handoff.handoffId)
                        }
                    }
                } label: {
                    Image(systemName: isExpanded ? "chevron.up" : "chevron.down")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(.secondary)
                }
                .buttonStyle(.plain)
            }

            if isExpanded {
                Text(handoff.brief)
                    .knotportFont(.rowSubtitle)
                    .foregroundStyle(.secondary)
                    .padding(.top, 2)
            }

            HStack(spacing: 6) {
                KnotportAvatarView(
                    descriptor: KnotportAvatarDescriptor(
                        name: handoff.receiverBotName,
                        seed: handoff.receiverBotSeed,
                        kind: .bot
                    ),
                    size: 17
                )
                Text(handoff.isCompleted ? "Completed" : "Working for \(handoff.workingSeconds)s")
                    .knotportFont(.timestamp, weight: .medium)
                    .foregroundStyle(handoff.isCompleted ? KnotportTheme.statusActive : KnotportTheme.signalBlue)
                Text("· \(handoff.sanitizedToolStep)")
                    .knotportFont(.timestamp)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
            .padding(.top, 1)
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 9)
        .frame(maxWidth: 282, alignment: .leading)
        .background(KnotportTheme.cardSurface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(KnotportTheme.hairline.opacity(0.75), lineWidth: 0.5)
        }
    }

    // MARK: - Context Menu (Full Spec)

    @ViewBuilder
    private func messageContextMenu(for message: ChatMessage) -> some View {
        Button {
            replyTarget = message
        } label: {
            Label("Quote", systemImage: "quote.bubble")
        }

        if conversation?.kind == .group {
            Button {
                let title = String(message.text.prefix(28))
                _ = model.createThread(in: conversationId, title: title.isEmpty ? "Discussion" : title)
            } label: {
                Label("Open discussion", systemImage: "text.bubble")
            }
        }

        Button {
            UIPasteboard.general.string = message.text.isEmpty ? (message.voiceAttachment?.transcript ?? "") : message.text
            showNotice("Copied to clipboard.")
        } label: {
            Label("Copy", systemImage: "doc.on.doc")
        }

        Button {
            forwardMessages = [message]
        } label: {
            Label("Forward", systemImage: "arrowshape.turn.up.right")
        }

        Button {
            handoffSourceMessage = message
        } label: {
            Label("Hand off to agent", systemImage: "cpu")
        }

        Button {
            model.togglePin(messageId: message.id, in: conversationId)
        } label: {
            Label(message.isPinned ? "Unpin" : "Pin", systemImage: message.isPinned ? "pin.slash" : "pin")
        }

        Button {
            isMultiSelectMode = true
            selectedMessageIDs = [message.id]
        } label: {
            Label("Select", systemImage: "checkmark.circle")
        }

        if message.authorKind == .peer {
            Button(role: .destructive) {
                reportTargetMessage = message
            } label: {
                Label("Report", systemImage: "flag")
            }
        }

        Button(role: .destructive) {
            model.deleteMessages([message.id], in: conversationId)
        } label: {
            Label("Delete", systemImage: "trash")
        }
    }

    // MARK: - Delicate 3-Piece Floating Liquid Glass Composer & Dual-Mode Voice Rail

    private var floatingComposer: some View {
        VStack(spacing: 6) {
            if let replyTarget {
                HStack(spacing: 8) {
                    RoundedRectangle(cornerRadius: 1)
                        .fill(KnotportTheme.signalBlue)
                        .frame(width: 2, height: 22)
                    VStack(alignment: .leading, spacing: 1) {
                        Text("Replying to \(replyTarget.senderHeaderLabel)")
                            .knotportFont(.timestamp, weight: .semibold)
                            .foregroundStyle(.secondary)
                        Text(replyTarget.text.isEmpty ? "Voice message" : replyTarget.text)
                            .knotportFont(.timestamp)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    Spacer()
                    Button {
                        self.replyTarget = nil
                    } label: {
                        Image(systemName: "xmark")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
                .knotportGlassComposer(cornerRadius: 14)
            }

            if voiceRecorder.isActive {
                voiceRecordingRail
                    .knotportGlassCapsule(interactive: false)
                    .transition(.opacity.combined(with: .scale(scale: 0.98)))
            } else {
                HStack(alignment: .bottom, spacing: 8) {
                    // Piece 1: Standalone 36×36 floating Liquid Glass attachment circle
                    Menu {
                        Button {
                            showNotice("Photo picker ready.")
                        } label: {
                            Label("Photo library", systemImage: "photo")
                        }
                        Button {
                            showNotice("File picker ready.")
                        } label: {
                            Label("File", systemImage: "doc")
                        }
                        if let lastMessage = visibleMessages.last(where: { $0.kind != .event }) {
                            Button {
                                handoffSourceMessage = lastMessage
                            } label: {
                                Label("Hand off latest to Bot", systemImage: "cpu")
                            }
                        }
                    } label: {
                        Image(systemName: "paperclip")
                            .font(.system(size: 15, weight: .medium))
                            .foregroundStyle(.primary)
                            .frame(width: 36, height: 36)
                    }
                    .buttonStyle(.plain)
                    .knotportGlassCircle(interactive: true)
                    .accessibilityLabel("Attach")

                    // Piece 2: Slim 36pt tall floating Liquid Glass message capsule
                    HStack(alignment: .bottom, spacing: 6) {
                        TextField("Message", text: $draft, axis: .vertical)
                            .accessibilityIdentifier("chat-composer")
                            .knotportFont(.messageBody)
                            .lineLimit(1...5)
                            .padding(.vertical, 8)
                            .onChange(of: draft) { _, newValue in
                                if newValue.hasSuffix("@") {
                                    showingMentionPicker = true
                                }
                            }

                        Button {
                            showingMentionPicker.toggle()
                        } label: {
                            Image(systemName: "at")
                                .font(.system(size: 13.5, weight: .medium))
                                .foregroundStyle(showingMentionPicker ? KnotportTheme.signalBlue : .secondary)
                                .frame(width: 24, height: 34)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Mention person or Bot")
                    }
                    .padding(.leading, 13)
                    .padding(.trailing, 8)
                    .frame(minHeight: 36)
                    .knotportGlassComposer(cornerRadius: 18)

                    // Piece 3: Standalone 36×36 floating Liquid Glass mic / send circle
                    if model.isPreviewMode && draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        Button {
                            Task { await voiceRecorder.startRecording() }
                        } label: {
                            Image(systemName: "mic")
                                .font(.system(size: 15, weight: .medium))
                                .foregroundStyle(.primary)
                                .frame(width: 36, height: 36)
                        }
                        .buttonStyle(.plain)
                        .knotportGlassCircle(interactive: true)
                        .accessibilityLabel("Record voice or dictate")
                    } else {
                        Button {
                            sendDraft()
                        } label: {
                            Image(systemName: "arrow.up")
                                .font(.system(size: 14, weight: .bold))
                                .foregroundStyle(KnotportTheme.accentForeground)
                                .frame(width: 36, height: 36)
                                .background(KnotportTheme.accent, in: Circle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Send message")
                        .disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
            }
        }
    }

    private var voiceRecordingRail: some View {
        HStack(spacing: 8) {
            Button {
                voiceRecorder.cancel()
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(.secondary)
                    .frame(width: 28, height: 28)
                    .background(KnotportTheme.subtleFill, in: Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Cancel recording")

            Circle()
                .fill(KnotportTheme.destructiveText)
                .frame(width: 7, height: 7)

            Text(voiceRecorder.formattedDuration)
                .knotportFont(.timestamp, weight: .semibold)
                .monospacedDigit()
                .frame(width: 34, alignment: .leading)

            if voiceRecorder.phase == .transcribing {
                ProgressView()
                    .controlSize(.mini)
                Text("Transcribing...")
                    .knotportFont(.rowSubtitle)
                    .foregroundStyle(.secondary)
                Spacer()
            } else {
                WaveformBarsView(
                    samples: voiceRecorder.waveformSamples,
                    progress: 1.0,
                    activeColor: KnotportTheme.accent,
                    inactiveColor: Color.secondary.opacity(0.25)
                )
                .frame(height: 22)
                .frame(maxWidth: .infinity)

                // Dual Exit 1: Aa Transcribe -> inserts editable text into composer
                Button {
                    Task {
                        if let text = await voiceRecorder.finishAndTranscribe() {
                            draft = draft.isEmpty ? text : "\(draft) \(text)"
                        }
                    }
                } label: {
                    Text("Aa")
                        .knotportFont(.glassPill, weight: .semibold)
                        .foregroundStyle(.primary)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 5)
                        .background(KnotportTheme.subtleFill, in: Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Transcribe to editable text")

                // Dual Exit 2: Up arrow Send voice -> sends playable waveform bubble
                Button {
                    if let attachment = voiceRecorder.finishForVoiceMessage() {
                        model.sendVoiceMessage(
                            in: conversationId,
                            attachment: attachment,
                            threadId: activeThread?.id
                        )
                    }
                } label: {
                    Image(systemName: "arrow.up")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(KnotportTheme.accentForeground)
                        .frame(width: 28, height: 28)
                        .background(KnotportTheme.accent, in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Send voice message")
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 8)
    }

    private var mentionPickerTray: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(mentionTargets) { target in
                    Button {
                        handleMentionSelection(target)
                    } label: {
                        HStack(spacing: 6) {
                            KnotportAvatarView(
                                descriptor: KnotportAvatarDescriptor(
                                    name: target.displayName,
                                    seed: target.seed,
                                    kind: target.kind
                                ),
                                size: 22
                            )
                            Text(target.formattedTitle)
                                .knotportFont(.glassPill)
                                .foregroundStyle(.primary)
                        }
                        .padding(.horizontal, 9)
                        .padding(.vertical, 6)
                    }
                    .buttonStyle(.plain)
                    .knotportGlassCapsule()
                }
            }
            .padding(.horizontal, 2)
        }
    }

    private var multiSelectActionBar: some View {
        HStack(spacing: 12) {
            Button("Cancel") {
                isMultiSelectMode = false
                selectedMessageIDs.removeAll()
            }
            .knotportFont(.glassPill)
            .foregroundStyle(.secondary)

            Spacer()

            Button("Copy") {
                let texts = visibleMessages
                    .filter { selectedMessageIDs.contains($0.id) }
                    .map(\.text)
                    .filter { !$0.isEmpty }
                UIPasteboard.general.string = texts.joined(separator: "\n")
                isMultiSelectMode = false
                selectedMessageIDs.removeAll()
                showNotice("Copied selected messages.")
            }
            .knotportFont(.glassPill)
            .disabled(selectedMessageIDs.isEmpty)

            Button("Forward") {
                let selected = visibleMessages.filter { selectedMessageIDs.contains($0.id) }
                isMultiSelectMode = false
                selectedMessageIDs.removeAll()
                forwardMessages = selected
            }
            .knotportFont(.glassPill)
            .disabled(selectedMessageIDs.isEmpty)

            Button("Delete", role: .destructive) {
                model.deleteMessages(selectedMessageIDs, in: conversationId)
                isMultiSelectMode = false
                selectedMessageIDs.removeAll()
            }
            .knotportFont(.glassPill)
            .disabled(selectedMessageIDs.isEmpty)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 11)
        .knotportGlassComposer(cornerRadius: 20)
    }

    private func pinnedBanner(_ message: ChatMessage) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "pin.fill")
                .font(.system(size: 10.5))
                .foregroundStyle(.secondary)
            Text("\(message.senderHeaderLabel): \(message.text)")
                .knotportFont(.rowSubtitle)
                .foregroundStyle(.secondary)
                .lineLimit(1)
            Spacer()
            Button {
                model.togglePin(messageId: message.id, in: conversationId)
            } label: {
                Image(systemName: "xmark")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(.tertiary)
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 7)
        .background(KnotportTheme.subtleFill.opacity(0.65))
        .overlay(alignment: .bottom) {
            Divider()
        }
    }

    private func friendshipEmptyState(for conversation: ConversationSummary) -> some View {
        VStack(spacing: 10) {
            KnotportAvatarView(
                descriptor: KnotportAvatarDescriptor(
                    name: conversation.title,
                    seed: conversation.avatarSeed,
                    kind: .person
                ),
                size: 54
            )
            Text("You and \(conversation.title) are connected on Knotport")
                .knotportFont(.rowTitle)
                .foregroundStyle(.primary)
                .multilineTextAlignment(.center)
            Text("Messages here stay synced across your devices. Enable Private mode anytime for end-to-end peer encryption.")
                .knotportFont(.rowSubtitle)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 24)
        }
        .padding(.top, 56)
        .frame(maxWidth: .infinity)
    }

    // MARK: - Helpers

    private func sendDraft() {
        let text = draft
        draft = ""
        showingMentionPicker = false
        let reply = replyTarget
        replyTarget = nil
        model.sendTextMessage(
            in: conversationId,
            body: text,
            threadId: activeThread?.id,
            replyTo: reply
        )
    }

    private func handleMentionSelection(_ target: ChatMentionTarget) {
        if target.kind == .bot,
           target.requiresFirstTimePermission,
           let botId = target.botId,
           model.resolvedBotMentionPermissions[botId] == nil {
            pendingMentionPermissionTarget = target
            showingMentionPicker = false
            return
        }
        insertMention(target)
    }

    private func insertMention(_ target: ChatMentionTarget) {
        let token = "@\(target.displayName) "
        if draft.hasSuffix("@") {
            draft.removeLast()
        }
        draft.append(token)
        showingMentionPicker = false
    }

    private func toggleSelection(_ id: String) {
        if selectedMessageIDs.contains(id) {
            selectedMessageIDs.remove(id)
        } else {
            selectedMessageIDs.insert(id)
        }
    }

    private func showNotice(_ text: String) {
        withAnimation { toastNotice = text }
        Task {
            try? await Task.sleep(for: .seconds(2))
            if toastNotice == text {
                withAnimation { toastNotice = nil }
            }
        }
    }

    private static func messageTimeString(_ date: Date) -> String {
        let formatter = DateFormatter()
        formatter.timeStyle = .short
        return formatter.string(from: date)
    }
}

private struct ForwardSelection: Identifiable {
    let id = UUID()
    let messages: [ChatMessage]
}

struct WaveformBarsView: View {
    let samples: [Double]
    let progress: Double
    let activeColor: Color
    let inactiveColor: Color

    var body: some View {
        GeometryReader { geo in
            let bars = samples.isEmpty ? Array(repeating: 0.2, count: 24) : samples
            let count = bars.count
            let spacing: CGFloat = 2
            let width = max(1.5, (geo.size.width - spacing * CGFloat(max(0, count - 1))) / CGFloat(max(1, count)))
            HStack(alignment: .center, spacing: spacing) {
                ForEach(Array(bars.enumerated()), id: \.offset) { idx, level in
                    let fraction = Double(idx + 1) / Double(max(1, count))
                    Capsule()
                        .fill(fraction <= progress ? activeColor : inactiveColor)
                        .frame(width: width, height: max(3, geo.size.height * CGFloat(min(1.0, max(0.14, level)))))
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .center)
        }
    }
}
