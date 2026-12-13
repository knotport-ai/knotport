import { createHmac } from 'node:crypto'
import {
  aeadDecrypt,
  aeadEncrypt,
  decodeBase64Key,
  encodeBase64,
  generateX25519KeyPair,
  hkdfSha256,
  x25519Dh,
  type RawKeyPair
} from './p2p-crypto'

export const MAX_SKIPPED_MESSAGE_KEYS = 256
const MAX_SKIP_PER_STEP = 128

const RATCHET_ROOT_INFO = Buffer.from('knotport-p2p-dr-root/v1', 'utf8')
const MSG_KEY_INPUT = Buffer.from([0x01])
const CHAIN_KEY_INPUT = Buffer.from([0x02])

export type RatchetHeader = {
  dhPub: string
  pn: number
  n: number
}

export type RatchetState = {
  rootKey: string
  dhSelfPub: string
  dhSelfPriv: string
  dhRemotePub: string | null
  sendChainKey: string | null
  recvChainKey: string | null
  sendCount: number
  recvCount: number
  prevSendChainLen: number
  skippedKeys: Record<string, string>
  generation: number
}

export type RatchetEncryptOutput = {
  nextState: RatchetState
  header: RatchetHeader
  ciphertext: Uint8Array
  nonce: Uint8Array
}

export type RatchetDecryptOutput = {
  nextState: RatchetState
  plaintext: Uint8Array
}

function kdfRoot(
  rootKey: Uint8Array,
  dhOutput: Uint8Array
): {
  nextRootKey: Uint8Array
  chainKey: Uint8Array
} {
  const derived = hkdfSha256(dhOutput, rootKey, RATCHET_ROOT_INFO, 64)
  return {
    nextRootKey: derived.subarray(0, 32),
    chainKey: derived.subarray(32, 64)
  }
}

function kdfChain(chainKey: Uint8Array): {
  nextChainKey: Uint8Array
  messageKey: Uint8Array
} {
  const messageKey = new Uint8Array(
    createHmac('sha256', Buffer.from(chainKey)).update(MSG_KEY_INPUT).digest()
  )
  const nextChainKey = new Uint8Array(
    createHmac('sha256', Buffer.from(chainKey)).update(CHAIN_KEY_INPUT).digest()
  )
  return { nextChainKey, messageKey }
}

function skippedMapKey(dhPub: string, messageIndex: number): string {
  return `${dhPub}:${messageIndex}`
}

function buildHeaderAad(baseAad: Uint8Array, header: RatchetHeader): Uint8Array {
  const headerBytes = Buffer.from(
    JSON.stringify({ dhPub: header.dhPub, pn: header.pn, n: header.n }),
    'utf8'
  )
  return new Uint8Array(Buffer.concat([Buffer.from(baseAad), headerBytes]))
}

function cloneState(state: RatchetState): RatchetState {
  return {
    ...state,
    skippedKeys: { ...state.skippedKeys }
  }
}

function trimSkippedKeys(skipped: Record<string, string>): void {
  const keys = Object.keys(skipped)
  if (keys.length <= MAX_SKIPPED_MESSAGE_KEYS) {
    return
  }
  const excess = keys.length - MAX_SKIPPED_MESSAGE_KEYS
  for (let i = 0; i < excess; i += 1) {
    delete skipped[keys[i]]
  }
}

function skipMessageKeys(state: RatchetState, until: number): void {
  if (until < state.recvCount) {
    return
  }
  if (until - state.recvCount > MAX_SKIP_PER_STEP) {
    throw new Error(
      `Double Ratchet skip window exceeded (${until - state.recvCount} > ${MAX_SKIP_PER_STEP})`
    )
  }
  if (!state.recvChainKey || !state.dhRemotePub) {
    return
  }
  let chainKey = decodeBase64Key(state.recvChainKey, 'Receive chain key')
  while (state.recvCount < until) {
    const { nextChainKey, messageKey } = kdfChain(chainKey)
    state.skippedKeys[skippedMapKey(state.dhRemotePub, state.recvCount)] = encodeBase64(messageKey)
    chainKey = nextChainKey
    state.recvCount += 1
  }
  state.recvChainKey = encodeBase64(chainKey)
  trimSkippedKeys(state.skippedKeys)
}

function performDhRatchetStep(state: RatchetState, remoteDhPubBase64: string): void {
  const rootKey = decodeBase64Key(state.rootKey, 'Root key')
  const remoteDhPub = decodeBase64Key(remoteDhPubBase64, 'Remote ratchet public key')
  const selfDhPriv = decodeBase64Key(state.dhSelfPriv, 'Self ratchet private key')

  state.prevSendChainLen = state.sendCount
  state.sendCount = 0
  state.recvCount = 0
  state.dhRemotePub = remoteDhPubBase64

  const dhRecv = x25519Dh(selfDhPriv, remoteDhPub)
  const recvStep = kdfRoot(rootKey, dhRecv)
  state.recvChainKey = encodeBase64(recvStep.chainKey)

  const freshSelfDh = generateX25519KeyPair()
  const dhSend = x25519Dh(freshSelfDh.privateKey, remoteDhPub)
  const sendStep = kdfRoot(recvStep.nextRootKey, dhSend)

  state.dhSelfPub = encodeBase64(freshSelfDh.publicKey)
  state.dhSelfPriv = encodeBase64(freshSelfDh.privateKey)
  state.rootKey = encodeBase64(sendStep.nextRootKey)
  state.sendChainKey = encodeBase64(sendStep.chainKey)
}

