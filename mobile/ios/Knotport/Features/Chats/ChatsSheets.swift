import KnotportHostRPC
import SwiftUI
import UIKit
import VisionKit

enum PairMacEntryMode: String, CaseIterable, Identifiable {
    case qrOrURI = "QR / URI"
    case directURL = "LAN / Tailscale"

    var id: Self { self }
}

struct NewGroupSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var selectedBotIDs: Set<String> = []
    @State private var people: Set<String> = []
    @State private var saving = false
    @State private var saveError: String?
    @State private var operationId = UUID().uuidString.lowercased()
    let onCreated: (ConversationSummary) -> Void

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Group name", text: $title)
                        .knotportFont(.messageBody)
                } header: {
                    KnotportSectionHeader(title: "Details")
                }

                if !model.isPreviewMode && !model.accountContacts.isEmpty {
                    Section {
                        ForEach(model.accountContacts) { person in
                            Button {
                                if people.contains(person.id) { people.remove(person.id) }
                                else { people.insert(person.id) }
                            } label: {
                                Label(person.resolvedName, systemImage: people.contains(person.id) ? "checkmark.circle.fill" : "circle")
                            }
                            .buttonStyle(.plain)
                        }
                    } header: {
                        KnotportSectionHeader(title: "Invite people")
                    }
                }
                if let saveError { Text(saveError).foregroundStyle(KnotportTheme.destructiveText) }
                Section {
                    ForEach(model.bots) { bot in
                        Button {
                            if selectedBotIDs.contains(bot.id) {
                                selectedBotIDs.remove(bot.id)
                            } else {
                                selectedBotIDs.insert(bot.id)
                            }
                        } label: {
                            HStack(spacing: 10) {
                                KnotportAvatarView(
                                    descriptor: KnotportAvatarDescriptor(
                                        name: bot.name,
                                        seed: bot.seed,
                                        kind: .bot
                                    ),
                                    size: 30
                                )
                                VStack(alignment: .leading, spacing: 1) {
                                    Text("\(bot.name) · \(bot.ownerName)")
                                        .knotportFont(.rowTitle)
                                        .foregroundStyle(.primary)
                                    Text(bot.agentKind.capitalized)
                                        .knotportFont(.timestamp)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                Image(systemName: selectedBotIDs.contains(bot.id) ? "checkmark.circle.fill" : "circle")
                                    .foregroundStyle(selectedBotIDs.contains(bot.id) ? KnotportTheme.signalBlue : .secondary)
                            }
                        }
                        .buttonStyle(.plain)
                    }
                } header: {
                    KnotportSectionHeader(title: "Invite bots")
                }
            }
            .knotportInlineChrome()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .knotportFont(.glassPill)
                }
                ToolbarItem(placement: .principal) {
                    KnotportInlinePrincipalTitle(title: "New group")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Create") {
                        if model.isPreviewMode {
                            let created = model.createGroup(title: title, selectedBotIds: selectedBotIDs)
                            dismiss()
                            onCreated(created)
                        } else {
                            saving = true
                            Task {
                                defer { saving = false }
                                do {
                                    let created = try await model.createAccountGroup(
                                        title: title.trimmingCharacters(in: .whitespacesAndNewlines), people: people,
                                        botIds: selectedBotIDs, operationId: operationId
                                    )
                                    dismiss()
                                    onCreated(created)
                                } catch { saveError = error.localizedDescription }
                            }
                        }
                    }
                    .knotportFont(.glassPill, weight: .semibold)
                    .disabled(saving || title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }
}

