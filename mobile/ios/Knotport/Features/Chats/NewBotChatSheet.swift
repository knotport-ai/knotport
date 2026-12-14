import SwiftUI

struct NewBotChatSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    let onSelect: (BotSummary) -> Void

    private var targets: [BotSummary] {
        ChatInboxCandidate.newBotTargets(from: model.chatInboxCandidates, matching: query)
    }

    var body: some View {
        NavigationStack {
            List {
                ForEach(targets) { bot in
                    Button {
                        onSelect(bot)
                    } label: {
                        BotListRow(bot: bot)
                    }
                    .buttonStyle(.plain)
                    .listRowInsets(EdgeInsets(top: 8, leading: 14, bottom: 8, trailing: 14))
                    .listRowBackground(KnotportTheme.canvas)
                    .alignmentGuide(.listRowSeparatorLeading) { _ in 66 }
                }
            }
            .listStyle(.plain)
            .scrollContentBackground(.hidden)
            .background(KnotportTheme.canvas)
            .overlay {
                if targets.isEmpty {
                    if query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                        ContentUnavailableView("No bots available", systemImage: "bubble.left")
                    } else {
                        ContentUnavailableView.search(text: query)
                    }
                }
            }
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search bots")
            .navigationTitle("New bot chat")
            .knotportInlineChrome()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
    }
}
