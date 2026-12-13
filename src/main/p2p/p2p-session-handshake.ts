import { decodeBase64Key, encodeBase64 } from '../../shared/p2p/p2p-crypto'
import { x3dhInitiate, x3dhRespond, type EndpointKeyBundle } from '../../shared/p2p/p2p-x3dh'
import {
  deriveIdentityFingerprint,
  deriveSafetyHexFingerprint,
  deriveSafetyNumber,
  detectPeerKeyChange,
  type P2pEndpointId,
  type PeerTrustState
} from '../../shared/p2p/p2p-endpoint'
import {
  initRatchetReceiver,
  initRatchetSender,
  type RatchetState
} from '../../shared/p2p/p2p-ratchet'
import type { P2pX3dhInitHeader } from '../../shared/p2p/p2p-wire'
import { ensureLocalIdentityRecord, parseNumericOpkId } from './p2p-local-identity'
import type { LocalP2pIdentityRecord, P2pStoreDb, PinnedPeerIdentityRecord } from './p2p-store-db'

export { ensureLocalIdentityRecord, parseNumericOpkId }

export class P2pKeyChangedError extends Error {
  readonly code = 'KEY_CHANGED' as const
  readonly peerEndpointId: P2pEndpointId
  readonly pinnedEd25519Pub: string
  readonly observedEd25519Pub: string

  constructor(peerEndpointId: P2pEndpointId, pinnedEd25519Pub: string, observedEd25519Pub: string) {
    super(
      `Security key changed for ${peerEndpointId}. Explicitly verify the peer's new safety fingerprint before continuing.`
    )
    this.name = 'P2pKeyChangedError'
    this.peerEndpointId = peerEndpointId
    this.pinnedEd25519Pub = pinnedEd25519Pub
    this.observedEd25519Pub = observedEd25519Pub
  }
}

export type P2pSafetyFingerprintInfo = {
  localEndpointId: P2pEndpointId
  peerEndpointId: P2pEndpointId
  safetyNumber: string
  hexFingerprint: string
  peerFingerprint: string
  trustState: PeerTrustState
  verifiedAt: string | null
}

export function checkPeerPinOrThrow(
  store: P2pStoreDb,
  peerId: P2pEndpointId,
  observedEd25519Pub: string,
  nowIso: string
): void {
  const existing = store.getPeerIdentity(peerId)
  if (!existing) {
    return
  }
  if (detectPeerKeyChange(existing.identityEd25519Pub, observedEd25519Pub) === 'KEY_CHANGED') {
    store.upsertPeerIdentity({
      ...existing,
      trustState: 'KEY_CHANGED',
      observedNewEd25519Pub: observedEd25519Pub,
      updatedAt: nowIso
    })
    throw new P2pKeyChangedError(peerId, existing.identityEd25519Pub, observedEd25519Pub)
  }
}

export function checkOrPinPeerBundle(
  store: P2pStoreDb,
  peerId: P2pEndpointId,
  bundle: EndpointKeyBundle,
  nowIso: string
): void {
  const existing = store.getPeerIdentity(peerId)
  if (!existing) {
    store.upsertPeerIdentity({
      peerEndpointId: peerId,
      identityEd25519Pub: bundle.identityEd25519Pub,
      identityX25519Pub: bundle.identityX25519Pub,
      fingerprint: deriveIdentityFingerprint(
        decodeBase64Key(bundle.identityEd25519Pub, 'Peer Ed25519 key')
      ),
      trustState: 'TOFU_PINNED',
      observedNewEd25519Pub: null,
      relayHints: bundle.relayHints,
      verifiedAt: null,
      updatedAt: nowIso
    })
    return
  }
  checkPeerPinOrThrow(store, peerId, bundle.identityEd25519Pub, nowIso)
}

export function computePeerSafetyFingerprint(
  local: LocalP2pIdentityRecord,
  peer: PinnedPeerIdentityRecord
): P2pSafetyFingerprintInfo {
  const localPub = decodeBase64Key(local.identityEd25519Pub, 'Local Ed25519 key')
  const peerPub = decodeBase64Key(peer.identityEd25519Pub, 'Peer Ed25519 key')
  return {
    localEndpointId: local.endpointId,
    peerEndpointId: peer.peerEndpointId,
    safetyNumber: deriveSafetyNumber(localPub, peerPub),
    hexFingerprint: deriveSafetyHexFingerprint(localPub, peerPub),
    peerFingerprint: peer.fingerprint,
    trustState: peer.trustState,
    verifiedAt: peer.verifiedAt
  }
}

