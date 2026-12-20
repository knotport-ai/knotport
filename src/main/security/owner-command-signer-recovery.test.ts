import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  OwnerCommandSigner,
  OwnerCommandSigningKeyError,
  type SigningSecretStore
} from './owner-command-signer'
import { flushPendingAtomicPrivateWrites } from './owner-command-signer-storage'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makePrefixedSecretStore(prefixText: string, available = true): SigningSecretStore {
  const prefix = Buffer.from(prefixText)
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plainText: string) => Buffer.concat([prefix, Buffer.from(plainText, 'utf8')]),
    decryptString: (cipher: Buffer) => {
      if (!cipher.subarray(0, prefix.length).equals(prefix)) {
        throw new Error(
          'Error while decrypting the ciphertext provided to safeStorage.decryptString'
        )
      }
      return cipher.subarray(prefix.length).toString('utf8')
    }
  }
}

afterEach(async () => {
  await flushPendingAtomicPrivateWrites()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('OwnerCommandSigner undecryptable device-signing-key.enc recovery', () => {
  it('quarantines an undecryptable key to a 0o600 .unreadable.bak backup, persists a fresh keypair, and reloads cleanly', async () => {
    const dir = makeTempDir('kp-key-recover-')
    const keyPath = join(dir, 'device-signing-key.enc')
    const oldStore = makePrefixedSecretStore('OLD_KEYCHAIN_ENTRY:')
    const newStore = makePrefixedSecretStore('NEW_KEYCHAIN_ENTRY:')

    const oldSigner = new OwnerCommandSigner({
      filePath: keyPath,
      deviceId: 'dev-mac-1',
      secretStore: oldStore,
      nowUnixSecs: () => 1_760_000_000
    })
    await oldSigner.ensurePersisted()
    const oldPub = oldSigner.getOrCreateDeviceSigningPublicKey()
    const oldCiphertext = readFileSync(keyPath, 'utf8')

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const recoveredSigner = new OwnerCommandSigner({
        filePath: keyPath,
        deviceId: 'dev-mac-1',
        secretStore: newStore,
        nowUnixSecs: () => 1_760_000_500
      })
      await recoveredSigner.ensurePersisted()
      const newPub = recoveredSigner.getOrCreateDeviceSigningPublicKey()
      expect(newPub).not.toBe(oldPub)
      expect(Buffer.from(newPub, 'base64')).toHaveLength(32)

      const files = readdirSync(dir)
      const backups = files.filter((name) => name.endsWith('.unreadable.bak'))
      expect(backups).toHaveLength(1)
      const backupPath = join(dir, backups[0]!)
      expect(readFileSync(backupPath, 'utf8')).toBe(oldCiphertext)
      if (process.platform !== 'win32') {
        expect(statSync(backupPath).mode & 0o777).toBe(0o600)
        expect(statSync(keyPath).mode & 0o777).toBe(0o600)
      }

      // Structured log must never leak key material or raw ciphertext.
      const logged = JSON.stringify(warnSpy.mock.calls)
      expect(logged).toContain('device_signing_key_recovered')
      expect(logged).toContain('unseal_failed')
      expect(logged).not.toContain(oldCiphertext.trim())
      expect(logged).not.toContain('privateKeySeedHex')

      // Subsequent restarts reload the fresh keypair cleanly with zero new backups.
      const nextInstance = new OwnerCommandSigner({
        filePath: keyPath,
        deviceId: 'dev-mac-1',
        secretStore: newStore
      })
      await nextInstance.ensurePersisted()
      expect(nextInstance.getOrCreateDeviceSigningPublicKey()).toBe(newPub)
      expect(readdirSync(dir).filter((name) => name.endsWith('.unreadable.bak'))).toHaveLength(1)
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('guards against infinite regeneration loops when the key file becomes unreadable again', async () => {
    const dir = makeTempDir('kp-key-loop-guard-')
    const keyPath = join(dir, 'device-signing-key.enc')
    const store = makePrefixedSecretStore('ACTIVE_KEYCHAIN:')
    writeFileSync(keyPath, 'ss1:Y29ycnVwdGVkLWNpcGhlcnRleHQ=\n', { mode: 0o600 })

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const signer = new OwnerCommandSigner({
        filePath: keyPath,
        deviceId: 'dev-mac-loop',
        secretStore: store,
        nowUnixSecs: () => 1_760_001_000
      })
      await signer.ensurePersisted()
      expect(readdirSync(dir).filter((name) => name.endsWith('.unreadable.bak'))).toHaveLength(1)

      // Simulate external corruption again after cache clear on the same signer instance.
      signer.clearCache()
      writeFileSync(keyPath, 'ss1:Y29ycnVwdGVkLWFnYWlu\n', { mode: 0o600 })
      await expect(signer.ensurePersisted()).rejects.toMatchObject({
        name: 'OwnerCommandSigningKeyError',
        code: 'recovery_exhausted'
      })
      // Must not have created a second backup or entered a regeneration loop.
      expect(readdirSync(dir).filter((name) => name.endsWith('.unreadable.bak'))).toHaveLength(1)
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('fails closed without quarantining when SecretStore is unavailable or cannot round-trip', async () => {
    const dir = makeTempDir('kp-key-fail-closed-')
    const keyPath = join(dir, 'device-signing-key.enc')
    const originalContent = 'ss1:c2VhbGVkLWtleQ==\n'
    writeFileSync(keyPath, originalContent, { mode: 0o600 })

    // 1. SecretStore unavailable: fail closed, keep original file intact.
    const unavailableSigner = new OwnerCommandSigner({
      filePath: keyPath,
      secretStore: makePrefixedSecretStore('KEY:', false)
    })
    await expect(unavailableSigner.ensurePersisted()).rejects.toMatchObject({
      name: 'OwnerCommandSigningKeyError',
      code: 'secret_store_unavailable'
    })
    expect(readFileSync(keyPath, 'utf8')).toBe(originalContent)
    expect(readdirSync(dir).filter((name) => name.endsWith('.unreadable.bak'))).toHaveLength(0)

    // 2. Broken SecretStore where decryptString always fails even for freshly encrypted bytes.
    const brokenStore: SigningSecretStore = {
      isEncryptionAvailable: () => true,
      encryptString: (plainText) => Buffer.from(plainText, 'utf8'),
      decryptString: () => {
        throw new Error('safeStorage.decryptString broken')
      }
    }
    const brokenSigner = new OwnerCommandSigner({ filePath: keyPath, secretStore: brokenStore })
    await expect(brokenSigner.ensurePersisted()).rejects.toThrow(OwnerCommandSigningKeyError)
    expect(readFileSync(keyPath, 'utf8')).toBe(originalContent)
    expect(readdirSync(dir).filter((name) => name.endsWith('.unreadable.bak'))).toHaveLength(0)
  })
})
