import type { QueuedMessageCard } from '../../../../../shared/agent-session/view/structured-agent-session-queued-cards'
import type { AgentJournalSubmission } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import type {
  AgentSessionQueuedMessage,
  AgentSessionQueuePause
} from '../../../../../shared/agent-session/requests/agent-session-queued-message-wire'
import type { QueuedEditTransport } from './editing/native-chat-queued-edit-session'
import type { StructuredAgentSessionPendingSend } from '../session/structured/delivery/structured-agent-session-pending-sends'
import type {
  AdmitStructuredAgentSessionAction,
  CaptureStructuredAgentSessionPresentation,
  StructuredAgentSessionMutate
} from '../session/structured/writes/use-structured-agent-session-mutate'

export type StructuredQueueArgs = {
  /** Host advertises `agent-session.queued-messages.v2` and the transport has a fence. */
  enabled: boolean
  batchCurrent?: boolean
  queuedMessages: readonly AgentSessionQueuedMessage[] | null
  queuePause: AgentSessionQueuePause | null
  submissions: readonly AgentJournalSubmission[]
  hasPendingPrompt: boolean
  /** A turn is running, whoever started it, or the queue is about to send its next card. */
  isWorking: boolean
  steerInterrupts: boolean
  stopping: boolean
  /** The pane draws a transcript, where other agents' waiting mail is drawn. */
  transcriptShown: boolean
  /** Previously visible cards awaiting provider handover. */
  handoffs?: readonly QueuedMessageCard[]
  /** This pane's sends without a host record yet show as sending cards. */
  sending?: readonly StructuredAgentSessionPendingSend[]
  composerScopeKey: string | undefined
  mutate: StructuredAgentSessionMutate
  admit: AdmitStructuredAgentSessionAction
  capturePresentation: CaptureStructuredAgentSessionPresentation
  editTransport: QueuedEditTransport
}
