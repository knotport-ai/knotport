import { randomBytes } from 'node:crypto'
import { chmod, readFile, rename } from 'node:fs/promises'
import { resolveSigningKey } from './device-signing-key-file'
import {
  OwnerCommandSigningKeyError,
  defaultDesktopSigningDeviceId,
  decodeSigningKeyMaterial,
  isSealedSigningKey,
  unsealSigningKey,
  writeAtomicPrivateFileAsync,
  type PersistedSigningKey,
  type SigningSecretStore
} from './owner-command-signer-storage'
import type { LoadedKey } from './owner-command-signer-types'

const MAX_UNREADABLE_KEY_RECOVERIES = 1

const SAFE_LOG_ERROR_NAMES = new Set([
  'OwnerCommandSigningKeyError',
  'Error',
  'TypeError',
  'SyntaxError',
  'RangeError'
])

function safeLogErrorName(error: unknown): string {
  if (error instanceof Error && SAFE_LOG_ERROR_NAMES.has(error.name)) {
    return error.name
  }
  return 'Error'
}

async function quarantineUnreadableSigningKeyFile(
  filePath: string,
  nowUnixSecs: () => number
): Promise<string> {
  const stamp = `${Math.trunc(nowUnixSecs())}-${randomBytes(3).toString('hex')}`
  const backupPath = `${filePath}.${stamp}.unreadable.bak`
  await rename(filePath, backupPath)
  if (process.platform !== 'win32') {
    await chmod(backupPath, 0o600)
  }
  return backupPath
}

export async function readOwnerSigningKey(
  filePath: string,
  legacyFilePath: string | null,
  store: () => SigningSecretStore | null,
  configuredDeviceId: string | undefined,
  nowUnixSecs: () => number,
  recoveredPaths?: Map<string, number>,
  isCurrent: () => boolean = () => true
): Promise<{ key: LoadedKey; recovered: boolean }> {
  // The legacy shared key is only looked at when this installation has no key file yet.
  let sealed: string | null = null
  let legacySealed: string | null = null
  for (const candidate of [filePath, legacyFilePath]) {
    if (!candidate || sealed !== null) {
      continue
    }
    try {
      const text = await readFile(candidate, 'utf8')
      if (candidate === filePath) {
        sealed = text
      } else {
        legacySealed = text
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code
      if (candidate === filePath && code !== 'ENOENT' && code !== 'ENOTDIR') {
        throw error
      }
    }
  }
  const activeStore = store()
  const deviceId = () => configuredDeviceId ?? defaultDesktopSigningDeviceId()
  if (sealed === null) {
    const resolved = resolveSigningKey({
      sealed: null,
      legacySealed,
      store: activeStore,
      deviceId,
      nowUnixSecs
    })
    if (!isCurrent()) {
      throw new OwnerCommandSigningKeyError('The signing key load was cancelled', {
        code: 'key_not_ready'
      })
    }
    const key = loadDeviceKey(filePath, resolved.payload, configuredDeviceId)
    if (resolved.unsaved !== null) {
      await writeAtomicPrivateFileAsync(filePath, resolved.unsaved)
    }
    return { key, recovered: false }
  }
  try {
    const resolved = resolveSigningKey({
      sealed,
      legacySealed: null,
      store: activeStore,
      deviceId,
      nowUnixSecs
    })
    return { key: loadDeviceKey(filePath, resolved.payload, configuredDeviceId), recovered: false }
  } catch (error) {
    // Missing/locked OS keyring must fail closed instead of quarantining or rotating a valid key.
    if (isSealedSigningKey(sealed) && !activeStore?.isEncryptionAvailable()) {
      throw error instanceof OwnerCommandSigningKeyError
        ? error
        : new OwnerCommandSigningKeyError(
            'Cannot unseal safeStorage-protected device signing key: SecretStore unavailable',
            { code: 'secret_store_unavailable', cause: error }
          )
    }
    const priorRecoveries = recoveredPaths?.get(filePath) ?? 0
    if (priorRecoveries >= MAX_UNREADABLE_KEY_RECOVERIES) {
      console.warn('[security:device-signing-key] Unreadable signing key recovery limit reached', {
        event: 'device_signing_key_recovery_exhausted',
        errorName: safeLogErrorName(error),
        errorCode: 'recovery_exhausted'
      })
      throw new OwnerCommandSigningKeyError(
        'Device signing key could not be recovered after prior regeneration',
        { code: 'recovery_exhausted', cause: error }
      )
    }
    if (!isCurrent()) {
      throw new OwnerCommandSigningKeyError('The signing key load was cancelled', {
        code: 'key_not_ready'
      })
    }
    const fresh = resolveSigningKey({
      sealed: null,
      legacySealed: null,
      store: activeStore,
      deviceId,
      nowUnixSecs
    })
    if (fresh.unsaved === null) {
      throw new OwnerCommandSigningKeyError('Failed to seal regenerated device signing key', {
        code: 'unseal_failed',
        cause: error
      })
    }
    // Verify the active SecretStore can round-trip a fresh key before quarantining the existing file.
    let key: LoadedKey
    try {
      const verified = unsealSigningKey(fresh.unsaved, activeStore)
      key = loadDeviceKey(filePath, verified, configuredDeviceId)
    } catch (roundTripError) {
      throw new OwnerCommandSigningKeyError(
        'Secure storage cannot verify a regenerated device signing key',
        { code: 'unseal_failed', cause: roundTripError }
      )
    }
    if (!isCurrent()) {
      throw new OwnerCommandSigningKeyError('The signing key load was cancelled', {
        code: 'key_not_ready'
      })
    }
    const backupPath = await quarantineUnreadableSigningKeyFile(filePath, nowUnixSecs)
    try {
      await writeAtomicPrivateFileAsync(filePath, fresh.unsaved)
    } catch (writeError) {
      await rename(backupPath, filePath).catch(() => undefined)
      throw writeError
    }
    recoveredPaths?.set(filePath, priorRecoveries + 1)
    console.warn(
      '[security:device-signing-key] Quarantined unreadable device signing key and generated fresh keypair',
      {
        event: 'device_signing_key_recovered',
        errorName: safeLogErrorName(error),
        errorCode:
          error instanceof OwnerCommandSigningKeyError
            ? (error.code ?? 'unseal_failed')
            : 'unseal_failed',
        backupCreated: true
      }
    )
    return { key, recovered: true }
  }
}

export function loadDeviceKey(
  filePath: string,
  payload: PersistedSigningKey,
  configuredDeviceId?: string
): LoadedKey {
  return {
    filePath,
    deviceId: configuredDeviceId ?? payload.deviceId,
    ...decodeSigningKeyMaterial(payload),
    createdAt: payload.createdAt
  }
}
