import SwiftUI

struct ActivityView: View {
    @Environment(AppModel.self) private var model

    private var openDecisions: [BotDecisionCard] {
        model.botDecisions.filter { $0.resolvedOptionLabel == nil }
    }

    private var requestsAndMentions: [ActivityInboxItem] {
        model.activityItems.filter { $0.kind != .botDecision && $0.kind != .workerRun }
    }

    var body: some View {
        List {
            if !model.isPreviewMode {
                ForEach(model.gateways.nodes) { gateway in
                    if !gateway.attention.isEmpty {
                        Section {
                            ForEach(gateway.attention, id: \.resourceId) { record in
                                if let attention = record.attention {
                                    NavigationLink {
                                        GatewayAttentionDetail(gatewayId: gateway.id, attentionId: attention.id)
                                    } label: {
                                        VStack(alignment: .leading, spacing: 3) {
                                            Text(attention.summary).knotportFont(.rowTitle)
                                            Text(attention.status?.capitalized ?? attention.outcome?.capitalized ?? "Update")
                                                .foregroundStyle(.secondary).knotportFont(.rowSubtitle)
                                        }
                                    }
                                    .accessibilityIdentifier("gateway-attention-\(attention.id)")
                                    .listRowInsets(EdgeInsets(top: 8, leading: 14, bottom: 8, trailing: 14))
                                    .listRowBackground(KnotportTheme.canvas)
                                }
                            }
                        } header: {
                            KnotportSectionHeader(title: gateway.name)
                        }
                    }
                }
            }
            if model.isPreviewMode && !openDecisions.isEmpty {
                Section {
                    ForEach(openDecisions) { decision in
                        BotDecisionQuickReplyCard(decision: decision) { option in
                            model.resolveBotDecision(decisionId: decision.id, option: option)
                        }
                        .listRowInsets(EdgeInsets(top: 6, leading: 14, bottom: 6, trailing: 14))
                        .listRowSeparator(.hidden)
                        .listRowBackground(KnotportTheme.canvas)
                    }
                } header: {
                    KnotportSectionHeader(title: "Needs you")
                }
            }

            if model.isPreviewMode, let mac = model.pairedMacNode {
                Section {
                    HStack(spacing: 10) {
                        Image(systemName: "laptopcomputer")
                            .font(.system(size: 16, weight: .medium))
                            .foregroundStyle(.primary)
                            .frame(width: 34, height: 34)
                            .background(KnotportTheme.subtleFill, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(mac.runningWorkersCount) active workers on \(mac.name)")
                                .knotportFont(.rowTitle)
                            Text("\(mac.transport.rawValue)\(mac.latencyMs.map { " · \($0) ms" } ?? "")\(mac.pendingCommandsCount > 0 ? " · \(mac.pendingCommandsCount) queued" : "") · Updated \(mac.lastHeartbeatLabel.lowercased())")
                                .knotportFont(.rowSubtitle)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                    }
                    .listRowInsets(EdgeInsets(top: 8, leading: 14, bottom: 8, trailing: 14))
                    .listRowBackground(KnotportTheme.canvas)

                    ForEach(model.activeHostWorkers) { worker in
                        HStack(spacing: 10) {
                            Circle()
                                .fill(worker.isNeedsYou ? KnotportTheme.statusNeedsYou : KnotportTheme.statusActive)
                                .frame(width: 7, height: 7)
                            VStack(alignment: .leading, spacing: 2) {
                                HStack {
                                    Text(worker.title)
                                        .knotportFont(.rowTitle)
                                    Spacer(minLength: 4)
                                    Text("\(worker.agent) · \(worker.statusLabel)")
                                        .knotportFont(.timestamp)
                                        .foregroundStyle(.secondary)
                                }
                                Text(worker.summary)
                                    .knotportFont(.rowSubtitle)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(1)
                            }
                        }
                        .listRowInsets(EdgeInsets(top: 6, leading: 14, bottom: 6, trailing: 14))
                        .listRowBackground(KnotportTheme.canvas)
                    }
                } header: {
                    KnotportSectionHeader(title: "Running Mac workers")
                }
            }

            Section {
                ForEach(requestsAndMentions) { item in
                    ActivityRow(item: item) { accepted in
                        model.resolveActivityRequest(item.id, accepted: accepted)
                    }
                    .listRowInsets(EdgeInsets(top: 8, leading: 14, bottom: 8, trailing: 14))
                    .listRowBackground(KnotportTheme.canvas)
                }
            } header: {
                KnotportSectionHeader(title: "Requests and mentions")
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(KnotportTheme.canvas)
        .knotportInlineChrome()
        .refreshable { await model.refreshPairedMacState() }
        .toolbar {
            ToolbarItem(placement: .principal) {
                KnotportInlinePrincipalTitle(title: "Activity")
            }
            .knotportHiddenSharedBackground()
        }
    }
}

private struct ActivityRow: View {
    let item: ActivityInboxItem
    let onRequestAction: (Bool) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .top, spacing: 10) {
                KnotportAvatarView(
                    descriptor: KnotportAvatarDescriptor(
                        name: item.actorName,
                        seed: item.actorSeed,
                        kind: item.actorKind
                    ),
                    size: 36
                )
                VStack(alignment: .leading, spacing: 2) {
                    HStack {
                        Text(item.title)
                            .knotportFont(.rowTitle)
                            .foregroundStyle(.primary)
                        Spacer(minLength: 4)
                        Text(item.timestampLabel)
                            .knotportFont(.timestamp)
                            .foregroundStyle(.secondary)
                    }
                    Text(item.subtitle)
                        .knotportFont(.rowSubtitle)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }
            }

            if (item.kind == .contactRequest || item.kind == .groupInvite) && !item.isResolved {
                HStack(spacing: 8) {
                    Spacer().frame(width: 46)
                    Button {
                        onRequestAction(true)
                    } label: {
                        Text("Accept")
                            .knotportFont(.glassPill)
                            .foregroundStyle(KnotportTheme.accentForeground)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 5)
                            .background(KnotportTheme.accent, in: Capsule())
                    }
                    .buttonStyle(.plain)

                    Button {
                        onRequestAction(false)
                    } label: {
                        Text("Decline")
                            .knotportFont(.glassPill)
                            .foregroundStyle(.secondary)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 5)
                            .background(KnotportTheme.subtleFill, in: Capsule())
                    }
                    .buttonStyle(.plain)
                }
            } else if item.isResolved {
                Text("Handled")
                    .knotportFont(.timestamp)
                    .foregroundStyle(.tertiary)
                    .padding(.leading, 46)
            }
        }
    }
}
