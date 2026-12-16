import type { AgentJournalRenderItem } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { isRootAgentJournalItem } from '../../../../../shared/agent-session/journal/agent-session-journal-producer'
import {
  agentJournalSubmissionKey,
  journalItemProvider
} from '../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { readAgentJournalTurn } from '../../../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import type { AgentJournalCardSubmission } from '../../../../../shared/agent-session/requests/agent-session-queued-submission'
import { latestNativeChatTurnSinceRequest } from '../../../../../shared/native-chat/transcript/continuation/native-chat-knotport-stop-cut'
import { nativeChatUsageLimitOfRow } from '../../../../../shared/native-chat/transcript/continuation/native-chat-usage-limit-cut'
import { queuedMessageEditableText } from '../../../../../shared/native-chat/input/queued-messages/queued-message-edit'
import { isBotAgent } from '../../../../../shared/bot-types'

// A manual switch expires Continue on the old account, but keeps the original request retryable.
export function latestUsageLimitRetry(
  items: readonly AgentJournalRenderItem[],
  submissions: readonly (AgentJournalCardSubmission & { providerItemId?: string | null })[]
) {
  const latest = latestNativeChatTurnSinceRequest(items, submissions, undefined, undefined, {
    countCommandTurns: true
  })
  if (latest?.verdict !== 'failure') {
    return null
  }
  const turnItemId = latest.turnItem.itemId
  const source = journalItemProvider(turnItemId)
  const opener = readAgentJournalTurn(latest.turnItem.body)?.userItemId
  if (!source || !isBotAgent(source) || !opener) {
    return null
  }
  const last = items.findLast(
    (row) =>
      isRootAgentJournalItem(row) &&
      ((row.body.kind === 'message' && row.body.role === 'assistant') ||
        (row.turnScope?.kind === 'turn' &&
          row.turnScope.turnItemId === turnItemId &&
          nativeChatUsageLimitOfRow(row)))
  )
  if (last?.body.kind !== 'status') {
    return null
  }
  // The provider echoes its own id while the transcript keeps the optimistic submission key.
  const submission = submissions.find((entry) => entry.providerItemId === opener)
  const original = submission ? agentJournalSubmissionKey(submission.clientMessageId) : opener
  const body = items.findLast((row) => row.itemId === original && isRootAgentJournalItem(row))?.body
  if (body?.kind !== 'message' || body.role !== 'user' || body.from || body.sentAs) {
    return null
  }
  const text = queuedMessageEditableText(body)
  const attachments: { id: string; path: string }[] = []
  for (const block of body.blocks) {
    if (block.type === 'image-ref') {
      if (!block.path) {
        return null
      }
      attachments.push({ id: String(attachments.length), path: block.path })
    }
  }
  if (text === null || (!text.trim() && !attachments.length)) {
    return null
  }
  return { turnItemId, source, text, attachments, skills: body.skills }
}
