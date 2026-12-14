import SwiftUI

struct ChatsTabView: View {
    @Environment(AppModel.self) private var model
    @State private var searchText = ""
    @State private var showingNewGroup = false
    @State private var showingAddPerson = false
    @State private var showingPairMac = false
    @State private var showingNewBotChat = false
    @State private var path: [ChatInboxRoute] = []

    private var filteredConversations: [ChatInboxCandidate] {
        ChatInboxCandidate.inbox(from: model.chatInboxCandidates, matching: searchText, pinnedBotId: model.pinnedSuperBotId)
    }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if let alert = model.chatAlert {
                    Button { model.chatAlert = nil } label: {
                        Label(alert, systemImage: "bubble.left").knotportFont(.rowSubtitle)
                    }
                    .buttonStyle(.plain)
                }
                if !model.isSignedIn {
                    DirectModeSignedOutBanner(
                        pairedMacName: model.pairedMacNode?.name,
                        transport: model.pairedMacNode?.transport,
                        showsNetwork: false
                    ) {
                        model.showingSignInSheet = true
                    }
                    .listRowInsets(EdgeInsets(top: 6, leading: 14, bottom: 6, trailing: 14))
                    .listRowSeparator(.hidden)
                    .listRowBackground(KnotportTheme.canvas)
                }

                ForEach(filteredConversations, id: \.route) { candidate in
                    if let route = candidate.route {
                        NavigationLink(value: route) {
                            ChatListRow(candidate: candidate)
                        }
                        .listRowInsets(EdgeInsets(top: 8, leading: 14, bottom: 8, trailing: 14))
                        .listRowBackground(KnotportTheme.canvas)
                        .alignmentGuide(.listRowSeparatorLeading) { _ in 66 }
                    }
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(KnotportTheme.canvas)
            .knotportInlineChrome()
            .searchable(
                text: $searchText,
                placement: .navigationBarDrawer(displayMode: .always),
                prompt: "Search people, groups, and bots"
            )
            .toolbar {
                ToolbarItem(placement: .principal) {
                    KnotportInlinePrincipalTitle(title: "Chat")
                }
                .knotportHiddenSharedBackground()

                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button {
                            if model.isSignedIn { showingNewGroup = true }
                            else { model.showingSignInSheet = true }
                        } label: {
                            Label("New group", systemImage: "person.2.badge.plus")
                        }
                        Button {
                            if model.isSignedIn { showingAddPerson = true }
                            else { model.showingSignInSheet = true }
                        } label: {
                            Label("Add person", systemImage: "person.badge.plus")
                        }
                        Button {
                            showingNewBotChat = true
                        } label: {
                            Label("New bot chat", systemImage: "bubble.left")
                        }
                        Button {
                            showingPairMac = true
                        } label: {
                            Label("Pair Mac", systemImage: "laptopcomputer")
                        }
                    } label: {
                        Image(systemName: "plus")
                            .font(.system(size: 14, weight: .semibold))
                            .frame(width: 32, height: 32)
                    }
                    .knotportGlassCircle()
                    .accessibilityLabel("Create or pair")
                }
                .knotportHiddenSharedBackground()
            }
            .navigationDestination(for: ChatInboxRoute.self) { route in
                switch route {
                case .conversation(let id): ConversationDetailView(conversationId: id)
                case .bot(let id):
                    if model.isPreviewMode { BotDetailView(botId: id) }
                    else { GatewayBotChatView(botId: id) }
                }
            }
            .sheet(isPresented: $showingNewGroup) {
                NewGroupSheet { created in
                    path.append(.conversation(created.id))
                }
            }
            .sheet(isPresented: $showingNewBotChat) {
                NewBotChatSheet { bot in
                    showingNewBotChat = false
                    path.append(.bot(bot.id))
                }
            }
            .sheet(isPresented: $showingAddPerson) {
                AddPersonSheet { id in path.append(.conversation(id)) }
            }
            .sheet(isPresented: $showingPairMac) {
                PairMacSheet()
            }
            .onChange(of: model.noticeRoute) { _, route in
                if case .conversation(let id) = route {
                    path = [.conversation(id)]
                    model.noticeRoute = nil
                }
            }
            .onAppear {
                if let route = model.initialPreviewChatRoute {
                    model.initialPreviewChatRoute = nil
                    path = [.conversation(route)]
                } else if let route = model.initialPreviewBotRoute {
                    model.initialPreviewBotRoute = nil
                    path = [.bot(route)]
                }
            }
        }
    }
}

