import { randomBytes } from 'node:crypto'
import { chmod, readFile, rename } from 'node:fs/promises'
import { errnoCodeOrUnknown } from '../../shared/errors/errno-code'
import { resolveSigningKey } from './device-signing-key-file'
import {
  OwnerCommandSigningKeyError,
  defaultDesktopSigningDeviceId,
  decodeSigningKeyMaterial,
  isUnreadableSigningKeyError,
  unsealSigningKey,
  writeAtomicPrivateFileAsync,
  type PersistedSigningKey,
  type SigningSecretStore
} from './owner-command-signer-storage'
import type { LoadedKey } from './owner-command-signer-types'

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

type SigningKeySource = {
  filePath: string
  store: () => SigningSecretStore | null
  configuredDeviceId: string | undefined
  nowUnixSecs: () => number
  isCurrent: () => boolean
}

function assertCurrent(isCurrent: () => boolean): void {
  if (!isCurrent()) {
    throw new OwnerCommandSigningKeyError('The signing key load was cancelled', {
      code: 'key_not_ready'
    })
  }
}

/** Null only when the file does not exist; any other read failure is an error, never a new key. */
async function readKeyFile(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, 'utf8')
  } catch (error) {
    const code = errnoCodeOrUnknown(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return null
    }
    throw error
  }
}

/**
 * Loads this installation's key, creating one only when it has no key file yet. The cloud binds
 * every bot to this key, so a file that cannot be read throws and stays exactly as it was.
 */
export async function readOwnerSigningKey(
  source: SigningKeySource & { legacyFilePath: string | null }
): Promise<LoadedKey> {
  const { filePath, legacyFilePath, configuredDeviceId, nowUnixSecs, isCurrent } = source
  const sealed = await readKeyFile(filePath)
  // The legacy shared key is only looked at when this installation has no key file yet.
  const legacySealed =
    sealed === null && legacyFilePath
      ? await readFile(legacyFilePath, 'utf8').catch(() => null)
      : null
  const resolved = resolveSigningKey({
    sealed,
    legacySealed,
    store: source.store(),
    deviceId: () => configuredDeviceId ?? defaultDesktopSigningDeviceId(),
    nowUnixSecs
  })
  const key = loadDeviceKey(filePath, resolved.payload, configuredDeviceId)
  if (resolved.unsaved !== null) {
    assertCurrent(isCurrent)
    await writeAtomicPrivateFileAsync(filePath, resolved.unsaved)
  }
  return key
}

/**
 * Starts a new identity after the owner confirmed it. The unreadable file is kept as a backup. A
 * file that turns out to be readable is used as it is, and an unavailable keychain still refuses.
 */
export async function replaceUnreadableOwnerSigningKey(
  source: SigningKeySource
): Promise<LoadedKey> {
  const { filePath, configuredDeviceId, nowUnixSecs, isCurrent } = source
  try {
    return await readOwnerSigningKey({ ...source, legacyFilePath: null })
  } catch (error) {
    if (!isUnreadableSigningKeyError(error)) {
      throw error
    }
  }
  const store = source.store()
  const fresh = resolveSigningKey({
    sealed: null,
    legacySealed: null,
    store,
    deviceId: () => configuredDeviceId ?? defaultDesktopSigningDeviceId(),
    nowUnixSecs
  })
  if (fresh.unsaved === null) {
    throw new OwnerCommandSigningKeyError('Failed to seal a new device signing key', {
      code: 'secret_store_unavailable'
    })
  }
  // Prove the store can read back what it seals before the existing file is moved aside.
  let key: LoadedKey
  try {
    key = loadDeviceKey(filePath, unsealSigningKey(fresh.unsaved, store), configuredDeviceId)
  } catch (error) {
    throw new OwnerCommandSigningKeyError('Secure storage cannot read back a new signing key', {
      code: 'secret_store_unavailable',
      cause: error
    })
  }
  assertCurrent(isCurrent)
  const backupPath = await quarantineUnreadableSigningKeyFile(filePath, nowUnixSecs)
  try {
    await writeAtomicPrivateFileAsync(filePath, fresh.unsaved)
  } catch (error) {
    await rename(backupPath, filePath).catch(() => undefined)
    throw error
  }
  console.warn(
    '[security:device-signing-key] Replaced an unreadable signing key at owner request',
    {
      event: 'device_signing_key_replaced',
      backupCreated: true
    }
  )
  return key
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
