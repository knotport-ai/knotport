import SwiftUI
import UIKit

struct SettingsTabView: View {
    @Environment(AppModel.self) private var model
    @State private var copiedInvite = false
    @State private var pairMacPresentation: PairMacPresentation?

    private struct PairMacPresentation: Identifiable {
        let id = UUID()
        let mode: PairMacEntryMode
        let autoScan: Bool
    }

    private var sanitizedTopics: [ProfileCardTopic] {
        ProfilePrivacySanitizer.sanitizeTopics(model.myCardTopics)
    }

    private func settle(_ host: String, _ former: String, _ choice: GatewaySettleRequest.Choice) {
        Task {
            do { try await model.gateways.settleRoute(on: host, former: former, choice: choice) }
            catch { model.dashboardAlert = error.localizedDescription }
        }
    }

    var body: some View {
        NavigationStack {
            settingsList
        }
    }

    private var settingsList: some View {
        @Bindable var bindableModel = model
        return ScrollViewReader { proxy in
            List {
                // Top Profile Hero (signed in) or Sign-In Placeholder Card (signed out / Direct Mode)
                Section {
                    if let session = model.activeSession {
                        signedInHeroRow(session: session)
                    } else {
                        signedOutPlaceholderCard
                    }
                }

                // Direct Mac Connection (LAN / Tailscale) — first-class, works with zero cloud login
                Section {
                    activeMacStatusRow

                    HStack(spacing: 8) {
                        Button {
                            if model.isSignedIn || model.isPreviewMode {
                                pairMacPresentation = PairMacPresentation(mode: .qrOrURI, autoScan: true)
                            } else { model.showingSignInSheet = true }
                        } label: {
                            HStack(spacing: 5) {
                                Image(systemName: "qrcode.viewfinder")
                                    .font(.system(size: 12, weight: .medium))
                                Text("Scan QR")
                                    .knotportFont(.glassPill, weight: .medium)
                                    .lineLimit(1)
                            }
                            .fixedSize(horizontal: true, vertical: false)
                            .foregroundStyle(.primary)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 7.5)
                            .background(KnotportTheme.subtleFill, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                        }
                        .buttonStyle(.plain)

                        Button {
                            if model.isSignedIn || model.isPreviewMode {
                                pairMacPresentation = PairMacPresentation(mode: .directURL, autoScan: false)
                            } else { model.showingSignInSheet = true }
                        } label: {
                            HStack(spacing: 5) {
                                Image(systemName: "network")
                                    .font(.system(size: 12, weight: .medium))
                                Text("Connect via LAN / Tailscale")
                                    .knotportFont(.glassPill, weight: .medium)
                                    .lineLimit(1)
                            }
                            .foregroundStyle(.primary)
                            .frame(maxWidth: .infinity)
                            .padding(.horizontal, 10)
                            .padding(.vertical, 7.5)
                            .background(KnotportTheme.subtleFill, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                        }
                        .buttonStyle(.plain)
                    }
                    .padding(.vertical, 2)

                    if model.isPreviewMode ? model.macStatus != nil : model.currentGateway?.profileId != nil {
                        Button("Unpair active Mac", role: .destructive) {
                            Task { await model.unpairMac() }
                        }
                        .knotportFont(.rowSubtitle)
                    }
                } header: {
                    KnotportSectionHeader(title: "Mac connection")
                } footer: {
                    Text("Use a pairing offer from your Mac to verify its gateway.")
                        .knotportFont(.timestamp)
                }
                .id("mac-connection")

                ForEach(model.gateways.nodes) { node in
                    if !node.online, let report = model.gateways.routeReports.first(where: { $0.hostId == node.id }),
                       let route = report.route {
                        LabeledContent("Last route for \(report.hostLabel)", value: route.label)
                    } else if let probe = node.projection.probe {
                        let asking = probe.formerGateways?.filter { $0.state == .asking } ?? []
                        if probe.cloudGateway != nil || !asking.isEmpty {
                            Section {
                                if let cloud = probe.cloudGateway {
                                    LabeledContent(cloud.label, value: cloud.connected.map { $0 ? "Connected" : "Offline" } ?? "Linked")
                                }
                                ForEach(asking) { former in
                                    Text("Keep using \(former.label ?? "the previous gateway") for \(node.name)?")
                                    Button("Keep") { settle(node.id, former.id, .keep) }
                                    Button("Remove", role: .destructive) { settle(node.id, former.id, .remove) }
                                }
                                .disabled(!node.online)
                            } header: {
                                KnotportSectionHeader(title: "Cloud route for \(node.name)")
                            }
                        }
                    }
                }

                if !model.savedMacStatuses.isEmpty {
                    Section {
                        ForEach(model.savedMacStatuses) { host in
                            let isActive = host.id == model.macStatus?.id
                            Button {
                                if !isActive {
                                    Task { await model.selectSavedMacHost(host.id) }
                                }
                            } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: host.transport.systemImage)
                                        .font(.system(size: 13, weight: .medium))
                                        .foregroundStyle(host.transport.tintColor)
                                        .frame(width: 26, height: 26)
                                        .background(host.transport.tintColor.opacity(0.12), in: RoundedRectangle(cornerRadius: 7, style: .continuous))

                                    VStack(alignment: .leading, spacing: 1.5) {
                                        HStack(spacing: 6) {
                                            Text(host.name)
                                                .knotportFont(.rowTitle)
                                                .foregroundStyle(.primary)
                                                .lineLimit(1)
                                            Text(host.transport.pillTitle)
                                                .knotportFont(.timestamp, weight: .semibold)
                                                .foregroundStyle(host.transport.tintColor)
                                                .padding(.horizontal, 6)
                                                .padding(.vertical, 1.5)
                                                .background(host.transport.tintColor.opacity(0.12), in: Capsule())
                                        }
                                        if let endpoint = host.endpointDisplay {
                                            Text(endpoint)
                                                .knotportFont(.timestamp)
                                                .foregroundStyle(.secondary)
                                                .lineLimit(1)
                                        }
                                    }

                                    Spacer(minLength: 4)

                                    if isActive {
                                        Image(systemName: "checkmark")
                                            .font(.system(size: 12, weight: .semibold))
                                            .foregroundStyle(KnotportTheme.signalBlue)
                                    }
                                }
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                    } header: {
                        KnotportSectionHeader(title: "Saved Macs")
                    }
                }

                if model.isSignedIn && !sanitizedTopics.isEmpty {
                    Section {
                        ForEach(sanitizedTopics) { topic in
                            VStack(alignment: .leading, spacing: 2) {
                                Text(topic.label)
                                    .knotportFont(.timestamp, weight: .semibold)
                                    .foregroundStyle(.secondary)
                                Text(topic.value)
                                    .knotportFont(.rowTitle, weight: .regular)
                                    .foregroundStyle(.primary)
                            }
                            .padding(.vertical, 1.5)
                        }
                    } header: {
                        KnotportSectionHeader(title: "My Card")
                    }
                }

                // Preferences (Provider failover + Light / Dark / System ONLY)
                Section {
                    if model.isPreviewMode {
                        Toggle(isOn: $bindableModel.providerFailoverEnabled) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Provider failover")
                                    .knotportFont(.rowTitle)
                                if let activeProvider = model.activeProviderLabel {
                                    let fallbackSummary = model.fallbackProviders.isEmpty
                                        ? "Healthy backup providers ready."
                                        : "Active: \(activeProvider) · Fallback: \(model.fallbackProviders.joined(separator: ", "))"
                                    Text(fallbackSummary)
                                        .knotportFont(.rowSubtitle)
                                        .foregroundStyle(.secondary)
                                } else {
                                    Text("Automatically switch to a healthy backup model when rate-limited.")
                                        .knotportFont(.rowSubtitle)
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                    }

                    VStack(alignment: .leading, spacing: 6) {
                        Text("Appearance")
                            .knotportFont(.rowTitle)
                        Picker("Appearance", selection: $bindableModel.appearance) {
                            ForEach(KnotportAppearance.allCases) { option in
                                Text(option.label).tag(option)
                            }
                        }
                        .pickerStyle(.segmented)
                    }
                    .padding(.vertical, 2)
                } header: {
                    KnotportSectionHeader(title: "Preferences")
                }

                if !model.isPreviewMode && model.isSignedIn {
                    Section {
                        Button("Notification settings") {
                            guard let url = URL(string: UIApplication.openNotificationSettingsURLString) else { return }
                            Task { await UIApplication.shared.open(url) }
                        }
                        .knotportFont(.rowTitle)
                    }
                }

                // Privacy & Keys (PrivateP2P integration point)
                Section {
                    NavigationLink {
                        if model.isPreviewMode { PrivacyAndKeysView() }
                        else { InstallationKeysView() }
                    } label: {
                        HStack {
                            Text("Privacy & Keys")
                                .knotportFont(.rowTitle)
                            Spacer()
                            Text(model.isPreviewMode ? (model.deviceP2PIdentity?.directoryRegistration.label ?? "Ed25519 ready") : "This iPhone")
                                .knotportFont(.timestamp)
                                .foregroundStyle(.secondary)
                        }
                    }
                } header: {
                    KnotportSectionHeader(title: "Security")
                } footer: {
                    if !model.isSignedIn {
                        environmentFooterText
                    }
                }

                // Multi-account switcher & sign-out (signed in only)
                if model.isSignedIn {
                    Section {
                        ForEach(model.storedAccounts) { account in
                            HStack(spacing: 10) {
                                KnotportAvatarView(
                                    descriptor: KnotportAvatarDescriptor(
                                        name: account.displayName,
                                        seed: account.avatarSeed,
                                        kind: .person
                                    ),
                                    size: 30
                                )
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(account.displayName)
                                        .knotportFont(.rowTitle)
                                    Text("@\(account.knotportId)")
                                        .knotportFont(.timestamp)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                if account.accountId == model.activeSession?.accountId {
                                    Image(systemName: "checkmark")
                                        .font(.system(size: 12, weight: .semibold))
                                        .foregroundStyle(KnotportTheme.signalBlue)
                                }
                            }
                            .contentShape(Rectangle())
                            .onTapGesture {
                                model.switchAccount(to: account.accountId)
                            }
                            .swipeActions(edge: .trailing) {
                                Button("Remove", role: .destructive) {
                                    model.removeAccountLocally(account.accountId)
                                }
                            }
                        }

                        Button("Sign out current account", role: .destructive) {
                            model.signOutCurrentAccount()
                        }
                        .knotportFont(.rowTitle)
                    } header: {
                        KnotportSectionHeader(title: "Accounts")
                    } footer: {
                        environmentFooterText
                    }
                }
            }
            .onChange(of: model.showMacConnectionInSettings, initial: true) { _, shouldShow in
                guard shouldShow else { return }
                proxy.scrollTo("mac-connection", anchor: .top)
                model.showMacConnectionInSettings = false
            }
            .listStyle(.insetGrouped)
            .knotportInlineChrome()
            .toolbar {
                ToolbarItem(placement: .principal) {
                    KnotportInlinePrincipalTitle(title: "Settings")
                }
                .knotportHiddenSharedBackground()
            }
            .sheet(item: $pairMacPresentation) { presentation in
                PairMacSheet(
                    initialMode: presentation.mode,
                    autoOpenQRScanner: presentation.autoScan
                )
            }
        }
    }

    // MARK: - Top Hero Cards

    private func signedInHeroRow(session: StoredAccountSession) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 13) {
                KnotportAvatarView(
                    descriptor: KnotportAvatarDescriptor(
                        name: session.displayName,
                        seed: session.avatarSeed,
                        kind: .person
                    ),
                    size: 60
                )

                VStack(alignment: .leading, spacing: 2.5) {
                    Text(session.displayName)
                        .knotportFont(.navTitle, weight: .bold)
                        .foregroundStyle(.primary)
                    Text("@\(session.knotportId)")
                        .knotportFont(.rowSubtitle)
                        .foregroundStyle(.secondary)
                    if let firstTopic = sanitizedTopics.first {
                        Text("\(firstTopic.label) · \(firstTopic.value)")
                            .knotportFont(.timestamp)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                }

                Spacer(minLength: 4)

                KnotportGlassPillButton(
                    title: copiedInvite ? "Copied" : "Invite link",
                    systemImage: copiedInvite ? "checkmark" : "link"
                ) {
                    UIPasteboard.general.string = model.inviteLinkString
                    copiedInvite = true
                    Task {
                        try? await Task.sleep(for: .seconds(1.8))
                        copiedInvite = false
                    }
                }
            }
        }
        .padding(.vertical, 4)
    }

    private var signedOutPlaceholderCard: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 13) {
                RoundedRectangle(cornerRadius: 60 * 0.17, style: .continuous)
                    .fill(KnotportTheme.subtleFill)
                    .frame(width: 60, height: 60)
                    .overlay {
                        Image(systemName: "person.fill")
                            .font(.system(size: 24, weight: .medium))
                            .foregroundStyle(.secondary)
                    }
                    .overlay {
                        RoundedRectangle(cornerRadius: 60 * 0.17, style: .continuous)
                            .stroke(KnotportTheme.hairline.opacity(0.75), lineWidth: 0.5)
                    }

                VStack(alignment: .leading, spacing: 3) {
                    Text("Sign in to Knotport")
                        .knotportFont(.navTitle, weight: .bold)
                        .foregroundStyle(.primary)
                    Text("Sign in to sync people and groups")
                        .knotportFont(.rowSubtitle)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }

            Button {
                model.showingSignInSheet = true
            } label: {
                Text("Sign in")
                    .knotportFont(.rowTitle)
                    .foregroundStyle(KnotportTheme.accentForeground)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 9.5)
                    .background(KnotportTheme.accent, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            }
            .buttonStyle(.plain)

            HStack(alignment: .top, spacing: 6) {
                Image(systemName: "checkmark.circle.fill")
                    .font(.system(size: 11.5))
                    .foregroundStyle(KnotportTheme.statusActive)
                    .padding(.top, 1)
                Text("Direct Mac Connection (LAN / Tailscale) works right now without signing in.")
                    .knotportFont(.timestamp)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.vertical, 4)
    }

    private var activeMacStatusRow: some View {
        HStack(spacing: 10) {
            let transport = model.macStatus?.transport ?? .offline
            VStack(alignment: .leading, spacing: 2.5) {
                HStack(spacing: 6) {
                    Text(model.macStatus?.name ?? "No Mac connected")
                        .knotportFont(.rowTitle)
                    if model.macStatus != nil {
                        HStack(spacing: 3) {
                            Image(systemName: transport.systemImage)
                                .font(.system(size: 9.5, weight: .semibold))
                            Text(transport.pillTitle)
                                .knotportFont(.timestamp, weight: .semibold)
                        }
                        .foregroundStyle(transport.tintColor)
                        .padding(.horizontal, 6.5)
                        .padding(.vertical, 2)
                        .background(transport.tintColor.opacity(0.12), in: Capsule())
                    }
                }

                if let mac = model.macStatus {
                    let endpointPart = mac.endpointDisplay.map { "\($0) · " } ?? ""
                    let latencyPart = mac.latencyMs.map { "\($0) ms · " } ?? ""
                    let queuedPart = mac.pendingCommandsCount > 0 ? " · \(mac.pendingCommandsCount) queued" : ""
                    Text(model.isPreviewMode
                         ? "\(endpointPart)\(latencyPart)\(mac.runningWorkersCount) workers\(queuedPart)"
                         : "\(mac.runningWorkersCount) running\(queuedPart)")
                        .knotportFont(.rowSubtitle)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                } else {
                    Text("Scan a QR code or enter a pairing offer.")
                        .knotportFont(.rowSubtitle)
                        .foregroundStyle(.secondary)
                }
            }

            Spacer(minLength: 4)

            if model.macStatus != nil {
                Button("Reconnect") {
                    Task { await model.reconnectPairedMac() }
                }
                .knotportFont(.glassPill, weight: .medium)
            }
        }
        .padding(.vertical, 2)
    }

    private var environmentFooterText: some View {
        Text("Environment: \(model.environment.channel == .dev ? "Knotport Dev" : "Knotport") (\(model.environment.bundleIdentifier)) · Zero telemetry")
            .knotportFont(.timestamp)
    }
}

