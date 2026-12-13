import { generateKeyPairSync } from 'node:crypto'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createGlobalSettingsFixture } from '../../shared/settings/global-settings-test-fixture'
import { resolveHostOwnedSetting } from '../../shared/settings/host-owned-settings'
import { isRequireSignedOwnerRunsEnabled } from '../../shared/settings/require-signed-owner-runs'
import { SECURITY_DEVICE_AUTHORITY_METHODS } from '../runtime/rpc/methods/security/device-authority-methods'
import { OwnerCommandSigner, _setDesktopOwnerCommandSignerForTests } from './owner-command-signer'
import { OwnerCommandVerifier, desktopOwnerCommandVerifier } from './owner-command-verifier'
import {
  OwnerDeviceAuthorityStore,
  _setDesktopOwnerDeviceAuthorityStoreForTests
} from './owner-device-authority-store'
import { flushPendingAtomicPrivateWrites } from './owner-command-signer-storage'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeRawPublicKeyBase64(): {
  publicKeyBase64: string
  privateKey: ReturnType<typeof generateKeyPairSync>['privateKey']
} {
  const pair = generateKeyPairSync('ed25519')
  const spki = pair.publicKey.export({ format: 'der', type: 'spki' })
  return {
    publicKeyBase64: Buffer.from(spki.subarray(-32)).toString('base64'),
    privateKey: pair.privateKey
  }
}

