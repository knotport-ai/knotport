// Local desktop Tailnet-Lock Ed25519 verifier for remote owner commands (`knotport-owner-cmd/v1`).
// Verifies signed envelopes against locally pinned Owner Device keys (+/-300s skew, plus a run's
// queue wait, and a replay nonce cache), never trusting server-side assertions.
import { verify as cryptoVerify, type KeyObject } from 'node:crypto'
import {
  DEFAULT_OWNER_COMMAND_MAX_SKEW_SECS,
  OWNER_COMMAND_SIGNATURE_VERSION,
  OwnerCommandVerificationError,
  buildOwnerCommandCanonicalPayload,
  decodeKeyOrSigBytes,
  loadPersistedOwnerDeviceKeys,
  parseEd25519PublicKey,
  savePersistedOwnerDeviceKeys,
  type OwnerCommandEnvelope,
  type OwnerCommandVerificationFailureCode,
  type OwnerCommandVerifyResult,
  type PinnedOwnerDeviceKey,
  type WireOwnerCommandSignature
} from './owner-command-crypto'
import { OwnerCommandNonceCache } from './owner-command-nonce-cache'
import {
  getDesktopOwnerDeviceAuthorityStore,
  type OwnerDeviceAuthorityStore
} from './owner-device-authority-store'

export * from './owner-command-crypto'

/** A run may wait this long for its computer before the server ends it, so an owner's own request reaches
 *  a computer that was asleep with a signature this old. */
const AGENT_RUN_QUEUE_SECS = 10 * 60
const clampSkew = (v: number): number =>
  Math.max(0, Math.min(DEFAULT_OWNER_COMMAND_MAX_SKEW_SECS, Math.trunc(v)))
const fail = (
  code: OwnerCommandVerificationFailureCode,
  message: string
): OwnerCommandVerifyResult => ({
  ok: false,
  code,
  message
})

type AuthorityStoreSource = OwnerDeviceAuthorityStore | (() => OwnerDeviceAuthorityStore | null)

export type OwnerCommandVerifierOptions = {
  filePath?: string
  authorityStore?: AuthorityStoreSource | null
  nowUnixSecs?: () => number
  maxSkewSecs?: number
  requireSignedOwnerRuns?: boolean
  initialPinnedKeys?: Readonly<Record<string, string>>
}

export class OwnerCommandVerifier {
  private readonly pinnedKeys = new Map<string, PinnedOwnerDeviceKey>()
  private readonly seenNonces = new OwnerCommandNonceCache()
  private readonly filePath: string | null
  private authorityStoreSource: AuthorityStoreSource | null
  private readonly nowUnixSecs: () => number
  private readonly maxSkewSecs: number
  private requireSignedOwnerRunsFlag: boolean
  private pendingWrite: Promise<void> = Promise.resolve()

  constructor(options: OwnerCommandVerifierOptions = {}) {
    this.filePath = options.filePath ?? null
    this.authorityStoreSource = options.authorityStore ?? null
    this.nowUnixSecs = options.nowUnixSecs ?? (() => Math.floor(Date.now() / 1000))
    this.maxSkewSecs = clampSkew(options.maxSkewSecs ?? DEFAULT_OWNER_COMMAND_MAX_SKEW_SECS)
    this.requireSignedOwnerRunsFlag =
      options.requireSignedOwnerRuns ?? process.env.KNOTPORT_REQUIRE_SIGNED_OWNER_RUNS === '1'
    if (this.filePath) {
      for (const [id, entry] of loadPersistedOwnerDeviceKeys(this.filePath)) {
        this.pinnedKeys.set(id, entry)
      }
    }
    if (options.initialPinnedKeys) {
      for (const [deviceId, publicKey] of Object.entries(options.initialPinnedKeys)) {
        this.pinDeviceKey(deviceId, publicKey)
      }
    }
  }

  getRequireSignedOwnerRuns(): boolean {
    return this.requireSignedOwnerRunsFlag
  }
  setRequireSignedOwnerRuns(required: boolean): void {
    this.requireSignedOwnerRunsFlag = required
  }
  getAuthorityStore(): OwnerDeviceAuthorityStore | null {
    return !this.authorityStoreSource
      ? null
      : typeof this.authorityStoreSource === 'function'
        ? this.authorityStoreSource()
        : this.authorityStoreSource
  }
  setAuthorityStore(store: AuthorityStoreSource | null): void {
    this.authorityStoreSource = store
  }

