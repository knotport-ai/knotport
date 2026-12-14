import Foundation
import UIKit
import UserNotifications

struct PhonePushRegistration: Encodable, Sendable {
    let token: String
    let environment: String
    let topic: String
}

struct PhoneNotice: Equatable, Sendable {
    let eventId: String
    let kind: Kind
    let freshUntil: Int64?

    enum Kind: String, Sendable { case chat, gateway }

    var text: String {
        switch kind {
        case .chat: "You have a new message."
        case .gateway: "A task needs your attention."
        }
    }

    init(eventId: String, kind: Kind, freshUntil: Int64?) {
        self.eventId = eventId.lowercased()
        self.kind = kind
        self.freshUntil = freshUntil
    }

    init?(payload: [AnyHashable: Any]) {
        guard let id = payload["eventId"] as? String, UUID(uuidString: id) != nil,
              let rawKind = payload["kind"] as? String, let kind = Kind(rawValue: rawKind) else { return nil }
        self.init(eventId: id, kind: kind, freshUntil: (payload["freshUntil"] as? NSNumber)?.int64Value)
    }

    var isFresh: Bool { (freshUntil ?? 0) > GatewayClock.now }
}

enum PhoneNoticeRoute: Equatable {
    case conversation(String)
    case attention(gatewayId: String, attentionId: String)
}

@MainActor
final class PhoneNotifications {
    private var accountId: String?
    private var seen: [String: Int64] = [:]
    private var token: String?
    private var registered: (accountId: String, token: String)?
    private var registerTask: Task<Void, Never>?
    var upload: ((PhonePushRegistration, String) async throws -> Void)?

    func changeAccount(_ id: String?) {
        guard accountId != id else { return }
        registerTask?.cancel()
        registerTask = nil
        accountId = id
        registered = nil
        seen = storageKey.flatMap { UserDefaults.standard.dictionary(forKey: $0) as? [String: Int64] } ?? [:]
        registerIfPossible()
    }

    func refreshAuthorization(requestIfNeeded: Bool = false) async {
        guard accountId != nil else { return }
        let center = UNUserNotificationCenter.current()
        let status = await center.notificationSettings().authorizationStatus
        if status == .notDetermined, requestIfNeeded {
            _ = try? await center.requestAuthorization(options: [.alert, .badge, .sound])
        }
        let current = await center.notificationSettings().authorizationStatus
        if current == .authorized || current == .provisional || current == .ephemeral {
            UIApplication.shared.registerForRemoteNotifications()
            registerIfPossible()
        }
    }

    func register(deviceToken: Data) {
        token = deviceToken.map { String(format: "%02x", $0) }.joined()
        registerIfPossible()
    }

    func claim(_ notice: PhoneNotice) -> Bool {
        guard accountId != nil, notice.isFresh, seen[notice.eventId] == nil else { return false }
        remember(notice)
        return true
    }

    func remember(_ notice: PhoneNotice) {
        let now = GatewayClock.now
        seen = seen.filter { $0.value > now }
        if seen.count >= 4_096 {
            for id in seen.sorted(by: { $0.value < $1.value }).prefix(seen.count - 4_095).map(\.key) {
                seen.removeValue(forKey: id)
            }
        }
        seen[notice.eventId] = max(notice.freshUntil ?? 0, now + GatewayClock.alertFreshness)
        if let storageKey { UserDefaults.standard.set(seen, forKey: storageKey) }
    }

    private var storageKey: String? { accountId.map { "knotport-delivered-notices.\($0)" } }

    private func registerIfPossible() {
        guard registerTask == nil, let token, let accountId, let upload,
              let topic = Bundle.main.bundleIdentifier,
              let environment = Bundle.main.object(forInfoDictionaryKey: "KnotportAPNSEnvironment") as? String,
              registered?.accountId != accountId || registered?.token != token else { return }
        registerTask = Task { [weak self] in
            let registration = PhonePushRegistration(token: token, environment: environment, topic: topic)
            do {
                try await upload(registration, accountId)
                guard !Task.isCancelled, self?.accountId == accountId else { return }
                self?.registered = (accountId, token)
            } catch {
                guard !Task.isCancelled else { return }
            }
            self?.registerTask = nil
            if self?.token != token { self?.registerIfPossible() }
        }
    }
}

@MainActor
final class PhoneAppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    weak var model: AppModel?
    private var pendingTap: PhoneNotice?
    private var pendingToken: Data?

    func configure(model: AppModel) {
        self.model = model
        if let pendingToken { model.notifications.register(deviceToken: pendingToken); self.pendingToken = nil }
        if let pendingTap {
            self.pendingTap = nil
            Task { await model.receivePush(pendingTap, tapped: true) }
        }
    }

    func application(
        _ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        if let model { model.notifications.register(deviceToken: deviceToken) }
        else { pendingToken = deviceToken }
    }

    func application(
        _ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any]
    ) async -> UIBackgroundFetchResult {
        guard let notice = PhoneNotice(payload: userInfo), let model else { return .noData }
        let presentedBySystem = application.applicationState != .active
        return await model.receivePush(notice, tapped: false, presentedBySystem: presentedBySystem) ? .newData : .noData
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        guard let notice = PhoneNotice(payload: notification.request.content.userInfo), let model else { return [] }
        await model.receivePush(notice, tapped: false)
        // The in-app presentation and stream use the same event ledger.
        return []
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse
    ) async {
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier,
              let notice = PhoneNotice(payload: response.notification.request.content.userInfo) else { return }
        if let model { await model.receivePush(notice, tapped: true) }
        else { pendingTap = notice }
    }
}
