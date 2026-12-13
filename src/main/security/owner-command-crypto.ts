// Canonical payload builder and Ed25519 key/signature codecs for `knotport-owner-cmd/v1`.
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign as cryptoSign,
  type KeyObject
} from 'node:crypto'

export const OWNER_COMMAND_SIGNATURE_VERSION = 'knotport-owner-cmd/v1'
export const DEFAULT_OWNER_COMMAND_MAX_SKEW_SECS = 300

// RFC 8410 ASN.1 DER prefixes for raw 32-byte Ed25519 keys.
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex')

export type OwnerCommandVerificationFailureCode =
  | 'unsupported_version'
  | 'missing_fields'
  | 'unpinned_device'
  | 'invalid_public_key'
  | 'invalid_signature_encoding'
  | 'timestamp_out_of_window'
  | 'replay_detected'
  | 'payload_hash_mismatch'
  | 'metadata_mismatch'
  | 'invalid_signature'
  | 'unsigned_owner_run'

export class OwnerCommandVerificationError extends Error {
  readonly code: OwnerCommandVerificationFailureCode

  constructor(code: OwnerCommandVerificationFailureCode, message: string) {
    super(message)
    this.name = 'OwnerCommandVerificationError'
    this.code = code
  }
}

export type SignGuardRemoteCommandInput = {
  commandId: string
  accountId: string
  signerDeviceId?: string
  timestamp?: number
  nonce?: string
  payload: string
}

export function signGuardRemoteCommand(
  input: SignGuardRemoteCommandInput,
  defaultDeviceId: string,
  privateKey: KeyObject,
  nowUnixSecs: () => number
) {
  const signerDeviceId = (input.signerDeviceId ?? defaultDeviceId).trim()
  const timestamp = Math.trunc(input.timestamp ?? nowUnixSecs())
  const nonce = (input.nonce ?? randomBytes(16).toString('hex')).trim()
  const canonical = Buffer.from(
    `v1\0${input.commandId}\0${input.accountId}\0${signerDeviceId}\0${timestamp}\0${nonce}\0${sha256Hex(input.payload)}`,
    'utf8'
  )
  return {
    command_id: input.commandId,
    account_id: input.accountId,
    signer_device_id: signerDeviceId,
    timestamp,
    nonce,
    payload: input.payload,
    signature: cryptoSign(null, canonical, privateKey).toString('hex')
  }
}

export type OwnerCommandCanonicalInput = {
  accountId: string
  signerDeviceId: string
  conversationId: string
  botId: string
  signedAtUnixSecs: number
  nonce: string
  canonicalPayload: string | Buffer
}

export type OwnerCommandEnvelope = OwnerCommandCanonicalInput & {
  version?: string
  signature: string
  payloadSha256?: string | null
  /** Ignored as a trust signal: desktop always verifies Ed25519 locally. */
  verifiedByServer?: boolean
}

export type WireOwnerCommandSignature = {
  version?: string
  account_id?: string
  signer_device_id: string
  signer_ed25519_pub?: string
  conversation_id?: string
  bot_id?: string
  signed_payload?: string
  signed_at?: number | string
  signed_at_unix_secs: number
  nonce: string
  payload_sha256?: string | null
  signature: string
  verified_by_server?: boolean
}

export type OwnerCommandVerifyResult =
  | {
      ok: true
      verified: true
      signerDeviceId: string
      accountId: string
      conversationId: string
      botId: string
      payloadSha256: string
      signedAtUnixSecs: number
      nonce: string
    }
  | {
      ok: true
      verified: false
      reason: 'unsigned_allowed' | 'non_owner_run'
    }
  | {
      ok: false
      code: OwnerCommandVerificationFailureCode
      message: string
    }

export type PinnedOwnerDeviceKey = {
  deviceId: string
  publicKey: string
  pinnedAt: number
  label?: string
}

export function sha256Hex(payload: string | Buffer): string {
  return createHash('sha256').update(payload).digest('hex')
}

/**
 * Builds the exact `knotport-owner-cmd/v1` canonical signing payload matching `knotport-server`:
 * `knotport-owner-cmd/v1\0<account_id>\0<signer_device_id>\0<conversation_id>\0<bot_id>\0<signed_at_unix_secs>\0<nonce>\0<sha256_hex(canonical_prompt_or_payload)>`
 */
