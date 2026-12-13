import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { getSecretStore } from '../../../shared/secure-storage/secret-store'
import {
  KnotportCloudSessionStorageRefusedError,
  sealedStorageRefusal
} from './profile-cloud-session-sealing'
import { isUnreadableError, writeSecureJsonFile } from '../../../shared/secure-storage/secure-file'
import type {
  KnotportCloudCapabilities,
  KnotportCloudOrgSummary,
  KnotportCloudSessionPersistence
} from '../../../shared/knotport-profiles/knotport-profiles'
import { getKnotportProfileDirectory } from '../profile-storage-paths'
import { allowsPlaintextKnotportCloudSession } from '../cloud-auth/profile-cloud-auth-config'
import {
  decodeStoredKnotportCloudSession,
  readStoredKnotportCloudSessionFile,
  sealedSessionFormat,
  type PersistedEncryptedSession,
  type PersistedPlaintextSession
} from './profile-cloud-session-codec'
import { observeActiveTeamSession } from '../cloud-auth/active-team-capabilities'
import type {
  ConfirmedDesktopSession,
  KnotportCloudWakeToken
} from './profile-cloud-session-exchange'

export type KnotportCloudSession = {
  accessToken: string
  refreshToken: string
  expiresAt: number
  capabilities: KnotportCloudCapabilities
  organizations?: KnotportCloudOrgSummary[]
  /** Whose tokens these are, so a profile linked to someone else never uses them. Absent on older files. */
  identity?: KnotportCloudSessionIdentity
  confirmedSession?: ConfirmedDesktopSession
  botWindowAdmission?: string
  botWindowRepresentation?: { hostKeyId: string; appSignInId: string; epoch: string }
  /** The last refresh's wake token, kept so a launch can dial before the next refresh. */
  wakeToken?: KnotportCloudWakeToken
}

export type KnotportCloudSessionIdentity = { userId: string; cloudProfileId: string }

export type KnotportCloudSessionReadResult =
  | { status: 'found'; session: KnotportCloudSession; persistence: KnotportCloudSessionPersistence }
  | { status: 'missing'; persistence: 'none' }
  | { status: 'decrypt-failed'; persistence: 'none'; error: string }
  /** Unlike decrypt-failed, unreadable proves nothing and must not authorize replacement. */
  | { status: 'unreadable'; persistence: 'none'; error: string }

type CachedKnotportCloudSession = {
  session: KnotportCloudSession
  persistence: Exclude<KnotportCloudSessionPersistence, 'none'>
}

const memorySessions = new Map<string, CachedKnotportCloudSession>()
export const MAX_MEMORY_CLOUD_SESSIONS = 64

function rememberMemorySession(key: string, session: CachedKnotportCloudSession): void {
  memorySessions.delete(key)
  memorySessions.set(key, session)
  while (memorySessions.size > MAX_MEMORY_CLOUD_SESSIONS) {
    const oldest = memorySessions.keys().next()
    if (oldest.done || oldest.value === key) {
      break
    }
    memorySessions.delete(oldest.value)
  }
}

export function knotportCloudSessionKey(profileId: string, userDataPath: string): string {
  return `${userDataPath}\0${profileId}`
}

export function getKnotportCloudSessionPath(profileId: string, userDataPath: string): string {
  return join(getKnotportProfileDirectory(profileId, userDataPath), 'account-session.json.enc')
}

// Disk may hold spent tokens: retry unsaved rotations on reads/quit until saved or superseded.
const unsavedRotations = new Map<
  string,
  { profileId: string; userDataPath: string; session: KnotportCloudSession }
>()

function writeKnotportCloudSession(
  profileId: string,
  userDataPath: string,
  session: KnotportCloudSession,
  requireSealed = false
): KnotportCloudSessionPersistence {
  const cacheKey = knotportCloudSessionKey(profileId, userDataPath)
  const secrets = getSecretStore()
  // Checked at write time: the store can change while a remote sign-in waits on the browser.
  const refusal = requireSealed ? sealedStorageRefusal(secrets) : null
  if (refusal) {
    throw new KnotportCloudSessionStorageRefusedError(refusal)
  }
  if (!requireSealed && allowsPlaintextKnotportCloudSession()) {
    const {
      confirmedSession: _confirmedSession,
      botWindowAdmission: _botWindowAdmission,
      botWindowRepresentation: _botWindowRepresentation,
      ...unverified
    } = session
    const plaintext: PersistedPlaintextSession = {
      version: 1,
      format: 'dev-plaintext-v1',
      savedAt: Date.now(),
      session: unverified
    }
    writeSecureJsonFile(getKnotportCloudSessionPath(profileId, userDataPath), plaintext)
    rememberMemorySession(cacheKey, { session: unverified, persistence: 'dev-plaintext' })
    return 'dev-plaintext'
  }

  if (secrets.isEncryptionAvailable()) {
    const encrypted: PersistedEncryptedSession = {
      version: 1,
      format: sealedSessionFormat(secrets),
      savedAt: Date.now(),
      ciphertext: secrets.encryptString(JSON.stringify(session)).toString('base64')
    }
    writeSecureJsonFile(getKnotportCloudSessionPath(profileId, userDataPath), encrypted)
    rememberMemorySession(cacheKey, { session, persistence: 'encrypted' })
    return 'encrypted'
  }

  // Production refresh tokens must not fall back to plaintext; retain them in memory until restart.
  rememberMemorySession(cacheKey, { session, persistence: 'memory-only' })
  return 'memory-only'
}

