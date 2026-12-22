// Sealed private key storage and atomic 0o600 file helpers for Tailnet-Lock signing & authority.
import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  type KeyObject
} from 'node:crypto'
import { chmod, mkdir, rename, writeFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { dirname } from 'node:path'
import type { SecretStore } from '../../shared/secure-storage/secret-store'

const ED25519_SPKI_LEN = 44
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex')
const SAFE_STORAGE_PREFIX = 'ss1:'
const RAW_FILE_PREFIX = 'raw1:'

export type SigningSecretStore = Pick<
  SecretStore,
  'isEncryptionAvailable' | 'encryptString' | 'decryptString' | 'decryptElectronStringAsync'
>

export type PersistedSigningKey = {
  version: 1
  deviceId: string
  privateKeySeedHex: string
  publicKeyHex: string
  createdAt: number
}

export type OwnerCommandSigningKeyErrorCode =
  | 'secret_store_unavailable'
  | 'unseal_failed'
  | 'invalid_key_file'
  | 'key_not_ready'
  | 'key_mismatch'

/** The key file is there but its contents cannot be read, so only its owner can decide to replace it. */
export function isUnreadableSigningKeyError(error: unknown): boolean {
  return (
    error instanceof OwnerCommandSigningKeyError &&
    (error.code === 'unseal_failed' || error.code === 'invalid_key_file')
  )
}

export class OwnerCommandSigningKeyError extends Error {
  readonly code?: OwnerCommandSigningKeyErrorCode

  constructor(
    message: string,
    options?: { code?: OwnerCommandSigningKeyErrorCode; cause?: unknown }
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined)
    this.name = 'OwnerCommandSigningKeyError'
    this.code = options?.code
  }
}

export function defaultDesktopSigningDeviceId(): string {
  const safeHost = hostname()
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .slice(0, 48)
  return `desktop-${safeHost || 'local'}`
}

export function keyObjectFromSeed(seed: Buffer): { privateKey: KeyObject; publicKeyRaw: Buffer } {
  if (seed.length !== 32) {
    throw new OwnerCommandSigningKeyError('Ed25519 private seed must be exactly 32 bytes')
  }
  const privateKey = createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
    format: 'der',
    type: 'pkcs8'
  })
  const spki = createPublicKey(privateKey).export({ format: 'der', type: 'spki' })
  if (spki.length !== ED25519_SPKI_LEN) {
    throw new OwnerCommandSigningKeyError('Unexpected Ed25519 SPKI export length')
  }
  return { privateKey, publicKeyRaw: Buffer.from(spki.subarray(-32)) }
}

export function generateEd25519KeyMaterial(): {
  seed: Buffer
  privateKey: KeyObject
  publicKeyRaw: Buffer
} {
  const pkcs8 = generateKeyPairSync('ed25519').privateKey.export({ format: 'der', type: 'pkcs8' })
  const seed = Buffer.from(pkcs8.subarray(-32))
  return { seed, ...keyObjectFromSeed(seed) }
}

export function decodeSigningKeyMaterial(payload: PersistedSigningKey) {
  const key = keyObjectFromSeed(Buffer.from(payload.privateKeySeedHex, 'hex'))
  if (key.publicKeyRaw.toString('hex') !== payload.publicKeyHex) {
    throw new OwnerCommandSigningKeyError(
      'Persisted Ed25519 public key does not match private seed',
      { code: 'invalid_key_file' }
    )
  }
  return key
}

export function sealSigningKey(
  payload: PersistedSigningKey,
  store: SigningSecretStore | null
): string {
  const serialized = JSON.stringify(payload)
  return store?.isEncryptionAvailable()
    ? `${SAFE_STORAGE_PREFIX}${store.encryptString(serialized).toString('base64')}\n`
    : `${RAW_FILE_PREFIX}${Buffer.from(serialized, 'utf8').toString('base64')}\n`
}

function isSealedSigningKey(content: string): boolean {
  return content.trim().startsWith(SAFE_STORAGE_PREFIX)
}

export function unsealSigningKey(
  rawText: string,
  store: SigningSecretStore | null
): PersistedSigningKey {
  const trimmed = rawText.trim()
  let serialized: string
  if (trimmed.startsWith(SAFE_STORAGE_PREFIX)) {
    if (!store?.isEncryptionAvailable()) {
      throw new OwnerCommandSigningKeyError(
        'Cannot unseal safeStorage-protected device signing key: SecretStore unavailable',
        { code: 'secret_store_unavailable' }
      )
    }
    try {
      serialized = store.decryptString(
        Buffer.from(trimmed.slice(SAFE_STORAGE_PREFIX.length), 'base64')
      )
    } catch (error) {
      throw new OwnerCommandSigningKeyError(
        'Failed to unseal device signing key with secure storage',
        { code: 'unseal_failed', cause: error }
      )
    }
  } else if (trimmed.startsWith(RAW_FILE_PREFIX)) {
    serialized = Buffer.from(trimmed.slice(RAW_FILE_PREFIX.length), 'base64').toString('utf8')
  } else {
    throw new OwnerCommandSigningKeyError('Unsupported device signing key file format', {
      code: 'invalid_key_file'
    })
  }
  return decodeSigningKey(serialized)
}