  pinDeviceKey(deviceId: string, publicKey: string, label?: string): PinnedOwnerDeviceKey {
    const normalizedId = deviceId.trim()
    if (!normalizedId) {
      throw new OwnerCommandVerificationError('missing_fields', 'deviceId must be non-empty')
    }
    parseEd25519PublicKey(publicKey)
    const record: PinnedOwnerDeviceKey = {
      deviceId: normalizedId,
      publicKey: publicKey.trim(),
      pinnedAt: this.nowUnixSecs(),
      ...(label ? { label } : {})
    }
    this.pinnedKeys.set(normalizedId, record)
    this.pendingWrite = savePersistedOwnerDeviceKeys(this.filePath, this.pinnedKeys)
    return { ...record }
  }

  unpinDeviceKey(deviceId: string): boolean {
    const deleted = this.pinnedKeys.delete(deviceId.trim())
    if (deleted) {
      this.pendingWrite = savePersistedOwnerDeviceKeys(this.filePath, this.pinnedKeys)
    }
    return deleted
  }

  getPinnedDeviceKey(deviceId: string): PinnedOwnerDeviceKey | null {
    const entry = this.pinnedKeys.get(deviceId.trim())
    return entry ? { ...entry } : null
  }
  listPinnedDeviceKeys(): PinnedOwnerDeviceKey[] {
    return [...this.pinnedKeys.values()].map((entry) => ({ ...entry }))
  }
  clearPinnedKeys(): void {
    this.pinnedKeys.clear()
    this.seenNonces.clear()
    this.pendingWrite = savePersistedOwnerDeviceKeys(this.filePath, this.pinnedKeys)
  }

  flush(): Promise<void> {
    return this.pendingWrite
  }

  verifyEnvelope(
    envelope: OwnerCommandEnvelope,
    options?: {
      nowUnixSecs?: number
      maxSkewSecs?: number
      pinnedKeysOverride?: Readonly<Record<string, string>>
      /** The run this command started. Its queue wait is allowed for, and it alone may verify again. */
      runId?: string | null
    }
  ): OwnerCommandVerifyResult {
    const version = envelope.version ?? OWNER_COMMAND_SIGNATURE_VERSION
    if (version !== OWNER_COMMAND_SIGNATURE_VERSION) {
      return fail('unsupported_version', `Unsupported version: ${version}`)
    }
    const accountId = envelope.accountId.trim()
    const signerDeviceId = envelope.signerDeviceId.trim()
    const conversationId = envelope.conversationId.trim()
    const botId = envelope.botId.trim()
    const nonce = envelope.nonce.trim()
    const fields = [accountId, signerDeviceId, conversationId, botId, nonce]
    if (fields.some((v) => !v) || !Number.isFinite(envelope.signedAtUnixSecs)) {
      return fail('missing_fields', 'Missing required envelope fields')
    }
    const resolvedKey = this.resolvePinnedKey(
      accountId,
      signerDeviceId,
      options?.pinnedKeysOverride
    )
    if (!resolvedKey.ok) {
      return resolvedKey
    }
    let publicKey: KeyObject
    try {
      publicKey = parseEd25519PublicKey(resolvedKey.publicKey)
    } catch (error) {
      return fail('invalid_public_key', error instanceof Error ? error.message : 'Invalid key')
    }
    const now = options?.nowUnixSecs ?? this.nowUnixSecs()
    const maxSkew = clampSkew(options?.maxSkewSecs ?? this.maxSkewSecs)
    const signedAt = Math.trunc(envelope.signedAtUnixSecs)
    const runId = options?.runId?.trim() || null
    const nonceKey = `${signerDeviceId}\0${nonce}`
    const seen = this.seenNonces.get(nonceKey)
    const sameRun = seen !== undefined && runId !== null && seen.runId === runId
    const maxAge = runId ? maxSkew + AGENT_RUN_QUEUE_SECS : maxSkew
    if (signedAt - now > maxSkew || (!sameRun && now - signedAt > maxAge)) {
      return fail(
        'timestamp_out_of_window',
        `Timestamp ${signedAt} outside -${maxAge}/+${maxSkew}s`
      )
    }
    if (seen && !sameRun) {
      return fail('replay_detected', `Replay detected for "${signerDeviceId}" nonce "${nonce}"`)
    }
    const sigBytes = decodeKeyOrSigBytes(envelope.signature, 64)
    if (!sigBytes) {
      return fail('invalid_signature_encoding', 'Signature must be 64 bytes')
    }
    const { canonicalBytes, payloadSha256 } = buildOwnerCommandCanonicalPayload({
      accountId,
      signerDeviceId,
      conversationId,
      botId,
      signedAtUnixSecs: signedAt,
      nonce,
      canonicalPayload: envelope.canonicalPayload
    })
    if (envelope.payloadSha256 && envelope.payloadSha256.trim().toLowerCase() !== payloadSha256) {
      return fail('payload_hash_mismatch', 'Payload SHA-256 mismatch')
    }
    if (!cryptoVerify(null, canonicalBytes, publicKey, sigBytes)) {
      return fail('invalid_signature', 'Ed25519 signature verification failed locally')
    }
    this.seenNonces.add(nonceKey, { signedAt, runId }, now)
    return {
      ok: true,
      verified: true,
      signerDeviceId,
      accountId,
      conversationId,
      botId,
      payloadSha256,
      signedAtUnixSecs: signedAt,
      nonce
    }
  }

