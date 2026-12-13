import { rm } from 'node:fs/promises'
import type { AvatarDescriptor } from '../../../shared/conversations/people'
import type { KnotportProfileCloudSummary } from '../../../shared/knotport-profiles/knotport-profiles'
import {
  clearSealedSessionAsync,
  enqueueVaultMutation,
  getSafeKnotportAccountFileSegment,
  getSavedKnotportAccountSessionPath,
  getSavedKnotportAccountsIndexPath,
  readProfileIndexAsync,
  writeSealedSessionAsync,
  type PersistedSavedKnotportAccountRecord
} from './saved-knotport-accounts-files'
import {
  exchangeFromSavedKnotportAccount,
  listSavedKnotportAccounts,
  readSavedKnotportAccountRecords,
  readSavedKnotportAccountSession,
  savedAccountCacheKey,
  savedVaultQueueKey,
  stampSavedSessionIdentity,
  writeSavedKnotportAccountRecords
} from './saved-knotport-accounts-records'
import type {
  KnotportCloudSession,
  KnotportCloudSessionReadResult
} from './profile-cloud-session-store'

export {
  exchangeFromSavedKnotportAccount,
  getSafeKnotportAccountFileSegment,
  getSavedKnotportAccountSessionPath,
  getSavedKnotportAccountsIndexPath,
  listSavedKnotportAccounts,
  readSavedKnotportAccountRecords,
  readSavedKnotportAccountSession,
  type PersistedSavedKnotportAccountRecord
}

export function upsertSavedKnotportAccount(
  profileId: string,
  userDataPath: string,
  input: {
    cloud: KnotportProfileCloudSummary
    session?: KnotportCloudSession
    knotportId?: string | null
    avatar?: AvatarDescriptor
    touchLastActive?: boolean
    needsReconnect?: boolean
    requireSealed?: boolean
    now?: number
  }
): Promise<void> {
  return enqueueVaultMutation(savedVaultQueueKey(profileId, userDataPath), async () => {
    const now = input.now ?? Date.now()
    if (input.session) {
      await writeSealedSessionAsync(
        getSavedKnotportAccountSessionPath(profileId, userDataPath, input.cloud.userId),
        savedAccountCacheKey(profileId, userDataPath, input.cloud.userId),
        stampSavedSessionIdentity(input.session, input.cloud),
        input.requireSealed
      )
    }
    const records = await readSavedKnotportAccountRecords(profileId, userDataPath)
    const existing = records.find((item) => item.userId === input.cloud.userId)
    const cleanHandle =
      input.knotportId === undefined
        ? existing?.knotportId
        : input.knotportId?.trim().replace(/^@/, '') || undefined
    const avatar = input.avatar ?? existing?.avatar
    const displayName = input.cloud.displayName?.trim() || existing?.displayName
    const nextRecord: PersistedSavedKnotportAccountRecord = {
      userId: input.cloud.userId,
      cloudProfileId: input.cloud.cloudProfileId,
      email: input.cloud.email,
      ...(displayName ? { displayName } : {}),
      ...(cleanHandle ? { knotportId: cleanHandle } : {}),
      ...(avatar ? { avatar } : {}),
      ...(input.cloud.activeOrgId ? { activeOrgId: input.cloud.activeOrgId } : {}),
      ...(input.cloud.activeOrgName ? { activeOrgName: input.cloud.activeOrgName } : {}),
      linkedAt: input.cloud.linkedAt || existing?.linkedAt || now,
      lastActiveAt: input.touchLastActive === false && existing ? existing.lastActiveAt : now,
      ...(input.needsReconnect ? { needsReconnect: true } : {})
    }
    await writeSavedKnotportAccountRecords(
      profileId,
      userDataPath,
      existing
        ? records.map((item) => (item.userId === input.cloud.userId ? nextRecord : item))
        : [nextRecord, ...records]
    )
  })
}

export function syncSavedKnotportAccountSession(
  profileId: string,
  userDataPath: string,
  userId: string,
  session: KnotportCloudSession,
  cloud?: KnotportProfileCloudSummary
): Promise<void> {
  return enqueueVaultMutation(savedVaultQueueKey(profileId, userDataPath), async () => {
    const records = await readSavedKnotportAccountRecords(profileId, userDataPath)
    const existing = records.find((item) => item.userId === userId)
    const identity = cloud ?? existing ?? session.identity
    if (!identity) {
      return
    }
    await writeSealedSessionAsync(
      getSavedKnotportAccountSessionPath(profileId, userDataPath, userId),
      savedAccountCacheKey(profileId, userDataPath, userId),
      stampSavedSessionIdentity(session, {
        userId: identity.userId,
        cloudProfileId: identity.cloudProfileId
      })
    ).catch(() => undefined)
    if (cloud) {
      const displayName = cloud.displayName?.trim() || existing?.displayName
      const updated: PersistedSavedKnotportAccountRecord = {
        ...existing,
        userId: cloud.userId,
        cloudProfileId: cloud.cloudProfileId,
        email: cloud.email,
        ...(displayName ? { displayName } : {}),
        ...(cloud.activeOrgId ? { activeOrgId: cloud.activeOrgId } : {}),
        ...(cloud.activeOrgName ? { activeOrgName: cloud.activeOrgName } : {}),
        linkedAt: cloud.linkedAt || existing?.linkedAt || Date.now(),
        lastActiveAt: existing?.lastActiveAt ?? Date.now()
      }
      delete updated.needsReconnect
      await writeSavedKnotportAccountRecords(
        profileId,
        userDataPath,
        existing ? records.map((r) => (r.userId === userId ? updated : r)) : [updated, ...records]
      )
    } else if (existing?.needsReconnect) {
      await writeSavedKnotportAccountRecords(
        profileId,
        userDataPath,
        records.map((r) => (r.userId === userId ? { ...r, needsReconnect: undefined } : r))
      )
    }
  })
}

