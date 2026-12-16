// Background evaluation execution with hard write-fence re-checking for Private Copilot.
import { randomUUID } from 'node:crypto'
import type { ConversationId, MessageView } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import {
  buildPrivateCopilotSourceLink,
  type PrivateCopilotSuggestion
} from '../../../shared/conversations/private-copilot'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import type { PrivateCopilotEvaluator } from './private-copilot-evaluator'
import type { ActiveConversationMembership } from './private-copilot-guards'
import { utcDayKey, type PrivateCopilotStore } from './private-copilot-store'

export type EvaluationRunInput = {
  accountId: AccountId
  store: PrivateCopilotStore
  membership: ActiveConversationMembership
  message: MessageView
  sourceMessageKey: string
  signal: AbortSignal
  evaluator: PrivateCopilotEvaluator
  readRecentMessages?: (
    conversationId: ConversationId
  ) => Promise<readonly { senderName: string; body: string; createdAt: string }[]>
  readConversationMemory?: (
    accountId: AccountId,
    conversationId: ConversationId,
    kind: 'group' | 'direct'
  ) => Promise<string | null>
  isStillValid: () => boolean
  now: () => number
}

/**
 * Runs a bounded read-only evaluation and persists at most one private suggestion + notification.
 * Re-checks `isStillValid()` after every await so late-arriving callbacks after leave, revoke,
 * pause, disable, or account switch are discarded with zero writes.
 */
export async function executePrivateCopilotEvaluation(input: EvaluationRunInput): Promise<void> {
  const { message, membership, sourceMessageKey, store } = input
  try {
    const [recentMessages, memoryExcerpt] = await Promise.all([
      input.readRecentMessages?.(message.conversationId).catch(() => []) ?? [],
      input
        .readConversationMemory?.(input.accountId, message.conversationId, membership.kind)
        .catch(() => null) ?? null
    ])
    if (!input.isStillValid()) {
      return
    }
    const senderName = membership.resolveSenderName(message.senderId)
    const decision = await input.evaluator({
      accountId: input.accountId,
      conversationId: message.conversationId,
      conversationKind: membership.kind,
      conversationTitle: membership.title,
      message,
      senderName,
      recentMessages,
      memoryExcerpt,
      signal: input.signal
    })
    if (!input.isStillValid()) {
      return
    }
    const nowMs = input.now()
    store.recordSpend(utcDayKey(nowMs), message.conversationId, decision.estimatedCostMicroUsd)
    if (decision.action !== 'suggest') {
      store.markMessageOutcome(message.conversationId, sourceMessageKey, 'skipped')
      return
    }
    const sourceLink = buildPrivateCopilotSourceLink(
      membership.kind,
      message.conversationId,
      sourceMessageKey
    )
    const suggestion: PrivateCopilotSuggestion = {
      id: randomUUID(),
      conversationId: message.conversationId,
      conversationKind: membership.kind,
      sourceMessageKey,
      sourceServerId: message.serverId,
      sourceClientId: message.clientId,
      sourceServerSeq: message.serverSeq,
      sourceSenderId: message.senderId,
      sourceSenderName: senderName,
      sourceExcerpt: sliceAtCodeUnitLimit(message.body.replace(/\s+/g, ' ').trim(), 180),
      sourceLink,
      title: decision.title,
      summary: decision.summary,
      evidence: decision.evidence,
      suggestedScope: decision.suggestedScope,
      draftReply: decision.draftReply,
      status: 'pending',
      estimatedCostMicroUsd: decision.estimatedCostMicroUsd,
      createdAtMs: nowMs,
      updatedAtMs: nowMs
    }
    if (store.insertSuggestionIfNew(suggestion)) {
      store.markMessageOutcome(message.conversationId, sourceMessageKey, 'suggested')
      store.insertNotification({
        id: randomUUID(),
        conversationId: message.conversationId,
        kind: 'suggestion',
        title: suggestion.title,
        body: suggestion.summary,
        sourceLink,
        createdAtMs: nowMs,
        readAtMs: null
      })
    }
  } catch {
    if (input.isStillValid()) {
      store.markMessageOutcome(message.conversationId, sourceMessageKey, 'failed')
    }
  }
}