private struct PrivacyAndKeysView: View {
    @Environment(AppModel.self) private var model
    @State private var isSyncingKeys = false

    private var activePrivateSessionsCount: Int {
        let personCount = model.privateSessionsByPeer.values.filter(\.isPrivateActive).count
        let botCount = model.privateSessionsByBot.values.filter(\.isPrivateActive).count
        return personCount + botCount
    }

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Endpoint identity")
                        .knotportFont(.rowTitle)
                    Text(model.deviceP2PIdentity?.endpointID ?? "Local device only")
                        .knotportFont(.monoCode)
                        .foregroundStyle(.secondary)
                        .textSelection(.enabled)
                }
                .padding(.vertical, 2)

                VStack(alignment: .leading, spacing: 4) {
                    Text("Ed25519 key fingerprint")
                        .knotportFont(.rowTitle)
                    Text(model.deviceP2PIdentity?.ed25519Fingerprint ?? model.keychain.deviceFingerprintHex())
                        .knotportFont(.monoCode)
                        .foregroundStyle(.secondary)
                        .textSelection(.enabled)
                }
                .padding(.vertical, 2)

                VStack(alignment: .leading, spacing: 4) {
                    Text("X25519 key fingerprint")
                        .knotportFont(.rowTitle)
                    Text(model.deviceP2PIdentity?.x25519Fingerprint ?? "Unavailable")
                        .knotportFont(.monoCode)
                        .foregroundStyle(.secondary)
                        .textSelection(.enabled)
                }
                .padding(.vertical, 2)

                HStack {
                    Text("P2P key directory")
                        .knotportFont(.rowTitle)
                    Spacer()
                    Text(model.deviceP2PIdentity?.directoryRegistration.label ?? "Not registered")
                        .knotportFont(.rowSubtitle)
                        .foregroundStyle(.secondary)
                }

                HStack {
                    Text("One-time pre-keys")
                        .knotportFont(.rowTitle)
                    Spacer()
                    Text("\(model.deviceP2PIdentity?.remainingOPKCount ?? 0) available")
                        .knotportFont(.rowSubtitle)
                        .foregroundStyle(.secondary)
                }

                HStack {
                    Text("Private P2P sessions")
                        .knotportFont(.rowTitle)
                    Spacer()
                    Text("\(activePrivateSessionsCount) active")
                        .knotportFont(.rowSubtitle)
                        .foregroundStyle(.secondary)
                }

                if model.isSignedIn {
                    Button(isSyncingKeys ? "Syncing keys…" : "Re-register keys with directory") {
                        isSyncingKeys = true
                        Task {
                            await model.registerP2PDeviceKeys()
                            isSyncingKeys = false
                        }
                    }
                    .knotportFont(.rowTitle)
                    .disabled(isSyncingKeys)
                }
            } header: {
                KnotportSectionHeader(title: "Device keys")
            } footer: {
                Text("Private 1:1 sessions use Ed25519/X25519 X3DH + Double Ratchet over KnotportPrivateP2P. Private keys stay in device-only Keychain storage.")
                    .knotportFont(.timestamp)
            }

            Section {
                HStack {
                    Text("Relay status")
                        .knotportFont(.rowTitle)
                    Spacer()
                    Text(model.deviceP2PIdentity?.relayStatusLabel ?? "Standby")
                        .knotportFont(.rowSubtitle)
                        .foregroundStyle(.secondary)
                }

                HStack {
                    Text("Telemetry & analytics")
                        .knotportFont(.rowTitle)
                    Spacer()
                    Text("Disabled")
                        .knotportFont(.rowSubtitle)
                        .foregroundStyle(KnotportTheme.statusActive)
                }
            } header: {
                KnotportSectionHeader(title: "Privacy")
            }
        }
        .listStyle(.insetGrouped)
        .knotportInlineChrome()
        .toolbar(.hidden, for: .tabBar)
        .toolbar {
            ToolbarItem(placement: .principal) {
                KnotportInlinePrincipalTitle(title: "Privacy & Keys")
                    .padding(.horizontal, 14)
                    .padding(.vertical, 5.5)
                    .knotportGlass(in: Capsule(), interactive: false)
            }
            .knotportHiddenSharedBackground()
        }
    }
}

private struct InstallationKeysView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        List {
            LabeledContent("Device name", value: "iPhone")
                .knotportFont(.rowTitle)
            if let id = model.activeSession?.deviceId {
                LabeledContent("Account device ID") {
                    Text(id).knotportFont(.timestamp).textSelection(.enabled)
                }
            }
            LabeledContent("Verified gateways", value: String(model.gateways.nodes.filter { $0.projection.probe != nil }.count))
                .knotportFont(.rowSubtitle)
        }
        .navigationTitle("Privacy & Keys")
        .navigationBarTitleDisplayMode(.inline)
    }
}