struct AddPersonSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var handle = ""
    @State private var connecting = false
    @State private var feedback: String?
    var onConversation: (String) -> Void = { _ in }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("@handle or 9-digit Knotport ID", text: $handle)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .knotportFont(.messageBody)
                } header: {
                    KnotportSectionHeader(title: "Connect by handle")
                } footer: {
                    Text("Once connected, you can message directly or invite each other into unified groups.")
                        .knotportFont(.timestamp)
                }
                if let feedback { Text(feedback).knotportFont(.rowSubtitle) }
                if !model.isPreviewMode && !model.accountContacts.isEmpty {
                    Section {
                        ForEach(model.accountContacts) { person in
                            Button(person.resolvedName) { connect { try await model.openPersonChat(person.id) } }
                                .disabled(connecting)
                        }
                    } header: {
                        KnotportSectionHeader(title: "Contacts")
                    }
                }
            }
            .knotportInlineChrome()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .knotportFont(.glassPill)
                }
                ToolbarItem(placement: .principal) {
                    KnotportInlinePrincipalTitle(title: "Add person")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Connect") {
                        if model.isPreviewMode {
                            model.addPersonContact(handle: handle)
                            dismiss()
                        } else {
                            connect { try await model.requestPerson(handle.trimmingCharacters(in: .whitespacesAndNewlines)) }
                        }
                    }
                    .knotportFont(.glassPill, weight: .semibold)
                    .disabled(connecting || handle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
        }
    }
    private func connect(_ operation: @escaping @MainActor () async throws -> ConversationSummary?) {
        connecting = true
        Task {
            defer { connecting = false }
            do {
                if let conversation = try await operation() {
                    dismiss()
                    onConversation(conversation.id)
                } else { feedback = "Contact request sent." }
            } catch { feedback = error.localizedDescription }
        }
    }
}

