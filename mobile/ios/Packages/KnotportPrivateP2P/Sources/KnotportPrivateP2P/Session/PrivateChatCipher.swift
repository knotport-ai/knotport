import Foundation

/// Errors thrown when sealing or opening a `PrivateMessageEnvelope`.
public enum PrivateChatCipherError: Error, Sendable, Equatable, LocalizedError {
    case unsupportedEnvelopeVersion(Int)
    case recipientMismatch(expected: EndpointID, actual: EndpointID)

    public var errorDescription: String? {
        switch self {
        case .unsupportedEnvelopeVersion(let version):
            "Unsupported private envelope version \(version)."
        case .recipientMismatch(let expected, let actual):
            "Envelope recipient '\(actual.canonical)' does not match local endpoint '\(expected.canonical)'."
        }
    }
}

/// Seals and opens `PrivateMessageEnvelope` payloads using Knotport's Desktop-interoperable
/// X3DH + Double Ratchet + AES-256-GCM scheme with canonical sender/recipient endpoint bindings
/// authenticated as AAD.
public enum PrivateChatCipher {
    /// Initiates a fresh X3DH + Double Ratchet sender session for `recipientBundle`.
    public static func initiateSession(
        localIdentity: LocalPrivateIdentity,
        recipientBundle: EndpointKeyBundle
    ) throws -> (ratchetState: RatchetState, x3dhInit: X3DHInitHeader) {
        let x3dh = try X3DH.initiate(
            initiatorIdentityX25519PrivateKey: localIdentity.identityX25519PrivateKey,
            initiatorIdentityX25519PublicKey: localIdentity.identityX25519PublicKey,
            recipientBundle: recipientBundle
        )
        let recipientSPKPub = try recipientBundle.signedPreKeyPublicKeyData()
        let ratchetState = try DoubleRatchet.initSender(
            rootKey: x3dh.rootKey,
            remoteDHPublicKey: recipientSPKPub
        )
        let initHeader = X3DHInitHeader(
            senderIdentityEd25519Pub: P2PCrypto.encodeBase64(localIdentity.identityEd25519PublicKey),
            senderIdentityX25519Pub: P2PCrypto.encodeBase64(localIdentity.identityX25519PublicKey),
            ephemeralX25519Pub: P2PCrypto.encodeBase64(x3dh.ephemeralPublicKey),
            signedPreKeyId: recipientBundle.signedPreKeyID,
            oneTimePreKeyId: x3dh.usedOneTimePreKeyID
        )
        return (ratchetState, initHeader)
    }

    /// Accepts an incoming X3DH session header and initializes the responder's Double Ratchet state.
    /// Returns the consumed local OPK ID (if any) so the caller can remove it from the local store.
    public static func acceptSession(
        localIdentity: LocalPrivateIdentity,
        x3dhInit: X3DHInitHeader
    ) throws -> (ratchetState: RatchetState, consumedOPKID: Int32?) {
        let peerX25519Pub = try P2PCrypto.decodeBase64(
            x3dhInit.senderIdentityX25519Pub,
            expectedLength: 32,
            label: "senderIdentityX25519Pub"
        )
        let peerEphemeralPub = try P2PCrypto.decodeBase64(
            x3dhInit.ephemeralX25519Pub,
            expectedLength: 32,
            label: "ephemeralX25519Pub"
        )

        let targetOPKID = LocalPrivateIdentity.parseNumericOPKID(x3dhInit.oneTimePreKeyId)
        let matchedOPK = x3dhInit.oneTimePreKeyId.flatMap { rawID in
            localIdentity.oneTimePreKeys.first { opk in
                opk.idString == rawID || (targetOPKID != nil && opk.id == targetOPKID)
            }
        }

        let x3dh = try X3DH.respond(
            responderIdentityX25519PrivateKey: localIdentity.identityX25519PrivateKey,
            responderIdentityX25519PublicKey: localIdentity.identityX25519PublicKey,
            responderSignedPreKeyPrivateKey: localIdentity.signedPreKeyPrivateKey,
            responderOneTimePreKeyPrivateKey: matchedOPK?.privateKey,
            initiatorIdentityX25519PublicKey: peerX25519Pub,
            initiatorEphemeralPublicKey: peerEphemeralPub
        )
        let ratchetState = DoubleRatchet.initReceiver(
            rootKey: x3dh.rootKey,
            localDHPrivateKey: localIdentity.signedPreKeyPrivateKey,
            localDHPublicKey: localIdentity.signedPreKeyPublicKey
        )
        return (ratchetState, matchedOPK?.id)
    }

