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
  /** For `discussion_disclosure`, the exact text that would go to the other person's Bot. */
  requestText?: string
  /** A discussion turn that can't go out as written: the owner may only edit it or keep it private. */
  disclosureBlocked?: boolean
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