struct PairMacSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    var initialMode: PairMacEntryMode = .qrOrURI
    var autoOpenQRScanner: Bool = false

    @State private var mode: PairMacEntryMode = .qrOrURI
    @State private var pairingCode = ""
    @State private var parsedPreview: ParsedPairingPreview?
    @State private var validationMessage: String?

    @State private var directEndpointInput = ""
    @State private var directDisplayName = ""
    @State private var directTokenOrCode = ""
    @State private var directValidation: (url: URL, kind: PairingEndpointKind)?
    @State private var directErrorMessage: String?

    @State private var isPairing = false
    @State private var showingQRScanner = false
    @State private var didApplyInitialMode = false

    private var canScanQR: Bool {
        DataScannerViewController.isSupported && DataScannerViewController.isAvailable
    }

    private var canSubmit: Bool {
        guard !isPairing else { return false }
        switch mode {
        case .qrOrURI:
            return parsedPreview != nil
        case .directURL:
            return directValidation != nil && (model.isPreviewMode || !directTokenOrCode.isEmpty)
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Picker("Connection method", selection: $mode) {
                        ForEach(PairMacEntryMode.allCases) { option in
                            Text(option.rawValue).tag(option)
                        }
                    }
                    .pickerStyle(.segmented)
                }
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 2, trailing: 16))

                if mode == .qrOrURI {
                    qrAndURISections
                } else {
                    directURLSections
                }
            }
            .knotportInlineChrome()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .knotportFont(.glassPill)
                }
                ToolbarItem(placement: .principal) {
                    KnotportInlinePrincipalTitle(title: mode == .qrOrURI ? "Pair Mac" : "LAN / Tailscale")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isPairing ? "Connecting…" : (mode == .qrOrURI ? "Pair" : "Connect")) {
                        submitConnection()
                    }
                    .knotportFont(.glassPill, weight: .semibold)
                    .disabled(!canSubmit)
                }
            }
            .onAppear {
                if !didApplyInitialMode {
                    didApplyInitialMode = true
                    mode = initialMode
                    if autoOpenQRScanner && canScanQR {
                        showingQRScanner = true
                    }
                }
            }
            .sheet(isPresented: $showingQRScanner) {
                PairingQRScannerSheet { scanned in
                    pairingCode = scanned
                    showingQRScanner = false
                }
            }
        }
    }

    @ViewBuilder
    private var qrAndURISections: some View {
        Section {
            TextField("knotport://pair?code=...", text: $pairingCode, axis: .vertical)
                .lineLimit(2...5)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .knotportFont(.monoCode)
                .onChange(of: pairingCode) { _, newValue in
                    validateURIInput(newValue)
                }

            HStack(spacing: 10) {
                Button {
                    if let pasted = UIPasteboard.general.string {
                        pairingCode = pasted
                    }
                } label: {
                    Label("Paste URI", systemImage: "doc.on.clipboard")
                        .knotportFont(.glassPill)
                }
                .buttonStyle(.bordered)

                if canScanQR {
                    Button {
                        showingQRScanner = true
                    } label: {
                        Label("Scan QR", systemImage: "qrcode.viewfinder")
                            .knotportFont(.glassPill)
                    }
                    .buttonStyle(.bordered)
                }
            }
        } header: {
            KnotportSectionHeader(title: "QR or pairing URI")
        } footer: {
            Text(model.isPreviewMode
                 ? "Connect over LAN or Tailscale, with relay when configured."
                 : "Scan the Mac’s pairing offer, then approve this iPhone’s gateway access on the Mac.")
                .knotportFont(.timestamp)
        }

        if let parsedPreview {
            Section {
                HStack(spacing: 10) {
                    Image(systemName: "checkmark.shield.fill")
                        .foregroundStyle(KnotportTheme.statusActive)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(parsedPreview.displayName)
                            .knotportFont(.rowTitle)
                        Text(parsedPreview.endpointSummary)
                            .knotportFont(.rowSubtitle)
                            .foregroundStyle(.secondary)
                    }
                }
            } header: {
                KnotportSectionHeader(title: "Verified pairing offer")
            }
        } else if let validationMessage {
            Section {
                Label(validationMessage, systemImage: "exclamationmark.triangle")
                    .knotportFont(.rowSubtitle)
                    .foregroundStyle(KnotportTheme.statusNeedsYou)
            }
        }
    }

    @ViewBuilder
    private var directURLSections: some View {
        Section {
            TextField("ws://macbook-pro.tailnet.ts.net:6768", text: $directEndpointInput)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.URL)
                .knotportFont(.monoCode)
                .onChange(of: directEndpointInput) { _, newValue in
                    validateDirectInput(newValue)
                }

            TextField("Host name (optional)", text: $directDisplayName)
                .knotportFont(.messageBody)

            TextField(
                model.isPreviewMode ? "Device token or pairing code (optional)" : "Pairing offer",
                text: $directTokenOrCode
            )
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .knotportFont(.monoCode)
        } header: {
            KnotportSectionHeader(title: "Direct Mac endpoint")
        } footer: {
            Text("Use a local or Tailscale endpoint and the Mac’s pairing offer to verify its identity.")
                .knotportFont(.timestamp)
        }

        if let directValidation {
            Section {
                HStack(spacing: 10) {
                    Image(systemName: directValidation.kind == .tailscale ? "network" : "wifi")
                        .foregroundStyle(directValidation.kind == .tailscale ? KnotportTheme.privateBadge : KnotportTheme.statusActive)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(directValidation.kind == .tailscale ? "Tailscale Direct" : (directValidation.kind == .lan ? "Local Network (LAN)" : "Direct Host"))
                            .knotportFont(.rowTitle)
                        Text(directValidation.url.absoluteString)
                            .knotportFont(.monoCode)
                            .foregroundStyle(.secondary)
                    }
                }
            } header: {
                KnotportSectionHeader(title: "Detected transport")
            }
        } else if let directErrorMessage {
            Section {
                Label(directErrorMessage, systemImage: "exclamationmark.triangle")
                    .knotportFont(.rowSubtitle)
                    .foregroundStyle(KnotportTheme.statusNeedsYou)
            }
        }
    }

    private func submitConnection() {
        isPairing = true
        Task {
            var paired = false
            switch mode {
            case .qrOrURI:
                paired = await model.pairMac(code: pairingCode)
            case .directURL:
                if model.isPreviewMode {
                    await model.connectDirectMac(
                        endpointInput: directEndpointInput,
                        displayName: directDisplayName.isEmpty ? nil : directDisplayName,
                        pairingCodeOrToken: directTokenOrCode.isEmpty ? nil : directTokenOrCode
                    )
                } else if let endpoint = directValidation?.url {
                    paired = await model.pairMac(code: directTokenOrCode, directEndpoint: endpoint)
                    if !paired { directErrorMessage = model.statusBanner; directValidation = nil }
                }
            }
            isPairing = false
            if paired || (model.isPreviewMode && model.pairedMacNode != nil) { dismiss() }
            else if mode == .qrOrURI { validationMessage = model.statusBanner }
        }
    }

    private func validateURIInput(_ raw: String) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            parsedPreview = nil
            validationMessage = nil
            return
        }
        do {
            parsedPreview = try model.hostRPC.validatePairingURI(trimmed)
            validationMessage = nil
        } catch {
            parsedPreview = nil
            validationMessage = error.localizedDescription
        }
    }

    private func validateDirectInput(_ raw: String) {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else {
            directValidation = nil
            directErrorMessage = nil
            return
        }
        if let validated = model.hostRPC.validateDirectEndpoint(trimmed) {
            directValidation = validated
            directErrorMessage = nil
        } else {
            directValidation = nil
            directErrorMessage = "Enter a valid ws://, wss://, LAN IP, or *.ts.net Tailscale address."
        }
    }
}

