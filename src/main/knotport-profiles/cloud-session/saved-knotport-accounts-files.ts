import { createHash, randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { AvatarDescriptor } from '../../../shared/conversations/people'
import {
  DEFAULT_LOCAL_KNOTPORT_PROFILE_ID,
  KNOTPORT_PROFILE_INDEX_SCHEMA_VERSION,
  createDefaultLocalKnotportProfile,
  type KnotportCloudSessionPersistence,
  type KnotportProfileIndex,
  type KnotportProfileSummary
} from '../../../shared/knotport-profiles/knotport-profiles'
import { getSecretStore } from '../../../shared/secure-storage/secret-store'
import { allowsPlaintextKnotportCloudSession } from '../cloud-auth/profile-cloud-auth-config'
import { getKnotportProfileDirectory, getKnotportProfileIndexPath } from '../profile-storage-paths'
import {
  readStoredKnotportCloudSessionFile,
  sealedSessionFormat,
  type PersistedEncryptedSession,
  type PersistedPlaintextSession
} from './profile-cloud-session-codec'
import {
  KnotportCloudSessionStorageRefusedError,
  sealedStorageRefusal
} from './profile-cloud-session-sealing'
import {
  cacheMemoryKnotportCloudSession,
  dropMemoryKnotportCloudSession,
  getKnotportCloudSessionPath,
  type KnotportCloudSession,
  type KnotportCloudSessionReadResult
} from './profile-cloud-session-store'

const SAVED_ACCOUNTS_INDEX_FILE = 'saved-knotport-accounts.json'

export type PersistedSavedKnotportAccountRecord = {
  userId: string
  cloudProfileId: string
  email: string
  displayName?: string
  knotportId?: string
  avatar?: AvatarDescriptor
  activeOrgId?: string
  activeOrgName?: string
  linkedAt: number
  lastActiveAt: number
  needsReconnect?: boolean
}

type CachedSession = {
  session: KnotportCloudSession
  persistence: Exclude<KnotportCloudSessionPersistence, 'none'>
}

const savedMemorySessions = new Map<string, CachedSession>()
const pendingReads = new Map<string, Promise<KnotportCloudSessionReadResult>>()
const pendingRemovals = new Map<string, Promise<void>>()
const writeQueues = new Map<string, Promise<void>>()

export function enqueueVaultMutation<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = writeQueues.get(key) ?? Promise.resolve()
  const next = previous.then(task, task)
  writeQueues.set(
    key,
    next.then(
      () => undefined,
      () => undefined
    )
  )
  return next
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function getSafeKnotportAccountFileSegment(userId: string): string {
  const trimmed = userId.trim()
  if (/^[A-Za-z0-9_-]{1,80}$/.test(trimmed)) {
    return trimmed
  }
  const prefix = trimmed.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48) || 'account'
  const digest = createHash('sha256').update(trimmed).digest('hex').slice(0, 12)
  return `${prefix}-${digest}`
}

export function getSavedKnotportAccountsIndexPath(profileId: string, userDataPath: string): string {
  return join(getKnotportProfileDirectory(profileId, userDataPath), SAVED_ACCOUNTS_INDEX_FILE)
}

export function getSavedKnotportAccountSessionPath(
  profileId: string,
  userDataPath: string,
  userId: string
): string {
  const safeUserId = getSafeKnotportAccountFileSegment(userId)
  return join(
    getKnotportProfileDirectory(profileId, userDataPath),
    `account-session-${safeUserId}.json.enc`
  )
}

export async function writeAtomicSecureJsonAsync(
  targetPath: string,
  payload: unknown
): Promise<void> {
  await mkdir(dirname(targetPath), { recursive: true, mode: 0o700 })
  const tmpFile = `${targetPath}.${process.pid}.${Date.now()}.${randomBytes(4).toString('hex')}.tmp`
  try {
    await writeFile(tmpFile, JSON.stringify(payload, null, 2), { encoding: 'utf-8', mode: 0o600 })
    if (process.platform !== 'win32') {
      await chmod(tmpFile, 0o600).catch(() => undefined)
    }
    await rename(tmpFile, targetPath)
  } catch (error) {
    await rm(tmpFile, { force: true }).catch(() => undefined)
    throw error
  }
}

