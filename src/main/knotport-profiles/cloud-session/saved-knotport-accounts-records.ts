import { readFile } from 'node:fs/promises'
import type { AvatarDescriptor } from '../../../shared/conversations/people'
import type {
  KnotportProfileCloudSummary,
  SavedKnotportAccountSummary
} from '../../../shared/knotport-profiles/knotport-profiles'
import { getKnotportCloudAuthConfig } from '../cloud-auth/profile-cloud-auth-config'
import type { KnotportCloudSessionExchangeResponse } from './profile-cloud-session-exchange'
import {
  getSavedKnotportAccountSessionPath,
  getSavedKnotportAccountsIndexPath,
  isObject,
  readProfileIndexAsync,
  readSealedSessionAsync,
  writeAtomicSecureJsonAsync,
  type PersistedSavedKnotportAccountRecord
} from './saved-knotport-accounts-files'
import {
  getKnotportCloudSessionPath,
  peekMemoryKnotportCloudSession,
  type KnotportCloudSession,
  type KnotportCloudSessionReadResult
} from './profile-cloud-session-store'

export const savedAccountCacheKey = (
  profileId: string,
  userDataPath: string,
  userId: string
): string => `${userDataPath}\0${profileId}\0saved-account\0${userId}`

export const savedVaultQueueKey = (profileId: string, userDataPath: string): string =>
  `${userDataPath}\0${profileId}\0vault`

export const stampSavedSessionIdentity = (
  session: KnotportCloudSession,
  cloud: Pick<KnotportProfileCloudSummary, 'userId' | 'cloudProfileId'>
): KnotportCloudSession =>
  session.identity?.userId === cloud.userId &&
  session.identity.cloudProfileId === cloud.cloudProfileId
    ? session
    : { ...session, identity: { userId: cloud.userId, cloudProfileId: cloud.cloudProfileId } }

function parseSavedAvatar(value: unknown): AvatarDescriptor | undefined {
  if (!isObject(value)) {
    return undefined
  }
  const versionField =
    typeof value.version === 'number' && Number.isInteger(value.version) && value.version >= 0
      ? { version: value.version }
      : {}
  if (value.source === 'generated' && typeof value.seed === 'string' && value.seed.trim()) {
    return { source: 'generated', style: 'glass', seed: value.seed.trim(), ...versionField }
  }
  if (
    value.source === 'uploaded' &&
    typeof value.uploadedAsset === 'string' &&
    value.uploadedAsset.trim()
  ) {
    return { source: 'uploaded', uploadedAsset: value.uploadedAsset.trim(), ...versionField }
  }
  return undefined
}

function parseSavedRecord(value: unknown): PersistedSavedKnotportAccountRecord | null {
  if (!isObject(value)) {
    return null
  }
  const userId = typeof value.userId === 'string' ? value.userId.trim() : ''
  const cloudProfileId = typeof value.cloudProfileId === 'string' ? value.cloudProfileId.trim() : ''
  const email = typeof value.email === 'string' ? value.email.trim() : ''
  if (!userId || !cloudProfileId || !email) {
    return null
  }
  const displayName = typeof value.displayName === 'string' ? value.displayName.trim() : ''
  const knotportId =
    typeof value.knotportId === 'string' ? value.knotportId.trim().replace(/^@/, '') : ''
  const activeOrgId = typeof value.activeOrgId === 'string' ? value.activeOrgId.trim() : ''
  const activeOrgName = typeof value.activeOrgName === 'string' ? value.activeOrgName.trim() : ''
  const linkedAt =
    typeof value.linkedAt === 'number' && Number.isFinite(value.linkedAt)
      ? value.linkedAt
      : Date.now()
  const lastActiveAt =
    typeof value.lastActiveAt === 'number' && Number.isFinite(value.lastActiveAt)
      ? value.lastActiveAt
      : linkedAt
  const avatar = parseSavedAvatar(value.avatar)
  return {
    userId,
    cloudProfileId,
    email,
    ...(displayName ? { displayName } : {}),
    ...(knotportId ? { knotportId } : {}),
    ...(avatar ? { avatar } : {}),
    ...(activeOrgId ? { activeOrgId } : {}),
    ...(activeOrgName ? { activeOrgName } : {}),
    linkedAt,
    lastActiveAt,
    ...(value.needsReconnect === true ? { needsReconnect: true } : {})
  }
}