struct ConversationInfoSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    let conversation: ConversationSummary
    let onOpenThreads: () -> Void
    let onOpenPrivateVerification: () -> Void

    private var liveConversation: ConversationSummary {
        model.conversations.first { $0.id == conversation.id } ?? conversation
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack(spacing: 12) {
                        if liveConversation.kind == .group {
                            BotGroupMosaic(members: liveConversation.mosaicMembers, size: 52)
                        } else {
                            KnotportAvatarView(
                                descriptor: KnotportAvatarDescriptor(
                                    name: liveConversation.title,
                                    seed: liveConversation.avatarSeed,
                                    kind: .person
                                ),
                                size: 52
                            )
                        }
                        VStack(alignment: .leading, spacing: 2) {
                            Text(liveConversation.title)
                                .knotportFont(.navTitle, weight: .bold)
                            Text(
                                liveConversation.kind == .group
                                    ? "\(liveConversation.membersCount) members · \(liveConversation.threads.count) thread\(liveConversation.threads.count == 1 ? "" : "s")"
                                    : (liveConversation.isPrivateP2P ? "Private end-to-end encrypted chat" : "Direct message")
                            )
                            .knotportFont(.rowSubtitle)
                            .foregroundStyle(.secondary)
                        }
                    }
                    .padding(.vertical, 4)
                }

                if liveConversation.kind == .group {
                    Section {
                        ForEach(liveConversation.threads) { thread in
                            Button {
                                model.setActiveThread(in: liveConversation.id, threadId: thread.id)
                                dismiss()
                            } label: {
                                HStack {
                                    Image(systemName: "text.bubble")
                                        .font(.system(size: 13))
                                        .foregroundStyle(.secondary)
                                    VStack(alignment: .leading, spacing: 1.5) {
                                        Text(thread.title)
                                            .knotportFont(.rowTitle)
                                            .foregroundStyle(.primary)
                                        Text("\(thread.messageCount) messages")
                                            .knotportFont(.timestamp)
                                            .foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    if liveConversation.activeThreadId == thread.id {
                                        Image(systemName: "checkmark")
                                            .font(.system(size: 12, weight: .semibold))
                                            .foregroundStyle(KnotportTheme.signalBlue)
                                    }
                                }
                            }
                            .buttonStyle(.plain)
                        }

                        Button {
                            onOpenThreads()
                        } label: {
                            Label("Manage threads", systemImage: "plus.bubble")
                                .knotportFont(.rowTitle)
                        }
                    } header: {
                        KnotportSectionHeader(title: "Threads")
                    }

                    if !liveConversation.mosaicMembers.isEmpty {
                        Section {
                            ForEach(liveConversation.mosaicMembers, id: \.self) { member in
                                HStack(spacing: 10) {
                                    KnotportAvatarView(descriptor: member, size: 30)
                                    VStack(alignment: .leading, spacing: 1) {
                                        Text(member.name)
                                            .knotportFont(.rowTitle)
                                        Text(member.kind == .bot ? "Bot" : "Person")
                                            .knotportFont(.timestamp)
                                            .foregroundStyle(.secondary)
                                    }
                                }
                            }
                        } header: {
                            KnotportSectionHeader(title: "Members")
                        }
                    }
                } else {
                    Section {
                        Button {
                            if liveConversation.isPrivateP2P {
                                onOpenPrivateVerification()
                            } else {
                                Task { await model.togglePrivateMode(for: liveConversation.id) }
                            }
                        } label: {
                            HStack {
                                Label(
                                    liveConversation.isPrivateP2P ? "Verify safety number" : "Enable Private P2P mode",
                                    systemImage: liveConversation.isPrivateP2P ? "lock.shield.fill" : "lock.open"
                                )
                                .knotportFont(.rowTitle)
                                .foregroundStyle(liveConversation.isPrivateP2P ? KnotportTheme.privateBadge : .primary)
                                Spacer()
                                Text(liveConversation.isPrivateP2P ? "Active" : "Off")
                                    .knotportFont(.timestamp)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .buttonStyle(.plain)
                    } header: {
                        KnotportSectionHeader(title: "Encryption")
                    }
                }
            }
            .listStyle(.insetGrouped)
            .knotportInlineChrome()
            .toolbar {
                ToolbarItem(placement: .principal) {
                    KnotportInlinePrincipalTitle(title: liveConversation.kind == .group ? "Group info" : "Chat info")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .knotportFont(.glassPill, weight: .semibold)
                }
            }
        }
    }
}