private struct ChatListRow: View {
    let candidate: ChatInboxCandidate
    @Environment(AppModel.self) private var model

    private var showsLock: Bool {
        switch candidate {
        case .conversation(let conversation): conversation.isPrivateP2P
        case .bot(let bot, _, _): model.privateSessionsByBot[bot.id]?.isPrivateActive == true
        case .worker: false
        }
    }

    var body: some View {
        HStack(spacing: 10) {
            switch candidate {
            case .conversation(let conversation) where conversation.kind == .group:
                BotGroupMosaic(members: conversation.mosaicMembers, size: 42)
            case .conversation(let conversation):
                KnotportAvatarView(
                    descriptor: KnotportAvatarDescriptor(
                        name: conversation.title,
                        seed: conversation.avatarSeed,
                        kind: .person
                    ),
                    size: 42
                )
            case .bot(let bot, _, _):
                KnotportAvatarView(
                    descriptor: KnotportAvatarDescriptor(name: bot.name, seed: bot.seed, kind: .bot),
                    size: 42
                )
            case .worker:
                EmptyView()
            }

            VStack(alignment: .leading, spacing: 2.5) {
                HStack(spacing: 5) {
                    Text(candidate.title)
                        .knotportFont(.rowTitle)
                        .foregroundStyle(.primary)
                        .lineLimit(1)

                    if case .bot = candidate {
                        Text("Bot")
                            .knotportFont(.badge)
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 6.5)
                            .padding(.vertical, 2)
                            .background(KnotportTheme.subtleFill, in: Capsule())
                    }
                    if showsLock {
                        Image(systemName: "lock.fill")
                            .font(.system(size: 9.5, weight: .semibold))
                            .foregroundStyle(KnotportTheme.privateBadge)
                    }
                    if case .conversation(let conversation) = candidate, conversation.isPinned {
                        Image(systemName: "pin.fill")
                            .font(.system(size: 9, weight: .medium))
                            .foregroundStyle(.tertiary)
                    }
                    Spacer(minLength: 4)
                    if let timestamp = candidate.lastActivityAt {
                        Text(Self.compactTimestamp(timestamp))
                            .knotportFont(.timestamp)
                            .foregroundStyle(.secondary)
                            .fixedSize()
                    }
                }

                HStack(spacing: 6) {
                    Text(candidate.preview)
                        .knotportFont(.rowSubtitle)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)

                    Spacer(minLength: 4)

                    if candidate.unreadCount > 0 {
                        Text("\(candidate.unreadCount)")
                            .knotportFont(.timestamp, weight: .semibold)
                            .foregroundStyle(KnotportTheme.accentForeground)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 1.5)
                            .background(KnotportTheme.accent, in: Capsule())
                    }
                }
            }
        }
        .contentShape(Rectangle())
    }

    private static func compactTimestamp(_ date: Date) -> String {
        let interval = Date().timeIntervalSince(date)
        if interval < 60 { return "Now" }
        if interval < 3_600 { return "\(Int(interval / 60))m" }
        if interval < 86_400 {
            let formatter = DateFormatter()
            formatter.timeStyle = .short
            return formatter.string(from: date)
        }
        let formatter = DateFormatter()
        formatter.dateFormat = "MMM d"
        return formatter.string(from: date)
    }
}
