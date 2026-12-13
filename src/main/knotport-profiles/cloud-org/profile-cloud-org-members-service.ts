import type {
  KnotportProfileOrgInviteRevokeArgs,
  KnotportProfileOrgMemberChangeRoleArgs,
  KnotportProfileOrgMemberInviteArgs,
  KnotportProfileOrgMemberMutationResult,
  KnotportProfileOrgMemberRemoveArgs,
  KnotportProfileOrgMembersListResult
} from '../../../shared/knotport-profiles/knotport-profiles'
import type { ActiveKnotportProfileState } from '../profile-index-store'
import { ensureActiveKnotportProfile } from '../profile-index-store'
import type { KnotportCloudAuthConfig } from '../cloud-auth/profile-cloud-auth-config'
import {
  getKnotportCloudAuthConfig,
  isKnotportCloudDevAuthEnabled
} from '../cloud-auth/profile-cloud-auth-config'
import type { KnotportCloudSession } from '../cloud-session/profile-cloud-session-store'
import { KnotportCloudRequestError } from '../cloud-auth/profile-cloud-client'
import { runWithFreshKnotportCloudSession } from '../cloud-session/profile-cloud-session-refresh'
import {
  changeKnotportCloudOrgMemberRole,
  inviteKnotportCloudOrgMember,
  listKnotportCloudOrgMembers,
  removeKnotportCloudOrgMember,
  revokeKnotportCloudOrgInvite
} from './profile-cloud-org-members-client'
import {
  changeDevKnotportCloudOrgMemberRole,
  inviteDevKnotportCloudOrgMember,
  listDevKnotportCloudOrgMembers,
  removeDevKnotportCloudOrgMember,
  revokeDevKnotportCloudOrgInvite
} from './profile-cloud-dev-org-members'

type OrgCallResult<T> =
  | { status: 'ok'; value: T }
  | { status: 'reconnect-required' }
  | { status: 'request-error'; error: KnotportCloudRequestError }
  | { status: 'failed'; error: string }

// Only 401 should trigger session refresh; return business/permission failures as values.
async function runOrgMemberCall<T>(
  config: KnotportCloudAuthConfig,
  active: ActiveKnotportProfileState,
  userDataPath: string,
  call: (session: KnotportCloudSession) => Promise<T>
): Promise<OrgCallResult<T>> {
  try {
    const operation = await runWithFreshKnotportCloudSession(
      config,
      active,
      userDataPath,
      async (session) => {
        try {
          return { ok: true as const, value: await call(session) }
        } catch (error) {
          if (error instanceof KnotportCloudRequestError && error.statusCode !== 401) {
            return { ok: false as const, error }
          }
          throw error
        }
      }
    )
    if (operation.status !== 'ok') {
      return { status: 'reconnect-required' }
    }
    const outcome = operation.value
    return outcome.ok
      ? { status: 'ok', value: outcome.value }
      : { status: 'request-error', error: outcome.error }
  } catch (error) {
    return { status: 'failed', error: error instanceof Error ? error.message : String(error) }
  }
}

function mapMutationRequestError(
  error: KnotportCloudRequestError
): KnotportProfileOrgMemberMutationResult {
  switch (error.statusCode) {
    case 403:
      return { status: 'forbidden' }
    case 404:
      return { status: 'not-found' }
    case 409:
      return {
        status: 'conflict',
        reason: error.errorCode === 'already_member' ? 'already_member' : 'already_invited'
      }
    case 400:
      return {
        status: 'invalid',
        reason:
          error.errorCode === 'cannot_remove_self' ? 'cannot_remove_self' : 'cannot_change_own_role'
      }
    default:
      return { status: 'failed', error: error.message }
  }
}

function mapMutationResult(result: OrgCallResult<void>): KnotportProfileOrgMemberMutationResult {
  switch (result.status) {
    case 'ok':
      return { status: 'ok' }
    case 'reconnect-required':
      return { status: 'reconnect-required' }
    case 'request-error':
      return mapMutationRequestError(result.error)
    case 'failed':
      return { status: 'failed', error: result.error }
  }
}

