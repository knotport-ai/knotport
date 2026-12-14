import { createPublicKey, sign, verify } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { join } from 'node:path'
import { getSecretStore, hasSecretStore } from '../../shared/secure-storage/secret-store'
import { writeFileAtomicallyIfUnchanged } from '../filesystem/atomic-file-publication'
import { readPrivateInstallationSigningKeyFile } from './device-signing-key-file'
import {
  decodeSigningKeyMaterial,
  generateEd25519KeyMaterial,
  unsealCanonicalSigningKey
} from './owner-command-signer-storage'

const context = 'knotport-local-owner-queue/v2\0'
export const LOCAL_OWNER_QUEUE_KEY_FILE = 'local-owner-queue-key.enc'

function identity(path: string): string {
  const stat = lstatSync(path, { bigint: true })
  if (
    !stat.isFile() ||
    stat.nlink !== 1n ||
    stat.size > 32_768n ||
    (stat.mode & 0o077n) !== 0n ||
    stat.uid !== BigInt(process.getuid?.() ?? -1)
  ) {
    throw new Error('The local queue key is not a private file')
  }
  return JSON.stringify([stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].map(String))
}

export type LocalOwnerQueueKey = {
  sign: (content: string) => string
  verify: (content: string, signature: string) => boolean
  current: () => boolean
}

/** A queue-only key in the active local profile. It cannot sign remote or Bot host commands. */
export async function localOwnerQueueKey(
  profileDirectory: string,
  create: boolean
): Promise<LocalOwnerQueueKey | undefined> {
  if (!hasSecretStore()) {
    return undefined
  }
  const store = getSecretStore()
  try {
    if (store.describeSealing?.().kind !== 'os-keychain' || store.mockKeychain?.()) {
      return undefined
    }
    const path = join(profileDirectory, LOCAL_OWNER_QUEUE_KEY_FILE)
    // Capture the identity before the read. Recheck after unsealing and again at launch.
    let version: string
    try {
      version = identity(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || !create) {
        return undefined
      }
      const { seed, publicKeyRaw } = generateEd25519KeyMaterial()
      const content = JSON.stringify({
        version: 1,
        deviceId: 'local-owner-queue',
        privateKeySeedHex: seed.toString('hex'),
        publicKeyHex: publicKeyRaw.toString('hex'),
        createdAt: Math.floor(Date.now() / 1000)
      })
      seed.fill(0)
      const sealed = store.encryptStringAsync
        ? await store.encryptStringAsync(content)
        : store.encryptString(content)
      writeFileAtomicallyIfUnchanged(path, null, `ss1:${sealed.toString('base64')}\n`, {
        mode: 0o600,
        credential: true
      })
      version = identity(path)
    }
    const sealed = await readPrivateInstallationSigningKeyFile(path)
    if (!sealed) {
      return undefined
    }
    const key = decodeSigningKeyMaterial(await unsealCanonicalSigningKey(sealed, store))
    const current = () => {
      try {
        return hasSecretStore() && getSecretStore() === store && identity(path) === version
      } catch {
        return false
      }
    }
    if (!current()) {
      return undefined
    }
    const publicKey = createPublicKey(key.privateKey)
    return {
      current,
      sign: (content) =>
        sign(null, Buffer.from(context + content), key.privateKey).toString('base64url'),
      verify: (content, signature) =>
        /^[A-Za-z0-9_-]{86}$/.test(signature) &&
        verify(null, Buffer.from(context + content), publicKey, Buffer.from(signature, 'base64url'))
    }
  } catch {
    return undefined
  }
}
