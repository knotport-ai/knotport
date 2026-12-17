import SwiftUI

struct GatewayBotChatView: View {
    @Environment(AppModel.self) private var model
    let botId: String
    let host: String?
    @State private var gatewayId: String
    @State private var conversationId: String?
    @State private var items: [GatewayThreadPage.Item] = []
    @State private var next: GatewayThreadPage.Cursor?
    @State private var thread: GatewayThread?
    @State private var refresh = 0
    @State private var loading = false

    init(botId: String, host: String? = nil, conversation: String? = nil) {
        self.botId = botId
        self.host = host
        _gatewayId = State(initialValue: host ?? "")
        _conversationId = State(initialValue: conversation)
    }

    private var online: Bool { model.gateways.node(gatewayId)?.online == true }

    private struct Selection: Equatable {
        let gateway: String
        let conversation: String?
        let sequence: Int64?
        let online: Bool
        let refresh: Int
    }

    private var selection: Selection {
        Selection(gateway: gatewayId, conversation: conversationId,
                  sequence: model.gateways.node(gatewayId)?.projection.cursor?.sequence,
                  online: online, refresh: refresh)
    }

    @State private var draft = ""
    @State private var sending = false
    @State private var error: String?

    private var bot: BotSummary? { model.bots.first { $0.id == botId } }

    var body: some View {
        List {
            if host == nil && model.gateways.nodes.count > 1 {
                Picker("Gateway", selection: $gatewayId) {
                    Text("Choose a gateway").tag("")
                    ForEach(model.gateways.nodes) { Text($0.name).tag($0.id) }
                }
            }
            if let gateway = model.gateways.node(gatewayId), !gateway.online {
                GatewayOfflineBanner(gateway: gateway)
            }
            if conversationId == nil {
                ForEach(items) { item in
                    if let id = item.conversationId {
                        Button {
                            conversationId = id
                        } label: {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(item.title).knotportFont(.rowTitle)
                                if let preview = item.preview {
                                    Text(preview).knotportFont(.rowSubtitle).foregroundStyle(.secondary)
                                }
                            }
                        }
                        .buttonStyle(.plain)
                    }
                }
                if next != nil {
                    Button("Older chats") { Task { await loadPage(older: true) } }.disabled(loading || !online)
                }
            } else {
                if host == nil {
                    Button("All chats") { conversationId = nil }
                }
                if let thread, thread.conversationId == conversationId {
                    ForEach(thread.messages) { message in
                        VStack(alignment: .leading, spacing: 5) {
                            Text(message.role == .user ? "You" : bot?.name ?? "Bot")
                                .knotportFont(.rowSubtitle).foregroundStyle(.secondary)
                            Text(message.text).knotportFont(.messageBody).textSelection(.enabled)
                            if message.cut == true {
                                Text("Read the full message on the Mac.").knotportFont(.rowSubtitle)
                            }
                        }
                    }
                    if thread.running { ProgressView("Working") }
                }
            }
            GatewayActionsSection(gatewayId: gatewayId, botId: botId)
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .background(KnotportTheme.canvas)
        .navigationTitle(bot?.name ?? "Bot chat")
        .navigationBarTitleDisplayMode(.inline)
        .safeAreaInset(edge: .bottom) {
            VStack(alignment: .leading, spacing: 5) {
                if let error {
                    Text(error).knotportFont(.rowSubtitle).foregroundStyle(KnotportTheme.destructiveText)
                }
                HStack(spacing: 10) {
                    TextField("Message \(bot?.name ?? "bot")", text: $draft, axis: .vertical)
                        .lineLimit(1...5)
                        .accessibilityIdentifier("bot-composer")
                        .knotportFont(.messageBody)
                    Button(action: send) {
                        Image(systemName: "arrow.up.circle.fill").font(.system(size: 28))
                    }
                    .accessibilityLabel("Send message")
                    .disabled(sending || gatewayId.isEmpty || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .background(KnotportTheme.subtleFill, in: RoundedRectangle(cornerRadius: 14))
            }
            .padding(12)
            .background(KnotportTheme.canvas)
        }
        .onChange(of: gatewayId) {
            items.removeAll()
            thread = nil
            next = nil
            conversationId = nil
            error = nil
        }
        .task(id: selection) {
            guard online else { return }
            if let conversationId {
                do {
                    let result = try await model.gateways.thread(on: gatewayId, conversationId: conversationId)
                    try Task.checkCancellation()
                    thread = result
                    error = nil
                } catch {
                    if !Task.isCancelled { self.error = error.localizedDescription }
                }
            } else {
                await loadPage(older: false)
            }
        }
        .onChange(of: model.gateways.targetForBot(botId), initial: true) { _, target in
            if gatewayId.isEmpty { gatewayId = target ?? "" }
        }
    }

    private func loadPage(older: Bool) async {
        let current = selection
        loading = true
        defer { loading = false }
        do {
            let query = GatewayThreadQuery(botId: botId, before: older ? next : nil)
            let page = try await model.gateways.threads(on: gatewayId, query: query)
            guard current == selection, !Task.isCancelled else { return }
            if !older { items.removeAll() }
            var seen = Set(items.map(\.id))
            items.append(contentsOf: page.items.filter { $0.conversationId != nil && seen.insert($0.id).inserted })
            next = page.next
            error = nil
        } catch {
            if !Task.isCancelled && selection == current { self.error = error.localizedDescription }
        }
    }

    private func send() {
        let recipient = gatewayId
        let conversation = conversationId
        let activeThread = thread
        let message = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        sending = true
        Task {
            defer { sending = false }
            do {
                try await model.gateways.submit(
                    to: recipient, kind: .messageBot, title: "Message to \(bot?.name ?? "bot")",
                    botId: botId, text: message, conversationId: conversation, thread: activeThread
                )
                guard recipient == gatewayId, conversation == conversationId else { return }
                refresh += 1
                if message == draft.trimmingCharacters(in: .whitespacesAndNewlines) { draft = "" }
                error = nil
            } catch { self.error = error.localizedDescription }
        }
    }
}