struct BotInfoSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    let bot: BotSummary
    let isPrivateActive: Bool
    let onTogglePrivate: () -> Void
    let onOpenPrivateVerification: () -> Void

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack(spacing: 12) {
                        KnotportAvatarView(
                            descriptor: KnotportAvatarDescriptor(name: bot.name, seed: bot.seed, kind: .bot),
                            size: 52
                        )
                        VStack(alignment: .leading, spacing: 3) {
                            HStack(spacing: 6) {
                                Text(bot.name)
                                    .knotportFont(.navTitle, weight: .bold)
                                BotStatusPill(status: bot.status)
                            }
                            Text("\(bot.agentKind.capitalized) · Owned by \(bot.ownerName)")
                                .knotportFont(.rowSubtitle)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .padding(.vertical, 4)
                }

                Section {
                    HStack {
                        Text("Host")
                            .knotportFont(.rowTitle)
                        Spacer()
                        Text(model.pairedMacNode?.name ?? "No Mac paired")
                            .knotportFont(.rowSubtitle)
                            .foregroundStyle(.secondary)
                    }
                    HStack {
                        Text("Connection")
                            .knotportFont(.rowTitle)
                        Spacer()
                        Text(model.pairedMacNode?.transport.pillTitle ?? "Mac · Offline")
                            .knotportFont(.rowSubtitle)
                            .foregroundStyle(.secondary)
                    }
                    HStack {
                        Text("Workspace")
                            .knotportFont(.rowTitle)
                        Spacer()
                        Text("\(bot.items.count) items · \(bot.files.count) files")
                            .knotportFont(.rowSubtitle)
                            .foregroundStyle(.secondary)
                    }
                } header: {
                    KnotportSectionHeader(title: "Runtime")
                }

                Section {
                    Button {
                        if isPrivateActive {
                            onOpenPrivateVerification()
                        } else {
                            onTogglePrivate()
                        }
                    } label: {
                        HStack {
                            Label(
                                isPrivateActive ? "Verify Private P2P session" : "Enable Private P2P mode",
                                systemImage: isPrivateActive ? "lock.shield.fill" : "lock.open"
                            )
                            .knotportFont(.rowTitle)
                            .foregroundStyle(isPrivateActive ? KnotportTheme.privateBadge : .primary)
                            Spacer()
                            Text(isPrivateActive ? "Active" : "Off")
                                .knotportFont(.timestamp)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .buttonStyle(.plain)
                } header: {
                    KnotportSectionHeader(title: "Security")
                }
            }
            .listStyle(.insetGrouped)
            .knotportInlineChrome()
            .toolbar {
                ToolbarItem(placement: .principal) {
                    KnotportInlinePrincipalTitle(title: "Bot info")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .knotportFont(.glassPill, weight: .semibold)
                }
            }
        }
    }
}

private struct PairingQRScannerSheet: UIViewControllerRepresentable {
    let onScan: (String) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onScan: onScan)
    }

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(
            recognizedDataTypes: [.barcode(symbologies: [.qr])],
            qualityLevel: .balanced,
            recognizesMultipleItems: false,
            isHighFrameRateTrackingEnabled: false,
            isHighlightingEnabled: true
        )
        scanner.delegate = context.coordinator
        try? scanner.startScanning()
        return scanner
    }

    func updateUIViewController(_ uiViewController: DataScannerViewController, context: Context) {}

    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        private let onScan: (String) -> Void
        private var didDeliver = false

        init(onScan: @escaping (String) -> Void) {
            self.onScan = onScan
        }

        func dataScanner(
            _ dataScanner: DataScannerViewController,
            didAdd addedItems: [RecognizedItem],
            allItems: [RecognizedItem]
        ) {
            guard !didDeliver else { return }
            for item in addedItems {
                if case .barcode(let barcode) = item,
                   let payload = barcode.payloadStringValue,
                   !payload.isEmpty {
                    didDeliver = true
                    dataScanner.stopScanning()
                    onScan(payload)
                    return
                }
            }
        }
    }
}

