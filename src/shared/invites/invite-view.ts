// Invites as a window shows them: a link opened by someone else, and the links an account made itself.
import type { ConversationId } from '../conversations/chat-view'
import type { AccountId } from '../conversations/people'
import type { InviteKind } from './invite-link'

/** A saved link waits for the window; the event only says there is one. */
export const INVITE_PENDING_CHANNEL = 'invites:pending'

export const INVITE_IPC_CHANNELS = {
  peekPending: 'invites:peekPending',
  clearPending: 'invites:clearPending',
  resolve: 'invites:resolve',
  redeem: 'invites:redeem',
  prepareChat: 'invites:prepareChat',
  createPersonal: 'invites:createPersonal',
  listPersonal: 'invites:listPersonal',
  revokePersonal: 'invites:revokePersonal'
} as const

export const PERSONAL_INVITE_NOTE_MAX_LENGTH = 280
export const PERSONAL_INVITE_DEFAULT_DAYS = 7
export const PERSONAL_INVITE_MAX_DAYS = 30
export const PERSONAL_INVITE_MAX_USES = 1_000

export type InviteStatus = 'valid' | 'expired' | 'revoked' | 'exhausted' | 'invalid'

/** What the reader already is to the invite. It decides before the status does. */
export type InviteRelationship =
  | 'none'
  | 'own_invite'
  | 'already_connected'
  | 'already_member'
  | 'pending_approval'
  | 'unable_to_join'

export type InviteInviter = {
  name: string
  handle: string | null
  avatarUrl: string | null
  avatarSeed: string | null
}

export type InvitePreview = {
  status: InviteStatus
  relationship: InviteRelationship
  /** Unknown for a link the service has no details for. */
  kind: InviteKind | null
  inviter: InviteInviter | null
  note: string | null
  expiresAt: string | null
  group: {
    /** Null when the group keeps its name to its members. */
    name: string | null
    avatarSeed: string | null
    memberCount: number | null
    botCount: number | null
    requiresApproval: boolean
  } | null
}

export type InviteRedemption =
  | {
      outcome: 'opened'
      kind: 'personal'
      accountId: AccountId
      name: string
      /** In rare cases null although the two are contacts: open the chat from the contact then. */
      conversationId: ConversationId | null
    }
  | { outcome: 'opened'; kind: 'group'; conversationId: ConversationId }
  | { outcome: 'pending_approval' }

/** Where an accepted invite leads. */
export type AcceptedInvite = Extract<InviteRedemption, { outcome: 'opened' }>

/** An invite is never sent twice, so an accepted one is a success whatever became of its chat. */
export type RedeemedInvite = {
  redemption: InviteRedemption
  /** The service has just shown this account the chat. Without it, the lists here may still hold a chat
   *  this account has lost, so nothing opens until `prepareChat` succeeds. */
  chatVerified: boolean
}

/** The account a window read the invite for. Main refuses it once another account is signed in. */
export type InviteForAccount = { invite: string; accountId: AccountId }

export type PersonalInvite = {
  inviteId: string
  tokenHint: string
  status: InviteStatus
  note: string | null
  maxUses: number | null
  useCount: number
  expiresAt: string
  createdAt: string
}

/** The only answer that carries the link itself. */
export type CreatedPersonalInvite = PersonalInvite & { url: string }

export type CreatePersonalInviteArgs = {
  note?: string
  expiresInDays?: number
  maxUses?: number
}

export type InviteRefusal =
  | 'unable-to-connect'
  | 'unable-to-join'
  | 'not-found'
  | 'code-invalid'
  | 'revoked'
  | 'expired'
  | 'exhausted'
  | 'own-invite'
  | 'nearby-confirmation'
  | 'group-closed'
  | 'too-many-active'
  | 'device-pending-review'
  /** The signed-in service does not offer invites yet. */
  | 'unsupported'
  | 'other'

export type InviteError =
  | { kind: 'off' }
  | { kind: 'unreachable' }
  | { kind: 'rate-limited'; retryAfterSeconds: number }
  | { kind: 'refused'; reason: InviteRefusal }

export type InviteResult<T> = { ok: true; value: T } | { ok: false; error: InviteError }

/** An invite link the operating system handed over, kept until it is used or dismissed. */
export type PendingInvite = {
  /** As the system handed it over. */
  invite: string
  /** False when the link was already shown before this start, so a signed-out window stays quiet. */
  fresh: boolean
}

export type InvitesApi = {
  onPending: (callback: () => void) => () => void
  peekPending: () => Promise<PendingInvite | null>
  /** Forgets the saved link, unless a newer one replaced it. */
  clearPending: (args: { invite: string }) => Promise<void>
  resolve: (args: InviteForAccount) => Promise<InviteResult<InvitePreview>>
  redeem: (args: InviteForAccount) => Promise<InviteResult<RedeemedInvite>>
  /** Reads an accepted invite's chat again, after the first read failed. Never accepts anything. */
  prepareChat: (args: {
    accountId: AccountId
    accepted: AcceptedInvite
  }) => Promise<InviteResult<void>>
  createPersonal: (args: CreatePersonalInviteArgs) => Promise<InviteResult<CreatedPersonalInvite>>
  listPersonal: () => Promise<InviteResult<PersonalInvite[]>>
  revokePersonal: (args: { inviteId: string }) => Promise<InviteResult<PersonalInvite>>
}
