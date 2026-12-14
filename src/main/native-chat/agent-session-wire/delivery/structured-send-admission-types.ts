import type { PairedOwnerExecutionProof } from '../../../security/paired-owner-execution'
import type { BotOwnerGithubIntent } from '../../../security/github-bot-owner-turn'
import type { AgentJournalMessageItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { StructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { StructuredAgentSessionTargetSelection } from '../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import type { JournalContinuationLaunch } from '../../agent-session-journal/journal-send-admission'
import type { AgentSessionTurnContext } from '../operations/structured-agent-session-turns'

export type StructuredSendAdmissionParams = {
  envelope: { clientOperationId: string; expectedRuntimeFence?: number | null }
  body: AgentJournalMessageItem
  delivery?: 'queue-if-active'
  queuedImageCards?: boolean
  options?: Readonly<Record<string, string>>
  selection?: Readonly<Record<string, string>>
  optionsAgent?: StructuredAgentId
  targetSelection?: StructuredAgentSessionTargetSelection
  userSend?: true
  botOwnerGithub?: BotOwnerGithubIntent
  ordinaryOwnerCurrent?: (phase?: 'queue') => boolean
  ordinaryPairedOwner?: PairedOwnerExecutionProof
  ordinaryWorkerDispatchId?: string
  personsMessage?: true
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
  | 'admitting'
  | 'botOwnerGithub'
  | 'ordinaryOwnerCurrent'
  | 'ordinaryPairedOwner'
  | 'ordinaryWorkerDispatchId'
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
