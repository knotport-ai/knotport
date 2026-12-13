import { execFileSync } from 'node:child_process'
import { verify as cryptoVerify } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { BotId, ClientMessageId, ConversationId } from '../../shared/conversations/chat-view'
import { OwnerCommandSignatureWire } from '../../shared/conversations/agent-run-wire'
import type { AccountId } from '../../shared/conversations/people'
import { ChatRequestError, chatSyncClient } from '../people/chat/chat-sync-client'
import {
  resolveKnotportGuardBinary,
  verifyOwnerCommandSignatureWithGuard
} from './knotport-guard-bridge'
import {
  OWNER_COMMAND_SIGNATURE_VERSION,
  buildOwnerCommandCanonicalPayload,
  parseEd25519PublicKey,
  signOwnerCommandEnvelope
} from './owner-command-crypto'
import {
  OwnerCommandSigner,
  OwnerCommandSigningKeyError,
  type SigningSecretStore
} from './owner-command-signer'
import { OwnerCommandVerifier } from './owner-command-verifier'
import { verifyLocalRuntimeOwnerProof } from './local-runtime-owner-proof'
import { OwnerDeviceAuthorityStore } from './owner-device-authority-store'
import { flushPendingAtomicPrivateWrites } from './owner-command-signer-storage'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeMockSecretStore(available = true): SigningSecretStore {
  const prefix = Buffer.from('MOCK_SAFE_STORAGE:')
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plainText: string) => Buffer.concat([prefix, Buffer.from(plainText, 'utf8')]),
    decryptString: (cipher: Buffer) => {
      if (!cipher.subarray(0, prefix.length).equals(prefix)) {
        throw new Error('corrupted mock ciphertext')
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

describe('OwnerCommandSigner & knotport-owner-cmd/v1 cross-platform signing', () => {
  it('proves a fresh local runtime incarnation only with the admitted original key', async () => {
    const dir = makeTempDir('kp-canonical-runtime-proof-')
    const original = new OwnerCommandSigner({
      filePath: join(dir, 'original.enc'),
      secretStore: makeMockSecretStore()
    })
    const other = new OwnerCommandSigner({
      filePath: join(dir, 'other.enc'),
      secretStore: makeMockSecretStore()
    })
    const nonce = 'f0'.repeat(32)
    const source = { sourceId: 'original-store', runtimeId: 'runtime-original' }
    await original.ensurePersisted()
    await other.ensurePersisted()
    const originalPin = original.getOrCreateBotHostKeyId()
    expect(original.proveLocalRuntimeOwner(nonce, source)).toBeNull()
    await original.requireBotHostKey(originalPin)
    const proof = original.proveLocalRuntimeOwner(nonce, source)!
    expect(verifyLocalRuntimeOwnerProof(nonce, originalPin, source.runtimeId, proof)).toBe(true)
    expect(
      verifyLocalRuntimeOwnerProof('e0'.repeat(32), originalPin, source.runtimeId, proof)
    ).toBe(false)
    expect(verifyLocalRuntimeOwnerProof(nonce, originalPin, 'second-runtime', proof)).toBe(false)
    expect(
      verifyLocalRuntimeOwnerProof(nonce, other.getOrCreateBotHostKeyId(), source.runtimeId, proof)
    ).toBe(false)
    expect(
      verifyLocalRuntimeOwnerProof(nonce, originalPin, source.runtimeId, {
        ...proof,
        sourceId: 'second-store'
      })
    ).toBe(false)
  })

  it('requires the original persisted installation key without adopting the legacy key', async () => {
    const dir = makeTempDir('kp-canonical-bot-host-')
    const legacyFilePath = join(dir, 'legacy-key.enc')
    const filePath = join(dir, 'installation-key.enc')
    const secretStore = makeMockSecretStore()
    const legacy = new OwnerCommandSigner({ filePath: legacyFilePath, secretStore })
    await legacy.ensurePersisted()
    const signer = new OwnerCommandSigner({ filePath, legacyFilePath, secretStore })

    await expect(signer.requireBotHostKey(legacy.getOrCreateBotHostKeyId())).rejects.toThrow(
      'The installation signing key is missing'
    )
    expect(() => statSync(filePath)).toThrow(/ENOENT/)

    const original = new OwnerCommandSigner({ filePath, secretStore })
    await original.ensurePersisted()
    await expect(signer.requireBotHostKey(legacy.getOrCreateBotHostKeyId())).rejects.toThrow(
      'The Bot host key does not match this installation'
    )
    await expect(
      signer.requireBotHostKey(original.getOrCreateBotHostKeyId())
    ).resolves.toBeUndefined()
  })

  it('cannot restore a canonical key from an async unseal after the signer is cleared', async () => {
    const baseStore = makeMockSecretStore()
    const unsealing = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const signer = new OwnerCommandSigner({
      filePath: join(makeTempDir('kp-canonical-unseal-'), 'key.enc'),
      secretStore: {
        ...baseStore,
        decryptString: () => {
          throw new Error('The canonical path must use async unsealing')
        },
        async decryptElectronStringAsync(cipher) {
          unsealing.resolve()
          await release.promise
          return baseStore.decryptString(cipher)
        }
      }
    })
    await signer.ensurePersisted()
    const pin = signer.getOrCreateBotHostKeyId()
    const pending = expect(signer.requireBotHostKey(pin)).rejects.toThrow()
    await unsealing.promise
    signer.clearCache()
    release.resolve()
    await pending
    expect(signer.canonicalBotHostKeyId()).toBeNull()
    await expect(signer.requireBotHostKey(pin)).resolves.toBeUndefined()
    expect(signer.canonicalBotHostKeyId()).toBe(pin)
  })

  it('requires the sealed installation file for canonical authority', async () => {
    const dir = makeTempDir('kp-canonical-bot-host-sealing-')
    const filePath = join(dir, 'installation-key.enc')
    const original = new OwnerCommandSigner({ filePath, secretStore: null })
    await original.ensurePersisted()
    await expect(original.requireBotHostKey(original.getOrCreateBotHostKeyId())).rejects.toThrow(
      'The original installation signing key must use secure storage'
    )

    if (process.platform !== 'win32') {
      const linked = join(dir, 'linked-key.enc')
      symlinkSync(filePath, linked)
      const other = new OwnerCommandSigner({ filePath: linked, secretStore: null })
      await expect(other.requireBotHostKey(original.getOrCreateBotHostKeyId())).rejects.toThrow(
        'The installation signing key must be an original file'
      )
    }
  })

  it('persists a sealed 0o600 Ed25519 device signing key, reloads identically, and fails closed without SecretStore', async () => {
    const dir = makeTempDir('kp-owner-signer-')
    const keyPath = join(dir, 'device-signing-key.enc')
    const secretStore = makeMockSecretStore(true)

    const signerA = new OwnerCommandSigner({
      filePath: keyPath,
      deviceId: 'dev-macbook-primary',
      secretStore,
      nowUnixSecs: () => 1_750_000_000
    })
    const pubA = signerA.getOrCreateDeviceSigningPublicKey()
    const infoA = signerA.getOrCreateDeviceSigningKeyInfo()
    expect(Buffer.from(pubA, 'base64')).toHaveLength(32)
    expect(infoA.publicKeyHex).toHaveLength(64)
    expect(infoA.deviceId).toBe('dev-macbook-primary')
    await signerA.flush()

    const onDisk = readFileSync(keyPath, 'utf8')
    expect(onDisk.startsWith('ss1:')).toBe(true)
    expect(onDisk).not.toContain('privateKeySeedHex')

    if (process.platform !== 'win32') {
      expect(statSync(keyPath).mode & 0o777).toBe(0o600)
    }

    // Fresh instance reloads the exact same keypair.
    const signerB = new OwnerCommandSigner({ filePath: keyPath, secretStore })
    expect(signerB.getOrCreateDeviceSigningPublicKey()).toBe(pubA)
    expect(signerB.getOrCreateDeviceSigningKeyInfo().deviceId).toBe('dev-macbook-primary')

    // Missing SecretStore fails closed instead of silently rotating away the sealed key.
    const unavailableSigner = new OwnerCommandSigner({
      filePath: keyPath,
      secretStore: makeMockSecretStore(false)
    })
    expect(() => unavailableSigner.getOrCreateDeviceSigningPublicKey()).toThrow(
      OwnerCommandSigningKeyError
    )
  })

  it('matches cross-platform Node/Rust/Swift CryptoKit golden test vectors byte-for-byte', () => {
    const seedHex = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60'
    const expectedPubHex = 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a'
    const expectedPubB64 = '11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo='
    const expectedPayloadSha256 = 'd5de671410e36f11591b79787384283c78854be50e6a5df56f1c535718c78dbf'
    const expectedNodeSigHex =
      'a177ff765f1e00593389bd3823381600ee189f9a9467cef8ca842dbfd4af89b1f494bd30f80c214d276c198f360a5a62cd9857e1fa2dee7b1971e2f72e01e301'
    const verifiedSwiftCryptoKitSigHex =
      'ae41702e4a6476ff5c3b8f82054987b029389bbdb804fd44c24533eb5b96726e7a1ee58844432ab4259bf647ede944d404f9175a6155952640dfce33a0a09407'

    const input = {
      accountId: 'acct_owner_golden_01',
      signerDeviceId: 'dev_iphone_golden_01',
      conversationId: '33333333-3333-4333-8333-333333333333',
      botId: 'bot_alpha_golden',
      signedAtUnixSecs: 1_750_000_000,
      nonce: '0123456789abcdef0123456789abcdef',
      canonicalPayload: '@bot_alpha_golden deploy release 1.4.214'
    }

    const { canonicalBytes, payloadSha256 } = buildOwnerCommandCanonicalPayload(input)
    expect(payloadSha256).toBe(expectedPayloadSha256)
    expect(canonicalBytes.toString('utf8')).toBe(
      [
        OWNER_COMMAND_SIGNATURE_VERSION,
        'acct_owner_golden_01',
        'dev_iphone_golden_01',
        '33333333-3333-4333-8333-333333333333',
        'bot_alpha_golden',
        '1750000000',
        '0123456789abcdef0123456789abcdef',
        expectedPayloadSha256
      ].join('\0')
    )

    const envelope = signOwnerCommandEnvelope(input, seedHex)
    expect(envelope.signature).toBe(expectedNodeSigHex)

    // Verify deterministic Node/Rust golden signature AND Swift CryptoKit hedged signature.
    const verifier = new OwnerCommandVerifier({
      nowUnixSecs: () => 1_750_000_005,
      initialPinnedKeys: { dev_iphone_golden_01: expectedPubB64 }
    })
    expect(verifier.verifyEnvelope(envelope)).toMatchObject({
      ok: true,
      verified: true,
      signerDeviceId: 'dev_iphone_golden_01',
      payloadSha256: expectedPayloadSha256
    })

    const swiftVerifier = new OwnerCommandVerifier({
      nowUnixSecs: () => 1_750_000_005,
      initialPinnedKeys: { dev_iphone_golden_01: expectedPubHex }
    })
    expect(
      swiftVerifier.verifyEnvelope({
        ...input,
        version: OWNER_COMMAND_SIGNATURE_VERSION,
        payloadSha256: expectedPayloadSha256,
        signature: verifiedSwiftCryptoKitSigHex
      })
    ).toMatchObject({
      ok: true,
      verified: true,
      signerDeviceId: 'dev_iphone_golden_01'
    })
  })

  it('verifies Desktop-signed commands across OwnerCommandVerifier, guard bridge, and knotport-guard CLI, and rejects tampering/replays', () => {
    const dir = makeTempDir('kp-owner-e2e-')
    const keyPath = join(dir, 'device-signing-key.enc')
    const authorityPath = join(dir, 'owner-device-authority.json')
    const nowSec = 1_750_000_100

    const signer = new OwnerCommandSigner({
      filePath: keyPath,
      deviceId: 'dev-desktop-e2e',
      secretStore: makeMockSecretStore(true),
      nowUnixSecs: () => nowSec
    })
    const keyInfo = signer.getOrCreateDeviceSigningKeyInfo()
    const authority = new OwnerDeviceAuthorityStore({
      filePath: authorityPath,
      nowUnixSecs: () => nowSec,
      initialAccountId: 'acct-owner-e2e',
      localDevice: {
        deviceId: keyInfo.deviceId,
        ed25519Pub: keyInfo.publicKey,
        label: 'Test MacBook'
      }
    })
    const verifier = new OwnerCommandVerifier({
      authorityStore: authority,
      nowUnixSecs: () => nowSec + 5
    })

    const signed = signer.signOwnerCommand({
      accountId: 'acct-owner-e2e',
      conversationId: 'conv-e2e-1',
      botId: 'bot-alpha',
      promptOrPayload: '@bot-alpha run security audit',
      nowUnixSecs: nowSec,
      nonce: 'nonce-e2e-001'
    })

    // 1. OwnerCommandVerifier accepts the exact signed claimed run.
    const claimedBase = {
      owner_account_id: 'acct-owner-e2e',
      conversation_id: 'conv-e2e-1',
      bot_id: 'bot-alpha',
      frozen_identity: { is_owner_request: true },
      owner_command_signature: signed.wire
    }
    expect(
      verifier.verifyClaimedAgentRun(claimedBase, '@bot-alpha run security audit')
    ).toMatchObject({
      ok: true,
      verified: true,
      signerDeviceId: 'dev-desktop-e2e',
      payloadSha256: signed.payloadSha256
    })

    // 2. Replaying the exact same nonce is rejected.
    expect(
      verifier.verifyClaimedAgentRun(claimedBase, '@bot-alpha run security audit')
    ).toMatchObject({
      ok: false,
      code: 'replay_detected'
    })

    // 3. Guard bridge agrees on a fresh signed envelope.
    const signed2 = signer.signOwnerCommand({
      accountId: 'acct-owner-e2e',
      conversationId: 'conv-e2e-1',
      botId: 'bot-alpha',
      promptOrPayload: '@bot-alpha check deploy status',
      nowUnixSecs: nowSec,
      nonce: 'nonce-e2e-002'
    })
    expect(
      verifyOwnerCommandSignatureWithGuard(
        {
          version: signed2.version,
          accountId: signed2.accountId,
          signerDeviceId: signed2.signerDeviceId,
          conversationId: signed2.conversationId,
          botId: signed2.botId,
          signedAtUnixSecs: signed2.signedAt,
          nonce: signed2.nonce,
          payloadSha256: signed2.payloadSha256,
          canonicalPayload: '@bot-alpha check deploy status',
          signature: signed2.signature
        },
        { [keyInfo.deviceId]: keyInfo.publicKey },
        { nowUnixSecs: nowSec + 5 }
      )
    ).toMatchObject({ ok: true, verified: true })

    // 4. Tampering with botId, conversationId, or prompt fails verification.
    const signed3 = signer.signOwnerCommand({
      accountId: 'acct-owner-e2e',
      conversationId: 'conv-e2e-1',
      botId: 'bot-alpha',
      promptOrPayload: 'original safe prompt',
      nowUnixSecs: nowSec,
      nonce: 'nonce-e2e-003'
    })
    expect(
      verifier.verifyClaimedAgentRun(
        {
          ...claimedBase,
          bot_id: 'bot-beta',
          owner_command_signature: { ...signed3.wire, bot_id: undefined }
        },
        'original safe prompt'
      )
    ).toMatchObject({ ok: false, code: 'invalid_signature' })

    expect(
      verifier.verifyClaimedAgentRun(
        {
          ...claimedBase,
          conversation_id: 'conv-other',
          owner_command_signature: { ...signed3.wire, conversation_id: undefined }
        },
        'original safe prompt'
      )
    ).toMatchObject({ ok: false, code: 'invalid_signature' })

    expect(
      verifier.verifyClaimedAgentRun(
        { ...claimedBase, owner_command_signature: signed3.wire },
        'tampered malicious prompt'
      )
    ).toMatchObject({ ok: false, code: 'payload_hash_mismatch' })

    // 5. Same keypair signs knotport-guard verify-device-sig format cleanly (and invokes binary if compiled).
    const guardCmd = signer.signGuardRemoteCommand({
      commandId: 'cmd-e2e-1',
      accountId: 'acct-owner-e2e',
      timestamp: nowSec,
      nonce: 'nonce-guard-001',
      payload: '@bot-alpha run security audit'
    })
    const guardCanonical = Buffer.from(
      `v1\0${guardCmd.command_id}\0${guardCmd.account_id}\0${guardCmd.signer_device_id}\0${guardCmd.timestamp}\0${guardCmd.nonce}\0${signed.payloadSha256}`,
      'utf8'
    )
    expect(
      cryptoVerify(
        null,
        guardCanonical,
        parseEd25519PublicKey(keyInfo.publicKeyHex),
        Buffer.from(guardCmd.signature, 'hex')
      )
    ).toBe(true)

    const guardBin = resolveKnotportGuardBinary()
    if (guardBin) {
      const stdout = execFileSync(
        guardBin,
        [
          'verify-device-sig',
          '--command-json',
          JSON.stringify(guardCmd),
          '--pinned-keys-json',
          JSON.stringify({ [keyInfo.deviceId]: keyInfo.publicKeyHex }),
          '--now',
          String(nowSec + 5)
        ],
        { encoding: 'utf8' }
      )
      expect(JSON.parse(stdout)).toMatchObject({ valid: true, signer_device_id: keyInfo.deviceId })
    }
  })

  it('automatically attaches verifiable owner_command_signature on remote bot mentions and delegations in chatSyncClient', async () => {
    const dir = makeTempDir('kp-chat-sign-')
    const nowSec = 1_750_000_200
    const signer = new OwnerCommandSigner({
      filePath: join(dir, 'device-signing-key.enc'),
      deviceId: 'dev-desktop-chat',
      secretStore: makeMockSecretStore(true),
      nowUnixSecs: () => nowSec
    })
    const keyInfo = signer.getOrCreateDeviceSigningKeyInfo()
    const verifier = new OwnerCommandVerifier({
      initialPinnedKeys: { [keyInfo.deviceId]: keyInfo.publicKey },
      nowUnixSecs: () => nowSec + 2
    })

    const capturedBodies: { path: string; body: Record<string, unknown> }[] = []
    const client = chatSyncClient(
      async (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input.toString())
        const parsedBody = init?.body
          ? (JSON.parse(String(init.body)) as Record<string, unknown>)
          : {}
        capturedBodies.push({ path: url.pathname, body: parsedBody })

        if (url.pathname.endsWith('/delegations')) {
          return new Response(
            JSON.stringify({
              delegation: {
                delegation_id: '55555555-5555-4555-8555-555555555555',
                conversation_id: '33333333-3333-4333-8333-333333333333',
                origin_message_id: '44444444-4444-4444-8444-444444444444',
                parent_delegation_id: null,
                client_operation_id: parsedBody.client_operation_id,
                from_kind: 'person',
                from_account_id: 'acct-owner-chat',
                from_bot_id: null,
                to_kind: 'bot',
                to_account_id: 'acct-owner-chat',
                to_bot_id: 'bot-remote',
                passed_from_bot_id: null,
                purpose: 'handoff',
                subject: 'Ship v2',
                details: 'Check staging logs first',
                pass_to_owner: false,
                state: 'requested',
                resume_to: null,
                question_text: null,
                question_asker_kind: null,
                question_asker_id: null,
                result_text: null,
                result_attachment_ids: [],
                decline_reason: null,
                version: 1,
                created_at: '2026-12-09T00:00:00Z',
                updated_at: '2026-12-09T00:00:00Z',
                settled_at: null
              },
              message: {
                id: '44444444-4444-4444-8444-444444444444',
                conversation_id: '33333333-3333-4333-8333-333333333333',
                conversation_sequence: 2,
                client_message_id: '22222222-2222-4222-8222-222222222222',
                sender_account_id: 'acct-owner-chat',
                sender_kind: 'person',
                sender_bot_id: null,
                kind: 'text',
                body: 'Ship v2',
                body_format: 'plain',
                reply_to_message_id: null,
                mentions: [],
                metadata: {},
                version: 1,
                created_at: '2026-12-09T00:00:00Z',
                edited_at: null,
                deleted_at: null
              },
              event: {
                event_id: '88888888-8888-4888-8888-888888888888',
                delegation_id: '55555555-5555-4555-8555-555555555555',
                client_operation_id: parsedBody.client_operation_id,
                actor_kind: 'person',
                actor_account_id: 'acct-owner-chat',
                actor_bot_id: null,
                event_kind: 'created',
                from_state: null,
                to_state: 'requested',
                payload: {},
                created_at: '2026-12-09T00:00:00Z'
              }
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }

        return new Response(
          JSON.stringify({
            message: {
              id: '44444444-4444-4444-8444-444444444444',
              conversation_id: '33333333-3333-4333-8333-333333333333',
              conversation_sequence: 1,
              client_message_id: parsedBody.client_message_id,
              sender_account_id: 'acct-owner-chat',
              sender_kind: parsedBody.kind === 'bot_reply' ? 'bot' : 'person',
              sender_bot_id: parsedBody.sender_bot_id ?? null,
              kind: parsedBody.kind ?? 'text',
              body: parsedBody.body,
              body_format: 'plain',
              reply_to_message_id: null,
              mentions: parsedBody.mentions ?? [],
              metadata: parsedBody.metadata ?? {},
              version: 1,
              created_at: '2026-12-09T00:00:00Z',
              edited_at: null,
              deleted_at: null
            }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      },
      {
        ownerCommandSigner: signer,
        getAccountId: () => 'acct-owner-chat'
      }
    )

    const auth = { baseUrl: 'https://cloud.knotport.test', accessToken: 'tok-test' }
    const convId = '33333333-3333-4333-8333-333333333333' as ConversationId

    // 1. Mentioning a bot attaches a valid owner_command_signature.
    await client.sendMessage(auth, {
      conversationId: convId,
      clientMessageId: '11111111-1111-4111-8111-111111111111' as ClientMessageId,
      body: '@bot-remote summarize PR #42',
      mentions: [{ kind: 'bot', bot_id: 'bot-remote' as BotId }]
    })
    const mentionSig = capturedBodies[0]!.body.owner_command_signature as Parameters<
      OwnerCommandVerifier['verifyClaimedAgentRun']
    >[0]['owner_command_signature']
    expect(mentionSig).toBeDefined()
    expect(mentionSig).toMatchObject({
      signer_device_id: 'dev-desktop-chat',
      signer_ed25519_pub: keyInfo.publicKey,
      signed_payload: '@bot-remote summarize PR #42',
      signed_at: nowSec,
      signed_at_unix_secs: nowSec
    })
    expect(typeof mentionSig?.nonce).toBe('string')
    expect(typeof mentionSig?.signature).toBe('string')
    expect(
      verifier.verifyClaimedAgentRun(
        {
          owner_account_id: 'acct-owner-chat',
          conversation_id: convId,
          bot_id: 'bot-remote',
          frozen_identity: { is_owner_request: true },
          owner_command_signature: mentionSig
        },
        '@bot-remote summarize PR #42'
      )
    ).toMatchObject({ ok: true, verified: true, signerDeviceId: 'dev-desktop-chat' })

    // 2. Delegating to a bot attaches a valid owner_command_signature.
    await client.createDelegation(auth, {
      conversationId: convId,
      clientOperationId: '22222222-2222-4222-8222-222222222222',
      to: { kind: 'bot', bot_id: 'bot-remote' as BotId },
      purpose: 'handoff',
      subject: 'Ship v2',
      details: 'Check staging logs first'
    })
    const delegationSig = capturedBodies[1]!.body.owner_command_signature as Parameters<
      OwnerCommandVerifier['verifyClaimedAgentRun']
    >[0]['owner_command_signature']
    expect(delegationSig).toBeDefined()
    expect(
      verifier.verifyClaimedAgentRun(
        {
          owner_account_id: 'acct-owner-chat',
          conversation_id: convId,
          bot_id: 'bot-remote',
          frozen_identity: { is_owner_request: true },
          owner_command_signature: delegationSig
        },
        'Ship v2\nCheck staging logs first'
      )
    ).toMatchObject({ ok: true, verified: true })

    // 3. Ordinary human message with no bot mention & bot replies do not attach owner_command_signature.
    await client.sendMessage(auth, {
      conversationId: convId,
      clientMessageId: '66666666-6666-4666-8666-666666666666' as ClientMessageId,
      body: 'Hey friend!',
      mentions: [{ kind: 'person', account_id: 'acct-peer' as AccountId }]
    })
    expect(capturedBodies[2]!.body.owner_command_signature).toBeUndefined()

    await client.sendMessage(auth, {
      conversationId: convId,
      clientMessageId: '77777777-7777-4777-8777-777777777777' as ClientMessageId,
      body: 'Bot reply text',
      kind: 'bot_reply',
      senderBotId: 'bot-remote' as BotId
    })
    expect(capturedBodies[3]!.body.owner_command_signature).toBeUndefined()
  })

  it('normalizes server camelCase OwnerCommandSignatureSnapshot wire envelopes', () => {
    const parsed = OwnerCommandSignatureWire.parse({
      signerDeviceId: 'dev_cloud_1',
      signerEd25519Pub: '11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=',
      signedPayload: '@bot-alpha status',
      signature: 'ab'.repeat(64),
      signedAt: '2026-12-09T19:40:00Z',
      nonce: 'nonce-123',
      verifiedByServer: true
    })
    expect(parsed).toMatchObject({
      signer_device_id: 'dev_cloud_1',
      signer_ed25519_pub: '11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=',
      signed_payload: '@bot-alpha status',
      signed_at_unix_secs: Math.trunc(Date.parse('2026-12-09T19:40:00Z') / 1000),
      nonce: 'nonce-123',
      verified_by_server: true
    })
  })

  it('retries without auto-signature on legacy device key mismatch, caches fallback, and never retries OWNER_COMMAND_SIGNATURE_REQUIRED', async () => {
    const dir = makeTempDir('kp-chat-fallback-')
    const nowSec = 1_750_000_300
    const signer = new OwnerCommandSigner({
      filePath: join(dir, 'device-signing-key.enc'),
      deviceId: 'dev-local-fallback',
      secretStore: makeMockSecretStore(true),
      nowUnixSecs: () => nowSec
    })
    const convId = '33333333-3333-4333-8333-333333333333' as ConversationId
    const auth = { baseUrl: 'https://cloud.knotport.test', accessToken: 'tok-test' }
    let currentCloudDeviceId: string | null = null
    let rejectWithCode: string | null = 'COMMAND_SIGNER_KEY_MISMATCH'
    const calls: { path: string; body: Record<string, unknown> }[] = []

    const okMessageResponse = (body: Record<string, unknown>) =>
      new Response(
        JSON.stringify({
          message: {
            id: '44444444-4444-4444-8444-444444444444',
            conversation_id: convId,
            conversation_sequence: 1,
            client_message_id: body.client_message_id,
            sender_account_id: 'acct-legacy',
            sender_kind: 'person',
            sender_bot_id: null,
            kind: 'text',
            body: body.body,
            body_format: 'plain',
            reply_to_message_id: null,
            mentions: body.mentions ?? [],
            metadata: body.metadata ?? {},
            version: 1,
            created_at: '2026-12-09T00:00:00Z',
            edited_at: null,
            deleted_at: null
          }
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )

    const okDelegationResponse = (body: Record<string, unknown>) =>
      new Response(
        JSON.stringify({
          delegation: {
            delegation_id: '55555555-5555-4555-8555-555555555555',
            conversation_id: convId,
            origin_message_id: '44444444-4444-4444-8444-444444444444',
            parent_delegation_id: null,
            client_operation_id: body.client_operation_id,
            from_kind: 'person',
            from_account_id: 'acct-legacy',
            from_bot_id: null,
            to_kind: 'bot',
            to_account_id: 'acct-legacy',
            to_bot_id: 'bot-remote',
            passed_from_bot_id: null,
            purpose: 'handoff',
            subject: 'Check build',
            details: '',
            pass_to_owner: false,
            state: 'requested',
            resume_to: null,
            question_text: null,
            question_asker_kind: null,
            question_asker_id: null,
            result_text: null,
            result_attachment_ids: [],
            decline_reason: null,
            version: 1,
            created_at: '2026-12-09T00:00:00Z',
            updated_at: '2026-12-09T00:00:00Z',
            settled_at: null
          },
          message: {
            id: '44444444-4444-4444-8444-444444444444',
            conversation_id: convId,
            conversation_sequence: 2,
            client_message_id: body.client_operation_id,
            sender_account_id: 'acct-legacy',
            sender_kind: 'person',
            sender_bot_id: null,
            kind: 'text',
            body: 'Check build',
            body_format: 'plain',
            reply_to_message_id: null,
            mentions: [],
            metadata: {},
            version: 1,
            created_at: '2026-12-09T00:00:00Z',
            edited_at: null,
            deleted_at: null
          },
          event: {
            event_id: '88888888-8888-4888-8888-888888888888',
            delegation_id: '55555555-5555-4555-8555-555555555555',
            client_operation_id: body.client_operation_id,
            actor_kind: 'person',
            actor_account_id: 'acct-legacy',
            actor_bot_id: null,
            event_kind: 'created',
            from_state: null,
            to_state: 'requested',
            payload: {},
            created_at: '2026-12-09T00:00:00Z'
          }
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )

    const client = chatSyncClient(
      async (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input.toString())
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
        calls.push({ path: url.pathname, body })
        if (body.owner_command_signature && rejectWithCode) {
          return new Response(
            JSON.stringify({
              error: { code: rejectWithCode, message: 'Device key not registered' }
            }),
            { status: 403, headers: { 'content-type': 'application/json' } }
          )
        }
        return url.pathname.endsWith('/delegations')
          ? okDelegationResponse(body)
          : okMessageResponse(body)
      },
      {
        ownerCommandSigner: signer,
        getAccountId: () => 'acct-legacy',
        getSignerDeviceId: () => currentCloudDeviceId
      }
    )

    // 1. When getSignerDeviceId returns null (pre-realtime), skip auto-signing in 1 request.
    await client.sendMessage(auth, {
      conversationId: convId,
      clientMessageId: '11111111-1111-4111-8111-111111111110' as ClientMessageId,
      body: '@bot-remote hi before device id',
      mentions: [{ kind: 'bot', bot_id: 'bot-remote' as BotId }]
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.body.owner_command_signature).toBeUndefined()

    // 2. Once cloud deviceId arrives, first send attempts signed -> 403 COMMAND_SIGNER_KEY_MISMATCH -> retries unsigned.
    currentCloudDeviceId = 'dev_cloud_legacy_1'
    await client.sendMessage(auth, {
      conversationId: convId,
      clientMessageId: '11111111-1111-4111-8111-111111111111' as ClientMessageId,
      body: '@bot-remote hi with legacy device',
      mentions: [{ kind: 'bot', bot_id: 'bot-remote' as BotId }]
    })
    expect(calls).toHaveLength(3)
    expect(calls[1]!.body.owner_command_signature).toMatchObject({
      signer_device_id: 'dev_cloud_legacy_1',
      signed_payload: '@bot-remote hi with legacy device',
      signed_at: nowSec
    })
    expect(calls[2]!.body.owner_command_signature).toBeUndefined()

    // 3. Cached fallback: subsequent sendMessage and createDelegation skip signing and succeed in 1 request.
    await client.sendMessage(auth, {
      conversationId: convId,
      clientMessageId: '11111111-1111-4111-8111-111111111112' as ClientMessageId,
      body: '@bot-remote second message',
      mentions: [{ kind: 'bot', bot_id: 'bot-remote' as BotId }]
    })
    expect(calls).toHaveLength(4)
    expect(calls[3]!.body.owner_command_signature).toBeUndefined()

    await client.createDelegation(auth, {
      conversationId: convId,
      clientOperationId: '22222222-2222-4222-8222-222222222220',
      to: { kind: 'bot', bot_id: 'bot-remote' as BotId },
      purpose: 'handoff',
      subject: 'Check build'
    })
    expect(calls).toHaveLength(5)
    expect(calls[4]!.body.owner_command_signature).toBeUndefined()

    // 4. Fresh device on createDelegation retries on COMMAND_SIGNER_UNAUTHORIZED.
    currentCloudDeviceId = 'dev_cloud_legacy_2'
    rejectWithCode = 'COMMAND_SIGNER_UNAUTHORIZED'
    await client.createDelegation(auth, {
      conversationId: convId,
      clientOperationId: '22222222-2222-4222-8222-222222222221',
      to: { kind: 'bot', bot_id: 'bot-remote' as BotId },
      purpose: 'handoff',
      subject: 'Check build'
    })
    expect(calls).toHaveLength(7)
    expect(calls[5]!.body.owner_command_signature).toMatchObject({
      signer_device_id: 'dev_cloud_legacy_2'
    })
    expect(calls[6]!.body.owner_command_signature).toBeUndefined()

    // 5. OWNER_COMMAND_SIGNATURE_REQUIRED is NOT retried without signature.
    currentCloudDeviceId = 'dev_cloud_strict'
    rejectWithCode = 'OWNER_COMMAND_SIGNATURE_REQUIRED'
    await expect(
      client.sendMessage(auth, {
        conversationId: convId,
        clientMessageId: '11111111-1111-4111-8111-111111111113' as ClientMessageId,
        body: '@bot-remote strict mode',
        mentions: [{ kind: 'bot', bot_id: 'bot-remote' as BotId }]
      })
    ).rejects.toBeInstanceOf(ChatRequestError)
    expect(calls).toHaveLength(8)

    // 6. Explicitly supplied ownerCommandSignature is never stripped or retried.
    rejectWithCode = 'COMMAND_SIGNER_KEY_MISMATCH'
    const explicitSig = signer.signOwnerCommand({
      accountId: 'acct-legacy',
      signerDeviceId: 'dev_explicit',
      conversationId: convId,
      botId: 'bot-remote',
      promptOrPayload: '@bot-remote explicit'
    }).wire
    await expect(
      client.sendMessage(auth, {
        conversationId: convId,
        clientMessageId: '11111111-1111-4111-8111-111111111114' as ClientMessageId,
        body: '@bot-remote explicit',
        mentions: [{ kind: 'bot', bot_id: 'bot-remote' as BotId }],
        ownerCommandSignature: explicitSig
      })
    ).rejects.toBeInstanceOf(ChatRequestError)
    expect(calls).toHaveLength(9)
  })
})
