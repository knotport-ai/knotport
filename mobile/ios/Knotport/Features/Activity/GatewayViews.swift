import SwiftUI

struct GatewayOfflineBanner: View {
    let gateway: GatewayCoordinator.Node

    var body: some View {
        VStack(alignment: .leading, spacing: 5) {
            Label(
                "Lost connection to \(gateway.name). Tasks on this Mac can't be received or managed until it reconnects.",
                systemImage: "wifi.slash"
            )
            .knotportFont(.rowTitle)
            .foregroundStyle(KnotportTheme.statusNeedsYou)
            if !gateway.tasks.isEmpty {
                Text(gateway.tasks.map(\.title).joined(separator: ", "))
                    .knotportFont(.rowSubtitle)
            }
            if let updated = gateway.lastUpdatedAt {
                Text("Last updated \(GatewayClock.date(updated).formatted(date: .abbreviated, time: .shortened))")
                    .knotportFont(.timestamp)
                    .foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("gateway-offline-\(gateway.id)")
    }
}

struct GatewayTaskRow: View {
    let task: GatewayTask

    var body: some View {
        HStack(spacing: 10) {
            Image(systemName: task.status == .running ? "arrow.trianglehead.clockwise" : "checklist")
                .font(.system(size: 16, weight: .medium))
                .frame(width: 34, height: 34)
                .background(KnotportTheme.subtleFill, in: RoundedRectangle(cornerRadius: 8))
            VStack(alignment: .leading, spacing: 2.5) {
                Text(task.title).knotportFont(.rowTitle)
                Text(task.status.rawValue.capitalized).knotportFont(.rowSubtitle).foregroundStyle(.secondary)
            }
        }
    }
}

struct GatewayTaskDetail: View {
    @Environment(AppModel.self) private var model
    let gatewayId: String
    let taskId: String

    var body: some View {
        List {
            if let node = model.gateways.node(gatewayId), let task = node.tasks.first(where: { $0.id == taskId }) {
                if !node.online { GatewayOfflineBanner(gateway: node) }
                GatewayTaskRow(task: task)
                if let botId = task.botId, let conversationId = task.conversationId {
                    NavigationLink("Open bot chat") {
                        GatewayBotChatView(botId: botId, host: gatewayId, conversation: conversationId)
                    }
                    .accessibilityIdentifier("gateway-open-bot-chat")
                }
                Text("On \(node.name)").knotportFont(.rowSubtitle)
            } else {
                Text("This task is no longer available.").knotportFont(.rowSubtitle)
            }
        }
        .listStyle(.plain)
        .navigationTitle("Task")
        .navigationBarTitleDisplayMode(.inline)
    }
}

struct GatewayActionsSection: View {
    @Environment(AppModel.self) private var model
    var gatewayId: String?
    var attentionId: String?
    var botId: String?
    @State private var cancelling: Set<String> = []

    private var actions: [GatewayPendingAction] {
        model.gateways.actions.values.filter {
            (gatewayId == nil || $0.gatewayId == gatewayId) &&
            (attentionId == nil || $0.attentionId == attentionId) &&
            (botId == nil || $0.botId == botId) &&
            ($0.expiresAt > GatewayClock.now - GatewayClock.maximumHold || !$0.status.isTerminal)
        }.sorted { $0.envelope.submittedAt > $1.envelope.submittedAt }
    }

    var body: some View {
        if !actions.isEmpty {
            Section {
                ForEach(actions) { action in
                    let name = model.gateways.node(action.gatewayId)?.name ?? "your Mac"
                    VStack(alignment: .leading, spacing: 5) {
                        Text(action.title).knotportFont(.rowTitle)
                        Text(status(action, mac: name)).knotportFont(.rowSubtitle)
                            .foregroundStyle(.secondary)
                            .accessibilityIdentifier("gateway-action-\(action.status.rawValue)")
                        if !action.status.isTerminal {
                            Text("Expires \(GatewayClock.date(action.expiresAt).formatted(date: .abbreviated, time: .shortened))")
                                .knotportFont(.timestamp)
                                .foregroundStyle(.secondary)
                        }
                        if action.isCancellable {
                            Button("Cancel pending action", role: .destructive) {
                                cancelling.insert(action.id)
                                Task {
                                    defer { cancelling.remove(action.id) }
                                    do { try await model.gateways.cancel(action.id) }
                                    catch { model.dashboardAlert = error.localizedDescription }
                                }
                            }
                            .buttonStyle(.borderless)
                            .disabled(cancelling.contains(action.id))
                            .knotportFont(.glassPill)
                        }
                    }
                    .listRowInsets(EdgeInsets(top: 8, leading: 14, bottom: 8, trailing: 14))
                    .listRowBackground(KnotportTheme.canvas)
                }
            } header: {
                KnotportSectionHeader(title: "Actions")
            }
        }
    }

    private func status(_ action: GatewayPendingAction, mac: String) -> String {
        switch action.status {
        case .pending, .accepted: "Pending on \(mac)"
        case .applied: "Applied on \(mac)"
        case .cancelled: "Cancelled"
        case .conflict: action.answeredBy.map { "Already answered by \($0)" } ?? "Already answered on \(mac)"
        case .expired: "Expired"
        case .refused: "Refused by \(mac)"
        case .outcomeUnknown: action.guidance ?? "Couldn't confirm whether this ran. Check on \(mac)."
        }
    }
}

struct StartGatewayTaskView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var gatewayId = ""
    @State private var botId = ""
    @State private var instruction = ""
    @State private var submitting = false
    @State private var error: String?

    var body: some View {
        Form {
            Picker("Run on", selection: $gatewayId) {
                Text("Choose a gateway").tag("")
                ForEach(model.gateways.nodes) { Text($0.name).tag($0.id) }
            }
            Picker("Bot", selection: $botId) {
                Text("Choose a bot").tag("")
                ForEach(model.bots) { Text($0.name).tag($0.id) }
            }
            TextField("What should the bot do?", text: $instruction, axis: .vertical)
                .accessibilityIdentifier("gateway-instruction")
                .lineLimit(3...8)
            if let error { Text(error).foregroundStyle(KnotportTheme.destructiveText) }
            Button("Start task") {
                submitting = true
                Task {
                    defer { submitting = false }
                    do {
                        try await model.gateways.submit(
                            to: gatewayId, kind: .startTask, title: "Start task",
                            botId: botId, text: instruction.trimmingCharacters(in: .whitespacesAndNewlines)
                        )
                        dismiss()
                    } catch { self.error = error.localizedDescription }
                }
            }
            .accessibilityIdentifier("gateway-start-task")
            .disabled(submitting || gatewayId.isEmpty || botId.isEmpty || instruction.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        .navigationTitle("Start task")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear {
            gatewayId = model.currentGateway?.id ?? ""
            botId = model.pinnedSuperBotId ?? model.bots.first?.id ?? ""
        }
    }
}

struct GatewayAttentionDetail: View {
    @Environment(AppModel.self) private var model
    let gatewayId: String
    let attentionId: String

    @State private var freeText = ""
    @State private var selected: [String: Set<String>] = [:]
    @State private var otherText: [String: String] = [:]
    @State private var submitting = false
    @State private var error: String?

    var body: some View {
        List {
            if let gateway = model.gateways.node(gatewayId),
               let record = gateway.projection.attention[attentionId], let item = record.attention {
                if !gateway.online { GatewayOfflineBanner(gateway: gateway) }
                Section {
                    Text(item.summary).knotportFont(.rowTitle)
                    if let resolution = item.recordedResolution {
                        Text(resolution.actor?.deviceLabel.map { "Answered by \($0)" } ?? "Answered")
                            .knotportFont(.rowSubtitle).foregroundStyle(.secondary)
                    }
                    if item.isOpen {
                        answerControls(item, record: record)
                            .disabled(submitting || hasPendingDecision)
                    }
                    if let error { Text(error).foregroundStyle(KnotportTheme.destructiveText) }
                }
                .listRowBackground(KnotportTheme.canvas)
                GatewayActionsSection(gatewayId: gatewayId, attentionId: attentionId)
            } else {
                Text("This item is no longer available.").knotportFont(.rowSubtitle)
            }
        }
        .listStyle(.plain)
        .onChange(of: model.gateways.node(gatewayId)?.projection.attention[attentionId]?.revision) {
            selected.removeAll()
            otherText.removeAll()
            freeText = ""
        }
        .navigationTitle("Activity")
        .navigationBarTitleDisplayMode(.inline)
    }

    private var hasPendingDecision: Bool {
        model.gateways.actions.values.contains { $0.gatewayId == gatewayId && $0.attentionId == attentionId && !$0.status.isTerminal }
    }

    @ViewBuilder
    private func answerControls(_ item: GatewayAttention, record: GatewayRecord) -> some View {
        if let questions = item.questions, !questions.isEmpty {
            ForEach(questions) { question in
                Text(question.summary).knotportFont(.rowSubtitle)
                ForEach(question.choices) { choice in
                    Button {
                        if question.multiSelect {
                            if selected[question.id, default: []].contains(choice.id) { selected[question.id]?.remove(choice.id) }
                            else { selected[question.id, default: []].insert(choice.id) }
                        } else {
                            selected[question.id] = [choice.id]
                        }
                    } label: {
                        Label(choice.label, systemImage: selected[question.id]?.contains(choice.id) == true ? "checkmark.circle.fill" : "circle")
                    }
                }
                if question.freeText {
                    TextField("Other answer", text: Binding(
                        get: { otherText[question.id, default: ""] },
                        set: { otherText[question.id] = $0 }
                    ), axis: .vertical)
                }
            }
            let answers = questions.map {
                let other = otherText[$0.id, default: ""].trimmingCharacters(in: .whitespacesAndNewlines)
                return GatewayAnswer.QuestionAnswer(
                    questionId: $0.id, values: selected[$0.id, default: []].sorted(), other: other.isEmpty ? nil : other
                )
            }
            Button("Send answer") { submit(GatewayAnswer(kind: .questions, answers: answers), record: record) }
                .disabled(!GatewayAnswer(kind: .questions, answers: answers).isValid(for: item))
        } else if let choices = item.choices, !choices.isEmpty {
            ForEach(choices) { choice in
                Button(choice.label) { submit(GatewayAnswer(kind: .choice, choiceId: choice.id), record: record) }
            }
        } else {
            TextField("Write an answer", text: $freeText, axis: .vertical)
                .accessibilityIdentifier("gateway-free-text")
            Button("Send answer") {
                submit(GatewayAnswer(kind: .text, text: freeText.trimmingCharacters(in: .whitespacesAndNewlines)), record: record)
            }
            .disabled(freeText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
    }

    private func submit(_ answer: GatewayAnswer, record: GatewayRecord) {
        submitting = true
        Task {
            defer { submitting = false }
            do {
                try await model.gateways.submit(
                    to: gatewayId, kind: .answerDecision, title: "Answer decision", attention: record, answer: answer
                )
            } catch { self.error = error.localizedDescription }
        }
    }
}
