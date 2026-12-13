// Persistent per-installation Ed25519 device key: signs owner commands (`knotport-owner-cmd/v1`)
// and proves the installation's identity at sign-in.
// Seals the 32-byte private seed via SecretStore (safeStorage) with 0o600 permissions.
import { randomBytes, sign as cryptoSign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { BotHostChallenge, BotHostOperation } from '../../shared/conversations/bot-host-wire'
import type { NearbySignedPayload } from '../../shared/conversations/nearby-people-proof'
import type { ExpectedRuntimeSource } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { getSecretStore, hasSecretStore } from '../../shared/secure-storage/secret-store'
import { botHostKeyId, previewBotAdmissionSigner, signBotHostOperation } from './bot-host-signature'
import { signLocalRuntimeOwnerProof } from './local-runtime-owner-proof'
import {
  LEGACY_DEVICE_SIGNING_KEY_PATH,
  deviceKeyProofMessage,
  installationDeviceSigningKeyPath,
  loadCanonicalInstallationSigningKey,
  proveAdmittedBotHostKey,
  resolveSigningKey
} from './device-signing-key-file'
import {
  OWNER_COMMAND_SIGNATURE_VERSION,
  buildOwnerCommandCanonicalPayload,
  signGuardRemoteCommand,
  type SignGuardRemoteCommandInput
} from './owner-command-crypto'
import {
  OwnerCommandSigningKeyError,
  defaultDesktopSigningDeviceId,
  decodeSigningKeyMaterial,
  writeAtomicPrivateFileAsync,
  type PersistedSigningKey,
  type SigningSecretStore
} from './owner-command-signer-storage'

export {
  OwnerCommandSigningKeyError,
  defaultDesktopSigningDeviceId,
  extractAccountIdFromJwt,
  type SigningSecretStore
} from './owner-command-signer-storage'

import type {
  DeviceSigningKeyInfo,
  LoadedKey,
  OwnerCommandSignerOptions,
  SignedOwnerCommand,
  SignOwnerCommandInput
} from './owner-command-signer-types'
export type {
  DeviceSigningKeyInfo,
  OwnerCommandSignerOptions,
  OwnerCommandSignatureWire,
  SignedOwnerCommand,
  SignOwnerCommandInput
} from './owner-command-signer-types'

export class OwnerCommandSigner {
  private readonly configuredFilePath?: string
  private readonly legacyFilePath: string | null
  private readonly configuredDeviceId?: string
  private readonly secretStoreOverride?: SigningSecretStore | null
  private readonly nowUnixSecs: () => number
  private cached: LoadedKey | null = null
  private canonicalKey: LoadedKey | null = null
  private canonicalCheck: object | null = null
  private unsaved: string | null = null
  private persisted: Promise<void> = Promise.resolve()
  private pendingWrite: Promise<void> = Promise.resolve()

  constructor(options: OwnerCommandSignerOptions = {}) {
    this.configuredFilePath = options.filePath
    this.legacyFilePath =
      options.legacyFilePath !== undefined
        ? options.legacyFilePath
        : options.filePath
          ? null
          : LEGACY_DEVICE_SIGNING_KEY_PATH
    this.configuredDeviceId = options.deviceId?.trim() || undefined
    this.secretStoreOverride = options.secretStore
    this.nowUnixSecs = options.nowUnixSecs ?? (() => Math.floor(Date.now() / 1000))
  }

  private secretStore(): SigningSecretStore | null {
    if (this.secretStoreOverride !== undefined) {
      return this.secretStoreOverride
    }
    return hasSecretStore() ? getSecretStore() : null
  }

  private loadKey(filePath: string, payload: PersistedSigningKey): LoadedKey {
    return {
      filePath,
      deviceId: this.configuredDeviceId ?? payload.deviceId,
      ...decodeSigningKeyMaterial(payload),
      createdAt: payload.createdAt
    }
  }

  private loadOrCreate(): LoadedKey {
    const filePath = this.configuredFilePath ?? installationDeviceSigningKeyPath()
    if (this.cached?.filePath === filePath) {
      return this.cached
    }
    // The legacy shared key is only looked at when this installation has no key file yet.
    let sealed: string | null = null
    let legacySealed: string | null = null
    for (const candidate of [filePath, this.legacyFilePath]) {
      if (!candidate || sealed !== null) {
        continue
      }
      try {
        const text = readFileSync(candidate, 'utf8')
        if (candidate === filePath) {
          sealed = text
        } else {
          legacySealed = text
        }
      } catch (error) {
        const code = (error as NodeJS.ErrnoException)?.code
        if (candidate === filePath && code !== 'ENOENT' && code !== 'ENOTDIR') {
          throw error
        }
      }
    }
    const { payload, unsaved } = resolveSigningKey({
      sealed,
      legacySealed,
      store: this.secretStore(),
      deviceId: () => this.configuredDeviceId ?? defaultDesktopSigningDeviceId(),
      nowUnixSecs: this.nowUnixSecs
    })
    this.cached = this.loadKey(filePath, payload)
    this.unsaved = unsaved
    if (unsaved !== null) {
      this.persist(filePath, unsaved)
    }
    return this.cached
  }

  private persist(filePath: string, sealed: string): void {
    this.persisted = writeAtomicPrivateFileAsync(filePath, sealed).then(() => {
      if (this.cached?.filePath === filePath) {
        this.unsaved = null
      }
    })
    this.pendingWrite = this.persisted.catch((error) => {
      console.warn('[security] Failed to persist device signing key:', error)
    })
  }

  flush(): Promise<void> {
    return this.pendingWrite
  }

  /** Rejects unless the key is on disk: a key that would not survive a restart is not an identity. */
  async ensurePersisted(): Promise<void> {
    const key = this.loadOrCreate()
    await this.pendingWrite
    if (this.unsaved !== null) {
      this.persist(key.filePath, this.unsaved)
      await this.persisted
    }
  }

  /** Proves to the cloud that this installation holds the key it registers for one sign-in. */
  signDeviceKeyProof(binding: { codeChallenge: string; redirectUri: string }): string {
    const { privateKey } = this.loadOrCreate()
    return cryptoSign(null, deviceKeyProofMessage(binding), privateKey).toString('base64')
  }

  proveCanonicalDeviceKey(
    expectedHostKeyId: string,
    binding: { codeChallenge: string; redirectUri: string }
  ): { publicKey: string; proof: string } {
    return proveAdmittedBotHostKey(this.canonicalKey, expectedHostKeyId, binding)
  }

  signNearbyProof(payload: NearbySignedPayload): string {
    const { privateKey } = this.loadOrCreate()
    return cryptoSign(null, Buffer.from(JSON.stringify(payload)), privateKey).toString('base64url')
  }

  getOrCreateBotHostKeyId(): string {
    return botHostKeyId(this.loadOrCreate().publicKeyRaw)
  }

  async requireBotHostKey(expected: string): Promise<void> {
    const check = {}
    this.canonicalCheck = check
    this.canonicalKey = null
    const filePath = this.configuredFilePath ?? installationDeviceSigningKeyPath()
    if (this.cached?.filePath === filePath && this.unsaved !== null) {
      throw new OwnerCommandSigningKeyError('The installation signing key has not been saved')
    }
    const payload = await loadCanonicalInstallationSigningKey(filePath, this.secretStore())
    const key = this.loadKey(filePath, payload)
    if (this.canonicalCheck !== check || botHostKeyId(key.publicKeyRaw) !== expected) {
      throw new OwnerCommandSigningKeyError('The Bot host key does not match this installation')
    }
    this.cached = key
    this.canonicalKey = key
  }

  proveLocalRuntimeOwner(nonce: string, source: ExpectedRuntimeSource) {
    return this.canonicalKey && signLocalRuntimeOwnerProof(this.canonicalKey, nonce, source)
  }

  signBotHostOperation(
    operation: BotHostOperation,
    challenge: BotHostChallenge,
    payload: string,
    options?: { canonicalOnly: true }
  ) {
    const key = options?.canonicalOnly ? this.canonicalKey : this.loadOrCreate()
    if (!key || challenge.host_key_id !== botHostKeyId(key.publicKeyRaw)) {
      throw new OwnerCommandSigningKeyError('The bot host challenge belongs to a different key')
    }
    return signBotHostOperation(key.privateKey, operation, challenge, payload)
  }

  canonicalBotHostKeyId(): string | null {
    return this.canonicalKey ? botHostKeyId(this.canonicalKey.publicKeyRaw) : null
  }

  previewBotAdmissionSigner() {
    return previewBotAdmissionSigner(this.loadOrCreate().privateKey)
  }

  getOrCreateDeviceSigningPublicKey(): string {
    return this.loadOrCreate().publicKeyRaw.toString('base64')
  }

  getOrCreateDeviceSigningKeyInfo(): DeviceSigningKeyInfo {
    const key = this.loadOrCreate()
    return {
      deviceId: key.deviceId,
      publicKey: key.publicKeyRaw.toString('base64'),
      publicKeyHex: key.publicKeyRaw.toString('hex'),
      createdAt: key.createdAt
    }
  }

  signOwnerCommand(input: SignOwnerCommandInput, mode?: 'original'): SignedOwnerCommand {
    const key = mode === 'original' ? this.canonicalKey : this.loadOrCreate()
    if (!key) {
      throw new OwnerCommandSigningKeyError('The original Bot host signing key is unavailable')
    }
    const accountId = input.accountId.trim()
    const signerDeviceId = (input.signerDeviceId ?? key.deviceId).trim()
    const conversationId = input.conversationId.trim()
    const botId = input.botId.trim()
    const nonce = (input.nonce ?? randomBytes(16).toString('hex')).trim()
    const signedAt = Math.trunc(input.nowUnixSecs ?? this.nowUnixSecs())
    if (
      !accountId ||
      !signerDeviceId ||
      !conversationId ||
      !botId ||
      !nonce ||
      !Number.isFinite(signedAt)
    ) {
      throw new OwnerCommandSigningKeyError('Missing required fields to sign owner command')
    }
    const rawPayload =
      typeof input.promptOrPayload === 'string'
        ? input.promptOrPayload
        : input.promptOrPayload.toString('utf8')
    const { canonicalBytes, payloadSha256 } = buildOwnerCommandCanonicalPayload({
      accountId,
      signerDeviceId,
      conversationId,
      botId,
      signedAtUnixSecs: signedAt,
      nonce,
      canonicalPayload: rawPayload
    })
    const signature = cryptoSign(null, canonicalBytes, key.privateKey).toString('hex')
    const signerEd25519Pub = key.publicKeyRaw.toString('base64')
    const signerEd25519PubHex = key.publicKeyRaw.toString('hex')
    return {
      version: OWNER_COMMAND_SIGNATURE_VERSION,
      accountId,
      signerDeviceId,
      signerEd25519Pub,
      signerEd25519PubHex,
      conversationId,
      botId,
      signedPayload: canonicalBytes.toString('utf8'),
      payloadSha256,
      signature,
      signedAt,
      nonce,
      wire: {
        version: OWNER_COMMAND_SIGNATURE_VERSION,
        account_id: accountId,
        signer_device_id: signerDeviceId,
        signer_ed25519_pub: signerEd25519Pub,
        conversation_id: conversationId,
        bot_id: botId,
        signed_payload: rawPayload,
        signed_at: signedAt,
        signed_at_unix_secs: signedAt,
        nonce,
        payload_sha256: payloadSha256,
        signature
      }
    }
  }

  signGuardRemoteCommand(input: SignGuardRemoteCommandInput) {
    const key = this.loadOrCreate()
    return signGuardRemoteCommand(input, key.deviceId, key.privateKey, this.nowUnixSecs)
  }

  clearCache(): void {
    this.cached = null
    this.canonicalKey = null
    this.canonicalCheck = null
  }
}

export const desktopOwnerCommandSigner = new OwnerCommandSigner()

let testOverrideSigner: OwnerCommandSigner | null = null

export const getDesktopOwnerCommandSigner = (): OwnerCommandSigner =>
  testOverrideSigner ?? desktopOwnerCommandSigner

export function _setDesktopOwnerCommandSignerForTests(signer: OwnerCommandSigner | null): void {
  testOverrideSigner = signer
}
