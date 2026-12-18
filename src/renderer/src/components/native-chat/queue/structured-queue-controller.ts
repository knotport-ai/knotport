import type { useStructuredAgentSessionQueuedMessages } from './use-structured-agent-session-queued-messages'

type QueueController = ReturnType<typeof useStructuredAgentSessionQueuedMessages>
type OptionalQueueControls = 'reorder' | 'steerInterrupts' | 'sendAll'
export type StructuredAgentSessionQueuedMessagesController = Omit<
  QueueController,
  OptionalQueueControls | 'pause'
> &
  Partial<Pick<QueueController, OptionalQueueControls>> & { pause: { reason: string } | null }

export type QueuedMessagesPendingAction = 'send' | 'delete' | 'resume' | 'clear' | 'sendAll'
