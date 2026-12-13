import type {
  SharedBotApprovalRespondInput,
  SharedBotApprovalRespondResult,
  SharedBotPendingApproval
} from '../../shared/bots/shared-bot-pending-approvals'

/** Owner-local pending approvals raised by local Bots inside People DMs, Groups, and Private Mode. */
export type SharedBotApprovalsApi = {
  list: (args?: { conversationId?: string }) => Promise<SharedBotPendingApproval[]>
  respond: (input: SharedBotApprovalRespondInput) => Promise<SharedBotApprovalRespondResult>
  onChanged: (callback: (approvals: readonly SharedBotPendingApproval[]) => void) => () => void
}