export async function writeSealedSessionAsync(
  filePath: string,
  cacheKey: string,
  session: KnotportCloudSession,
  requireSealed = false
): Promise<Exclude<KnotportCloudSessionPersistence, 'none'>> {
  const secrets = getSecretStore()
  const refusal = requireSealed ? sealedStorageRefusal(secrets) : null
  if (refusal) {
    throw new KnotportCloudSessionStorageRefusedError(refusal)
  }
  if (!requireSealed && allowsPlaintextKnotportCloudSession()) {
    const plaintext: PersistedPlaintextSession = {
      version: 1,
      format: 'dev-plaintext-v1',
      savedAt: Date.now(),
      session
    }
    await writeAtomicSecureJsonAsync(filePath, plaintext)
    pendingReads.delete(cacheKey)
    savedMemorySessions.set(cacheKey, { session, persistence: 'dev-plaintext' })
    return 'dev-plaintext'
  }
  if (secrets.isEncryptionAvailable()) {
    const encrypted: PersistedEncryptedSession = {
      version: 1,
      format: sealedSessionFormat(secrets),
      savedAt: Date.now(),
      ciphertext: secrets.encryptString(JSON.stringify(session)).toString('base64')
    }
    await writeAtomicSecureJsonAsync(filePath, encrypted)
    pendingReads.delete(cacheKey)
    savedMemorySessions.set(cacheKey, { session, persistence: 'encrypted' })
    return 'encrypted'
  }
  pendingReads.delete(cacheKey)
  savedMemorySessions.set(cacheKey, { session, persistence: 'memory-only' })
  return 'memory-only'
}

export async function readSealedSessionAsync(
  filePath: string,
  cacheKey: string
): Promise<KnotportCloudSessionReadResult> {
  const cached = savedMemorySessions.get(cacheKey)
  if (cached) {
    return { status: 'found', session: cached.session, persistence: cached.persistence }
  }
  if (pendingRemovals.has(cacheKey)) {
    return { status: 'unreadable', persistence: 'none', error: 'The session is being removed.' }
  }
  const existing = pendingReads.get(cacheKey)
  if (existing) {
    return existing
  }
  const read = readStoredKnotportCloudSessionFile(filePath)
    .then((decoded): KnotportCloudSessionReadResult => {
      // A Keychain prompt can outlast a sign-out or replacement of the saved session.
      if (pendingReads.get(cacheKey) !== read) {
        return {
          status: 'unreadable',
          persistence: 'none',
          error: 'The saved Knotport account session changed while it was being read.'
        }
      }
      if (decoded.status === 'found' && decoded.persistence !== 'none') {
        savedMemorySessions.set(cacheKey, {
          session: decoded.session,
          persistence: decoded.persistence
        })
      }
      return decoded
    })
    .finally(() => {
      if (pendingReads.get(cacheKey) === read) {
        pendingReads.delete(cacheKey)
      }
    })
  pendingReads.set(cacheKey, read)
  return read
}

export async function clearSealedSessionAsync(filePath: string, cacheKey: string): Promise<void> {
  pendingReads.delete(cacheKey)
  savedMemorySessions.delete(cacheKey)
  const removal = rm(filePath, { force: true }).catch(() => undefined)
  pendingRemovals.set(cacheKey, removal)
  await removal
  if (pendingRemovals.get(cacheKey) === removal) {
    pendingRemovals.delete(cacheKey)
  }
}

export async function writeActiveCloudSessionAsync(
  profileId: string,
  userDataPath: string,
  session: KnotportCloudSession
): Promise<void> {
  const persistence = await writeSealedSessionAsync(
    getKnotportCloudSessionPath(profileId, userDataPath),
    `${userDataPath}\0${profileId}\0active`,
    session
  )
  cacheMemoryKnotportCloudSession(profileId, userDataPath, session, persistence)
}

export async function clearActiveCloudSessionAsync(
  profileId: string,
  userDataPath: string
): Promise<void> {
  dropMemoryKnotportCloudSession(profileId, userDataPath)
  await clearSealedSessionAsync(
    getKnotportCloudSessionPath(profileId, userDataPath),
    `${userDataPath}\0${profileId}\0active`
  )
}

function isProfileSummary(value: unknown): value is KnotportProfileSummary {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    (value.kind === 'local' || value.kind === 'cloud-linked')
  )
}

export async function readProfileIndexAsync(userDataPath: string): Promise<KnotportProfileIndex> {
  try {
    const raw = await readFile(getKnotportProfileIndexPath(userDataPath), 'utf-8')
    const parsed: unknown = JSON.parse(raw)
    if (
      isObject(parsed) &&
      typeof parsed.activeProfileId === 'string' &&
      Array.isArray(parsed.profiles)
    ) {
      const profiles = parsed.profiles.filter(isProfileSummary)
      if (profiles.length > 0) {
        return {
          schemaVersion:
            typeof parsed.schemaVersion === 'number'
              ? parsed.schemaVersion
              : KNOTPORT_PROFILE_INDEX_SCHEMA_VERSION,
          activeProfileId: parsed.activeProfileId,
          profiles
        }
      }
    }
  } catch {
    // Fall back to default local profile index if none exists yet.
  }
  return {
    schemaVersion: KNOTPORT_PROFILE_INDEX_SCHEMA_VERSION,
    activeProfileId: DEFAULT_LOCAL_KNOTPORT_PROFILE_ID,
    profiles: [createDefaultLocalKnotportProfile(Date.now())]
  }
}

export async function writeProfileIndexAsync(
  userDataPath: string,
  index: KnotportProfileIndex
): Promise<void> {
  await writeAtomicSecureJsonAsync(getKnotportProfileIndexPath(userDataPath), index)
}