export function saveKnotportCloudSession(
  profileId: string,
  userDataPath: string,
  session: KnotportCloudSession,
  options: { spentOnFailure?: boolean; requireSealed?: boolean } = {}
): KnotportCloudSessionPersistence {
  const key = knotportCloudSessionKey(profileId, userDataPath)
  try {
    const persistence = writeKnotportCloudSession(
      profileId,
      userDataPath,
      session,
      options.requireSealed
    )
    unsavedRotations.delete(key)
    observeActiveTeamSession(userDataPath, profileId, session)
    return persistence
  } catch (error) {
    if (!options.spentOnFailure) {
      throw error
    }
    // Losing rotated tokens would replay spent disk tokens and risk revoking the family.
    unsavedRotations.set(key, { profileId, userDataPath, session })
    observeActiveTeamSession(userDataPath, profileId, session)
    try {
      rmSync(getKnotportCloudSessionPath(profileId, userDataPath), { force: true })
    } catch {
      // A spent token left on disk costs one sign-in after restart, never a loop.
    }
    return 'memory-only'
  }
}

function retryUnsavedRotation(key: string): void {
  const unsaved = unsavedRotations.get(key)
  if (!unsaved) {
    return
  }
  try {
    writeKnotportCloudSession(unsaved.profileId, unsaved.userDataPath, unsaved.session)
    unsavedRotations.delete(key)
  } catch {
    // Retry unsaved rotation on the next read or quit flush.
  }
}

export function flushUnsavedKnotportCloudSessions(): void {
  for (const key of unsavedRotations.keys()) {
    retryUnsavedRotation(key)
  }
}

export function readKnotportCloudSession(
  profileId: string,
  userDataPath: string,
  options?: { diskOnly: true }
): KnotportCloudSessionReadResult {
  const cacheKey = knotportCloudSessionKey(profileId, userDataPath)
  if (!options?.diskOnly) {
    retryUnsavedRotation(cacheKey)
    const unsaved = unsavedRotations.get(cacheKey)
    if (unsaved) {
      return { status: 'found', session: unsaved.session, persistence: 'memory-only' }
    }
    const memorySession = memorySessions.get(cacheKey)
    if (memorySession) {
      rememberMemorySession(cacheKey, memorySession)
      return {
        status: 'found',
        session: memorySession.session,
        persistence: memorySession.persistence
      }
    }
  }

  const path = getKnotportCloudSessionPath(profileId, userDataPath)
  if (!existsSync(path)) {
    return { status: 'missing', persistence: 'none' }
  }

  try {
    const result = decodeStoredKnotportCloudSession(readFileSync(path, 'utf-8'))
    if (!options?.diskOnly && result.status === 'found' && result.persistence !== 'none') {
      rememberMemorySession(cacheKey, { session: result.session, persistence: result.persistence })
    }
    return result
  } catch (error) {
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

export async function readStoredKnotportCloudSessionAsync(
  profileId: string,
  userDataPath: string,
  sessionWasNotReplaced: () => boolean
): Promise<KnotportCloudSessionReadResult | undefined> {
  const cached = peekMemoryKnotportCloudSession(profileId, userDataPath)
  if (cached) {
    return cached
  }
  const result = await readStoredKnotportCloudSessionFile(
    getKnotportCloudSessionPath(profileId, userDataPath)
  )
  if (!sessionWasNotReplaced()) {
    return undefined
  }
  const current = peekMemoryKnotportCloudSession(profileId, userDataPath)
  if (current) {
    return current
  }
  if (result.status === 'found' && result.persistence !== 'none') {
    cacheMemoryKnotportCloudSession(profileId, userDataPath, result.session, result.persistence)
  }
  return result
}

export function peekMemoryKnotportCloudSession(
  profileId: string,
  userDataPath: string
): KnotportCloudSessionReadResult | null {
  const key = knotportCloudSessionKey(profileId, userDataPath)
  const unsaved = unsavedRotations.get(key)
  if (unsaved) {
    return { status: 'found', session: unsaved.session, persistence: 'memory-only' }
  }
  const cached = memorySessions.get(key)
  return cached
    ? { status: 'found', session: cached.session, persistence: cached.persistence }
    : null
}

export function cacheMemoryKnotportCloudSession(
  profileId: string,
  userDataPath: string,
  session: KnotportCloudSession,
  persistence: Exclude<KnotportCloudSessionPersistence, 'none'>
): void {
  const key = knotportCloudSessionKey(profileId, userDataPath)
  unsavedRotations.delete(key)
  rememberMemorySession(key, { session, persistence })
  observeActiveTeamSession(userDataPath, profileId, session)
}

export function dropMemoryKnotportCloudSession(profileId: string, userDataPath: string): void {
  const key = knotportCloudSessionKey(profileId, userDataPath)
  unsavedRotations.delete(key)
  memorySessions.delete(key)
  observeActiveTeamSession(userDataPath, profileId, undefined)
}

export function clearKnotportCloudSession(profileId: string, userDataPath: string): void {
  const key = knotportCloudSessionKey(profileId, userDataPath)
  unsavedRotations.delete(key)
  memorySessions.delete(key)
  observeActiveTeamSession(userDataPath, profileId, undefined)
  rmSync(getKnotportCloudSessionPath(profileId, userDataPath), { force: true })
}