    /// Seals a typed `PrivateInnerPayload` into a wire-ready `PrivateMessageEnvelope`.
    public static func seal(
        payload: PrivateInnerPayload,
        senderEndpointID: EndpointID,
        recipientEndpointID: EndpointID,
        ratchetState: RatchetState,
        x3dhInit: X3DHInitHeader? = nil,
        envelopeID: String = UUID().uuidString.lowercased(),
        sentAt: String = formatISO8601UTC(Date()),
        nonce: Data? = nil
    ) throws -> (envelope: PrivateMessageEnvelope, nextRatchetState: RatchetState) {
        let plaintext = try payload.encodeJSON()
        let aad = PrivateMessageEnvelope.associatedData(
            sender: senderEndpointID,
            recipient: recipientEndpointID
        )
        let encrypted = try DoubleRatchet.encrypt(
            state: ratchetState,
            plaintext: plaintext,
            associatedData: aad,
            nonce: nonce
        )
        let envelope = PrivateMessageEnvelope(
            v: PrivateMessageEnvelope.protocolVersion,
            envelopeId: envelopeID,
            senderEndpointId: senderEndpointID,
            recipientEndpointId: recipientEndpointID,
            sentAt: sentAt,
            x3dhInit: x3dhInit,
            ratchetHeader: encrypted.header,
            nonceBase64: P2PCrypto.encodeBase64(encrypted.nonce),
            ciphertextBase64: P2PCrypto.encodeBase64(encrypted.ciphertextWithTag)
        )
        return (envelope, encrypted.nextState)
    }

    /// Opens and authenticates a `PrivateMessageEnvelope` for `expectedRecipient`.
    public static func open(
        envelope: PrivateMessageEnvelope,
        expectedRecipient: EndpointID,
        ratchetState: RatchetState
    ) throws -> (payload: PrivateInnerPayload, nextRatchetState: RatchetState) {
        guard envelope.v == PrivateMessageEnvelope.protocolVersion else {
            throw PrivateChatCipherError.unsupportedEnvelopeVersion(envelope.v)
        }
        guard envelope.recipientEndpointId == expectedRecipient else {
            throw PrivateChatCipherError.recipientMismatch(
                expected: expectedRecipient,
                actual: envelope.recipientEndpointId
            )
        }
        let aad = PrivateMessageEnvelope.associatedData(
            sender: envelope.senderEndpointId,
            recipient: expectedRecipient
        )
        let ciphertextWithTag = try P2PCrypto.decodeBase64(
            envelope.ciphertextBase64,
            label: "ciphertextBase64"
        )
        let nonce = try P2PCrypto.decodeBase64(
            envelope.nonceBase64,
            expectedLength: P2PCrypto.aesGCMNonceByteCount,
            label: "nonceBase64"
        )
        let decrypted = try DoubleRatchet.decrypt(
            state: ratchetState,
            header: envelope.ratchetHeader,
            ciphertextWithTag: ciphertextWithTag,
            nonce: nonce,
            associatedData: aad
        )
        let payload = try PrivateInnerPayload.decodeJSON(decrypted.plaintext)
        return (payload, decrypted.nextState)
    }

    public static func formatISO8601UTC(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }
}
