import { randomBytes, sign as cryptoSign } from 'node:crypto'
import type { BotHostChallenge, BotHostOperation } from '../../shared/conversations/bot-host-wire'
import type { NearbySignedPayload } from '../../shared/conversations/nearby-people-proof'
import type { ExpectedRuntimeSource } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { getSecretStore, hasSecretStore } from '../../shared/secure-storage/secret-store'
import { botHostKeyId, previewBotAdmissionSigner, signBotHostOperation } from './bot-host-signature'
import { signLocalRuntimeOwnerProof } from './local-runtime-owner-proof'
import { signOwnerQueueFact, verifyOwnerQueueFact } from './local-owner-queue-fact'
import {
  LEGACY_DEVICE_SIGNING_KEY_PATH,
  deviceKeyProofMessage,
  installationDeviceSigningKeyPath,
  loadCanonicalInstallationSigningKey,
  proveAdmittedBotHostKey
} from './device-signing-key-file'
import {
  OWNER_COMMAND_SIGNATURE_VERSION,
  buildOwnerCommandCanonicalPayload,
  signGuardRemoteCommand,
  type SignGuardRemoteCommandInput
} from './owner-command-crypto'
import {
  OwnerCommandSigningKeyError,
  type SigningSecretStore
} from './owner-command-signer-storage'
import type {
  DeviceSigningKeyInfo,
  LoadedKey,
  OwnerCommandSignerOptions,
  SignedOwnerCommand,
  SignOwnerCommandInput
} from './owner-command-signer-types'
import {
  loadDeviceKey,
  readOwnerSigningKey,
  replaceUnreadableOwnerSigningKey
} from './owner-signing-key-loader'

