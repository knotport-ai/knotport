import type { AgentJournalMessageItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { StructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type {
  StructuredAgentSessionSendBody,
  StructuredAgentSessionTargetSelection
} from '../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import type { JournalContinuationLaunch } from '../../agent-session-journal/journal-send-admission'
import type { AgentSessionTurnContext } from '../operations/structured-agent-session-turns'

export type StructuredSendAdmissionParams = {
  botChat?: true
  botTurnEpoch?: string
  ownerBotId?: string
  steerIntoTurnItemId?: string

  envelope: { clientOperationId: string; expectedRuntimeFence?: number | null }
  body: StructuredAgentSessionSendBody
  delivery?: 'queue-if-active'
  queuedImageCards?: boolean
  options?: Readonly<Record<string, string>>
  selection?: Readonly<Record<string, string>>
  optionsAgent?: StructuredAgentId
  targetSelection?: StructuredAgentSessionTargetSelection
  userSend?: true
  personsMessage?: true
  automationTaint?: AgentJournalMessageItem['automationTaint']
  turnLimit?: AgentJournalMessageItem['queuedPermissionCeiling']
  usageLimitContinuationOfTurnItemId?: string
  failedTurnContinuationOfTurnItemId?: string
  usageLimitContinuation?: { turnItemId: string; resetsAt: number; resetFromSwitch: true }
  expectedContinuationLaunch?: JournalContinuationLaunch
  expectedEpoch?: string
  /** Asked inside the admission write, right before it commits; a throw refuses the send as itself. */
  admitting?: () => void
}

export type StructuredSendHostParams = Pick<
  StructuredSendAdmissionParams,
  | 'expectedContinuationLaunch'
  | 'expectedEpoch'
  | 'ownerBotId'
  | 'steerIntoTurnItemId'
  | 'botTurnEpoch'
  | 'botChat'
  | 'automationTaint'
  | 'turnLimit'
  | 'admitting'
  | 'failedTurnContinuationOfTurnItemId'
>

export type SendContext = Pick<
  AgentSessionTurnContext,
  | 'sessionId'
  | 'logger'
  | 'journal'
  | 'fence'
  | 'operationReceipt'
  | 'agents'
  | 'agent'
  | 'persistedOptions'
  | 'currentWork'
>