export async function readSavedKnotportAccountRecords(
  profileId: string,
  userDataPath: string
): Promise<PersistedSavedKnotportAccountRecord[]> {
  try {
    const raw = await readFile(getSavedKnotportAccountsIndexPath(profileId, userDataPath), 'utf-8')
    const parsed: unknown = JSON.parse(raw)
    if (!isObject(parsed) || parsed.version !== 1 || !Array.isArray(parsed.accounts)) {
      return []
    }
    const seen = new Set<string>()
    const records: PersistedSavedKnotportAccountRecord[] = []
    for (const item of parsed.accounts) {
      const record = parseSavedRecord(item)
      if (record && !seen.has(record.userId)) {
        seen.add(record.userId)
        records.push(record)
      }
    }
    return records
  } catch {
    return []
  }
}

export const writeSavedKnotportAccountRecords = (
  profileId: string,
  userDataPath: string,
  accounts: PersistedSavedKnotportAccountRecord[]
): Promise<void> =>
  writeAtomicSecureJsonAsync(getSavedKnotportAccountsIndexPath(profileId, userDataPath), {
    version: 1,
    accounts
  })

export function readSavedKnotportAccountSession(
  profileId: string,
  userDataPath: string,
  userId: string
): Promise<KnotportCloudSessionReadResult> {
  return readSealedSessionAsync(
    getSavedKnotportAccountSessionPath(profileId, userDataPath, userId),
    savedAccountCacheKey(profileId, userDataPath, userId)
  )
}

export function exchangeFromSavedKnotportAccount(
  record: PersistedSavedKnotportAccountRecord,
  session: KnotportCloudSession
): KnotportCloudSessionExchangeResponse {
  return {
    accessToken: session.accessToken,
    refreshToken: session.refreshToken,
    expiresAt: session.expiresAt,
    cloud: {
      userId: record.userId,
      cloudProfileId: record.cloudProfileId,
      email: record.email,
      ...(record.displayName ? { displayName: record.displayName } : {}),
      ...(record.activeOrgId ? { activeOrgId: record.activeOrgId } : {}),
      ...(record.activeOrgName ? { activeOrgName: record.activeOrgName } : {}),
      linkedAt: record.linkedAt
    },
    organizations: session.organizations,
    capabilities: session.capabilities,
    ...(session.confirmedSession ? { confirmedSession: session.confirmedSession } : {}),
    ...(session.wakeToken ? { wakeToken: session.wakeToken } : {})
  }
}

export async function listSavedKnotportAccounts(
  profileId: string,
  userDataPath: string
): Promise<SavedKnotportAccountSummary[]> {
  const index = await readProfileIndexAsync(userDataPath)
  const activeCloud = index.profiles.find((entry) => entry.id === profileId)?.cloud
  const activeSession = activeCloud
    ? (peekMemoryKnotportCloudSession(profileId, userDataPath) ??
      (await readSealedSessionAsync(
        getKnotportCloudSessionPath(profileId, userDataPath),
        `${userDataPath}\0${profileId}\0active`
      )))
    : null
  const activeNeedsReconnect = Boolean(activeCloud && activeSession?.status !== 'found')
  const configured = getKnotportCloudAuthConfig().configured
  const records = [...(await readSavedKnotportAccountRecords(profileId, userDataPath))]
  if (activeCloud && !records.some((entry) => entry.userId === activeCloud.userId)) {
    records.unshift({
      ...activeCloud,
      lastActiveAt: activeCloud.linkedAt || 0,
      ...(activeNeedsReconnect ? { needsReconnect: true } : {})
    })
  }
  const summaries = await Promise.all(
    records.map(async (record): Promise<SavedKnotportAccountSummary> => {
      const isCurrent = activeCloud?.userId === record.userId && configured
      const savedSession = isCurrent
        ? activeSession
        : await readSavedKnotportAccountSession(profileId, userDataPath, record.userId)
      const needsReconnect = isCurrent
        ? activeNeedsReconnect
        : Boolean(record.needsReconnect) || savedSession?.status !== 'found'
      const displayName = (isCurrent && activeCloud?.displayName) || record.displayName
      return {
        userId: record.userId,
        cloudProfileId: record.cloudProfileId,
        email: (isCurrent && activeCloud?.email) || record.email,
        ...(displayName ? { displayName } : {}),
        ...(record.knotportId ? { knotportId: record.knotportId } : {}),
        avatar: record.avatar ?? { source: 'generated', style: 'glass', seed: record.userId },
        lastActiveAt: record.lastActiveAt,
        isActive: isCurrent,
        ...(needsReconnect ? { needsReconnect: true } : {})
      }
    })
  )
  return summaries.sort((a, b) =>
    a.isActive !== b.isActive ? (a.isActive ? -1 : 1) : b.lastActiveAt - a.lastActiveAt
  )
}
