// Shared types and window-IPC channel names for owner-local shared Bot approval prompts.
// Entries are strictly local to the Bot owner's desktop and never cross the cloud server.

export const SHARED_BOT_APPROVALS_CHANNELS = {
  list: 'sharedBotApprovals:list',
  respond: 'sharedBotApprovals:respond',
  changed: 'sharedBotApprovals:changed'
} as const

export type SharedBotPendingApprovalOption = {
  id: string
  label: string
  kind?: string
  description?: string
  recommended?: boolean
}

export type SharedBotPendingApprovalKind =
  | 'approval'
  | 'question'
  | 'non_owner_request'
  | 'discussion_disclosure'

/** What a discussion turn's text shows, or may be built on, that its owner should look at. */
export type DisclosureReason =
  | 'internal_markup'
  | 'private_key'
  | 'credential'
  | 'local_path'
  | 'owner_instructions'
  | 'consult_quote'
  | 'consulted'
  | 'owner_answer'
  | 'amount'
  | 'money_percentage'
  | 'email'
  | 'phone'
  | 'schedule'
  | 'path_like'

export type SharedBotDisclosureBasis = {
  /** The owner's own bots whose private answers the text may use. */
  sources: readonly string[]
  /** The text may use what the owner told the bot. */
  usesOwnerAnswer: boolean
  /** What the text itself contains. */
  contains: readonly DisclosureReason[]
  /** It can't go out as written: the owner may only edit it or keep it private. */
  blocked: boolean
}

export type SharedBotNonOwnerDecision = 'approve' | 'approve_and_trust' | 'deny'

export type SharedBotPendingApproval = {
  sessionId: string
  promptId: string
  botId: string
  botName: string
  conversationId: string
  runId?: string
  kind: SharedBotPendingApprovalKind
  title: string
  detail?: string
  toolName?: string
  options?: readonly SharedBotPendingApprovalOption[]
  freeTextQuestionId?: string
  freeTextPlaceholder?: string
  /** Pre-execution non-owner request metadata (only when `kind === 'non_owner_request'`). */
  requesterAccountId?: string
  requesterDisplayName?: string
  fromBotName?: string
  /** Set when the request is to join a discussion another person's bot started. */
  discussion?: { id: string; topic: string; role: 'initiator' | 'invitee' }
  /** For `discussion_disclosure`, the exact text that would go to the other person's Bot. */
  requestText?: string
  /** Why a `discussion_disclosure` is asked. */
  disclosure?: SharedBotDisclosureBasis
  itemUid?: string
  itemNumber?: number
  createdAt: number
}

export type SharedBotApprovalRespondInput = {
  sessionId: string
  promptId: string
  optionId?: string
  textAnswer?: string
  feedback?: string
  /** The decision on a `non_owner_request` or a `discussion_disclosure`. */
  decision?: SharedBotNonOwnerDecision
  /** Strictly private owner guidance for the Bot (never sent to external requester); for a
   *  `discussion_disclosure`, the owner's own text to send in place of the Bot's. */
  guidance?: string
}

export type SharedBotApprovalRespondResult = { ok: true } | { ok: false; error: string }
