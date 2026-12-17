import SwiftUI

struct DashboardTabView: View {
    @Environment(AppModel.self) private var model
    @State private var searchText = ""
    @State private var showingPairMac = false
    @State private var path: [Destination] = []

    private enum Destination: Hashable {
        case activity
        case bot(String)
        case attention(String, String)
        case task(String, String)
    }

    private var filteredBots: [BotSummary] {
        let query = searchText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !query.isEmpty else { return model.bots }
        return model.bots.filter {
            $0.name.localizedCaseInsensitiveContains(query)
                || $0.activeWorkerSummary.localizedCaseInsensitiveContains(query)
        }
    }

    private var macTransport: MacNodeTransport {
        model.macStatus?.transport ?? .offline
    }

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if let alert = model.dashboardAlert {
                    Section {
                        Button { model.dashboardAlert = nil } label: {
                            Label(alert, systemImage: "bell").knotportFont(.rowSubtitle)
                        }
                        .buttonStyle(.plain)
                    }
                }
                if !model.isPreviewMode {
                    if let error = model.gateways.directoryError, model.gateways.nodes.isEmpty {
                        Text(error).knotportFont(.rowSubtitle).foregroundStyle(.secondary)
                    }
                    ForEach(model.gateways.nodes.filter { !$0.online && $0.projection.probe != nil }) { gateway in
                        GatewayOfflineBanner(gateway: gateway)
                            .listRowInsets(EdgeInsets(top: 8, leading: 14, bottom: 8, trailing: 14))
                            .listRowBackground(KnotportTheme.canvas)
                    }
                }
                Section {
                    Button {
                        model.openMacConnectionSettings()
                    } label: {
                        HStack(spacing: 10) {
                            dashboardIcon("laptopcomputer")
                            VStack(alignment: .leading, spacing: 2.5) {
                                Text(model.macStatus?.name ?? "No Mac connected")
                                    .knotportFont(.rowTitle)
                                    .foregroundStyle(.primary)
                                Text(macSummary)
                                    .knotportFont(.rowSubtitle)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer(minLength: 4)
                            Image(systemName: "chevron.right")
                                .knotportFont(.timestamp, weight: .semibold)
                                .foregroundStyle(.tertiary)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Opens Mac connection in Settings")
                    .listRowInsets(EdgeInsets(top: 8, leading: 14, bottom: 8, trailing: 14))
                    .listRowBackground(KnotportTheme.canvas)
                } header: {
                    KnotportSectionHeader(title: "Mac status")
                }

                Section {
                    NavigationLink(value: Destination.activity) {
                        HStack(spacing: 10) {
                            dashboardIcon("bell")
                            VStack(alignment: .leading, spacing: 2.5) {
                                Text("Activity")
                                    .knotportFont(.rowTitle)
                                    .foregroundStyle(.primary)
                                Text(attentionSummary)
                                    .knotportFont(.rowSubtitle)
                                    .foregroundStyle(.secondary)
                            }
                            Spacer(minLength: 4)
                            if model.unresolvedActivityCount > 0 {
                                Text("\(model.unresolvedActivityCount)")
                                    .knotportFont(.timestamp, weight: .semibold)
                                    .foregroundStyle(KnotportTheme.accentForeground)
                                    .padding(.horizontal, 6)
                                    .padding(.vertical, 1.5)
                                    .background(KnotportTheme.accent, in: Capsule())
                            }
                        }
                    }
                    .accessibilityIdentifier("dashboard-activity")
                    .listRowInsets(EdgeInsets(top: 8, leading: 14, bottom: 8, trailing: 14))
                    .listRowBackground(KnotportTheme.canvas)
                } header: {
                    KnotportSectionHeader(title: "Needs attention")
                }

                if model.isPreviewMode {
                Section {
                    ForEach(filteredBots) { bot in
                        NavigationLink(value: Destination.bot(bot.id)) {
                            BotListRow(bot: bot)
                        }
                        .listRowInsets(EdgeInsets(top: 9, leading: 14, bottom: 9, trailing: 14))
                        .listRowBackground(KnotportTheme.canvas)
                        .alignmentGuide(.listRowSeparatorLeading) { _ in 66 }
                    }
                } header: {
                    KnotportSectionHeader(title: "Bot status")
                }
                } else {
                    ForEach(model.gateways.nodes) { gateway in
                        Section {
                            ForEach(gateway.tasks.filter { task in
                                searchText.isEmpty || task.title.localizedCaseInsensitiveContains(searchText)
                            }) { task in
                                NavigationLink(value: Destination.task(gateway.id, task.id)) {
                                    GatewayTaskRow(task: task)
                                }
                                .accessibilityIdentifier("gateway-task-\(task.id)")
                                .listRowInsets(EdgeInsets(top: 8, leading: 14, bottom: 8, trailing: 14))
                                .listRowBackground(KnotportTheme.canvas)
                            }
                            if gateway.tasks.isEmpty {
                                Text(gateway.accessError ?? (gateway.profileId == nil ? "Pair this iPhone to see tasks." : "No tasks"))
                                    .knotportFont(.rowSubtitle)
                                    .foregroundStyle(.secondary)
                                    .listRowBackground(KnotportTheme.canvas)
                            }
                        } header: {
                            KnotportSectionHeader(title: gateway.name)
                        }
                    }
                    GatewayActionsSection()
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(KnotportTheme.canvas)
            .refreshable {
                await model.refreshPairedMacState()
            }
            .knotportInlineChrome()
            .searchable(
                text: $searchText,
                placement: .navigationBarDrawer(displayMode: .always),
                prompt: model.isPreviewMode ? "Search bots" : "Search tasks"
            )
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    KnotportGlassPillButton(
                        title: macTransport.pillTitle,
                        systemImage: macTransport.systemImage,
                        tint: macTransport.tintColor
                    ) {
                        if !model.isPreviewMode && !model.isSignedIn {
                            model.showingSignInSheet = true
                        } else if model.macStatus == nil {
                            showingPairMac = true
                        } else {
                            Task { await model.reconnectPairedMac() }
                        }
                    }
                }
                .knotportHiddenSharedBackground()

                if !model.isPreviewMode, model.isSignedIn, !model.bots.isEmpty, !model.gateways.nodes.isEmpty {
                    ToolbarItem(placement: .topBarTrailing) {
                        NavigationLink {
                            StartGatewayTaskView()
                        } label: {
                            Image(systemName: "plus").accessibilityLabel("Start task")
                        }
                        .accessibilityIdentifier("gateway-new-task")
                    }
                }
                ToolbarItem(placement: .principal) {
                    KnotportInlinePrincipalTitle(title: "Dashboard")
                }
                .knotportHiddenSharedBackground()
            }
            .navigationDestination(for: Destination.self) { destination in
                switch destination {
                case .activity: ActivityView()
                case .bot(let id): BotDetailView(botId: id)
                case .attention(let gatewayId, let id): GatewayAttentionDetail(gatewayId: gatewayId, attentionId: id)
                case .task(let gatewayId, let id): GatewayTaskDetail(gatewayId: gatewayId, taskId: id)
                }
            }
            .onChange(of: model.noticeRoute) { _, route in
                if case .attention(let gateway, let attention) = route {
                    path = [.activity, .attention(gateway, attention)]
                    model.noticeRoute = nil
                }
            }
            .sheet(isPresented: $showingPairMac) {
                PairMacSheet()
            }
        }
    }

