import SwiftUI

struct GatewayBotChatView: View {
    @Environment(AppModel.self) private var model
    let botId: String
    @State private var gatewayId = ""
    @State private var draft = ""
    @State private var sending = false
    @State private var error: String?

    private var bot: BotSummary? { model.bots.first { $0.id == botId } }

    var body: some View {
        List {
            if model.gateways.nodes.count > 1 {
                Picker("Gateway", selection: $gatewayId) {
                    Text("Choose a gateway").tag("")
                    ForEach(model.gateways.nodes) { Text($0.name).tag($0.id) }
                }
            }
            if let gateway = model.gateways.node(gatewayId), !gateway.online {
                GatewayOfflineBanner(gateway: gateway)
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
        .onChange(of: model.gateways.targetForBot(botId), initial: true) { _, target in
            if gatewayId.isEmpty { gatewayId = target ?? "" }
        }
    }

    private func send() {
        let message = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        sending = true
        Task {
            defer { sending = false }
            do {
                try await model.gateways.submit(
                    to: gatewayId, kind: .messageBot, title: "Message to \(bot?.name ?? "bot")",
                    botId: botId, text: message
                )
                draft = ""
                error = nil
            } catch { self.error = error.localizedDescription }
        }
    }
}
