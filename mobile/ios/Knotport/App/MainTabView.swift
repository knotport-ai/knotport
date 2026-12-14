import SwiftUI

struct MainTabView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.displayScale) private var displayScale

    var body: some View {
        @Bindable var bindableModel = model
        TabView(selection: $bindableModel.selectedTab) {
            DashboardTabView()
                .tabItem {
                    Label(MainTab.dashboard.rawValue, systemImage: MainTab.dashboard.symbol)
                }
                .badge(model.unresolvedActivityCount)
                .tag(MainTab.dashboard)

            ChatsTabView()
                .tabItem {
                    Label(MainTab.chats.rawValue, systemImage: MainTab.chats.symbol)
                }
                .badge(model.totalUnreadChats)
                .tag(MainTab.chats)

            SettingsTabView()
                .tabItem {
                    if let session = model.activeSession {
                        Label {
                            Text(MainTab.settings.rawValue)
                        } icon: {
                            Image(
                                uiImage: KnotportAvatarImageRenderer.tabBarAvatarImage(
                                    name: session.displayName,
                                    seed: session.avatarSeed,
                                    size: 26,
                                    scale: displayScale
                                )
                            )
                        }
                    } else {
                        Label(MainTab.settings.rawValue, systemImage: MainTab.settings.symbol)
                    }
                }
                .tag(MainTab.settings)
        }
        .tint(KnotportTheme.accent)
        .safeAreaInset(edge: .top, spacing: 0) {
            if let notice = model.visibleNotice, notice.isFresh {
                HStack(spacing: 12) {
                    Button {
                        model.visibleNotice = nil
                        Task { await model.receivePush(notice, tapped: true) }
                    } label: {
                        Label(notice.text, systemImage: notice.kind == .chat ? "bubble.left" : "bell")
                            .knotportFont(.rowSubtitle)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    Button("Dismiss notification", systemImage: "xmark") {
                        model.visibleNotice = nil
                    }
                    .labelStyle(.iconOnly)
                }
                .buttonStyle(.plain)
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(KnotportTheme.canvas)
                .task(id: notice.eventId) {
                    try? await Task.sleep(for: .seconds(5))
                    if !Task.isCancelled && model.visibleNotice?.eventId == notice.eventId {
                        model.visibleNotice = nil
                    }
                }
            }
        }
    }
}
