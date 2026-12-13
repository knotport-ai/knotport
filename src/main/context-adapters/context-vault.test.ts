import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ContextVault,
  ContextVaultEncryptionUnavailableError,
  type ContextVaultCipher,
  type ContextVaultCredentialRecord
} from './context-vault'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      await rm(dir, { recursive: true, force: true })
    }
  }
})

function makeRecord(
  overrides: Partial<ContextVaultCredentialRecord> = {}
): ContextVaultCredentialRecord {
  const now = 1_765_216_800_000
  return {
    connectorId: 'github',
    accountId: 'acct-1',
    accountLabel: 'owner@acme.dev',
    accessToken: 'gho_super_secret_oauth_token',
    refreshToken: 'ghr_super_secret_refresh_token',
    grantedScopes: ['repo'],
    status: 'connected',
    metadata: {},
    connectedAt: now,
    updatedAt: now,
    ...overrides
  }
}

function makeMockCipher(available: boolean): ContextVaultCipher {
  const prefix = Buffer.from('ENCv1:')
  return {
    isEncryptionAvailable: () => available,
    encryptString: (text: string) => {
      // Reversible XOR mask so ciphertext never contains raw plaintext substrings.
      const plain = Buffer.from(text, 'utf-8')
      const masked = Buffer.alloc(plain.length)
      for (let i = 0; i < plain.length; i += 1) {
        masked[i] = plain[i]! ^ 0x5a
      }
      return Buffer.concat([prefix, masked])
    },
    decryptString: (buf: Buffer) => {
      if (!buf.subarray(0, prefix.length).equals(prefix)) {
        throw new Error('invalid ciphertext')
      }
      const body = buf.subarray(prefix.length)
      const unmasked = Buffer.alloc(body.length)
      for (let i = 0; i < body.length; i += 1) {
        unmasked[i] = body[i]! ^ 0x5a
      }
      return unmasked.toString('utf-8')
    }
  }
}

describe('P1-3 ContextVault fail-closed encryption', () => {
  it('fails closed with ContextVaultEncryptionUnavailableError when safeStorage is unavailable and writes zero files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'knotport-vault-failclosed-'))
    tempDirs.push(dir)

    const unavailableVault = new ContextVault({
      rootDir: dir,
      cipher: makeMockCipher(false)
    })
    await expect(unavailableVault.saveCredential(makeRecord())).rejects.toBeInstanceOf(
      ContextVaultEncryptionUnavailableError
    )

    const nullCipherVault = new ContextVault({
      rootDir: dir,
      cipher: null
    })
    await expect(nullCipherVault.saveCredential(makeRecord())).rejects.toBeInstanceOf(
      ContextVaultEncryptionUnavailableError
    )

    // No .enc or plaintext files should have been created.
    expect(await readdir(dir)).toEqual([])
  })

  it('encrypts credentials into .enc when safeStorage is available and reads them back cleanly', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'knotport-vault-encrypted-'))
    tempDirs.push(dir)

    const cipher = makeMockCipher(true)
    const vault = new ContextVault({ rootDir: dir, cipher })
    const record = makeRecord()
    await vault.saveCredential(record)

    const [connectorDirName] = await readdir(dir)
    expect(connectorDirName).toBeTruthy()
    const files = await readdir(join(dir, connectorDirName!))
    expect(files).toHaveLength(1)
    expect(files[0]).toMatch(/\.enc$/)

    // Disk contents must NOT contain plaintext tokens.
    const onDisk = await readFile(join(dir, connectorDirName!, files[0]!))
    expect(onDisk.toString('utf-8')).not.toContain('gho_super_secret_oauth_token')
    expect(onDisk.toString('utf-8')).not.toContain('ghr_super_secret_refresh_token')

    const loaded = await vault.getCredential('github', 'acct-1')
    expect(loaded).toEqual(record)

    const listed = await vault.listAccountsForConnector('github')
    expect(listed).toHaveLength(1)
    expect(listed[0]?.accountId).toBe('acct-1')
  })

  it('writes a distinct .plain.json envelope (never .enc) only when allowPlaintextFallback is explicitly enabled', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'knotport-vault-plaintext-optin-'))
    tempDirs.push(dir)

    const fallbackVault = new ContextVault({
      rootDir: dir,
      cipher: makeMockCipher(false),
      allowPlaintextFallback: true
    })
    const record = makeRecord()
    await fallbackVault.saveCredential(record)

    const [connectorDirName] = await readdir(dir)
    const files = await readdir(join(dir, connectorDirName!))
    expect(files).toHaveLength(1)
    expect(files[0]).toMatch(/\.plain\.json$/)
    expect(files[0]).not.toMatch(/\.enc$/)

    expect(await fallbackVault.getCredential('github', 'acct-1')).toEqual(record)
    expect(await fallbackVault.listAccounts()).toHaveLength(1)

    // A default vault without allowPlaintextFallback ignores .plain.json files.
    const strictVault = new ContextVault({ rootDir: dir, cipher: makeMockCipher(false) })
    expect(await strictVault.getCredential('github', 'acct-1')).toBeNull()
    expect(await strictVault.listAccounts()).toEqual([])

    await fallbackVault.removeCredential('github', 'acct-1')
    expect(await fallbackVault.getCredential('github', 'acct-1')).toBeNull()
  })
})
