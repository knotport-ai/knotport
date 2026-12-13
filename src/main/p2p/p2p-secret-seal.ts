import { createHash, randomBytes } from 'node:crypto'
import { aeadDecrypt, aeadEncrypt } from '../../shared/p2p/p2p-crypto'
import { getSecretStore, hasSecretStore } from '../../shared/secure-storage/secret-store'

const FALLBACK_AAD = Buffer.from('knotport-p2p-local-seal/v1', 'utf8')
const SAFE_STORAGE_PREFIX = 'ss1:'
const LOCAL_AEAD_PREFIX = 'lc1:'

export type P2pSecretSealer = {
  seal(plaintext: string): string
  unseal(sealed: string): string
}

/**
 * Seals local P2P key material and ratchet states using the host SecretStore (safeStorage)
 * when available, falling back to an ephemeral/provided AES-256-GCM key in tests or headless runs.
 */
export function createP2pSecretSealer(fallbackKey?: Uint8Array): P2pSecretSealer {
  const localKey =
    fallbackKey && fallbackKey.length === 32
      ? fallbackKey
      : createHash('sha256')
          .update('knotport-p2p-fallback-seal-key/v1')
          .update(fallbackKey ?? randomBytes(32))
          .digest()

  return {
    seal(plaintext: string): string {
      if (hasSecretStore()) {
        const store = getSecretStore()
        if (store.isEncryptionAvailable()) {
          const encrypted = store.encryptString(plaintext)
          return `${SAFE_STORAGE_PREFIX}${encrypted.toString('base64')}`
        }
      }
      const { ciphertext, nonce } = aeadEncrypt(
        localKey,
        new Uint8Array(Buffer.from(plaintext, 'utf8')),
        FALLBACK_AAD
      )
      return `${LOCAL_AEAD_PREFIX}${Buffer.from(nonce).toString('base64')}.${Buffer.from(ciphertext).toString('base64')}`
    },

    unseal(sealed: string): string {
      if (sealed.startsWith(SAFE_STORAGE_PREFIX)) {
        if (!hasSecretStore()) {
          throw new Error('Cannot unseal safeStorage-protected P2P record: SecretStore unavailable')
        }
        const buf = Buffer.from(sealed.slice(SAFE_STORAGE_PREFIX.length), 'base64')
        return getSecretStore().decryptString(buf)
      }
      if (sealed.startsWith(LOCAL_AEAD_PREFIX)) {
        const rest = sealed.slice(LOCAL_AEAD_PREFIX.length)
        const dot = rest.indexOf('.')
        if (dot <= 0) {
          throw new Error('Malformed local sealed P2P record')
        }
        const nonce = new Uint8Array(Buffer.from(rest.slice(0, dot), 'base64'))
        const ciphertext = new Uint8Array(Buffer.from(rest.slice(dot + 1), 'base64'))
        const plaintext = aeadDecrypt(localKey, ciphertext, FALLBACK_AAD, nonce)
        return Buffer.from(plaintext).toString('utf8')
      }
      throw new Error('Unsupported P2P sealed record format')
    }
  }
}
