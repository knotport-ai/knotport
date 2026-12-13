// Mirror the server’s fixed role enum so UI options cannot drift from accepted API values.
export type KnotportOrgRole = 'owner' | 'admin' | 'member'

export type KnotportOrgMember = {
  // Provisioned teammates without sign-in have no userId; disable mutations requiring that key.
  userId: string | null
  email: string
  displayName?: string
  role: KnotportOrgRole
}

export type KnotportOrgPendingInvite = {
  email: string
  role: KnotportOrgRole
  createdAt: number
}

export type KnotportOrgMembersRoster = {
  members: KnotportOrgMember[]
  pendingInvites: KnotportOrgPendingInvite[]
  viewerRole: KnotportOrgRole
  canManageMembers: boolean
}

export type KnotportProfileOrgMembersListArgs = {
  orgId: string
}

export type KnotportProfileOrgMemberInviteArgs = {
  orgId: string
  email: string
  role: KnotportOrgRole
}

export type KnotportProfileOrgInviteRevokeArgs = {
  orgId: string
  email: string
}

export type KnotportProfileOrgMemberChangeRoleArgs = {
  orgId: string
  userId: string
  role: KnotportOrgRole
}

export type KnotportProfileOrgMemberRemoveArgs = {
  orgId: string
  userId: string
}

export type KnotportProfileOrgMembersListResult =
  | { status: 'ok'; roster: KnotportOrgMembersRoster }
  | { status: 'unconfigured' | 'reconnect-required' }
  | { status: 'failed'; error: string }

export type KnotportOrgInviteConflictReason = 'already_member' | 'already_invited'

export type KnotportOrgMutationInvalidReason = 'cannot_change_own_role' | 'cannot_remove_self'

export type KnotportProfileOrgMemberMutationResult =
  | { status: 'ok' }
  | { status: 'unconfigured' | 'reconnect-required' | 'forbidden' | 'not-found' }
  | { status: 'conflict'; reason: KnotportOrgInviteConflictReason }
  | { status: 'invalid'; reason: KnotportOrgMutationInvalidReason }
  | { status: 'failed'; error: string }
