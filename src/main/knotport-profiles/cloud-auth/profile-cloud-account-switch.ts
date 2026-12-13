import type {
  KnotportProfileListState,
  SavedKnotportAccountSummary,
  SignOutKnotportAccountResult,
  SwitchKnotportAccountResult
} from '../../../shared/knotport-profiles/knotport-profiles'
import type { KnotportAccountLifecycleHooks } from '../knotport-account-service'
import type { CloudSessionCommitGuards } from '../cloud-session/profile-cloud-session-commit'
import {
  markCloudSessionOwnerSignedIn,
  markCloudSessionOwnerSignedOut,
  sessionFromExchange
} from '../cloud-session/profile-cloud-session-owner'
import type { KnotportCloudSession } from '../cloud-session/profile-cloud-session-store'
import {
  clearActiveCloudSessionAsync,
  readProfileIndexAsync,
  writeActiveCloudSessionAsync
} from '../cloud-session/saved-knotport-accounts-files'
import {
  exchangeFromSavedKnotportAccount,
  listSavedKnotportAccounts,
  markSavedKnotportAccountNeedsReconnect,
  readSavedKnotportAccountRecords,
  readSavedKnotportAccountSession,
  removeSavedKnotportAccount,
  touchSavedKnotportAccountActive,
  upsertSavedKnotportAccount,
  type PersistedSavedKnotportAccountRecord
} from '../cloud-session/saved-knotport-accounts-store'
import {
  buildAuthStatusAsync,
  findSavedTargetAsync,
  linkProfileCloudAsync,
  managedPolicyRefusal,
  readCurrentActiveSessionAsync
} from './profile-cloud-account-state'
import {
  getKnotportCloudAuthConfig,
  isKnotportCloudDevAuthEnabled
} from './profile-cloud-auth-config'
import { revokeKnotportCloudSession } from './profile-cloud-client'
import * as connectAttempts from './profile-cloud-connect-attempts'
import { endKnotportCloudSignInProgress } from './profile-cloud-sign-in-progress'

export async function listSavedAccountsForActiveProfile(
  userDataPath: string
): Promise<SavedKnotportAccountSummary[]> {
  const index = await readProfileIndexAsync(userDataPath)
  return listSavedKnotportAccounts(index.activeProfileId, userDataPath)
}

export async function switchKnotportAccountInProfile(
  userDataPath: string,
  userId: string,
  options: {
    mayCommit?: CloudSessionCommitGuards['mayCommit']
    hooks?: KnotportAccountLifecycleHooks
  } = {}
): Promise<SwitchKnotportAccountResult> {
  const trimmed = userId.trim()
  const state = await buildAuthStatusAsync(userDataPath)
  const { profileId, currentCloud } = state
  if (!trimmed) {
    return {
      status: 'failed',
      auth: state.auth,
      savedAccounts: await listSavedKnotportAccounts(profileId, userDataPath),
      error: 'Missing account identifier.'
    }
  }
  if (currentCloud?.userId === trimmed && state.auth.state === 'connected') {
    await touchSavedKnotportAccountActive(profileId, userDataPath, trimmed)
    return {
      status: 'already-active',
      auth: state.auth,
      savedAccounts: await listSavedKnotportAccounts(profileId, userDataPath),
      activeProfileId: state.list.activeProfileId,
      profiles: state.list.profiles
    }
  }
  const target = await findSavedTargetAsync(profileId, userDataPath, trimmed, currentCloud)
  if (!target || target.session.status !== 'found') {
    if (target) {
      await markSavedKnotportAccountNeedsReconnect(profileId, userDataPath, trimmed)
    }
    return {
      status: 'reconnect-required',
      auth: state.auth,
      savedAccounts: await listSavedKnotportAccounts(profileId, userDataPath)
    }
  }
  const refusal =
    managedPolicyRefusal(target.session.session.organizations, target.record.activeOrgId) ??
    options.mayCommit?.({
      profileId,
      nextUserId: trimmed,
      currentUserId: currentCloud?.userId ?? null
    })
  if (refusal) {
    return {
      status: 'failed',
      auth: state.auth,
      savedAccounts: await listSavedKnotportAccounts(profileId, userDataPath),
      error: refusal
    }
  }
  const currentSession = await readCurrentActiveSessionAsync(profileId, userDataPath)
  if (
    currentCloud &&
    currentCloud.userId !== trimmed &&
    currentSession.status === 'found' &&
    (!currentSession.session.identity ||
      currentSession.session.identity.userId === currentCloud.userId)
  ) {
    await upsertSavedKnotportAccount(profileId, userDataPath, {
      cloud: currentCloud,
      session: currentSession.session,
      touchLastActive: false
    })
  }
  try {
    await options.hooks?.onPrepareAccountSwitch?.(trimmed)
  } catch {
    return {
      status: 'failed',
      auth: state.auth,
      savedAccounts: await listSavedKnotportAccounts(profileId, userDataPath),
      error: 'Could not prepare bots for the account switch. Try again from their host.'
    }
  }
  connectAttempts.supersedeCloudConnectAttempts()
  endKnotportCloudSignInProgress()
  await options.hooks?.onBeforeSignOut?.(trimmed)
  let list: KnotportProfileListState
  try {
    const exchange = exchangeFromSavedKnotportAccount(target.record, target.session.session)
    await writeActiveCloudSessionAsync(profileId, userDataPath, sessionFromExchange(exchange))
    markCloudSessionOwnerSignedIn(profileId, userDataPath)
    list = await linkProfileCloudAsync(profileId, userDataPath, exchange.cloud)
    await touchSavedKnotportAccountActive(profileId, userDataPath, trimmed)
  } finally {
    options.hooks?.onAfterSignOut?.()
  }
  options.hooks?.onAuthMutation?.()
  options.hooks?.onSignedIn?.()
  const next = await buildAuthStatusAsync(userDataPath)
  return {
    status: 'switched',
    auth: next.auth,
    savedAccounts: await listSavedKnotportAccounts(profileId, userDataPath),
    activeProfileId: list.activeProfileId,
    profiles: list.profiles
  }
}