export function updateSavedKnotportAccountProfileMetadata(
  profileId: string,
  userDataPath: string,
  userId: string,
  patch: {
    displayName?: string | null
    email?: string | null
    knotportId?: string | null
    avatar?: AvatarDescriptor
  }
): Promise<boolean> {
  return enqueueVaultMutation(savedVaultQueueKey(profileId, userDataPath), async () => {
    const records = await readSavedKnotportAccountRecords(profileId, userDataPath)
    let existing = records.find((item) => item.userId === userId)
    if (!existing) {
      const activeCloud = (await readProfileIndexAsync(userDataPath)).profiles.find(
        (p) => p.id === profileId
      )?.cloud
      if (!activeCloud || activeCloud.userId !== userId) {
        return false
      }
      existing = { ...activeCloud, lastActiveAt: activeCloud.linkedAt || Date.now() }
    }
    const displayName =
      patch.displayName === undefined
        ? existing.displayName
        : patch.displayName?.trim() || undefined
    const knotportId =
      patch.knotportId === undefined
        ? existing.knotportId
        : patch.knotportId?.trim().replace(/^@/, '') || undefined
    const updated: PersistedSavedKnotportAccountRecord = {
      ...existing,
      email: patch.email?.trim() || existing.email,
      displayName,
      knotportId,
      avatar: patch.avatar ?? existing.avatar
    }
    if (!updated.displayName) {
      delete updated.displayName
    }
    if (!updated.knotportId) {
      delete updated.knotportId
    }
    if (!updated.avatar) {
      delete updated.avatar
    }
    const inList = records.some((item) => item.userId === userId)
    if (inList && JSON.stringify(existing) === JSON.stringify(updated)) {
      return false
    }
    await writeSavedKnotportAccountRecords(
      profileId,
      userDataPath,
      inList ? records.map((r) => (r.userId === userId ? updated : r)) : [updated, ...records]
    )
    return true
  })
}

export function markSavedKnotportAccountNeedsReconnect(
  profileId: string,
  userDataPath: string,
  userId: string
): Promise<void> {
  return enqueueVaultMutation(savedVaultQueueKey(profileId, userDataPath), async () => {
    await clearSealedSessionAsync(
      getSavedKnotportAccountSessionPath(profileId, userDataPath, userId),
      savedAccountCacheKey(profileId, userDataPath, userId)
    )
    const records = await readSavedKnotportAccountRecords(profileId, userDataPath)
    if (records.some((item) => item.userId === userId)) {
      await writeSavedKnotportAccountRecords(
        profileId,
        userDataPath,
        records.map((r) => (r.userId === userId ? { ...r, needsReconnect: true } : r))
      )
    }
  })
}

export function touchSavedKnotportAccountActive(
  profileId: string,
  userDataPath: string,
  userId: string,
  now = Date.now()
): Promise<void> {
  return enqueueVaultMutation(savedVaultQueueKey(profileId, userDataPath), async () => {
    const records = await readSavedKnotportAccountRecords(profileId, userDataPath)
    if (!records.some((item) => item.userId === userId)) {
      return
    }
    await writeSavedKnotportAccountRecords(
      profileId,
      userDataPath,
      records.map((item) => {
        if (item.userId !== userId) {
          return item
        }
        const { needsReconnect: _needsReconnect, ...rest } = item
        return { ...rest, lastActiveAt: now }
      })
    )
  })
}

export function removeSavedKnotportAccount(
  profileId: string,
  userDataPath: string,
  userId: string
): Promise<KnotportCloudSessionReadResult> {
  return enqueueVaultMutation(savedVaultQueueKey(profileId, userDataPath), async () => {
    const session = await readSavedKnotportAccountSession(profileId, userDataPath, userId)
    await clearSealedSessionAsync(
      getSavedKnotportAccountSessionPath(profileId, userDataPath, userId),
      savedAccountCacheKey(profileId, userDataPath, userId)
    )
    const records = await readSavedKnotportAccountRecords(profileId, userDataPath)
    const filtered = records.filter((item) => item.userId !== userId)
    if (filtered.length !== records.length) {
      await writeSavedKnotportAccountRecords(profileId, userDataPath, filtered)
    }
    return session
  })
}

export function clearAllSavedKnotportAccounts(
  profileId: string,
  userDataPath: string
): Promise<KnotportCloudSession[]> {
  return enqueueVaultMutation(savedVaultQueueKey(profileId, userDataPath), async () => {
    const records = await readSavedKnotportAccountRecords(profileId, userDataPath)
    const sessions: KnotportCloudSession[] = []
    for (const record of records) {
      const read = await readSavedKnotportAccountSession(profileId, userDataPath, record.userId)
      if (read.status === 'found') {
        sessions.push(read.session)
      }
      await clearSealedSessionAsync(
        getSavedKnotportAccountSessionPath(profileId, userDataPath, record.userId),
        savedAccountCacheKey(profileId, userDataPath, record.userId)
      )
    }
    await rm(getSavedKnotportAccountsIndexPath(profileId, userDataPath), { force: true }).catch(
      () => undefined
    )
    return sessions
  })
}