struct PrivateSessionVerificationSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss

    let peerId: String
    let peerName: String
    let peerKind: PrivatePeerKind
    let conversationId: String?

    private var sessionState: PrivateP2PSessionState {
        switch peerKind {
        case .person:
            model.privateSessionsByPeer[peerId] ?? .standard
        case .bot:
            model.privateSessionsByBot[peerId] ?? .standard
        }
    }

    private var verification: PrivatePeerVerificationInfo? {
        sessionState.verificationInfo
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack(spacing: 10) {
                        Image(systemName: verification?.trustStatus == .keyChanged ? "exclamationmark.shield.fill" : "lock.shield.fill")
                            .font(.system(size: 20))
                            .foregroundStyle(
                                verification?.trustStatus == .keyChanged
                                    ? KnotportTheme.statusNeedsYou
                                    : KnotportTheme.privateBadge
                            )
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(peerName) · \(peerKind.label)")
                                .knotportFont(.rowTitle)
                            Text(verification?.trustStatus.label ?? "End-to-end encrypted")
                                .knotportFont(.rowSubtitle)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .padding(.vertical, 2)
                } header: {
                    KnotportSectionHeader(title: "Private session")
                }

                if let verification {
                    Section {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("Safety number")
                                .knotportFont(.timestamp, weight: .semibold)
                                .foregroundStyle(.secondary)
                            Text(verification.safetyNumber)
                                .knotportFont(.monoCode)
                                .textSelection(.enabled)
                        }
                        .padding(.vertical, 2)

                        VStack(alignment: .leading, spacing: 4) {
                            Text("Session fingerprint")
                                .knotportFont(.timestamp, weight: .semibold)
                                .foregroundStyle(.secondary)
                            Text(verification.hexFingerprint)
                                .knotportFont(.monoCode)
                                .foregroundStyle(.secondary)
                        }

                        VStack(alignment: .leading, spacing: 4) {
                            Text("Peer endpoint")
                                .knotportFont(.timestamp, weight: .semibold)
                                .foregroundStyle(.secondary)
                            Text(verification.peerEndpointID)
                                .knotportFont(.monoCode)
                                .foregroundStyle(.secondary)
                        }
                    } header: {
                        KnotportSectionHeader(title: "Key verification")
                    } footer: {
                        Text("Compare this safety number with \(peerName) to confirm your X3DH + Double Ratchet session keys match.")
                            .knotportFont(.timestamp)
                    }

                    Section {
                        if verification.trustStatus == .keyChanged {
                            Button("Accept new key and verify") {
                                Task {
                                    await model.verifyPeerPrivateKey(
                                        peerId: peerId,
                                        kind: peerKind,
                                        acceptKeyChange: true
                                    )
                                }
                            }
                            .knotportFont(.rowTitle)
                            .foregroundStyle(KnotportTheme.statusNeedsYou)
                        } else if verification.trustStatus != .verified {
                            Button("Mark safety number as verified") {
                                Task {
                                    await model.verifyPeerPrivateKey(
                                        peerId: peerId,
                                        kind: peerKind,
                                        acceptKeyChange: false
                                    )
                                }
                            }
                            .knotportFont(.rowTitle)
                            .foregroundStyle(KnotportTheme.privateBadge)
                        }

                        Button("Disable private mode", role: .destructive) {
                            Task {
                                if let conversationId {
                                    await model.togglePrivateMode(for: conversationId)
                                } else {
                                    await model.toggleBotPrivateMode(for: peerId)
                                }
                                dismiss()
                            }
                        }
                        .knotportFont(.rowTitle)
                    }
                }
            }
            .listStyle(.insetGrouped)
            .knotportInlineChrome()
            .toolbar {
                ToolbarItem(placement: .principal) {
                    KnotportInlinePrincipalTitle(title: "Verify private keys")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .knotportFont(.glassPill, weight: .semibold)
                }
            }
        }
    }
}