export function buildOwnerCommandCanonicalPayload(input: OwnerCommandCanonicalInput): {
  canonicalBytes: Buffer
  payloadSha256: string
} {
  const payloadSha256 = sha256Hex(input.canonicalPayload)
  const canonicalText = [
    OWNER_COMMAND_SIGNATURE_VERSION,
    input.accountId,
    input.signerDeviceId,
    input.conversationId,
    input.botId,
    String(Math.trunc(input.signedAtUnixSecs)),
    input.nonce,
    payloadSha256
  ].join('\0')
  return {
    canonicalBytes: Buffer.from(canonicalText, 'utf8'),
    payloadSha256
  }
}

export function decodeKeyOrSigBytes(encoded: string, expectedLength: number): Buffer | null {
  const trimmed = encoded.trim()
  if (!trimmed) {
    return null
  }
  if (/^[0-9a-fA-F]+$/.test(trimmed) && trimmed.length === expectedLength * 2) {
    const raw = Buffer.from(trimmed, 'hex')
    return raw.length === expectedLength ? raw : null
  }
  const base64Buf = Buffer.from(
    trimmed,
    trimmed.includes('-') || trimmed.includes('_') ? 'base64url' : 'base64'
  )
  return base64Buf.length === expectedLength ? base64Buf : null
}

/** Parses an Ed25519 public key from PEM SPKI, 64-char hex raw key, or base64/base64url raw key. */
export function parseEd25519PublicKey(key: string | KeyObject): KeyObject {
  if (typeof key !== 'string') {
    return key
  }
  const trimmed = key.trim()
  if (trimmed.startsWith('-----BEGIN ')) {
    const parsed = createPublicKey(trimmed)
    if (parsed.asymmetricKeyType !== 'ed25519') {
      throw new OwnerCommandVerificationError(
        'invalid_public_key',
        `Expected Ed25519 public key, received ${parsed.asymmetricKeyType ?? 'unknown'}`
      )
    }
    return parsed
  }
  const raw = decodeKeyOrSigBytes(trimmed, 32)
  if (!raw) {
    throw new OwnerCommandVerificationError(
      'invalid_public_key',
      'Ed25519 public key must be PEM SPKI or 32-byte hex/base64'
    )
  }
  return createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, raw]),
    format: 'der',
    type: 'spki'
  })
}

function parseEd25519PrivateKey(key: string | KeyObject): KeyObject {
  if (typeof key !== 'string') {
    return key
  }
  const trimmed = key.trim()
  if (trimmed.startsWith('-----BEGIN ')) {
    return createPrivateKey(trimmed)
  }
  const raw = decodeKeyOrSigBytes(trimmed, 32)
  if (!raw) {
    throw new Error('Ed25519 private key must be PEM PKCS#8 or 32-byte hex/base64 seed')
  }
  return createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, raw]),
    format: 'der',
    type: 'pkcs8'
  })
}

import { readFileSync } from 'node:fs'
import { writeAtomicPrivateFileAsync } from './owner-command-signer-storage'

export function loadPersistedOwnerDeviceKeys(
  filePath: string | null
): Map<string, PinnedOwnerDeviceKey> {
  const out = new Map<string, PinnedOwnerDeviceKey>()
  if (!filePath) {
    return out
  }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as {
      version?: number
      keys?: Record<string, PinnedOwnerDeviceKey>
    }
    if (parsed?.version === 1 && parsed.keys && typeof parsed.keys === 'object') {
      for (const [deviceId, entry] of Object.entries(parsed.keys)) {
        if (entry && typeof entry.publicKey === 'string') {
          out.set(deviceId, { ...entry, deviceId })
        }
      }
    }
  } catch {
    // Missing or malformed file starts empty; owner re-pins device keys explicitly.
  }
  return out
}

export function savePersistedOwnerDeviceKeys(
  filePath: string | null,
  keys: ReadonlyMap<string, PinnedOwnerDeviceKey>
): Promise<void> {
  if (!filePath) {
    return Promise.resolve()
  }
  const payload = { version: 1, keys: Object.fromEntries(keys.entries()) }
  return writeAtomicPrivateFileAsync(filePath, `${JSON.stringify(payload, null, 2)}\n`).catch(
    (error) => {
      console.warn('[security] Failed to persist pinned owner device keys:', error)
    }
  )
}

/** Signs a `knotport-owner-cmd/v1` envelope with an Ed25519 private key and returns hex signature. */
export function signOwnerCommandEnvelope(
  input: OwnerCommandCanonicalInput,
  privateKey: string | KeyObject
): OwnerCommandEnvelope {
  const { canonicalBytes, payloadSha256 } = buildOwnerCommandCanonicalPayload(input)
  const sig = cryptoSign(null, canonicalBytes, parseEd25519PrivateKey(privateKey))
  return {
    ...input,
    version: OWNER_COMMAND_SIGNATURE_VERSION,
    payloadSha256,
    signature: sig.toString('hex')
  }
}
