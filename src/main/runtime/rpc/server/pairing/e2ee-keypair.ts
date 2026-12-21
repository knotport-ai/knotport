// QR public keys let paired clients derive application-layer ECDH encryption over plain WebSockets.
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import {
  hardenExistingSecureFile,
  isUnreadableError,
  writeDurableSecureJsonFile
} from '../../../../../shared/secure-storage/secure-file'
import { getSecretStore, type SecretStore } from '../../../../../shared/secure-storage/secret-store'
import {
  E2EE_KEYPAIR_FILENAME as KEYPAIR_FILENAME,
  MAX_E2EE_KEYPAIR_FILE_BYTES as MAX_KEYPAIR_FILE_BYTES
} from '../../../../../shared/remote-runtime/host-store/runtime-e2ee-keypair-file'

type KeypairFile =
  | { v: 1; publicKeyB64: string; secretKeyB64: string }
  | { v: 2; publicKeyB64: string; sealedSecretKeyB64: string }

type KeypairStorage = Pick<SecretStore, 'isEncryptionAvailable' | 'encryptString' | 'decryptString'>

export type E2EEKeypair = {
  publicKey: Uint8Array
  secretKey: Uint8Array
  publicKeyB64: string
}

// Advertise the key derived from the listener's secret, not a mismatched stored public key; leave the file intact.
function keypairFromSecret(secretKey: Uint8Array, storedPublicKey: Uint8Array): E2EEKeypair {
  const publicKey = nacl.scalarMult.base(secretKey)
  if (!Buffer.from(publicKey).equals(Buffer.from(storedPublicKey))) {
    console.warn(
      '[e2ee] stored public key does not match the secret key; advertising the derived key'
    )
  }
  return { publicKey, secretKey, publicKeyB64: Buffer.from(publicKey).toString('base64') }
}

function hostKeypairStorage(): KeypairStorage | undefined {
  return process.platform === 'darwin' && process.versions.electron ? getSecretStore() : undefined
}

function requireKeypairStorage(storage: KeypairStorage | undefined): KeypairStorage {
  if (!storage?.isEncryptionAvailable()) {
    throw new Error('The OS keychain is unavailable for the E2EE host key')
  }
  return storage
}

export function loadOrCreateE2EEKeypair(
  userDataPath: string,
  storage = hostKeypairStorage()
): E2EEKeypair {
  const filePath = join(userDataPath, KEYPAIR_FILENAME)

  if (existsSync(filePath)) {
    let raw: KeypairFile | undefined
    try {
      hardenExistingSecureFile(filePath)
      // Bound synchronous startup reads; valid keypair files are tiny.
      if (statSync(filePath).size > MAX_KEYPAIR_FILE_BYTES) {
        throw new Error('E2EE keypair file is too large')
      }
      raw = JSON.parse(readFileSync(filePath, 'utf-8'))
    } catch (error) {
      // Permission failure proves no corruption; regenerating would overwrite the only secret, unpair all devices and lose old-message decryption.
      if (isUnreadableError(error)) {
        throw new Error(
          `Cannot read the E2EE keypair at ${filePath}: the read failed. Refusing to regenerate it, which would invalidate every paired device.`,
          { cause: error }
        )
      }
      // Replace malformed files below.
    }
    if (raw?.v === 2) {
      const secretKeyB64 = requireKeypairStorage(storage).decryptString(
        Buffer.from(raw.sealedSecretKeyB64, 'base64')
      )
      const publicKey = Buffer.from(raw.publicKeyB64, 'base64')
      const secretKey = Buffer.from(secretKeyB64, 'base64')
      if (publicKey.length !== 32 || secretKey.length !== 32) {
        throw new Error('Invalid sealed E2EE keypair')
      }
      return keypairFromSecret(secretKey, publicKey)
    }
    if (
      raw?.v === 1 &&
      typeof raw.publicKeyB64 === 'string' &&
      typeof raw.secretKeyB64 === 'string'
    ) {
      const publicKey = Buffer.from(raw.publicKeyB64, 'base64')
      const secretKey = Buffer.from(raw.secretKeyB64, 'base64')
      if (publicKey.length === 32 && secretKey.length === 32) {
        const keypair = keypairFromSecret(secretKey, publicKey)
        if (storage) {
          // Encrypt before atomically replacing the legacy file. A locked keychain leaves it intact.
          writeDurableSecureJsonFile(filePath, keypairFile(keypair, storage))
        }
        return keypair
      }
    }
  }

  return writeNewE2EEKeypair(userDataPath, writeDurableSecureJsonFile, storage)
}

/** Atomically replaces any stored keypair with a fresh one. */
export function writeNewE2EEKeypair(
  userDataPath: string,
  write: (path: string, value: unknown) => boolean = writeDurableSecureJsonFile,
  storage = hostKeypairStorage()
): E2EEKeypair {
  const keypair = nacl.box.keyPair()
  const publicKeyB64 = Buffer.from(keypair.publicKey).toString('base64')
  const result = { ...keypair, publicKeyB64 }
  write(join(userDataPath, KEYPAIR_FILENAME), keypairFile(result, storage))
  return result
}

function keypairFile(keypair: E2EEKeypair, storage?: KeypairStorage): KeypairFile {
  const { publicKeyB64 } = keypair
  const secretKeyB64 = Buffer.from(keypair.secretKey).toString('base64')
  return storage
    ? {
        v: 2,
        publicKeyB64,
        sealedSecretKeyB64: requireKeypairStorage(storage)
          .encryptString(secretKeyB64)
          .toString('base64')
      }
    : { v: 1, publicKeyB64, secretKeyB64 }
}