afterEach(async () => {
  await flushPendingAtomicPrivateWrites()
  _setDesktopOwnerDeviceAuthorityStoreForTests(null)
  _setDesktopOwnerCommandSignerForTests(null)
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('OwnerDeviceAuthorityStore & strict Tailnet-Lock rollout policy', () => {
  it('auto-pins local desktop key with 0o600 persistence, immediately blocks revoked devices, and preserves revocations across reloads', async () => {
    const dir = makeTempDir('kp-authority-')
    const filePath = join(dir, 'owner-device-authority.json')
    let nowSec = 1_750_001_000

    const desktopSigner = new OwnerCommandSigner({
      filePath: join(dir, 'desktop-key.enc'),
      deviceId: 'dev-desktop-host',
      secretStore: null,
      nowUnixSecs: () => nowSec
    })
    const iphoneSigner = new OwnerCommandSigner({
      filePath: join(dir, 'iphone-key.enc'),
      deviceId: 'dev-iphone-16pro',
      secretStore: null,
      nowUnixSecs: () => nowSec
    })

    const desktopInfo = desktopSigner.getOrCreateDeviceSigningKeyInfo()
    const iphoneInfo = iphoneSigner.getOrCreateDeviceSigningKeyInfo()

    const store = new OwnerDeviceAuthorityStore({
      filePath,
      nowUnixSecs: () => nowSec,
      initialAccountId: 'acct-owner-1',
      localDevice: {
        deviceId: desktopInfo.deviceId,
        ed25519Pub: desktopInfo.publicKey,
        label: 'Work MacBook'
      }
    })

    await store.flush()
    if (process.platform !== 'win32') {
      expect(statSync(filePath).mode & 0o777).toBe(0o600)
    }

    // Local desktop key was auto-pinned on initialization.
    expect(store.getActivePinnedKeys('acct-owner-1')).toEqual({
      'dev-desktop-host': desktopInfo.publicKey
    })

    // Pin owner's iPhone key.
    store.pinOwnerDeviceKey({
      accountId: 'acct-owner-1',
      deviceId: iphoneInfo.deviceId,
      ed25519Pub: iphoneInfo.publicKey,
      label: 'Owner iPhone'
    })

    const verifier = new OwnerCommandVerifier({
      authorityStore: store,
      nowUnixSecs: () => nowSec + 5
    })

    // Signed run from pinned iPhone passes verification.
    const iphoneRun1 = iphoneSigner.signOwnerCommand({
      accountId: 'acct-owner-1',
      conversationId: 'conv-1',
      botId: 'bot-1',
      promptOrPayload: '@bot-1 check builds',
      nowUnixSecs: nowSec,
      nonce: 'nonce-iphone-1'
    })
    expect(
      verifier.verifyClaimedAgentRun(
        {
          owner_account_id: 'acct-owner-1',
          conversation_id: 'conv-1',
          bot_id: 'bot-1',
          frozen_identity: { is_owner_request: true },
          owner_command_signature: iphoneRun1.wire
        },
        '@bot-1 check builds'
      )
    ).toMatchObject({ ok: true, verified: true, signerDeviceId: 'dev-iphone-16pro' })

    // Revoking iPhone immediately fails subsequent runs from that device!
    nowSec += 10
    const revoked = store.revokeOwnerDeviceKey('dev-iphone-16pro', 'acct-owner-1')
    expect(revoked?.revokedAt).toBe(nowSec)
    expect(store.getActivePinnedKeys('acct-owner-1')).toEqual({
      'dev-desktop-host': desktopInfo.publicKey
    })

    const iphoneRun2 = iphoneSigner.signOwnerCommand({
      accountId: 'acct-owner-1',
      conversationId: 'conv-1',
      botId: 'bot-1',
      promptOrPayload: '@bot-1 run deploy',
      nowUnixSecs: nowSec,
      nonce: 'nonce-iphone-2'
    })
    expect(
      verifier.verifyClaimedAgentRun(
        {
          owner_account_id: 'acct-owner-1',
          conversation_id: 'conv-1',
          bot_id: 'bot-1',
          frozen_identity: { is_owner_request: true },
          owner_command_signature: iphoneRun2.wire
        },
        '@bot-1 run deploy'
      )
    ).toMatchObject({
      ok: false,
      code: 'unpinned_device',
      message: expect.stringContaining('revoked')
    })

    // Reloading from disk preserves both active pins and revocations, and never auto-unrevokes.
    store.revokeOwnerDeviceKey('dev-desktop-host', 'acct-owner-1')
    await store.flush()
    const reloaded = new OwnerDeviceAuthorityStore({
      filePath,
      nowUnixSecs: () => nowSec + 20,
      initialAccountId: 'acct-owner-1',
      localDevice: {
        deviceId: desktopInfo.deviceId,
        ed25519Pub: desktopInfo.publicKey
      }
    })
    expect(reloaded.getActivePinnedKeys('acct-owner-1')).toEqual({})
    expect(reloaded.listPinnedOwnerDevices('acct-owner-1')).toHaveLength(2)
  })

  it('defaults requireSignedOwnerRuns to false and enforces fail-closed mode when true while always rejecting invalid signatures', () => {
    expect(createGlobalSettingsFixture().requireSignedOwnerRuns).toBe(false)
    expect(resolveHostOwnedSetting({}, 'requireSignedOwnerRuns')).toBe(false)
    expect(
      resolveHostOwnedSetting({ requireSignedOwnerRuns: true }, 'requireSignedOwnerRuns')
    ).toBe(true)
    expect(isRequireSignedOwnerRunsEnabled({ requireSignedOwnerRuns: false })).toBe(false)
    expect(isRequireSignedOwnerRunsEnabled({ requireSignedOwnerRuns: true })).toBe(true)

    const dir = makeTempDir('kp-rollout-')
    const nowSec = 1_750_002_000
    const signer = new OwnerCommandSigner({
      filePath: join(dir, 'key.enc'),
      deviceId: 'dev-owner',
      secretStore: null,
      nowUnixSecs: () => nowSec
    })
    const keyInfo = signer.getOrCreateDeviceSigningKeyInfo()
    const verifier = new OwnerCommandVerifier({
      initialPinnedKeys: { [keyInfo.deviceId]: keyInfo.publicKey },
      nowUnixSecs: () => nowSec + 5
    })

    const unsignedRun = {
      owner_account_id: 'acct-rollout',
      conversation_id: 'conv-rollout',
      bot_id: 'bot-rollout',
      frozen_identity: { is_owner_request: true },
      owner_command_signature: null
    }
    expect(
      verifier.verifyClaimedAgentRun(unsignedRun, 'hello', { requireSignedOwnerRuns: false })
    ).toEqual({ ok: true, verified: false, reason: 'unsigned_allowed' })
    expect(
      verifier.verifyClaimedAgentRun(unsignedRun, 'hello', { requireSignedOwnerRuns: true })
    ).toMatchObject({ ok: false, code: 'unsigned_owner_run' })

    // Even when requireSignedOwnerRuns is false, an invalid signature is strictly rejected!
    const badSig = signer.signOwnerCommand({
      accountId: 'acct-rollout',
      conversationId: 'conv-rollout',
      botId: 'bot-rollout',
      promptOrPayload: 'original',
      nowUnixSecs: nowSec,
      nonce: 'nonce-bad-1'
    })
    expect(
      verifier.verifyClaimedAgentRun(
        {
          ...unsignedRun,
          owner_command_signature: { ...badSig.wire, signature: '00'.repeat(64) }
        },
        'original',
        { requireSignedOwnerRuns: false }
      )
    ).toMatchObject({ ok: false, code: 'invalid_signature' })
  })

  it('exposes owner-only security.deviceAuthority.list / pin / revoke RPC methods wired to desktopOwnerCommandVerifier', async () => {
    const dir = makeTempDir('kp-authority-rpc-')
    const nowSec = 1_750_003_000
    const store = new OwnerDeviceAuthorityStore({
      filePath: join(dir, 'owner-device-authority.json'),
      nowUnixSecs: () => nowSec,
      autoPinLocalDevice: false
    })
    _setDesktopOwnerDeviceAuthorityStoreForTests(store)
    _setDesktopOwnerCommandSignerForTests(
      new OwnerCommandSigner({
        filePath: join(dir, 'local-desktop-key.enc'),
        deviceId: 'dev-desktop-rpc',
        secretStore: null,
        nowUnixSecs: () => nowSec
      })
    )

    const byName = new Map(SECURITY_DEVICE_AUTHORITY_METHODS.map((m) => [m.name, m]))
    for (const name of [
      'security.deviceAuthority.list',
      'security.deviceAuthority.pin',
      'security.deviceAuthority.revoke'
    ] as const) {
      const method = byName.get(name)
      expect(method).toBeDefined()
      expect(method!.permission).toBe('pairing-admin')
      expect(method!.share).toBe('not-shared')
    }

    const iphoneSigner = new OwnerCommandSigner({
      filePath: join(dir, 'iphone-rpc-key.enc'),
      deviceId: 'dev-iphone-qr',
      secretStore: null,
      nowUnixSecs: () => nowSec
    })
    const iphoneInfo = iphoneSigner.getOrCreateDeviceSigningKeyInfo()
    const { publicKeyBase64: secondKey } = makeRawPublicKeyBase64()

    const pinHandler = byName.get('security.deviceAuthority.pin')!.handler as (
      params: { accountId?: string; deviceId: string; ed25519Pub: string; label?: string },
      ctx: unknown
    ) => Promise<{ device: { deviceId: string }; activePinnedKeys: Record<string, string> }>
    const listHandler = byName.get('security.deviceAuthority.list')!.handler as (
      params: { accountId?: string },
      ctx: unknown
    ) => {
      pinnedDevices: { deviceId: string; revokedAt?: number }[]
      activePinnedKeys: Record<string, string>
    }
    const revokeHandler = byName.get('security.deviceAuthority.revoke')!.handler as (
      params: { accountId?: string; deviceId: string },
      ctx: unknown
    ) => Promise<{ revoked: boolean; activePinnedKeys: Record<string, string> }>

    const pinned = await pinHandler(
      {
        accountId: 'acct-rpc',
        deviceId: iphoneInfo.deviceId,
        ed25519Pub: iphoneInfo.publicKey,
        label: 'Paired iPhone'
      },
      {}
    )
    expect(pinned.device.deviceId).toBe('dev-iphone-qr')
    await pinHandler(
      { accountId: 'acct-rpc', deviceId: 'dev-ipad-qr', ed25519Pub: secondKey, label: 'iPad' },
      {}
    )

    const listed = listHandler({ accountId: 'acct-rpc' }, {})
    expect(listed.pinnedDevices.map((d) => d.deviceId).sort()).toEqual([
      'dev-ipad-qr',
      'dev-iphone-qr'
    ])

    // desktopOwnerCommandVerifier uses the same authority store automatically.
    const signedRun = iphoneSigner.signOwnerCommand({
      accountId: 'acct-rpc',
      conversationId: 'conv-rpc',
      botId: 'bot-rpc',
      promptOrPayload: '@bot-rpc status',
      nowUnixSecs: nowSec,
      nonce: 'nonce-rpc-1'
    })
    expect(
      desktopOwnerCommandVerifier.verifyClaimedAgentRun(
        {
          owner_account_id: 'acct-rpc',
          conversation_id: 'conv-rpc',
          bot_id: 'bot-rpc',
          frozen_identity: { is_owner_request: true },
          owner_command_signature: signedRun.wire
        },
        '@bot-rpc status',
        { nowUnixSecs: nowSec + 5 }
      )
    ).toMatchObject({ ok: true, verified: true })

    // Revoking via RPC immediately invalidates subsequent runs on desktopOwnerCommandVerifier.
    const revoked = await revokeHandler({ accountId: 'acct-rpc', deviceId: 'dev-iphone-qr' }, {})
    expect(revoked.revoked).toBe(true)
    expect(revoked.activePinnedKeys).toEqual({ 'dev-ipad-qr': secondKey })

    const signedRunAfterRevoke = iphoneSigner.signOwnerCommand({
      accountId: 'acct-rpc',
      conversationId: 'conv-rpc',
      botId: 'bot-rpc',
      promptOrPayload: '@bot-rpc status again',
      nowUnixSecs: nowSec + 10,
      nonce: 'nonce-rpc-2'
    })
    expect(
      desktopOwnerCommandVerifier.verifyClaimedAgentRun(
        {
          owner_account_id: 'acct-rpc',
          conversation_id: 'conv-rpc',
          bot_id: 'bot-rpc',
          frozen_identity: { is_owner_request: true },
          owner_command_signature: signedRunAfterRevoke.wire
        },
        '@bot-rpc status again',
        { nowUnixSecs: nowSec + 12 }
      )
    ).toMatchObject({ ok: false, code: 'unpinned_device' })
  })
})
