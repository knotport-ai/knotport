import {
  decodeBase64Key,
  generateX25519KeyPair,
  hkdfSha256,
  verifySignedPreKey,
  x25519Dh,
  type RawKeyPair
} from './p2p-crypto'
import type { P2pEndpointId } from './p2p-endpoint'

export type OneTimePreKeyPublic = {
  id: string
  publicKeyBase64: string
}

export type EndpointKeyBundle = {
  endpointId: P2pEndpointId
  identityEd25519Pub: string
  identityX25519Pub: string
  signedPreKeyId: number
  signedPreKeyPub: string
  signedPreKeySig: string
  oneTimePreKey?: OneTimePreKeyPublic
  relayHints: string[]
  updatedAt: string
}

export type X3dhInitiatorResult = {
  rootKey: Uint8Array
  ephemeralPublicKey: Uint8Array
  usedOneTimePreKeyId?: string
  associatedData: Uint8Array
}

const X3DH_HKDF_INFO = Buffer.from('knotport-p2p-x3dh/v1', 'utf8')
const X3DH_HKDF_SALT = Buffer.alloc(32, 0)

/**
 * Initiator side of X3DH: verifies recipient's signed pre-key Ed25519 signature first,
 * then computes DH1..DH3 (and optional DH4 with OPK) to derive the 32-byte root key.
 */
export function x3dhInitiate(
  initiatorIdentityX25519: RawKeyPair,
  recipientBundle: EndpointKeyBundle
): X3dhInitiatorResult {
  const recipientEd25519Pub = decodeBase64Key(
    recipientBundle.identityEd25519Pub,
    'Recipient Ed25519 identity key'
  )
  const recipientX25519Pub = decodeBase64Key(
    recipientBundle.identityX25519Pub,
    'Recipient X25519 identity key'
  )
  const recipientSpkPub = decodeBase64Key(
    recipientBundle.signedPreKeyPub,
    'Recipient signed pre-key'
  )
  const spkSig = new Uint8Array(Buffer.from(recipientBundle.signedPreKeySig, 'base64'))

  if (
    !verifySignedPreKey(
      recipientEd25519Pub,
      recipientSpkPub,
      recipientBundle.signedPreKeyId,
      spkSig,
      recipientBundle.endpointId
    )
  ) {
    throw new Error('X3DH aborted: recipient signed pre-key signature verification failed')
  }

  const ephemeral = generateX25519KeyPair()
  const dh1 = x25519Dh(initiatorIdentityX25519.privateKey, recipientSpkPub)
  const dh2 = x25519Dh(ephemeral.privateKey, recipientX25519Pub)
  const dh3 = x25519Dh(ephemeral.privateKey, recipientSpkPub)

  const parts: Buffer[] = [Buffer.from(dh1), Buffer.from(dh2), Buffer.from(dh3)]
  let usedOneTimePreKeyId: string | undefined
  if (recipientBundle.oneTimePreKey) {
    const opkPub = decodeBase64Key(
      recipientBundle.oneTimePreKey.publicKeyBase64,
      'Recipient one-time pre-key'
    )
    parts.push(Buffer.from(x25519Dh(ephemeral.privateKey, opkPub)))
    usedOneTimePreKeyId = recipientBundle.oneTimePreKey.id
  }

  const rootKey = hkdfSha256(Buffer.concat(parts), X3DH_HKDF_SALT, X3DH_HKDF_INFO, 32)
  const associatedData = new Uint8Array(
    Buffer.concat([Buffer.from(initiatorIdentityX25519.publicKey), Buffer.from(recipientX25519Pub)])
  )

  return {
    rootKey,
    ephemeralPublicKey: ephemeral.publicKey,
    usedOneTimePreKeyId,
    associatedData
  }
}

/**
 * Responder side of X3DH: derives the identical 32-byte root key from the initiator's
 * static X25519 identity key and ephemeral public key.
 */
export function x3dhRespond(params: {
  responderIdentityX25519: RawKeyPair
  responderSignedPreKeyPriv: Uint8Array
  responderOneTimePreKeyPriv?: Uint8Array
  initiatorIdentityX25519Pub: Uint8Array
  initiatorEphemeralPub: Uint8Array
}): { rootKey: Uint8Array; associatedData: Uint8Array } {
  const dh1 = x25519Dh(params.responderSignedPreKeyPriv, params.initiatorIdentityX25519Pub)
  const dh2 = x25519Dh(params.responderIdentityX25519.privateKey, params.initiatorEphemeralPub)
  const dh3 = x25519Dh(params.responderSignedPreKeyPriv, params.initiatorEphemeralPub)

  const parts: Buffer[] = [Buffer.from(dh1), Buffer.from(dh2), Buffer.from(dh3)]
  if (params.responderOneTimePreKeyPriv) {
    parts.push(
      Buffer.from(x25519Dh(params.responderOneTimePreKeyPriv, params.initiatorEphemeralPub))
    )
  }

  const rootKey = hkdfSha256(Buffer.concat(parts), X3DH_HKDF_SALT, X3DH_HKDF_INFO, 32)
  const associatedData = new Uint8Array(
    Buffer.concat([
      Buffer.from(params.initiatorIdentityX25519Pub),
      Buffer.from(params.responderIdentityX25519.publicKey)
    ])
  )

  return { rootKey, associatedData }
}
