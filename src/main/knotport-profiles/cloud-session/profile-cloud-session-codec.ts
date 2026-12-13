import { readFile } from 'node:fs/promises'
import { getSecretStore, type SecretStore } from '../../../shared/secure-storage/secret-store'
import { isUnreadableError } from '../../../shared/secure-storage/secure-file'
import { allowsPlaintextKnotportCloudSession } from '../cloud-auth/profile-cloud-auth-config'
import type {
  KnotportCloudSession,
  KnotportCloudSessionReadResult
} from './profile-cloud-session-store'
import type { KnotportCloudOrgSummary } from '../../../shared/knotport-profiles/knotport-profiles'

// knotportd's host-key seal gets its own tag so a data folder shared with a desktop fails clearly, not as a decrypt error.
type SealedSessionFormat = 'electron-safe-storage-v1' | 'knotportd-host-key-v1'

export function sealedSessionFormat(secrets: SecretStore): SealedSessionFormat {
  return secrets.describeSealing?.().kind === 'host-key'
    ? 'knotportd-host-key-v1'
    : 'electron-safe-storage-v1'
}

export type PersistedEncryptedSession = {
  version: 1
  format: SealedSessionFormat
  savedAt: number
  ciphertext: string
}

export type PersistedPlaintextSession = {
  version: 1
  format: 'dev-plaintext-v1'
  savedAt: number
  session: KnotportCloudSession
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isKnotportCloudSession(value: unknown): value is KnotportCloudSession {
  if (!isObject(value) || !isObject(value.capabilities) || !isObject(value.capabilities.flags)) {
    return false
  }
  if (value.organizations !== undefined && !isKnotportCloudOrganizations(value.organizations)) {
    return false
  }
  if (
    value.identity !== undefined &&
    !(
      isObject(value.identity) &&
      typeof value.identity.userId === 'string' &&
      typeof value.identity.cloudProfileId === 'string'
    )
  ) {
    return false
  }
  return (
    typeof value.accessToken === 'string' &&
    value.accessToken.length > 0 &&
    typeof value.refreshToken === 'string' &&
    value.refreshToken.length > 0 &&
    typeof value.expiresAt === 'number' &&
    Number.isFinite(value.expiresAt) &&
    typeof value.capabilities.refreshedAt === 'number' &&
    Number.isFinite(value.capabilities.refreshedAt)
  )
}

function isKnotportCloudOrganizations(value: unknown): value is KnotportCloudOrgSummary[] {
  if (!Array.isArray(value)) {
    return false
  }
  return value.every((organization) => {
    if (!isObject(organization)) {
      return false
    }
    return (
      typeof organization.orgId === 'string' &&
      organization.orgId.length > 0 &&
      typeof organization.name === 'string' &&
      organization.name.length > 0 &&
      (organization.role === undefined || typeof organization.role === 'string')
    )
  })
}

function parseStoredKnotportCloudSession(
  contents: string
):
  | KnotportCloudSessionReadResult
  | { status: 'sealed'; format: SealedSessionFormat; cipher: Buffer } {
  const parsed: unknown = JSON.parse(contents)
  if (!isObject(parsed) || parsed.version !== 1) {
    return { status: 'decrypt-failed', persistence: 'none', error: 'Unsupported session format.' }
  }
  if (parsed.format === 'electron-safe-storage-v1' || parsed.format === 'knotportd-host-key-v1') {
    if (typeof parsed.ciphertext !== 'string') {
      return { status: 'decrypt-failed', persistence: 'none', error: 'Invalid saved session.' }
    }
    return {
      status: 'sealed',
      format: parsed.format,
      cipher: Buffer.from(parsed.ciphertext, 'base64')
    }
  }
  if (parsed.format === 'dev-plaintext-v1' && allowsPlaintextKnotportCloudSession()) {
    if (!isKnotportCloudSession(parsed.session)) {
      return { status: 'decrypt-failed', persistence: 'none', error: 'Invalid saved session.' }
    }
    return { status: 'found', session: parsed.session, persistence: 'dev-plaintext' }
  }
  return { status: 'decrypt-failed', persistence: 'none', error: 'Unsafe session format.' }
}

function decodeDecryptedCloudSession(plaintext: string): KnotportCloudSessionReadResult {
  const session: unknown = JSON.parse(plaintext)
  if (!isKnotportCloudSession(session)) {
    return { status: 'decrypt-failed', persistence: 'none', error: 'Invalid saved session.' }
  }
  return { status: 'found', session, persistence: 'encrypted' }
}

function incorrectHostFormat(format: SealedSessionFormat): KnotportCloudSessionReadResult {
  return {
    status: 'decrypt-failed',
    persistence: 'none',
    error:
      format === 'knotportd-host-key-v1'
        ? "This Knotport account sign-in was saved by Knotport's headless server. Sign in again here."
        : 'This Knotport account sign-in was saved by the Knotport app. Sign in again on this server.'
  }
}

function decodeSealedSession(
  parsed: Extract<ReturnType<typeof parseStoredKnotportCloudSession>, { status: 'sealed' }>,
  secrets: SecretStore
): KnotportCloudSessionReadResult {
  if (parsed.format !== sealedSessionFormat(secrets)) {
    return incorrectHostFormat(parsed.format)
  }
  if (!secrets.isEncryptionAvailable()) {
    return {
      status: 'decrypt-failed',
      persistence: 'none',
      error: 'OS-backed encryption is unavailable.'
    }
  }
  return decodeDecryptedCloudSession(secrets.decryptString(parsed.cipher))
}

export function decodeStoredKnotportCloudSession(contents: string): KnotportCloudSessionReadResult {
  const parsed = parseStoredKnotportCloudSession(contents)
  return parsed.status === 'sealed' ? decodeSealedSession(parsed, getSecretStore()) : parsed
}

async function decodeStoredKnotportCloudSessionAsync(
  contents: string
): Promise<KnotportCloudSessionReadResult> {
  const parsed = parseStoredKnotportCloudSession(contents)
  if (parsed.status !== 'sealed') {
    return parsed
  }
  const secrets = getSecretStore()
  if (!secrets.decryptElectronStringAsync) {
    return decodeSealedSession(parsed, secrets)
  }
  if (parsed.format !== 'electron-safe-storage-v1') {
    return incorrectHostFormat(parsed.format)
  }
  return decodeDecryptedCloudSession(await secrets.decryptElectronStringAsync(parsed.cipher))
}

export async function readStoredKnotportCloudSessionFile(
  filePath: string
): Promise<KnotportCloudSessionReadResult> {
  try {
    return await decodeStoredKnotportCloudSessionAsync(await readFile(filePath, 'utf-8'))
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return { status: 'missing', persistence: 'none' }
    }
    if (isUnreadableError(error)) {
      return {
        status: 'unreadable',
        persistence: 'none',
        error: 'Cannot read the saved Knotport account session: the read failed.'
      }
    }
    return {
      status: 'decrypt-failed',
      persistence: 'none',
      error: 'Could not decrypt saved Knotport account session.'
    }
  }
}
