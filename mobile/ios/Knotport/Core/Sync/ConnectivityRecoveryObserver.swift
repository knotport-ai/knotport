import Foundation
import Network
import UIKit

@MainActor
final class ConnectivityRecoveryObserver: NSObject {
    private struct PathState: Equatable, Sendable {
        let satisfied: Bool
        let interfaces: [String]
        let isExpensive: Bool
        let isConstrained: Bool
    }

    private let monitor = NWPathMonitor()
    private let onRecovery: @MainActor () -> Void
    private var lastPath: PathState?

    init(onRecovery: @escaping @MainActor () -> Void) {
        self.onRecovery = onRecovery
        super.init()
        monitor.pathUpdateHandler = { [weak self] path in
            let state = PathState(
                satisfied: path.status == .satisfied,
                interfaces: path.availableInterfaces.filter { path.usesInterfaceType($0.type) }.map(\.name).sorted(),
                isExpensive: path.isExpensive,
                isConstrained: path.isConstrained
            )
            Task { @MainActor [weak self] in self?.pathChanged(to: state) }
        }
        monitor.start(queue: DispatchQueue(label: "ai.knotport.connectivity-recovery"))
        NotificationCenter.default.addObserver(
            self, selector: #selector(applicationWillEnterForeground),
            name: UIApplication.willEnterForegroundNotification, object: nil
        )
    }

    deinit { monitor.cancel() }

    private func pathChanged(to path: PathState) {
        defer { lastPath = path }
        guard path.satisfied, let lastPath, lastPath != path else { return }
        onRecovery()
    }

    @objc private func applicationWillEnterForeground() { onRecovery() }
}
