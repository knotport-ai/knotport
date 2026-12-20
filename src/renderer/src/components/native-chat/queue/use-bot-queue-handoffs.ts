import { useMemo, useState } from 'react'
import type {
  AgentJournalRenderItem,
  AgentJournalSubmission
} from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { agentJournalSubmissionKey } from '../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { isQueuedAgentJournalSubmission } from '../../../../../shared/agent-session/requests/agent-session-queued-submission'
import type { AgentSessionQueuedMessage } from '../../../../../shared/agent-session/requests/agent-session-queued-message-wire'
import {
  projectQueuedMessageCards,
  type QueuedMessageCard
} from '../../../../../shared/agent-session/view/structured-agent-session-queued-cards'

type Source = {
  journalItems: readonly AgentJournalRenderItem[]
  submissions: readonly AgentJournalSubmission[]
  queuedMessages: readonly AgentSessionQueuedMessage[] | null
}
const NO_CARDS: QueuedMessageCard[] = []

/** A waiting bot card disappears from the wire at admission, before delivery.
 * Keep its position as a disabled sending card until actual handover. Steers
 * already shown in the conversation never enter this list. */
export function useBotQueueHandoffs(
  sessionId: string,
  epoch: string | null,
  { journalItems, submissions, queuedMessages }: Source
) {
  const [previous, setPrevious] = useState({
    sessionId,
    epoch,
    queue: queuedMessages,
    held: NO_CARDS
  })
  const same = sessionId === previous.sessionId && epoch === previous.epoch
  const pending = useMemo(() => {
    const ids = new Map<string, string>()
    for (const send of submissions) {
      if (
        send.ownerBotId &&
        send.queuedMessageId &&
        send.steerIntoTurnItemId &&
        isQueuedAgentJournalSubmission(send)
      ) {
        ids.set(send.queuedMessageId, agentJournalSubmissionKey(send.clientMessageId))
      }
    }
    return ids
  }, [submissions])
  const held = useMemo(() => {
    if (!same || !pending.size) {
      return NO_CARDS
    }
    const waiting = projectQueuedMessageCards(previous.queue, [], {
      agentWorking: true,
      steersInTranscript: true
    })
    const cards = new Map<string, QueuedMessageCard>()
    for (const card of [...previous.held, ...waiting]) {
      if (card.state === 'waiting' && !card.from && pending.has(card.messageId)) {
        cards.set(card.messageId, { ...card, hold: 'sending' })
      }
    }
    return [...cards.values()]
  }, [same, pending, previous.queue, previous.held])
  if (
    !same ||
    previous.queue !== queuedMessages ||
    previous.held.length !== held.length ||
    held.some((card, i) => card.messageId !== previous.held[i]?.messageId)
  ) {
    setPrevious({ sessionId, epoch, queue: queuedMessages, held })
  }
  const items = useMemo(() => {
    if (!held.length) {
      return journalItems
    }
    const hidden = new Set(held.map((card) => pending.get(card.messageId)))
    return journalItems.filter((row) => !hidden.has(row.itemId))
  }, [held, journalItems, pending])
  return { items, held }
}