export async function listKnotportProfileOrgMembers(
  userDataPath: string,
  orgId: string
): Promise<KnotportProfileOrgMembersListResult> {
  const active = ensureActiveKnotportProfile(userDataPath)
  if (isKnotportCloudDevAuthEnabled()) {
    return { status: 'ok', roster: listDevKnotportCloudOrgMembers(orgId) }
  }
  const configState = getKnotportCloudAuthConfig()
  if (!configState.configured) {
    return { status: 'unconfigured' }
  }
  const result = await runOrgMemberCall(configState.config, active, userDataPath, (session) =>
    listKnotportCloudOrgMembers(configState.config, session, orgId)
  )
  switch (result.status) {
    case 'ok':
      return { status: 'ok', roster: result.value }
    case 'reconnect-required':
      return { status: 'reconnect-required' }
    case 'request-error':
      return { status: 'failed', error: result.error.message }
    case 'failed':
      return { status: 'failed', error: result.error }
  }
}

export async function inviteKnotportProfileOrgMember(
  userDataPath: string,
  args: KnotportProfileOrgMemberInviteArgs
): Promise<KnotportProfileOrgMemberMutationResult> {
  const active = ensureActiveKnotportProfile(userDataPath)
  if (isKnotportCloudDevAuthEnabled()) {
    return inviteDevKnotportCloudOrgMember(args)
  }
  const configState = getKnotportCloudAuthConfig()
  if (!configState.configured) {
    return { status: 'unconfigured' }
  }
  return mapMutationResult(
    await runOrgMemberCall(configState.config, active, userDataPath, (session) =>
      inviteKnotportCloudOrgMember(configState.config, session, args)
    )
  )
}

export async function revokeKnotportProfileOrgInvite(
  userDataPath: string,
  args: KnotportProfileOrgInviteRevokeArgs
): Promise<KnotportProfileOrgMemberMutationResult> {
  const active = ensureActiveKnotportProfile(userDataPath)
  if (isKnotportCloudDevAuthEnabled()) {
    return revokeDevKnotportCloudOrgInvite(args)
  }
  const configState = getKnotportCloudAuthConfig()
  if (!configState.configured) {
    return { status: 'unconfigured' }
  }
  return mapMutationResult(
    await runOrgMemberCall(configState.config, active, userDataPath, (session) =>
      revokeKnotportCloudOrgInvite(configState.config, session, args)
    )
  )
}

export async function changeKnotportProfileOrgMemberRole(
  userDataPath: string,
  args: KnotportProfileOrgMemberChangeRoleArgs
): Promise<KnotportProfileOrgMemberMutationResult> {
  const active = ensureActiveKnotportProfile(userDataPath)
  if (isKnotportCloudDevAuthEnabled()) {
    return changeDevKnotportCloudOrgMemberRole(args)
  }
  const configState = getKnotportCloudAuthConfig()
  if (!configState.configured) {
    return { status: 'unconfigured' }
  }
  return mapMutationResult(
    await runOrgMemberCall(configState.config, active, userDataPath, (session) =>
      changeKnotportCloudOrgMemberRole(configState.config, session, args)
    )
  )
}

export async function removeKnotportProfileOrgMember(
  userDataPath: string,
  args: KnotportProfileOrgMemberRemoveArgs
): Promise<KnotportProfileOrgMemberMutationResult> {
  const active = ensureActiveKnotportProfile(userDataPath)
  if (isKnotportCloudDevAuthEnabled()) {
    return removeDevKnotportCloudOrgMember(args)
  }
  const configState = getKnotportCloudAuthConfig()
  if (!configState.configured) {
    return { status: 'unconfigured' }
  }
  return mapMutationResult(
    await runOrgMemberCall(configState.config, active, userDataPath, (session) =>
      removeKnotportCloudOrgMember(configState.config, session, args)
    )
  )
}
