import KnotportHostRPC
import SwiftUI

@main
struct KnotportApp: App {
    @Environment(\.scenePhase) private var scenePhase
    @UIApplicationDelegateAdaptor(PhoneAppDelegate.self) private var delegate
    @State private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            MainTabView()
                .environment(model)
                .preferredColorScheme(model.appearance.preferredColorScheme)
                .sheet(
                    isPresented: Binding(
                        get: { model.showingSignInSheet },
                        set: { model.showingSignInSheet = $0 }
                    )
                ) {
                    SignInView().environment(model)
                }
                .task { delegate.configure(model: model) }
                #if DEV && targetEnvironment(simulator)
                .task(id: model.activeSession?.accountId) {
                    guard model.activeSession != nil,
                          model.environment.cloudBaseURL.host() == "127.0.0.1",
                          let codes = ProcessInfo.processInfo.environment["KNOTPORT_CONTRACT_PAIRINGS"] else { return }
                    for code in codes.split(separator: ",").map(String.init) {
                        guard let offer = try? PairingCodeParser().parse(code), offer.relay == nil,
                              offer.lanEndpoints.allSatisfy({ $0.host() == "127.0.0.1" }) else { continue }
                        await model.pairMac(code: code)
                    }
                    model.dashboardAlert = nil
                }
                #endif
                .onChange(of: scenePhase) { _, phase in
                    if phase == .active {
                        Task { await model.handleSceneDidBecomeActive() }
                    }
                }
        }
    }
}