async function findFallbackAccount(
  profileId: string,
  userDataPath: string,
  outgoingId: string,
  mayCommit?: CloudSessionCommitGuards['mayCommit']
): Promise<{ record: PersistedSavedKnotportAccountRecord; session: KnotportCloudSession } | null> {
  const remaining = [...(await readSavedKnotportAccountRecords(profileId, userDataPath))].sort(
    (a, b) => b.lastActiveAt - a.lastActiveAt
  )
  for (const record of remaining) {
    if (record.userId === outgoingId) {
      continue
    }
    const saved = await readSavedKnotportAccountSession(profileId, userDataPath, record.userId)
    if (
      saved.status === 'found' &&
      !managedPolicyRefusal(saved.session.organizations, record.activeOrgId) &&
      !mayCommit?.({ profileId, nextUserId: record.userId, currentUserId: null })
    ) {
      return { record, session: saved.session }
    }
  }
  return null
}

export async function signOutSavedKnotportAccountInProfile(
  userDataPath: string,
  userId: string,
  options: {
    mayCommit?: CloudSessionCommitGuards['mayCommit']
    hooks?: KnotportAccountLifecycleHooks
    notifySignOutStarted?: () => void
  } = {}
): Promise<SignOutKnotportAccountResult> {
  const trimmed = userId.trim()
  const state = await buildAuthStatusAsync(userDataPath)
  const { profileId, currentCloud } = state
  const configState = getKnotportCloudAuthConfig()
  if (!trimmed || currentCloud?.userId !== trimmed) {
    const removed = trimmed
      ? await removeSavedKnotportAccount(profileId, userDataPath, trimmed)
      : ({ status: 'missing', persistence: 'none' } as const)
    if (!isKnotportCloudDevAuthEnabled() && configState.configured && removed.status === 'found') {
      await revokeKnotportCloudSession(configState.config, removed.session).catch(() => undefined)
    }
    options.hooks?.onAuthMutation?.()
    return {
      status: 'signed-out',
      auth: state.auth,
      savedAccounts: await listSavedKnotportAccounts(profileId, userDataPath),
      activeProfileId: state.list.activeProfileId,
      profiles: state.list.profiles
    }
  }
  options.notifySignOutStarted?.()
  const signOutEpoch = connectAttempts.supersedeCloudConnectAttempts()
  endKnotportCloudSignInProgress()
  const candidate = await findFallbackAccount(profileId, userDataPath, trimmed, options.mayCommit)
  let nextAccountId: string | undefined
  if (candidate) {
    try {
      await options.hooks?.onPrepareAccountSwitch?.(candidate.record.userId)
      nextAccountId = candidate.record.userId
    } catch {
      // Signing out must remain possible when the bot host is unreachable.
    }
  }
  await options.hooks?.onBeforeSignOut?.(nextAccountId)
  const activeSession = await readCurrentActiveSessionAsync(profileId, userDataPath)
  const savedSession = await removeSavedKnotportAccount(profileId, userDataPath, trimmed)
  const toRevoke =
    activeSession.status === 'found'
      ? activeSession.session
      : savedSession.status === 'found'
        ? savedSession.session
        : null
  if (!isKnotportCloudDevAuthEnabled() && configState.configured && toRevoke) {
    await revokeKnotportCloudSession(configState.config, toRevoke).catch(() => undefined)
  }
  let switched = false
  let list = state.list
  try {
    if (connectAttempts.cloudConnectLinkEpoch() <= signOutEpoch) {
      const fallback = await findFallbackAccount(
        profileId,
        userDataPath,
        trimmed,
        options.mayCommit
      )
      if (fallback) {
        const exchange = exchangeFromSavedKnotportAccount(fallback.record, fallback.session)
        await writeActiveCloudSessionAsync(profileId, userDataPath, sessionFromExchange(exchange))
        markCloudSessionOwnerSignedIn(profileId, userDataPath)
        list = await linkProfileCloudAsync(profileId, userDataPath, exchange.cloud)
        await touchSavedKnotportAccountActive(profileId, userDataPath, fallback.record.userId)
        switched = true
      } else {
        markCloudSessionOwnerSignedOut(profileId, userDataPath)
        await clearActiveCloudSessionAsync(profileId, userDataPath)
        list = await linkProfileCloudAsync(profileId, userDataPath, undefined)
      }
    }
  } finally {
    options.hooks?.onAfterSignOut?.()
  }
  options.hooks?.onAuthMutation?.()
  if (switched) {
    options.hooks?.onSignedIn?.()
  }
  const next = await buildAuthStatusAsync(userDataPath)
  return {
    status: switched ? 'switched' : 'signed-out',
    auth: next.auth,
    savedAccounts: await listSavedKnotportAccounts(profileId, userDataPath),
    activeProfileId: list.activeProfileId,
    profiles: list.profiles
  }
}