export function verifyPeerKeyInStore(
  store: P2pStoreDb,
  peerId: P2pEndpointId,
  nowIso: string,
  options?: { acceptKeyChange?: boolean; newIdentityX25519Pub?: string }
): PinnedPeerIdentityRecord {
  const peer = store.getPeerIdentity(peerId)
  if (!peer) {
    throw new Error(`No pinned identity key found for peer ${peerId}`)
  }
  if (peer.trustState === 'KEY_CHANGED') {
    if (!options?.acceptKeyChange || !peer.observedNewEd25519Pub) {
      throw new P2pKeyChangedError(
        peerId,
        peer.identityEd25519Pub,
        peer.observedNewEd25519Pub ?? ''
      )
    }
    const nextEdPub = peer.observedNewEd25519Pub
    const updated: PinnedPeerIdentityRecord = {
      ...peer,
      identityEd25519Pub: nextEdPub,
      identityX25519Pub: options.newIdentityX25519Pub ?? peer.identityX25519Pub,
      fingerprint: deriveIdentityFingerprint(decodeBase64Key(nextEdPub, 'New peer Ed25519 key')),
      trustState: 'VERIFIED',
      observedNewEd25519Pub: null,
      verifiedAt: nowIso,
      updatedAt: nowIso
    }
    store.upsertPeerIdentity(updated)
    store.deleteRatchetSession(peerId)
    return updated
  }

  const updated: PinnedPeerIdentityRecord = {
    ...peer,
    trustState: 'VERIFIED',
    verifiedAt: nowIso,
    updatedAt: nowIso
  }
  store.upsertPeerIdentity(updated)
  return updated
}

export function initiateX3dhRatchetSession(
  local: LocalP2pIdentityRecord,
  bundle: EndpointKeyBundle
): { ratchetState: RatchetState; x3dhInit: P2pX3dhInitHeader } {
  const localX25519 = {
    publicKey: decodeBase64Key(local.identityX25519Pub, 'Local X25519 pub'),
    privateKey: decodeBase64Key(local.secrets.identityX25519PrivBase64, 'Local X25519 priv')
  }
  const x3dh = x3dhInitiate(localX25519, bundle)
  const ratchetState = initRatchetSender(
    x3dh.rootKey,
    decodeBase64Key(bundle.signedPreKeyPub, 'Peer SPK pub')
  )
  return {
    ratchetState,
    x3dhInit: {
      senderIdentityEd25519Pub: local.identityEd25519Pub,
      senderIdentityX25519Pub: local.identityX25519Pub,
      ephemeralX25519Pub: encodeBase64(x3dh.ephemeralPublicKey),
      signedPreKeyId: bundle.signedPreKeyId,
      oneTimePreKeyId: x3dh.usedOneTimePreKeyId
    }
  }
}

export function acceptX3dhRatchetSession(params: {
  store: P2pStoreDb
  local: LocalP2pIdentityRecord
  peerId: P2pEndpointId
  init: P2pX3dhInitHeader
  nowIso: string
}): RatchetState {
  const { store, local, peerId, init, nowIso } = params
  const existingPin = store.getPeerIdentity(peerId)
  if (!existingPin) {
    store.upsertPeerIdentity({
      peerEndpointId: peerId,
      identityEd25519Pub: init.senderIdentityEd25519Pub,
      identityX25519Pub: init.senderIdentityX25519Pub,
      fingerprint: deriveIdentityFingerprint(
        decodeBase64Key(init.senderIdentityEd25519Pub, 'Peer Ed25519 pub')
      ),
      trustState: 'TOFU_PINNED',
      observedNewEd25519Pub: null,
      relayHints: [],
      verifiedAt: null,
      updatedAt: nowIso
    })
  } else {
    checkPeerPinOrThrow(store, peerId, init.senderIdentityEd25519Pub, nowIso)
  }

  const localX25519 = {
    publicKey: decodeBase64Key(local.identityX25519Pub, 'Local X25519 pub'),
    privateKey: decodeBase64Key(local.secrets.identityX25519PrivBase64, 'Local X25519 priv')
  }
  const localSpk = {
    publicKey: decodeBase64Key(local.signedPreKeyPub, 'Local SPK pub'),
    privateKey: decodeBase64Key(local.secrets.signedPreKeyPrivBase64, 'Local SPK priv')
  }
  const targetNumericOpkId = parseNumericOpkId(init.oneTimePreKeyId)
  const opk = init.oneTimePreKeyId
    ? local.secrets.oneTimePreKeys.find((k) => {
        if (k.id === init.oneTimePreKeyId) {
          return true
        }
        return targetNumericOpkId !== null && parseNumericOpkId(k.id) === targetNumericOpkId
      })
    : undefined

  const { rootKey } = x3dhRespond({
    responderIdentityX25519: localX25519,
    responderSignedPreKeyPriv: localSpk.privateKey,
    responderOneTimePreKeyPriv: opk
      ? decodeBase64Key(opk.privateKeyBase64, 'Local OPK priv')
      : undefined,
    initiatorIdentityX25519Pub: decodeBase64Key(init.senderIdentityX25519Pub, 'Peer X25519 pub'),
    initiatorEphemeralPub: decodeBase64Key(init.ephemeralX25519Pub, 'Peer EK pub')
  })

  if (opk) {
    const remaining = local.secrets.oneTimePreKeys.filter((k) => k.id !== opk.id)
    store.saveLocalIdentity({
      ...local,
      secrets: { ...local.secrets, oneTimePreKeys: remaining },
      updatedAt: nowIso
    })
  }

  return initRatchetReceiver(rootKey, localSpk)
}
