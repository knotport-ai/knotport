import type { AgentJournalMessageItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import type { CodexEffortForDispatch } from '../../../../shared/agent-session/lifecycle/records/agent-session-codex-efforts'
import type { AgentSessionExecutionOptions } from '../../../../shared/agent-session/options/protocol/agent-session-execution-options'
import type { StructuredAgentSessionAdmitFreshInput } from '../delivery/structured-agent-session-input-admission'

export type StructuredAgentSessionDispatchInput = {
  sessionId: string
  clientMessageId: string
  body: AgentJournalMessageItem
  /** Apply immutable submission choices only to this dispatch. */
  executionOptions?: AgentSessionExecutionOptions
  /** Host-local proof of the durable choice, taken for the current account at delivery. */
  codexEffort?: CodexEffortForDispatch
  /** Abort only before provider write, preserving the original signal reason so the host knows it was unwritten. */
  signal?: AbortSignal
  fence: number
  /** Preserve submission time as the opened turn’s requestedAt. */
  requestedAt?: number
  beforeDispatch?: () => Promise<void>
  /** Whether the host still owns this exact child after asynchronous preparation. */
  isCurrent?: () => boolean
  /** Null requires idle. A key permits only this turn, with no restart on refusal. */
  botTurnItemId?: string | null
  admitFreshInput?: StructuredAgentSessionAdmitFreshInput
  /** Mark preparation before choices mutate the provider. */
  onInputPreparation?: () => void
  /** Checkpoint between choice application and execution-evidence capture. */
  onExecutionSnapshot?: () => void
}
