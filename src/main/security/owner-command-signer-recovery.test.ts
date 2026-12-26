import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BotDirectorySync } from '../bots/shared-groups/bot-directory-sync'
import { BotHostRegistration } from '../bots/shared-groups/bot-host-registration'
import { makeTestBot } from '../bots/bot.test-fixture'
import { knotportCloudDeviceRegistration } from '../knotport-profiles/cloud-auth/profile-cloud-device-registration'
import { ChatRequestError } from '../people/chat/chat-sync-client'
import { AccountIdSchema } from '../../shared/conversations/people'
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

describe('OwnerCommandSigner with an unreadable device-signing-key.enc', () => {
  it('needs the owner, then a verified sign-in, before bots sync under a replaced signing key', async () => {
    const path = join(makeTempDir('kp-recovered-host-'), 'device-signing-key.enc')
    const oldSigner = new OwnerCommandSigner({
      filePath: path,
      secretStore: makePrefixedSecretStore('old:')
    })
    await oldSigner.ensurePersisted()
    const recovered = new OwnerCommandSigner({
      filePath: path,
      secretStore: makePrefixedSecretStore('new:')
    })
    const account = AccountIdSchema.parse('acct_test')
    const baseUrl = 'https://cloud.example.test'
    let signedInKey = oldSigner.getOrCreateBotHostKeyId()
    let activated = false
    const applyBotHostOperation = vi.fn(async (_auth, operation) => {
      if (operation === 'activate') {
        activated = true
        return {}
      }
      if (!activated) {
        throw new ChatRequestError(409, 'BOT_REPRESENTATION_CHANGED', null, false, null)
      }
      return {
        bots: [
          {
            bot_id: 'test-bot',
            owner_account_id: account,
            display_name: 'Test Bot',
            avatar_descriptor: { source: 'generated', style: 'gaze-3d', seed: 'test' },
            agent_kind: 'claude',
            access_scope: 'participant_conversations',
            host_online: true,
            updated_at: '2026-01-01T00:00:00Z'
          }
        ],
        refused_bot_ids: []
      }
    })
    const hostRegistration = new BotHostRegistration(
      {
        requestBotHostChallenge: async (_, { host_key_id }) => {
          if (host_key_id !== signedInKey) {
            throw new ChatRequestError(403, 'BOT_HOST_MISMATCH', null, false, null)
          }
          return {
            account_id: account,
            audience: baseUrl,
            device_id: 'confirmed_fixture_device',
            host_key_id,
            challenge_id: '0c058d3e-6e43-4534-842f-e17198c319b8',
            representation_epoch: activated ? '1' : '0',
            expires_at: '2026-01-01T00:01:00Z',
            nonce: 'D'.repeat(43)
          }
        },
        applyBotHostOperation
      },
      () => recovered,
      () => Date.parse('2026-01-01T00:00:00Z')
    )
    const registerBots = vi.fn(async () => ({ bots: [] }))
    const directory = new BotDirectorySync({
      listBots: () => [makeTestBot({ id: 'test-bot' })],
      getAccountId: () => account,
      isSignedIn: () => true,
      withAuth: async (callback) => ({
        status: 'ok',
        value: await callback({ baseUrl, accessToken: 'synthetic-session' })
      }),
      registerBots,
      hostRegistration,
      replaceUnreadableKey: () => recovered.replaceUnreadableKey()
    })
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await directory.onSignedIn()
      expect(directory.snapshot()).toMatchObject({
        failure: 'signing_key_unavailable',
        blockedBy: null,
        signingKeyReplaceable: true
      })
      expect(await directory.rebind(true)).toBe(true)
      expect(directory.snapshot()).toMatchObject({
        failure: 'activation_required',
        blockedBy: 'sign-in',
        registeredLocalIds: []
      })
      expect(applyBotHostOperation).not.toHaveBeenCalled()
      const registration = await knotportCloudDeviceRegistration(
        {
          codeVerifier: 'fixture-code-verifier',
          redirectUri: 'https://client.example.test/callback'
        },
        recovered
      )
      expect(registration?.devicePublicKey).toBe(recovered.getOrCreateDeviceSigningPublicKey())
      signedInKey = recovered.getOrCreateBotHostKeyId()
      directory.onSignedOut()
      await directory.onSignedIn()
      expect(directory.snapshot()).toMatchObject({
        syncState: 'ready',
        failure: null,
        registeredLocalIds: ['test-bot']
      })
      expect(applyBotHostOperation.mock.calls.map(([, operation]) => operation)).toEqual([
        'sync',
        'activate',
        'sync'
      ])
      expect(registerBots).not.toHaveBeenCalled()
    } finally {
      warning.mockRestore()
      directory.dispose()
    }
  })

  it('never changes the host key or the file when the saved key cannot be read', async () => {
    const dir = makeTempDir('kp-key-unreadable-')
    const keyPath = join(dir, 'device-signing-key.enc')
    const legacyFilePath = join(dir, 'legacy.enc')
    const original = new OwnerCommandSigner({
      filePath: keyPath,
      secretStore: makePrefixedSecretStore('ORIGINAL:')
    })
    await original.ensurePersisted()
    const hostKeyId = original.getOrCreateBotHostKeyId()
    const sealed = readFileSync(keyPath, 'utf8')
    // A readable legacy key is not a substitute either: it is a different identity.
    const otherStore = makePrefixedSecretStore('OTHER:')
    await new OwnerCommandSigner({
      filePath: legacyFilePath,
      secretStore: otherStore
    }).ensurePersisted()
    const files = readdirSync(dir).sort()

    // Every launch and every retry within one launch.
    for (let launch = 0; launch < 3; launch += 1) {
      const signer = new OwnerCommandSigner({
        filePath: keyPath,
        legacyFilePath,
        secretStore: otherStore
      })
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await expect(signer.ensurePersisted()).rejects.toMatchObject({
          name: 'OwnerCommandSigningKeyError',
          code: 'unseal_failed'
        })
        expect(() => signer.getOrCreateBotHostKeyId()).toThrow(OwnerCommandSigningKeyError)
        signer.clearCache()
      }
    }
    expect(readFileSync(keyPath, 'utf8')).toBe(sealed)
    expect(readdirSync(dir).sort()).toEqual(files)

    const restored = new OwnerCommandSigner({
      filePath: keyPath,
      secretStore: makePrefixedSecretStore('ORIGINAL:')
    })
    await restored.ensurePersisted()
    expect(restored.getOrCreateBotHostKeyId()).toBe(hostKeyId)
  })

  it.each([
    ['an empty file', ''],
    ['an unknown format', 'not a key\n'],
    ['a damaged payload', `raw1:${Buffer.from('{}').toString('base64')}\n`]
  ])('keeps %s in place', async (_label, content) => {
    const dir = makeTempDir('kp-key-damaged-')
    const keyPath = join(dir, 'device-signing-key.enc')
    writeFileSync(keyPath, content, { mode: 0o600 })
    const signer = new OwnerCommandSigner({
      filePath: keyPath,
      secretStore: makePrefixedSecretStore('KEY:')
    })
    await expect(signer.ensurePersisted()).rejects.toMatchObject({ code: 'invalid_key_file' })
    expect(readFileSync(keyPath, 'utf8')).toBe(content)
    expect(readdirSync(dir)).toEqual(['device-signing-key.enc'])
  })

  it('replaces an unreadable key only on request, keeping the old file as a private backup', async () => {
    const dir = makeTempDir('kp-key-replace-')
    const keyPath = join(dir, 'device-signing-key.enc')
    const newStore = makePrefixedSecretStore('NEW:')
    const old = new OwnerCommandSigner({
      filePath: keyPath,
      secretStore: makePrefixedSecretStore('OLD:')
    })
    await old.ensurePersisted()
    const oldCiphertext = readFileSync(keyPath, 'utf8')
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const signer = new OwnerCommandSigner({ filePath: keyPath, secretStore: newStore })
      await signer.replaceUnreadableKey()
      const hostKeyId = signer.getOrCreateBotHostKeyId()
      expect(hostKeyId).not.toBe(old.getOrCreateBotHostKeyId())
      const backups = readdirSync(dir).filter((name) => name.endsWith('.unreadable.bak'))
      expect(backups).toHaveLength(1)
      expect(readFileSync(join(dir, backups[0]!), 'utf8')).toBe(oldCiphertext)
      if (process.platform !== 'win32') {
        expect(statSync(join(dir, backups[0]!)).mode & 0o777).toBe(0o600)
        expect(statSync(keyPath).mode & 0o777).toBe(0o600)
      }
      const logged = JSON.stringify(warnSpy.mock.calls)
      expect(logged).toContain('device_signing_key_replaced')
      expect(logged).not.toContain(oldCiphertext.trim())
      expect(logged).not.toContain('privateKeySeedHex')

      // A readable key is never replaced, even when asked.
      const restarted = new OwnerCommandSigner({ filePath: keyPath, secretStore: newStore })
      await restarted.replaceUnreadableKey()
      expect(restarted.getOrCreateBotHostKeyId()).toBe(hostKeyId)
      expect(readdirSync(dir)).toHaveLength(2)
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('refuses to replace a key while secure storage is unavailable or cannot read back', async () => {
    const dir = makeTempDir('kp-key-fail-closed-')
    const keyPath = join(dir, 'device-signing-key.enc')
    const originalContent = 'ss1:c2VhbGVkLWtleQ==\n'
    writeFileSync(keyPath, originalContent, { mode: 0o600 })

    // 1. SecretStore unavailable: fail closed, keep original file intact.
    const unavailableSigner = new OwnerCommandSigner({
      filePath: keyPath,
      secretStore: makePrefixedSecretStore('KEY:', false)
    })
    for (const attempt of ['ensurePersisted', 'replaceUnreadableKey'] as const) {
      await expect(unavailableSigner[attempt]()).rejects.toMatchObject({
        name: 'OwnerCommandSigningKeyError',
        code: 'secret_store_unavailable'
      })
    }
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
    await expect(brokenSigner.replaceUnreadableKey()).rejects.toMatchObject({
      code: 'secret_store_unavailable'
    })
    expect(readFileSync(keyPath, 'utf8')).toBe(originalContent)
    expect(readdirSync(dir).filter((name) => name.endsWith('.unreadable.bak'))).toHaveLength(0)
  })
})
