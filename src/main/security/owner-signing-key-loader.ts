import { readFile } from 'node:fs/promises'
import { resolveSigningKey } from './device-signing-key-file'
import {
  defaultDesktopSigningDeviceId,
  decodeSigningKeyMaterial,
  type PersistedSigningKey,
  type SigningSecretStore
} from './owner-command-signer-storage'
import type { LoadedKey } from './owner-command-signer-types'
export async function readOwnerSigningKey(
  filePath: string,
  legacyFilePath: string | null,
  store: () => SigningSecretStore | null,
  configuredDeviceId: string | undefined,
  nowUnixSecs: () => number
) {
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
  return resolveSigningKey({
    sealed,
    legacySealed,
    store: store(),
    deviceId: () => configuredDeviceId ?? defaultDesktopSigningDeviceId(),
    nowUnixSecs: nowUnixSecs
  })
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
