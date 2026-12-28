import {
  AGENT_SESSION_OUTLINE_PREVIEW_MAX_CHARS,
  assistantReplyProse,
  nativeChatUserMessagePreview,
  truncateOutlinePreview,
  type NativeChatUserMessagePreview
} from '../../../shared/agent-session/view/messages/agent-session-conversation-outline'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import { isRootAgentJournalItem } from '../../../shared/agent-session/journal/agent-session-journal-producer'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { isAgentSessionContextClear } from '../../../shared/agent-session/conversation-context/agent-session-context-clear'
import { readAutomationRunMessage } from '../../../shared/automations/automation-run-message'
import { projectStructuredItemToNativeChat } from '../../../shared/agent-session/view/structured-agent-session-projection'
import { nativeChatToolFoldKind } from '../../../shared/native-chat/tools/native-chat-tool-fold'
import type {
  NativeChatBlock,
  NativeChatMessage
} from '../../../shared/native-chat/native-chat-types'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'

export type JournalOutlineSource = {
  item: AgentJournalRenderItem
  message: NativeChatMessage | null
  preview: NativeChatUserMessagePreview | null
  reply: string | null
  /** On a prompt whose `message` says when no person wrote it; absent on one an older build saved. */
  originRead?: true
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const isBlock = (value: unknown): boolean =>
  isRecord(value) &&
  typeof value.type === 'string' &&
  (value.type !== 'text' || typeof value.text === 'string')

/** Whether a saved source still holds what an outline reads from it. */
export function isJournalOutlineSource(value: unknown): value is JournalOutlineSource {
  if (!isRecord(value) || !isRecord(value.item) || !isRecord(value.item.body)) {
    return false
  }
  const { item, message, preview, reply } = value
  return (
    typeof item.itemId === 'string' &&
    typeof item.sequence === 'number' &&
    typeof value.item.body.kind === 'string' &&
    (reply === undefined || reply === null || typeof reply === 'string') &&
    (message === null ||
      (isRecord(message) &&
        typeof message.id === 'string' &&
        Array.isArray(message.blocks) &&
        message.blocks.every(isBlock) &&
        (message.automationRun === undefined ||
          readAutomationRunMessage(message.automationRun) !== undefined) &&
        (message.role !== 'user' ||
          (isRecord(preview) &&
            typeof preview.text === 'string' &&
            typeof preview.imageCount === 'number'))))
  )
}

/** Keep tool identities and classification prefixes so neighbours still decide which rows draw. */
function outlineBlocks(blocks: readonly NativeChatBlock[]): NativeChatBlock[] {
  return blocks.flatMap((block): NativeChatBlock[] => {
    switch (block.type) {
      case 'text':
        return [
          {
            type: 'text',
            text: sliceAtCodeUnitLimit(block.text.trimStart(), 320),
            ...(block.contextClear ? { contextClear: block.contextClear } : {}),
            ...(block.failure?.kind === 'providerRetrying' ? { failure: block.failure } : {})
          }
        ]
      case 'tool-call':
        return [{ type: 'tool-call', name: '', input: null, callId: block.callId }]
      case 'tool-result':
        return [{ type: 'tool-result', output: '', callId: block.callId }]
      case 'image-ref':
        return [{ type: 'image-ref' }]
      case 'background-task':
      case 'subagent':
      case 'subagent-group':
        return []
    }
  })
}

/** Keep outline source only for root rows that participate in conversation outline projection. */
export function isJournalDomainOutlineItem(item: AgentJournalRenderItem): boolean {
  if (!isRootAgentJournalItem(item)) {
    return false
  }
  const { body } = item
  return (
    body.kind === 'turn' ||
    body.kind === 'status' ||
    (body.kind === 'message' && (body.role === 'user' || body.role === 'assistant'))
  )
}

/** Classify originals once, before clipping: noise and tool-only rows must not become prompts. */
export function journalDomainOutlineSource(item: AgentJournalRenderItem): string | null {
  if (!isJournalDomainOutlineItem(item)) {
    return null
  }
  const { body, ...placement } = item
  const turn = readAgentJournalTurn(body)
  const compact: AgentJournalRenderItem = {
    ...placement,
    body: turn
      ? {
          kind: 'turn',
          turnId: turn.turnId,
          state: turn.state,
          ...(turn.userItemId === undefined ? {} : { userItemId: turn.userItemId }),
          ...(turn.startedAt === undefined ? {} : { startedAt: turn.startedAt }),
          ...(turn.completedAt === undefined ? {} : { completedAt: turn.completedAt })
        }
      : body.kind === 'message'
        ? {
            kind: 'message',
            role: body.role,
            blocks: [],
            ...(body.command ? { command: body.command } : {})
          }
        : body.kind === 'status' && isAgentSessionContextClear(body)
          ? { kind: 'status', text: '', contextClear: body.contextClear }
          : { kind: 'status', text: '' }
  }
  const projected = isRootAgentJournalItem(item) ? projectStructuredItemToNativeChat(item) : null
  let message: JournalOutlineSource['message'] = null
  let preview: NativeChatUserMessagePreview | null = null
  if (projected && nativeChatToolFoldKind(projected) !== 'pass') {
    message = { ...projected, blocks: outlineBlocks(projected.blocks) }
    if (projected.role === 'user') {
      const full = nativeChatUserMessagePreview(projected)
      preview = {
        text: truncateOutlinePreview(full.text, AGENT_SESSION_OUTLINE_PREVIEW_MAX_CHARS),
        imageCount: full.imageCount
      }
    }
  }
  return JSON.stringify({
    item: compact,
    message,
    preview,
    reply: projected?.role === 'assistant' ? assistantReplyProse(projected.blocks) || null : null,
    ...(message?.role === 'user' ? { originRead: true } : {})
  } satisfies JournalOutlineSource)
}

export function journalDomainOutlineSubmission(submission: AgentJournalSubmission): string {
  const {
    clientMessageId,
    fence,
    payloadFingerprint,
    dispatchState,
    providerItemId,
    reason,
    submittedAt,
    resolvedAt,
    submittedSequence,
    acceptedSequence,
    queuedMessageId,
    keptAsQueuedMessageId,
    handoverRecorded,
    handedOverAt,
    botIdleOnly,
    ownerBotId,
    botContinuationOf,
    steerIntoTurnItemId,
    botJoin,
    answeredInTurn,
    rejection
  } = submission
  return JSON.stringify({
    clientMessageId,
    fence,
    payloadFingerprint,
    dispatchState,
    providerItemId,
    reason,
    submittedAt,
    resolvedAt,
    submittedSequence,
    acceptedSequence,
    queuedMessageId,
    keptAsQueuedMessageId,
    handoverRecorded,
    handedOverAt,
    botIdleOnly,
    ownerBotId,
    botContinuationOf,
    steerIntoTurnItemId,
    botJoin,
    answeredInTurn,
    rejection
  } satisfies AgentJournalSubmission)
}