    private var attentionSummary: String {
        let approvals = model.pendingApprovalCount
        let requests = model.pendingRequestCount
        let questions = model.pendingQuestionCount
        guard approvals + questions + requests > 0 else { return "Approvals, requests, and mentions" }
        let labels = [
            approvals > 0 ? "\(approvals) \(approvals == 1 ? "approval" : "approvals")" : nil,
            questions > 0 ? "\(questions) \(questions == 1 ? "question" : "questions")" : nil,
            requests > 0 ? "\(requests) \(requests == 1 ? "request" : "requests")" : nil,
        ]
        return labels.compactMap { $0 }.joined(separator: " · ")
    }

    private var macSummary: String {
        guard let mac = model.macStatus else {
            return model.isSignedIn ? "Pair a Mac to see its tasks" : "Sign in to see your gateways"
        }
        if !model.isPreviewMode {
            let status = mac.transport == .offline ? "Offline" : "Connected"
            return "\(status) · Updated \(mac.lastHeartbeatLabel.lowercased())"
        }
        let latency = mac.latencyMs.map { " · \($0) ms" } ?? ""
        let queued = mac.pendingCommandsCount > 0 ? " · \(mac.pendingCommandsCount) queued" : ""
        return "\(mac.transport.rawValue)\(latency)\(queued) · Updated \(mac.lastHeartbeatLabel.lowercased())"
    }

    private func dashboardIcon(_ symbol: String) -> some View {
        Image(systemName: symbol)
            .font(.system(size: 16, weight: .medium))
            .foregroundStyle(.primary)
            .frame(width: 34, height: 34)
            .background(KnotportTheme.subtleFill, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    }

}

struct BotListRow: View {
    let bot: BotSummary

    var body: some View {
        HStack(spacing: 10) {
            KnotportAvatarView(
                descriptor: KnotportAvatarDescriptor(name: bot.name, seed: bot.seed, kind: .bot),
                size: 42
            )

            VStack(alignment: .leading, spacing: 2.5) {
                HStack(spacing: 6) {
                    Text(bot.name)
                        .knotportFont(.rowTitle)
                        .foregroundStyle(.primary)
                        .lineLimit(1)

                    BotStatusPill(status: bot.status)

                    Spacer(minLength: 4)

                    Text(bot.lastActivityLabel)
                        .knotportFont(.timestamp)
                        .foregroundStyle(.secondary)
                }

                Text(bot.activeWorkerSummary)
                    .knotportFont(.rowSubtitle)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }
        }
        .contentShape(Rectangle())
    }
}

struct BotStatusPill: View {
    let status: BotStatus

    private var tint: Color {
        switch status {
        case .inProgress: KnotportTheme.statusActive
        case .needsYou: KnotportTheme.statusNeedsYou
        case .waiting: KnotportTheme.statusWaiting
        }
    }

    var body: some View {
        HStack(spacing: 4) {
            Circle()
                .fill(tint)
                .frame(width: 5.5, height: 5.5)
            Text(status.rawValue)
                .knotportFont(.badge)
                .foregroundStyle(tint)
        }
        .padding(.horizontal, 6.5)
        .padding(.vertical, 2)
        .background(tint.opacity(0.12), in: Capsule())
    }
}
