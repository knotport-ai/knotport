import { agentJournalSubmissionKey } from '../../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { isRootAgentJournalItem } from '../../../../../../shared/agent-session/journal/agent-session-journal-producer'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import { mayHoldAgentReferences } from '../../../../../../shared/orchestration/mailbox/orchestration-agent-reference'
import { nativeChatReplyQuoteOf } from '../reply/native-chat-reply-quote'

export type ResendTarget = { messageId: string; original: string }

export function plainResendText(text: string): boolean {
  return (
    !!text.trim() &&
    !text.trimStart().startsWith('/') &&
    !nativeChatReplyQuoteOf(text) &&
    !mayHoldAgentReferences(text) &&
    !text.includes('[Bot: ') &&
    !text.includes('[Knotport agent "')
  )
}

/** Only the journal can distinguish a person's prompt from input delivered on their behalf. */
function originalText(item: AgentJournalRenderItem, viewer: string | undefined): string | null {
  const { body } = item
  if (
    item.shortened ||
    !isRootAgentJournalItem(item) ||
    body.kind !== 'message' ||
    body.role !== 'user' ||
    body.origin ||
    body.from ||
    body.command ||
    body.sentAs ||
    body.skills?.length ||
    body.blocks.length !== 1 ||
    body.automationTaint ||
    body.itemOwner ||
    body.connectorDelivery ||
    body.connectorClaim ||
    body.asker
  ) {
    return null
  }
  const author = body.typedBy
  if (
    author?.by !== 'host' &&
    !(
      author?.by === 'device' &&
      author.own === true &&
      (!author.accountId || author.accountId === viewer)
    )
  ) {
    return null
  }
  const block = body.blocks[0]
  if (
    block?.type !== 'text' ||
    block.presentation ||
    block.providerFrame ||
    block.contextClear ||
    block.failure
  ) {
    return null
  }
  return plainResendText(block.text) ? block.text : null
}

export function nativeChatResendTargets(
  items: readonly AgentJournalRenderItem[],
  submissions: readonly AgentJournalSubmission[],
  viewer: string | undefined,
  mirrored?: Readonly<Record<string, unknown>>
): ReadonlyMap<string, ResendTarget> {
  const accepted = new Set<string>()
  for (const send of submissions) {
    if (
      send.dispatchState !== 'accepted' ||
      send.awaitingSteerReceipt ||
      send.origin === 'host' ||
      (send.source && send.source.kind !== 'user') ||
      send.botContinuationOf ||
      send.usageLimitContinuation
    ) {
      continue
    }
    accepted.add(agentJournalSubmissionKey(send.clientMessageId))
    if (send.providerItemId) {
      accepted.add(send.providerItemId)
    }
  }
  const targets = new Map<string, ResendTarget>()
  for (const item of items) {
    const messageId = item.itemId
    if (!accepted.has(messageId) || mirrored?.[messageId]) {
      continue
    }
    const original = originalText(item, viewer)
    if (original !== null) {
      targets.set(messageId, { messageId, original })
    }
  }
  return targets
}
