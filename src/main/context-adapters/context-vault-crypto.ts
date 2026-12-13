import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import {
  getSecretStore,
  hasSecretStore,
  type SecretStore
} from '../../shared/secure-storage/secret-store'
import type {
  ContextConnectionStatus,
  ContextConnectorId
} from '../../shared/context-adapters/types'

export const ENCRYPTED_EXT = '.enc'
export const PLAINTEXT_FALLBACK_EXT = '.plain.json'
export const PLAINTEXT_FALLBACK_FORMAT = 'knotport-context-vault-plaintext-v1'

export const ContextVaultCredentialRecordSchema = lazyZodSchema(() =>
  z.object({
    connectorId: z.string().min(1),
    accountId: z.string().min(1),
    accountLabel: z.string().min(1),
    accessToken: z.string().nullable().optional(),
    refreshToken: z.string().nullable().optional(),
    expiresAt: z.number().optional(),
    grantedScopes: z.array(z.string()).default([]),
    status: z.enum(['connected', 'disconnected', 'needs_reauth', 'syncing', 'error']),
    metadata: z.record(z.string(), z.unknown()).default({}),
    connectedAt: z.number(),
    updatedAt: z.number()
  })
)

export type ContextVaultCredentialRecord = {
  connectorId: ContextConnectorId
  accountId: string
  accountLabel: string
  accessToken?: string | null
  refreshToken?: string | null
  expiresAt?: number
  grantedScopes: string[]
  status: ContextConnectionStatus
  metadata: Record<string, unknown>
  connectedAt: number
  updatedAt: number
}

/** Public view safe for IPC/RPC: never contains access or refresh tokens. */
export type ContextVaultAccountSummary = {
  connectorId: ContextConnectorId
  accountId: string
  accountLabel: string
  grantedScopes: readonly string[]
  status: ContextConnectionStatus
  connectedAt: number
  updatedAt: number
}

export type ContextVaultCipher = Pick<
  SecretStore,
  'isEncryptionAvailable' | 'encryptString' | 'decryptString'
>

export class ContextVaultEncryptionUnavailableError extends Error {
  readonly code = 'CONTEXT_VAULT_ENCRYPTION_UNAVAILABLE'

  constructor(
    message = 'OS secure storage encryption is unavailable; refusing to persist context credentials in plaintext.'
  ) {
    super(message)
    this.name = 'ContextVaultEncryptionUnavailableError'
  }
}

export function resolveVaultCipher(
  explicit: ContextVaultCipher | null | undefined
): ContextVaultCipher | null {
  if (explicit !== undefined) {
    return explicit
  }
  return hasSecretStore() ? getSecretStore() : null
}

export function sealVaultText(text: string, cipher: ContextVaultCipher | null): Buffer {
  if (!cipher?.isEncryptionAvailable()) {
    throw new ContextVaultEncryptionUnavailableError()
  }
  return cipher.encryptString(text)
}

export function unsealVaultEncryptedText(
  raw: Buffer,
  cipher: ContextVaultCipher | null
): string | null {
  if (raw.length === 0 || !cipher?.isEncryptionAvailable()) {
    return null
  }
  try {
    return cipher.decryptString(raw)
  } catch {
    return null
  }
}

export function parsePlaintextFallbackEnvelope(raw: Buffer): ContextVaultCredentialRecord | null {
  if (raw.length === 0) {
    return null
  }
  try {
    const envelope: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw))
    if (
      !envelope ||
      typeof envelope !== 'object' ||
      !('format' in envelope) ||
      envelope.format !== PLAINTEXT_FALLBACK_FORMAT ||
      !('record' in envelope)
    ) {
      return null
    }
    const parsed = ContextVaultCredentialRecordSchema.safeParse(envelope.record)
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

export function toPublicVaultAccountSummary(
  record: ContextVaultCredentialRecord
): ContextVaultAccountSummary {
  return {
    connectorId: record.connectorId,
    accountId: record.accountId,
    accountLabel: record.accountLabel,
    grantedScopes: [...record.grantedScopes],
    status: record.status,
    connectedAt: record.connectedAt,
    updatedAt: record.updatedAt
  }
}