/**
 * Initializes the initiator (Alice) ratchet state using the X3DH root key and responder's
 * signed pre-key public key as the initial remote DH ratchet key.
 */
export function initRatchetSender(
  rootKey: Uint8Array,
  remoteDhPub: Uint8Array,
  generation = 1
): RatchetState {
  const selfDh = generateX25519KeyPair()
  const dhOut = x25519Dh(selfDh.privateKey, remoteDhPub)
  const { nextRootKey, chainKey } = kdfRoot(rootKey, dhOut)
  return {
    rootKey: encodeBase64(nextRootKey),
    dhSelfPub: encodeBase64(selfDh.publicKey),
    dhSelfPriv: encodeBase64(selfDh.privateKey),
    dhRemotePub: encodeBase64(remoteDhPub),
    sendChainKey: encodeBase64(chainKey),
    recvChainKey: null,
    sendCount: 0,
    recvCount: 0,
    prevSendChainLen: 0,
    skippedKeys: {},
    generation
  }
}

/**
 * Initializes the responder (Bob) ratchet state using the X3DH root key and responder's
 * signed pre-key keypair as the initial local DH ratchet keypair.
 */
export function initRatchetReceiver(
  rootKey: Uint8Array,
  localDhKeyPair: RawKeyPair,
  generation = 1
): RatchetState {
  return {
    rootKey: encodeBase64(rootKey),
    dhSelfPub: encodeBase64(localDhKeyPair.publicKey),
    dhSelfPriv: encodeBase64(localDhKeyPair.privateKey),
    dhRemotePub: null,
    sendChainKey: null,
    recvChainKey: null,
    sendCount: 0,
    recvCount: 0,
    prevSendChainLen: 0,
    skippedKeys: {},
    generation
  }
}

/**
 * Encrypts a plaintext payload and returns the immutable next ratchet state.
 * Callers must persist `nextState` atomically before transmitting the ciphertext.
 */
export function ratchetEncrypt(
  state: RatchetState,
  plaintext: Uint8Array,
  associatedData: Uint8Array
): RatchetEncryptOutput {
  const next = cloneState(state)
  if (!next.sendChainKey) {
    if (!next.dhRemotePub) {
      throw new Error('Cannot encrypt before remote DH ratchet public key is established')
    }
    const rootKey = decodeBase64Key(next.rootKey, 'Root key')
    const remoteDhPub = decodeBase64Key(next.dhRemotePub, 'Remote ratchet public key')
    const freshSelf = generateX25519KeyPair()
    const dhOut = x25519Dh(freshSelf.privateKey, remoteDhPub)
    const step = kdfRoot(rootKey, dhOut)
    next.dhSelfPub = encodeBase64(freshSelf.publicKey)
    next.dhSelfPriv = encodeBase64(freshSelf.privateKey)
    next.rootKey = encodeBase64(step.nextRootKey)
    next.sendChainKey = encodeBase64(step.chainKey)
  }

  const { nextChainKey, messageKey } = kdfChain(
    decodeBase64Key(next.sendChainKey, 'Send chain key')
  )
  const header: RatchetHeader = {
    dhPub: next.dhSelfPub,
    pn: next.prevSendChainLen,
    n: next.sendCount
  }

  next.sendChainKey = encodeBase64(nextChainKey)
  next.sendCount += 1

  const aad = buildHeaderAad(associatedData, header)
  const { ciphertext, nonce } = aeadEncrypt(messageKey, plaintext, aad)
  return { nextState: next, header, ciphertext, nonce }
}

/**
 * Decrypts a ciphertext payload, handling out-of-order skipped keys and DH ratchet steps.
 * Returns the immutable next ratchet state so callers can commit atomically.
 */
export function ratchetDecrypt(
  state: RatchetState,
  header: RatchetHeader,
  ciphertext: Uint8Array,
  nonce: Uint8Array,
  associatedData: Uint8Array
): RatchetDecryptOutput {
  const next = cloneState(state)
  const aad = buildHeaderAad(associatedData, header)

  const skipKey = skippedMapKey(header.dhPub, header.n)
  const cachedMessageKeyB64 = next.skippedKeys[skipKey]
  if (cachedMessageKeyB64) {
    const messageKey = decodeBase64Key(cachedMessageKeyB64, 'Skipped message key')
    const plaintext = aeadDecrypt(messageKey, ciphertext, aad, nonce)
    delete next.skippedKeys[skipKey]
    return { nextState: next, plaintext }
  }

  if (header.dhPub !== next.dhRemotePub) {
    skipMessageKeys(next, header.pn)
    performDhRatchetStep(next, header.dhPub)
  }

  skipMessageKeys(next, header.n)
  if (!next.recvChainKey) {
    throw new Error('Double Ratchet receive chain key missing after DH step')
  }
  const { nextChainKey, messageKey } = kdfChain(
    decodeBase64Key(next.recvChainKey, 'Receive chain key')
  )
  const plaintext = aeadDecrypt(messageKey, ciphertext, aad, nonce)
  next.recvChainKey = encodeBase64(nextChainKey)
  next.recvCount += 1

  return { nextState: next, plaintext }
}
