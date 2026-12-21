import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  E2EE_KEYPAIR_FILENAME,
  readProfileRuntimePublicKey
} from '../../../../../shared/remote-runtime/host-store/runtime-e2ee-keypair-file'
import { loadOrCreateE2EEKeypair } from './e2ee-keypair'

function fakeKeychain() {
  const key = nacl.randomBytes(nacl.secretbox.keyLength)
  return {
    isEncryptionAvailable: () => true,
    encryptString: vi.fn((plaintext: string) => {
      const nonce = nacl.randomBytes(nacl.secretbox.nonceLength)
      return Buffer.concat([nonce, nacl.secretbox(Buffer.from(plaintext), nonce, key)])
    }),
    decryptString: vi.fn((ciphertext: Buffer) => {
      const nonce = ciphertext.subarray(0, nacl.secretbox.nonceLength)
      const plaintext = nacl.secretbox.open(ciphertext.subarray(nonce.length), nonce, key)
      if (!plaintext) {
        throw new Error('Test keychain failed to decrypt')
      }
      return Buffer.from(plaintext).toString()
    })
  }
}

describe('E2EE host key persistence', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'e2ee-host-key-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('migrates a plaintext key once and preserves its public pin across restart', () => {
    const legacy = loadOrCreateE2EEKeypair(dir)
    const path = join(dir, E2EE_KEYPAIR_FILENAME)
    const plaintext = Buffer.from(legacy.secretKey).toString('base64')
    expect(readFileSync(path, 'utf8')).toContain(plaintext)
    const keychain = fakeKeychain()
    expect(loadOrCreateE2EEKeypair(dir, keychain).publicKeyB64).toBe(legacy.publicKeyB64)
    const sealed = readFileSync(path, 'utf8')
    expect(JSON.parse(sealed)).toMatchObject({ v: 2, publicKeyB64: legacy.publicKeyB64 })
    expect(sealed).not.toContain(plaintext)
    expect(readProfileRuntimePublicKey(dir)).toEqual(Buffer.from(legacy.publicKey))
    const restarted = loadOrCreateE2EEKeypair(dir, keychain)
    expect(Buffer.from(restarted.secretKey)).toEqual(Buffer.from(legacy.secretKey))
    expect(restarted.publicKeyB64).toBe(legacy.publicKeyB64)
    expect(keychain.encryptString).toHaveBeenCalledOnce()
    expect(keychain.decryptString).toHaveBeenCalledOnce()
    expect(readFileSync(path, 'utf8')).toBe(sealed)
  })

  it('creates sealed keys and preserves the file when keychain decryption fails', () => {
    const keychain = fakeKeychain()
    const generated = loadOrCreateE2EEKeypair(dir, keychain)
    const path = join(dir, E2EE_KEYPAIR_FILENAME)
    const sealed = readFileSync(path, 'utf8')
    expect(sealed).not.toContain(Buffer.from(generated.secretKey).toString('base64'))
    expect(() => loadOrCreateE2EEKeypair(dir, fakeKeychain())).toThrow('failed to decrypt')
    expect(readFileSync(path, 'utf8')).toBe(sealed)
  })

  it('leaves the legacy file available for migration when the keychain is locked', () => {
    loadOrCreateE2EEKeypair(dir)
    const path = join(dir, E2EE_KEYPAIR_FILENAME)
    const legacy = readFileSync(path, 'utf8')
    const keychain = { ...fakeKeychain(), isEncryptionAvailable: () => false }
    expect(() => loadOrCreateE2EEKeypair(dir, keychain)).toThrow('OS keychain is unavailable')
    expect(readFileSync(path, 'utf8')).toBe(legacy)
  })
})