export {
  OwnerCommandSigningKeyError,
  defaultDesktopSigningDeviceId,
  extractAccountIdFromJwt,
  type SigningSecretStore
} from './owner-command-signer-storage'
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
  private canonicalCheck: symbol | null = null
  private loading?: Promise<void>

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

  private loaded(): LoadedKey {
    const filePath = this.configuredFilePath ?? installationDeviceSigningKeyPath()
    if (this.cached?.filePath !== filePath) {
      throw new OwnerCommandSigningKeyError('The installation signing key is not ready')
    }
    return this.cached
  }

  flush(): Promise<void> {
    return this.loading ?? Promise.resolve()
  }

  /** Coalesce first use. Synchronous signing only sees a durable identity. */
  async ensurePersisted(): Promise<void> {
    const filePath = this.configuredFilePath ?? installationDeviceSigningKeyPath()
    if (this.cached?.filePath === filePath) {
      return
    }
    if (this.loading) {
      await this.loading
      this.loaded()
      return
    }
    await this.track(readOwnerSigningKey, filePath)
  }

  /** Only for an owner who confirmed it: the cloud treats the new key as another computer. */
  async replaceUnreadableKey(): Promise<void> {
    await this.loading?.catch(() => undefined)
    const filePath = this.configuredFilePath ?? installationDeviceSigningKeyPath()
    if (this.cached?.filePath !== filePath) {
      await this.track(replaceUnreadableOwnerSigningKey, filePath)
    }
  }

  private async track(load: typeof readOwnerSigningKey, filePath: string): Promise<void> {
    let pending!: Promise<void>
    pending = load({
      filePath,
      legacyFilePath: this.legacyFilePath,
      store: () => this.secretStore(),
      configuredDeviceId: this.configuredDeviceId,
      nowUnixSecs: this.nowUnixSecs,
      isCurrent: () => this.loading === pending
    }).then((key) => {
      if (this.loading !== pending) {
        throw new OwnerCommandSigningKeyError('The signing key load was cancelled')
      }
      this.cached = key
    })
    this.loading = pending
    try {
      await pending
    } finally {
      if (this.loading === pending) {
        this.loading = undefined
      }
    }
  }

  /** Proves to the cloud that this installation holds the key it registers for one sign-in. */
  signDeviceKeyProof(binding: { codeChallenge: string; redirectUri: string }): string {
    const { privateKey } = this.loaded()
    return cryptoSign(null, deviceKeyProofMessage(binding), privateKey).toString('base64')
  }

  proveCanonicalDeviceKey(
    expectedHostKeyId: string,
    binding: { codeChallenge: string; redirectUri: string }
  ): { publicKey: string; proof: string } {
    return proveAdmittedBotHostKey(this.canonicalKey, expectedHostKeyId, binding)
  }

  /** Base64url Ed25519 signature over a `kp-ucp-mandate/v1` approval message, nothing else. */
  signUcpMandate(message: Uint8Array): string {
    const domain = Buffer.from('kp-ucp-mandate/v1\0', 'latin1')
    if (!Buffer.from(message.subarray(0, domain.byteLength)).equals(domain)) {
      throw new OwnerCommandSigningKeyError('Only a kp-ucp-mandate/v1 message is signed here')
    }
    return cryptoSign(null, message, this.loaded().privateKey).toString('base64url')
  }

  signNearbyProof(payload: NearbySignedPayload): string {
    const { privateKey } = this.loaded()
    return cryptoSign(null, Buffer.from(JSON.stringify(payload)), privateKey).toString('base64url')
  }

  getOrCreateBotHostKeyId(): string {
    return botHostKeyId(this.loaded().publicKeyRaw)
  }

  async requireBotHostKey(expected: string): Promise<void> {
    const check = Symbol()
    this.canonicalCheck = check
    this.canonicalKey = null
    const filePath = this.configuredFilePath ?? installationDeviceSigningKeyPath()
    if (this.loading) {
      throw new OwnerCommandSigningKeyError('The installation signing key has not been saved')
    }
    const payload = await loadCanonicalInstallationSigningKey(filePath, this.secretStore())
    const key = loadDeviceKey(filePath, payload, this.configuredDeviceId)
    if (this.canonicalCheck !== check || botHostKeyId(key.publicKeyRaw) !== expected) {
      throw new OwnerCommandSigningKeyError('The Bot host key does not match this installation')
    }
    this.cached = key
    this.canonicalKey = key
  }

  /** Host-only provenance for a specific saved queue card. This never loads or creates a key. */
  signLocalOwnerQueueFact(fact: string): string | undefined {
    return this.canonicalKey ? signOwnerQueueFact(this.canonicalKey.privateKey, fact) : undefined
  }

  verifyLocalOwnerQueueFact(fact: string, signature: string): boolean {
    return Boolean(
      this.canonicalKey && verifyOwnerQueueFact(this.canonicalKey.privateKey, fact, signature)
    )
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
    const key = options?.canonicalOnly ? this.canonicalKey : this.loaded()
    if (!key || challenge.host_key_id !== botHostKeyId(key.publicKeyRaw)) {
      throw new OwnerCommandSigningKeyError('The bot host challenge belongs to a different key')
    }
    return signBotHostOperation(key.privateKey, operation, challenge, payload)
  }

  canonicalBotHostKeyId(): string | null {
    return this.canonicalKey ? botHostKeyId(this.canonicalKey.publicKeyRaw) : null
  }

  previewBotAdmissionSigner() {
    return previewBotAdmissionSigner(this.loaded().privateKey)
  }

  getOrCreateDeviceSigningPublicKey(): string {
    return this.loaded().publicKeyRaw.toString('base64')
  }

  getOrCreateDeviceSigningKeyInfo(): DeviceSigningKeyInfo {
    const key = this.loaded()
    return {
      deviceId: key.deviceId,
      publicKey: key.publicKeyRaw.toString('base64'),
      publicKeyHex: key.publicKeyRaw.toString('hex'),
      createdAt: key.createdAt
    }
  }

  signOwnerCommand(input: SignOwnerCommandInput, mode?: 'original'): SignedOwnerCommand {
    const key = mode === 'original' ? this.canonicalKey : this.loaded()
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
    const key = this.loaded()
    return signGuardRemoteCommand(input, key.deviceId, key.privateKey, this.nowUnixSecs)
  }

  clearCache(): void {
    this.loading = undefined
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
