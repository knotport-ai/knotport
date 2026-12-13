import type { IpcHandleRegistrar } from '../lazy-ipc-handle-group'
import type {
  KnotportOrgRole,
  KnotportProfileOrgInviteRevokeArgs,
  KnotportProfileOrgMemberChangeRoleArgs,
  KnotportProfileOrgMemberInviteArgs,
  KnotportProfileOrgMemberMutationResult,
  KnotportProfileOrgMemberRemoveArgs,
  KnotportProfileOrgMembersListArgs,
  KnotportProfileOrgMembersListResult
} from '../../../shared/knotport-profiles/knotport-profiles'
import { getProfileUserDataPath } from '../../knotport-profiles/profile-storage-paths'
import {
  changeKnotportProfileOrgMemberRole,
  inviteKnotportProfileOrgMember,
  listKnotportProfileOrgMembers,
  removeKnotportProfileOrgMember,
  revokeKnotportProfileOrgInvite
} from '../../knotport-profiles/cloud-org/profile-cloud-org-members-service'

function orgMembersScopedArgs(args: unknown): { orgId: string; record: Record<string, unknown> } {
  if (!args || typeof args !== 'object') {
    throw new Error('invalid_knotport_profile_org_selection')
  }
  const record = args as Record<string, unknown>
  const orgId = typeof record.orgId === 'string' ? record.orgId.trim() : ''
  if (!orgId) {
    throw new Error('invalid_knotport_profile_org_selection')
  }
  return { orgId, record }
}

function orgRoleFromUnknown(value: unknown): KnotportOrgRole {
  if (value === 'owner' || value === 'admin' || value === 'member') {
    return value
  }
  throw new Error('invalid_knotport_org_role')
}

function orgEmailFromUnknown(value: unknown): string {
  const email = typeof value === 'string' ? value.trim() : ''
  if (!email) {
    throw new Error('invalid_knotport_org_member_email')
  }
  return email
}

function orgUserIdFromUnknown(value: unknown): string {
  const userId = typeof value === 'string' ? value.trim() : ''
  if (!userId) {
    throw new Error('invalid_knotport_org_member_user')
  }
  return userId
}

function orgMemberInviteArgsFromUnknown(args: unknown): KnotportProfileOrgMemberInviteArgs {
  const { orgId, record } = orgMembersScopedArgs(args)
  return { orgId, email: orgEmailFromUnknown(record.email), role: orgRoleFromUnknown(record.role) }
}

function orgInviteRevokeArgsFromUnknown(args: unknown): KnotportProfileOrgInviteRevokeArgs {
  const { orgId, record } = orgMembersScopedArgs(args)
  return { orgId, email: orgEmailFromUnknown(record.email) }
}

function orgMemberChangeRoleArgsFromUnknown(args: unknown): KnotportProfileOrgMemberChangeRoleArgs {
  const { orgId, record } = orgMembersScopedArgs(args)
  return {
    orgId,
    userId: orgUserIdFromUnknown(record.userId),
    role: orgRoleFromUnknown(record.role)
  }
}

function orgMemberRemoveArgsFromUnknown(args: unknown): KnotportProfileOrgMemberRemoveArgs {
  const { orgId, record } = orgMembersScopedArgs(args)
  return { orgId, userId: orgUserIdFromUnknown(record.userId) }
}

// Electron-free so knotportd serves the same channels to the Tauri window.
export function registerKnotportProfileOrgMemberHandlers(ipc: IpcHandleRegistrar): void {
  ipc.handle(
    'knotportProfiles:orgMembersList',
    async (
      _event,
      rawArgs: KnotportProfileOrgMembersListArgs
    ): Promise<KnotportProfileOrgMembersListResult> =>
      listKnotportProfileOrgMembers(getProfileUserDataPath(), orgMembersScopedArgs(rawArgs).orgId)
  )

  ipc.handle(
    'knotportProfiles:orgMemberInvite',
    async (
      _event,
      rawArgs: KnotportProfileOrgMemberInviteArgs
    ): Promise<KnotportProfileOrgMemberMutationResult> =>
      inviteKnotportProfileOrgMember(
        getProfileUserDataPath(),
        orgMemberInviteArgsFromUnknown(rawArgs)
      )
  )

  ipc.handle(
    'knotportProfiles:orgInviteRevoke',
    async (
      _event,
      rawArgs: KnotportProfileOrgInviteRevokeArgs
    ): Promise<KnotportProfileOrgMemberMutationResult> =>
      revokeKnotportProfileOrgInvite(
        getProfileUserDataPath(),
        orgInviteRevokeArgsFromUnknown(rawArgs)
      )
  )

  ipc.handle(
    'knotportProfiles:orgMemberChangeRole',
    async (
      _event,
      rawArgs: KnotportProfileOrgMemberChangeRoleArgs
    ): Promise<KnotportProfileOrgMemberMutationResult> =>
      changeKnotportProfileOrgMemberRole(
        getProfileUserDataPath(),
        orgMemberChangeRoleArgsFromUnknown(rawArgs)
      )
  )

  ipc.handle(
    'knotportProfiles:orgMemberRemove',
    async (
      _event,
      rawArgs: KnotportProfileOrgMemberRemoveArgs
    ): Promise<KnotportProfileOrgMemberMutationResult> =>
      removeKnotportProfileOrgMember(
        getProfileUserDataPath(),
        orgMemberRemoveArgsFromUnknown(rawArgs)
      )
  )
}
