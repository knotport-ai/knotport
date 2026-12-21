import { pendingConversationContext } from '@/components/conversations/pending-conversation-context'
import type {
  AgentJournalMessageItem,
  AgentJournalSkillRef
} from '../../../../../../../shared/agent-session/journal/agent-session-journal-types'
import { createStructuredAgentSessionOperationId } from '../../../../../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import {
  structuredAgentSessionSendBody,
  type StructuredAgentSessionAttachment,
  type StructuredAgentSessionTargetSelection
} from '../../../../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import type { StructuredAgentSessionSendOutcome } from './structured-agent-session-send-runtime'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../../../../../shared/identifiers/non-secure-context-uuid'
import {
  getStructuredAgentSessionPendingSends,
  publishStructuredAgentSessionSends,
  structuredAgentSessionSendOut,
  type StructuredAgentSessionPendingSend
} from './structured-agent-session-pending-sends'

export type StructuredAgentSessionAttachmentPreparation = (
  input: { text: string; attachments?: readonly StructuredAgentSessionAttachment[] },
  isCurrent: () => boolean
) => Promise<{
  text: string
  attachments?: readonly StructuredAgentSessionAttachment[]
  fileAttachments?: readonly string[]
}>

export type StructuredAgentSessionSendInput = {
  sessionId: string
  prepareAttachments?: StructuredAgentSessionAttachmentPreparation
  restorePreparation?: () => void
  text: string
  voice?: AgentJournalMessageItem['voice']
  attachments?: readonly StructuredAgentSessionAttachment[]
  fileAttachments?: readonly string[]
  /** Asks the host to hold it as a card while the agent works; decided once, at the send. */
  botTurnEpoch?: string
  steerIntoTurnItemId?: string
  delivery?: 'queue-if-active'
  queuedAtSubmit?: boolean
  /** The composer's model and effort for the turn it starts, read once at the send. */
  selection?: Readonly<Record<string, string>>
  options?: Readonly<Record<string, string>>
  optionsAgent?: string
  targetSelection?: StructuredAgentSessionTargetSelection
  /** The caller keeps the text if it comes back, instead of the chat's composer. */
  callerKeepsText?: true
  usageLimitContinuationOfTurnItemId?: string
  /** Skills picked from the menu, by file; only to a host that takes them. */
  skills?: readonly AgentJournalSkillRef[]
  /** Made while the chat read Stopping: drawn after that turn until the host records it. */
  sentWhileStopping?: true
  onCreated?: (clientMessageId: string) => void
  /** Read when the message comes back to the chat's composer: the reply custody its send took the
   *  reply under, or null if it took none. Its reply strip returns only while nothing has decided
   *  the chat's reply since; otherwise the words keep their quote. */
  replyCustody?: () => number | null
  now?: number
}

export type StructuredAgentSessionSendRequest = Pick<
  StructuredAgentSessionSendInput,
  | 'callerKeepsText'
  | 'voice'
  | 'usageLimitContinuationOfTurnItemId'
  | 'skills'
  | 'onCreated'
  | 'prepareAttachments'
  | 'restorePreparation'
  | 'replyCustody'
  | 'targetSelection'
> & {
  onSettled?: (outcome: StructuredAgentSessionSendOutcome) => void
  /** Do the other thing than the follow-up setting: Cmd/Ctrl+Enter, or the phone's hold menu. */
  alternate?: true
}

export type StructuredSendContent = Pick<
  StructuredAgentSessionSendInput,
  'text' | 'attachments' | 'fileAttachments' | 'skills'
>

export function structuredSendContent(
  input: StructuredSendContent,
  metadata?: Pick<AgentJournalMessageItem, 'voice' | 'inheritedContext'>
) {
  return {
    ...structuredAgentSessionSendBody(input.text, input.attachments ?? [], input.skills),
    ...(input.fileAttachments?.length
      ? { fileAttachments: input.fileAttachments.slice(0, 64) }
      : {}),
    ...(metadata?.voice ? { voice: metadata.voice } : {}),
    ...(metadata?.inheritedContext ? { inheritedContext: metadata.inheritedContext } : {})
  }
}

/** Reserve the chat’s single unanswered-send slot; return null while occupied. */
export function takeStructuredAgentSessionSendSlot(input: StructuredAgentSessionSendInput) {
  if (structuredAgentSessionSendOut(input.sessionId)) {
    return null
  }
  const attachments = input.attachments ?? []
  // A send may be reserved before the session opens or go straight to an already live chat.
  const context =
    input.callerKeepsText || input.usageLimitContinuationOfTurnItemId || input.text.startsWith('/')
      ? undefined
      : pendingConversationContext(input.sessionId)
  const entry: StructuredAgentSessionPendingSend = {
    clientMessageId: createStructuredAgentSessionOperationId(createBrowserUuid),
    sessionId: input.sessionId,
    body: structuredSendContent(input, { voice: input.voice, inheritedContext: context?.prompt }),
    previewUris: attachments.map((attachment) => attachment.previewUri),
    queuedAt: input.now ?? Date.now(),
    ...(input.steerIntoTurnItemId
      ? { steerIntoTurnItemId: input.steerIntoTurnItemId, botTurnEpoch: input.botTurnEpoch }
      : {}),
    ...(input.delivery ? { delivery: input.delivery, queuedAtSubmit: input.queuedAtSubmit } : {}),
    ...(input.options ? { options: { ...input.options } } : {}),
    ...(input.selection !== undefined ? { selection: { ...input.selection } } : {}),
    ...(input.optionsAgent ? { optionsAgent: input.optionsAgent } : {}),
    ...(input.targetSelection ? { targetSelection: input.targetSelection } : {}),
    ...(input.usageLimitContinuationOfTurnItemId
      ? { usageLimitContinuationOfTurnItemId: input.usageLimitContinuationOfTurnItemId }
      : {}),
    ...(input.callerKeepsText ? { callerKeepsText: true as const } : {}),
    ...(input.replyCustody ? { replyCustody: input.replyCustody } : {}),
    ...(input.sentWhileStopping ? { sentWhileStopping: true as const } : {}),
    ...(attachments.some((attachment) => attachment.connectionId)
      ? { imageConnectionIds: attachments.map((attachment) => attachment.connectionId ?? null) }
      : {}),
    phase: 'sending',
    issued: false
  }
  publishStructuredAgentSessionSends(input.sessionId, {
    entries: [...getStructuredAgentSessionPendingSends(input.sessionId), entry],
    // The notice explains text given back to this chat's composer; only its own sends replace it.
    ...(input.callerKeepsText ? {} : { notice: null, signIn: null })
  })
  return { entry, context }
}
