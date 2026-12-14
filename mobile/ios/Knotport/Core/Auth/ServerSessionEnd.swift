import Foundation

enum ServerSessionEnd: Equatable, Sendable {
    case accountDeleted
    case signedOut

    static let accountDeletedCode = "account_deleted"
    static let signedOutCodes: Set<String> = ["invalid_session", "login_required"]
    static let accountDeletedCloseCode = 4410

    init?(_ error: Error) {
        guard let error = error as? CloudAPIError, error.fromServer, error.statusCode == 401 else { return nil }
        if error.code == Self.accountDeletedCode {
            self = .accountDeleted
        } else if Self.signedOutCodes.contains(error.code) {
            self = .signedOut
        } else {
            return nil
        }
    }

    init?(status: Int, body: Data) {
        guard status == 401,
              let object = try? JSONSerialization.jsonObject(with: body) as? [String: Any] else { return nil }
        let nested = object["error"] as? [String: Any]
        guard let code = (nested?["code"] as? String) ?? (object["errorCode"] as? String) ?? (object["code"] as? String) else {
            return nil
        }
        self.init(CloudAPIError(code: code, message: "", statusCode: status, fromServer: true))
    }

    init?(realtimeCloseCode code: Int) {
        guard code == Self.accountDeletedCloseCode else { return nil }
        self = .accountDeleted
    }
}
