import {
  decodeBase64Key,
  encodeBase64,
  generateEd25519KeyPair,
  generateX25519KeyPair,
  signPreKey,
  verifySignedPreKey
} from '../../shared/p2p/p2p-crypto'
import type { P2pEndpointId } from '../../shared/p2p/p2p-endpoint'
import type { LocalP2pIdentityRecord, P2pStoreDb, StoredOneTimePreKey } from './p2p-store-db'

export function parseNumericOpkId(raw: string | number | undefined): number | null {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 0 ? raw : null
  }
  if (typeof raw !== 'string') {
    return null
  }
  const match = raw.trim().match(/^(?:opk_)?(\d+)$/)
  if (!match) {
    return null
  }
  const parsed = Number.parseInt(match[1], 10)
  return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 0x7fff_ffff ? parsed : null
}

export function ensureLocalIdentityRecord(params: {
  store: P2pStoreDb
  localEndpointId: P2pEndpointId
  relayHints: string[]
  initialOpkCount: number
  nowIso: string
}): LocalP2pIdentityRecord {
  const existing = params.store.getLocalIdentity()
  if (existing) {
    const edPub = decodeBase64Key(existing.identityEd25519Pub, 'Local Ed25519 pub')
    const spkPub = decodeBase64Key(existing.signedPreKeyPub, 'Local SPK pub')
    const spkSig = new Uint8Array(Buffer.from(existing.signedPreKeySig, 'base64'))
    const sigValid = verifySignedPreKey(
      edPub,
      spkPub,
      existing.signedPreKeyId,
      spkSig,
      existing.endpointId
    )
    const hintsChanged =
      params.relayHints.length > 0 &&
      (existing.relayHints.length !== params.relayHints.length ||
        existing.relayHints.some((hint, idx) => hint !== params.relayHints[idx]))
    if (sigValid && !hintsChanged) {
      return existing
    }
    const edPriv = decodeBase64Key(existing.secrets.identityEd25519PrivBase64, 'Local Ed25519 priv')
    const nextSig = sigValid
      ? existing.signedPreKeySig
      : encodeBase64(signPreKey(edPriv, spkPub, existing.signedPreKeyId, existing.endpointId))
    const migrated: LocalP2pIdentityRecord = {
      ...existing,
      signedPreKeySig: nextSig,
      relayHints: params.relayHints.length > 0 ? params.relayHints : existing.relayHints,
      updatedAt: params.nowIso
    }
    params.store.saveLocalIdentity(migrated)
    return migrated
  }

  const ed = generateEd25519KeyPair()
  const x25519 = generateX25519KeyPair()
  const spk = generateX25519KeyPair()
  const spkId = 1
  const spkSig = signPreKey(ed.privateKey, spk.publicKey, spkId, params.localEndpointId)

  const oneTimePreKeys: StoredOneTimePreKey[] = []
  for (let i = 0; i < params.initialOpkCount; i += 1) {
    const opk = generateX25519KeyPair()
    oneTimePreKeys.push({
      id: String(i + 1),
      publicKeyBase64: encodeBase64(opk.publicKey),
      privateKeyBase64: encodeBase64(opk.privateKey)
    })
  }

  const record: LocalP2pIdentityRecord = {
    endpointId: params.localEndpointId,
    identityEd25519Pub: encodeBase64(ed.publicKey),
    identityX25519Pub: encodeBase64(x25519.publicKey),
    signedPreKeyId: spkId,
    signedPreKeyPub: encodeBase64(spk.publicKey),
    signedPreKeySig: encodeBase64(spkSig),
    secrets: {
      identityEd25519PrivBase64: encodeBase64(ed.privateKey),
      identityX25519PrivBase64: encodeBase64(x25519.privateKey),
      signedPreKeyPrivBase64: encodeBase64(spk.privateKey),
      oneTimePreKeys
    },
    relayHints: params.relayHints,
    createdAt: params.nowIso,
    updatedAt: params.nowIso
  }
  params.store.saveLocalIdentity(record)
  return record
}
