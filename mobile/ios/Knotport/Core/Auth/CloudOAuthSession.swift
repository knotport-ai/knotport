import AuthenticationServices
import CryptoKit
import Foundation
import UIKit

enum CloudOAuthSessionError: LocalizedError, Equatable, Sendable {
    case cancelled
    case couldNotStart
    case invalidCallback
    case provider(String)

    var errorDescription: String? {
        switch self {
        case .cancelled:
            "Sign-in was canceled."
        case .couldNotStart:
            "Could not open the secure sign-in window. Try again."
        case .invalidCallback:
            "Knotport did not receive a valid sign-in session. Try again."
        case .provider(let message):
            message
        }
    }
}

@MainActor
final class CloudOAuthSession: NSObject, ASWebAuthenticationPresentationContextProviding {
    private let api: CloudAPIClient
    private var webSession: ASWebAuthenticationSession?

    init(api: CloudAPIClient) {
        self.api = api
    }

    func authenticate(
        environment: KnotportAppEnvironment,
        installationKey: Curve25519.Signing.PrivateKey
    ) async throws -> CloudNativeToken {
        let verifier = Curve25519.Signing.PrivateKey().rawRepresentation.base64URL
        let state = Curve25519.Signing.PrivateKey().rawRepresentation.base64URL
        let challenge = Data(SHA256.hash(data: Data(verifier.utf8))).base64URL
        let callback = environment.oauthCallbackURL
        let clientId = environment.oauthClientID
        let authURL = try api.nativeAuthorizationURL(
            clientId: clientId, callback: callback, challenge: challenge, state: state
        )
        let answer = try await open(authURL, callbackScheme: callback.scheme)
        guard answer.scheme == callback.scheme, answer.host == callback.host, answer.path == callback.path,
              let items = URLComponents(url: answer, resolvingAgainstBaseURL: false)?.queryItems,
              items.filter({ $0.name == "state" }).map(\.value) == [state] else {
            throw CloudOAuthSessionError.invalidCallback
        }
        if let error = items.first(where: { $0.name == "error_description" })?.value {
            throw CloudOAuthSessionError.provider(error)
        }
        let codes = items.filter { $0.name == "code" }
        guard codes.count == 1, let code = codes.first?.value, !code.isEmpty else {
            throw CloudOAuthSessionError.invalidCallback
        }
        let proof = try installationKey.signature(
            for: Data("knotport-device-key-proof/v1\n\(challenge)\n\(callback.absoluteString)".utf8)
        )
        return try await api.exchangeNativeCode([
            "grant_type": "authorization_code", "client_id": clientId, "code": code,
            "redirect_uri": callback.absoluteString, "code_verifier": verifier,
            "device_public_key": installationKey.publicKey.rawRepresentation.base64URL,
            "device_key_algorithm": "ed25519", "device_key_proof": proof.base64URL,
            "device_name": "iPhone", "device_platform": "ios"
        ])
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        for scene in scenes where scene.activationState == .foregroundActive {
            if let keyWindow = scene.windows.first(where: \.isKeyWindow) {
                return keyWindow
            }
            if let window = scene.windows.first {
                return window
            }
        }
        return scenes.first?.windows.first ?? UIWindow(frame: .zero)
    }

    func open(_ url: URL, callbackScheme: String?) async throws -> URL {
        guard let scheme = callbackScheme else {
            throw CloudOAuthSessionError.invalidCallback
        }
        return try await withCheckedThrowingContinuation { continuation in
            let completion: ASWebAuthenticationSession.CompletionHandler = { [weak self] callbackURL, error in
                Task { @MainActor in
                    self?.webSession = nil
                    if let sessionError = error as? ASWebAuthenticationSessionError,
                       sessionError.code == .canceledLogin {
                        continuation.resume(throwing: CloudOAuthSessionError.cancelled)
                    } else if let error {
                        continuation.resume(throwing: error)
                    } else if let callbackURL {
                        continuation.resume(returning: callbackURL)
                    } else {
                        continuation.resume(throwing: CloudOAuthSessionError.invalidCallback)
                    }
                }
            }

            let session: ASWebAuthenticationSession
            if #available(iOS 17.4, *) {
                session = ASWebAuthenticationSession(
                    url: url,
                    callback: .customScheme(scheme),
                    completionHandler: completion
                )
            } else {
                session = ASWebAuthenticationSession(
                    url: url,
                    callbackURLScheme: scheme,
                    completionHandler: completion
                )
            }
            session.presentationContextProvider = self
            session.prefersEphemeralWebBrowserSession = false
            webSession = session
            guard session.start() else {
                webSession = nil
                continuation.resume(throwing: CloudOAuthSessionError.couldNotStart)
                return
            }
        }
    }
}

extension Data {
    var base64URL: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