  verifyClaimedAgentRun(
    claimed: {
      run_id?: string
      owner_account_id: string
      conversation_id: string
      bot_id: string
      frozen_identity: { is_owner_request: boolean }
      owner_command_signature?: WireOwnerCommandSignature | null
    },
    canonicalPromptOrPayload: string | Buffer,
    options?: {
      requireSignedOwnerRuns?: boolean
      nowUnixSecs?: number
      pinnedKeysOverride?: Readonly<Record<string, string>>
    }
  ): OwnerCommandVerifyResult {
    const sig = claimed.owner_command_signature
    if (!sig) {
      if (!claimed.frozen_identity.is_owner_request) {
        return { ok: true, verified: false, reason: 'non_owner_run' }
      }
      return (options?.requireSignedOwnerRuns ?? this.requireSignedOwnerRunsFlag)
        ? fail('unsigned_owner_run', 'Strict Tailnet-Lock rejects unsigned remote owner runs')
        : { ok: true, verified: false, reason: 'unsigned_allowed' }
    }
    if (
      (sig.account_id && sig.account_id !== claimed.owner_account_id) ||
      (sig.conversation_id && sig.conversation_id !== claimed.conversation_id) ||
      (sig.bot_id && sig.bot_id !== claimed.bot_id)
    ) {
      return fail('metadata_mismatch', 'Owner command signature metadata mismatch')
    }
    return this.verifyEnvelope(
      {
        version: sig.version ?? OWNER_COMMAND_SIGNATURE_VERSION,
        accountId: sig.account_id ?? claimed.owner_account_id,
        signerDeviceId: sig.signer_device_id,
        conversationId: sig.conversation_id ?? claimed.conversation_id,
        botId: sig.bot_id ?? claimed.bot_id,
        signedAtUnixSecs: sig.signed_at_unix_secs,
        nonce: sig.nonce,
        payloadSha256: sig.payload_sha256 ?? null,
        canonicalPayload: canonicalPromptOrPayload,
        signature: sig.signature,
        verifiedByServer: sig.verified_by_server
      },
      {
        nowUnixSecs: options?.nowUnixSecs,
        pinnedKeysOverride: options?.pinnedKeysOverride,
        runId: claimed.run_id
      }
    )
  }

  private resolvePinnedKey(
    accountId: string,
    signerDeviceId: string,
    override?: Readonly<Record<string, string>>
  ): { ok: true; publicKey: string } | { ok: false; code: 'unpinned_device'; message: string } {
    if (override?.[signerDeviceId]) {
      return { ok: true, publicKey: override[signerDeviceId]! }
    }
    const record = this.getAuthorityStore()?.getDeviceRecord(accountId, signerDeviceId) ?? null
    if (record) {
      return record.revokedAt !== undefined
        ? {
            ok: false,
            code: 'unpinned_device',
            message: `Signer device "${signerDeviceId}" has been revoked in the Owner Device Key Authority`
          }
        : { ok: true, publicKey: record.ed25519Pub }
    }
    const fallback = this.pinnedKeys.get(signerDeviceId)?.publicKey
    return fallback
      ? { ok: true, publicKey: fallback }
      : {
          ok: false,
          code: 'unpinned_device',
          message: `Signer device "${signerDeviceId}" is not in the locally pinned Owner Device Key Authority`
        }
  }
}

export const desktopOwnerCommandVerifier = new OwnerCommandVerifier({
  authorityStore: () => getDesktopOwnerDeviceAuthorityStore()
})