struct GroupThreadsSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let conversation: ConversationSummary
    @State private var newThreadTitle = ""
    @State private var renameTarget: GroupThreadSummary?
    @State private var renameDraft = ""

    private var liveConversation: ConversationSummary {
        model.conversations.first { $0.id == conversation.id } ?? conversation
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    HStack(spacing: 8) {
                        TextField("New thread name", text: $newThreadTitle)
                            .knotportFont(.messageBody)
                        Button("Create") {
                            _ = model.createThread(in: liveConversation.id, title: newThreadTitle)
                            newThreadTitle = ""
                            dismiss()
                        }
                        .knotportFont(.glassPill, weight: .semibold)
                        .disabled(newThreadTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                } header: {
                    KnotportSectionHeader(title: "New thread")
                }

                Section {
                    ForEach(liveConversation.threads) { thread in
                        Button {
                            model.setActiveThread(in: liveConversation.id, threadId: thread.id)
                            dismiss()
                        } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(thread.title)
                                        .knotportFont(.rowTitle)
                                        .foregroundStyle(.primary)
                                    Text("\(thread.messageCount) messages")
                                        .knotportFont(.timestamp)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                if liveConversation.activeThreadId == thread.id {
                                    Image(systemName: "checkmark")
                                        .font(.system(size: 12, weight: .semibold))
                                        .foregroundStyle(KnotportTheme.signalBlue)
                                }
                            }
                        }
                        .buttonStyle(.plain)
                        .swipeActions(edge: .trailing) {
                            if liveConversation.threads.count > 1 {
                                Button("Delete", role: .destructive) {
                                    model.deleteThread(in: liveConversation.id, threadId: thread.id)
                                }
                            }
                            Button("Rename") {
                                renameTarget = thread
                                renameDraft = thread.title
                            }
                            .tint(KnotportTheme.signalBlue)
                        }
                    }
                } header: {
                    KnotportSectionHeader(title: "Threads")
                }
            }
            .knotportInlineChrome()
            .toolbar {
                ToolbarItem(placement: .principal) {
                    KnotportInlinePrincipalTitle(title: "Group threads")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                        .knotportFont(.glassPill, weight: .semibold)
                }
            }
            .alert("Rename thread", isPresented: Binding(
                get: { renameTarget != nil },
                set: { if !$0 { renameTarget = nil } }
            )) {
                TextField("Thread title", text: $renameDraft)
                Button("Save") {
                    if let target = renameTarget {
                        model.renameThread(in: liveConversation.id, threadId: target.id, newTitle: renameDraft)
                    }
                    renameTarget = nil
                }
                Button("Cancel", role: .cancel) { renameTarget = nil }
            }
        }
    }
}

struct ForwardMessageSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let messages: [ChatMessage]

    var body: some View {
        NavigationStack {
            List(model.conversations) { conv in
                Button {
                    model.forwardMessages(messages, to: conv.id)
                    dismiss()
                } label: {
                    HStack(spacing: 10) {
                        if conv.kind == .group {
                            BotGroupMosaic(members: conv.mosaicMembers, size: 32)
                        } else {
                            KnotportAvatarView(
                                descriptor: KnotportAvatarDescriptor(name: conv.title, seed: conv.avatarSeed, kind: .person),
                                size: 32
                            )
                        }
                        Text(conv.title)
                            .knotportFont(.rowTitle)
                            .foregroundStyle(.primary)
                        Spacer()
                        Image(systemName: "arrowshape.turn.up.right")
                            .font(.system(size: 12))
                            .foregroundStyle(.secondary)
                    }
                }
                .buttonStyle(.plain)
            }
            .knotportInlineChrome()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .knotportFont(.glassPill)
                }
                ToolbarItem(placement: .principal) {
                    KnotportInlinePrincipalTitle(title: "Forward")
                }
            }
        }
    }
}

struct HandoffToAgentSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let sourceMessage: ChatMessage
    let conversationId: String
    let threadId: String?

    var body: some View {
        NavigationStack {
            List(model.bots) { bot in
                Button {
                    model.handoffMessageToBot(
                        sourceMessage,
                        targetBot: bot,
                        in: conversationId,
                        threadId: threadId
                    )
                    dismiss()
                } label: {
                    HStack(spacing: 10) {
                        KnotportAvatarView(
                            descriptor: KnotportAvatarDescriptor(name: bot.name, seed: bot.seed, kind: .bot),
                            size: 34
                        )
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\(bot.name) · \(bot.ownerName)")
                                .knotportFont(.rowTitle)
                                .foregroundStyle(.primary)
                            Text(bot.activeWorkerSummary)
                                .knotportFont(.rowSubtitle)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                    }
                }
                .buttonStyle(.plain)
            }
            .knotportInlineChrome()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                        .knotportFont(.glassPill)
                }
                ToolbarItem(placement: .principal) {
                    KnotportInlinePrincipalTitle(title: "Hand off to agent")
                }
            }
        }
    }
}
