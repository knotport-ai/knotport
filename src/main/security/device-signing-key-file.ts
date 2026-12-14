// Where an installation keeps its Ed25519 device key, and how the key is first loaded or created.
import { constants } from 'node:fs'
import { open, readFile } from 'node:fs/promises'
import { errnoCodeOrUnknown } from '../../shared/errors/errno-code'
import { homedir } from 'node:os'
import { sign, type KeyObject } from 'node:crypto'
import { botHostKeyId } from './bot-host-signature'
import { join } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import {
  generateEd25519KeyMaterial,
  OwnerCommandSigningKeyError,
  sealSigningKey,
  unsealCanonicalSigningKey,
  unsealSigningKey,
  type PersistedSigningKey,
  type SigningSecretStore
} from './owner-command-signer-storage'

const DEVICE_SIGNING_KEY_FILENAME = 'device-signing-key.enc'

/** One file for every installation of this OS user, from before each installation had its own key. */
export const LEGACY_DEVICE_SIGNING_KEY_PATH = join(
  homedir(),
  '.knotport',
  DEVICE_SIGNING_KEY_FILENAME
)

/** Per installation: each one seals with its own safeStorage key and cannot read another's file. */
export function installationDeviceSigningKeyPath(): string {
  return hasAppEnvironment()
    ? join(getAppEnvironment().getPath('userData'), DEVICE_SIGNING_KEY_FILENAME)
    : LEGACY_DEVICE_SIGNING_KEY_PATH
}

export async function readPrivateInstallationSigningKeyFile(
  filePath: string
): Promise<string | null> {
  const uid = process.getuid?.()
  try {
    if (uid === undefined) {
      return await readFile(filePath, 'utf8')
    }
    const file = await open(
      filePath,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    )
    try {
      const stat = await file.stat()
      if (!stat.isFile() || stat.uid !== uid || (stat.mode & 0o077) !== 0 || stat.nlink !== 1) {
        throw new OwnerCommandSigningKeyError(
          'The installation signing key is not private to this user'
        )
      }
      return await file.readFile('utf8')
    } finally {
      await file.close()
    }
  } catch (error) {
    const code = errnoCodeOrUnknown(error)
    if (code === 'ENOENT') {
      return null
    }
    if (code === 'ELOOP') {
      throw new OwnerCommandSigningKeyError('The installation signing key must be an original file')
    }
    throw error
  }
}

export async function loadCanonicalInstallationSigningKey(
  filePath: string,
  store: SigningSecretStore | null
): Promise<PersistedSigningKey> {
  const sealed = await readPrivateInstallationSigningKeyFile(filePath)
  if (sealed === null) {
    throw new OwnerCommandSigningKeyError('The installation signing key is missing')
  }
  return unsealCanonicalSigningKey(sealed, store)
}

export type LoadedSigningKeyFile = {
  payload: PersistedSigningKey
  /** Sealed text the caller must still write to the key file; null when the file already holds it. */
  unsaved: string | null
}

/** Domain separator of the sign-in proof; the cloud verifies the same bytes. */
export const DEVICE_KEY_PROOF_CONTEXT = 'knotport-device-key-proof/v1'

export function deviceKeyProofMessage(binding: {
  codeChallenge: string
  redirectUri: string
}): Buffer {
  return Buffer.from(
    `${DEVICE_KEY_PROOF_CONTEXT}\n${binding.codeChallenge}\n${binding.redirectUri}`,
    'utf8'
  )
}

export function proveAdmittedBotHostKey(
  key: { privateKey: KeyObject; publicKeyRaw: Buffer } | null,
  expectedHostKeyId: string,
  binding: Parameters<typeof deviceKeyProofMessage>[0]
) {
  if (!key || botHostKeyId(key.publicKeyRaw) !== expectedHostKeyId) {
    throw new OwnerCommandSigningKeyError('The original installation signing key is unavailable')
  }
  return {
    publicKey: key.publicKeyRaw.toString('base64'),
    proof: sign(null, deviceKeyProofMessage(binding), key.privateKey).toString('base64')
  }
}

function readableLegacyKey(
  legacySealed: string | null,
  store: SigningSecretStore | null
): PersistedSigningKey | null {
  if (legacySealed === null) {
    return null
  }
  try {
    return unsealSigningKey(legacySealed, store)
  } catch {
    // Sealed by another installation, or damaged: this installation starts its own key.
    return null
  }
}

/**
 * `sealed` is the installation's key file, or null when it has none yet. A file that cannot be
 * unsealed throws: the key is never silently replaced. A first run keeps the legacy shared key
 * when this installation can read it, so keys other devices already pinned stay valid.
 */
export function resolveSigningKey(args: {
  sealed: string | null
  /** The shared legacy key file, read only when `sealed` is null. */
  legacySealed: string | null
  store: SigningSecretStore | null
  deviceId: () => string
  nowUnixSecs: () => number
}): LoadedSigningKeyFile {
  if (args.sealed !== null) {
    return { payload: unsealSigningKey(args.sealed, args.store), unsaved: null }
  }
  let payload = readableLegacyKey(args.legacySealed, args.store)
  if (!payload) {
    const { seed, publicKeyRaw } = generateEd25519KeyMaterial()
    payload = {
      version: 1,
      deviceId: args.deviceId(),
      privateKeySeedHex: seed.toString('hex'),
      publicKeyHex: publicKeyRaw.toString('hex'),
      createdAt: args.nowUnixSecs()
    }
  }
  return { payload, unsaved: sealSigningKey(payload, args.store) }
}