export async function unsealCanonicalSigningKey(
  sealed: string,
  store: SigningSecretStore | null
): Promise<PersistedSigningKey> {
  if (!store?.isEncryptionAvailable() || !isSealedSigningKey(sealed)) {
    throw new OwnerCommandSigningKeyError(
      'The original installation signing key must use secure storage'
    )
  }
  const cipher = Buffer.from(sealed.trim().slice(SAFE_STORAGE_PREFIX.length), 'base64')
  return decodeSigningKey(
    store.decryptElectronStringAsync
      ? await store.decryptElectronStringAsync(cipher)
      : store.decryptString(cipher)
  )
}

function decodeSigningKey(serialized: string): PersistedSigningKey {
  let parsed: Partial<PersistedSigningKey>
  try {
    parsed = JSON.parse(serialized) as Partial<PersistedSigningKey>
  } catch (error) {
    throw new OwnerCommandSigningKeyError('Malformed persisted device signing key payload', {
      code: 'invalid_key_file',
      cause: error
    })
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    parsed.version !== 1 ||
    typeof parsed.deviceId !== 'string' ||
    !parsed.deviceId.trim() ||
    typeof parsed.privateKeySeedHex !== 'string' ||
    typeof parsed.publicKeyHex !== 'string' ||
    typeof parsed.createdAt !== 'number'
  ) {
    throw new OwnerCommandSigningKeyError('Malformed persisted device signing key payload', {
      code: 'invalid_key_file'
    })
  }
  return {
    version: 1,
    deviceId: parsed.deviceId.trim(),
    privateKeySeedHex: parsed.privateKeySeedHex.trim(),
    publicKeyHex: parsed.publicKeyHex.trim().toLowerCase(),
    createdAt: parsed.createdAt
  }
}

const atomicWriteChains = new Map<string, Promise<void>>()

/** Atomically writes a private 0o600 file off the main thread, serialized per destination path. */
export function writeAtomicPrivateFileAsync(filePath: string, content: string): Promise<void> {
  const previous = atomicWriteChains.get(filePath) ?? Promise.resolve()
  const run = previous
    .catch(() => undefined)
    .then(async () => {
      await mkdir(dirname(filePath), { recursive: true, mode: 0o700 })
      const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${randomBytes(4).toString('hex')}.tmp`
      await writeFile(tmpPath, content, { encoding: 'utf8', mode: 0o600 })
      await rename(tmpPath, filePath)
      if (process.platform !== 'win32') {
        await chmod(filePath, 0o600)
      }
    })
  atomicWriteChains.set(filePath, run)
  const cleanup = (): void => {
    if (atomicWriteChains.get(filePath) === run) {
      atomicWriteChains.delete(filePath)
    }
  }
  run.then(cleanup, cleanup)
  return run
}

export async function flushPendingAtomicPrivateWrites(): Promise<void> {
  while (atomicWriteChains.size > 0) {
    await Promise.allSettled(atomicWriteChains.values())
  }
}

export function extractAccountIdFromJwt(accessToken: string): string | null {
  const part = accessToken.split('.')[1]
  if (!part) {
    return null
  }
  try {
    const p = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as {
      sub?: unknown
      account_id?: unknown
    }
    const id = typeof p.account_id === 'string' ? p.account_id : p.sub
    return typeof id === 'string' && id.trim() ? id.trim() : null
  } catch {
    return null
  }
}

export type OwnerDeviceAuthorityRecord = {
  deviceId: string
  ed25519Pub: string
  label: string
  pinnedAt: number
  pinnedByDeviceId: string
  revokedAt?: number
}

export function normalizeAuthorityDevices(entries: unknown): OwnerDeviceAuthorityRecord[] {
  if (!Array.isArray(entries)) {
    return []
  }
  const byId = new Map<string, OwnerDeviceAuthorityRecord>()
  for (const raw of entries) {
    const item =
      raw && typeof raw === 'object' ? (raw as Partial<OwnerDeviceAuthorityRecord>) : null
    if (
      !item ||
      typeof item.deviceId !== 'string' ||
      !item.deviceId.trim() ||
      typeof item.ed25519Pub !== 'string' ||
      !item.ed25519Pub.trim() ||
      typeof item.label !== 'string' ||
      typeof item.pinnedAt !== 'number' ||
      !Number.isFinite(item.pinnedAt) ||
      typeof item.pinnedByDeviceId !== 'string' ||
      (item.revokedAt !== undefined &&
        (typeof item.revokedAt !== 'number' || !Number.isFinite(item.revokedAt)))
    ) {
      continue
    }
    const deviceId = item.deviceId.trim()
    byId.set(deviceId, {
      deviceId,
      ed25519Pub: item.ed25519Pub.trim(),
      label: item.label.trim() || deviceId,
      pinnedAt: Math.trunc(item.pinnedAt),
      pinnedByDeviceId: item.pinnedByDeviceId.trim() || deviceId,
      ...(item.revokedAt !== undefined ? { revokedAt: Math.trunc(item.revokedAt) } : {})
    })
  }
  return [...byId.values()]
}
