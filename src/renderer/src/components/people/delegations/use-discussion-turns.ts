// The turns of one discussion, read for its opened card: first from the messages this window already
// has, then by paging back until every counted turn is there.
import { useEffect, useMemo, useState } from 'react'
import type { MessageView } from '../../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../../shared/conversations/delegation-wire'
import {
  extractDiscussionId,
  extractDiscussionTurn,
  isDiscussionTurn
} from '../../../../../shared/conversations/message-thread'
import { getChatClientStore } from '../chat-client-store'
import { useChatStoreSelection } from '../use-chat-store-selection'

export type DiscussionTurn = {
  index: number
  botId: string
  text: string
  createdAt: string
}

const MAX_PAGES = 40
const NO_MESSAGES: readonly MessageView[] = []

/** The pair's own messages in turn order. Anyone else's never counts, whatever its metadata says. */
export function selectDiscussionTurns(
  messages: readonly MessageView[],
  delegation: Pick<DelegationView, 'id' | 'fromBotId' | 'toBotId'>
): DiscussionTurn[] {
  const byIndex = new Map<number, DiscussionTurn>()
  for (const message of messages) {
    const index = extractDiscussionTurn(message.metadata)
    const botId = message.senderBotId
    if (
      index === null ||
      !botId ||
      message.deletedAt ||
      !isDiscussionTurn(message) ||
      extractDiscussionId(message.metadata) !== delegation.id ||
      (botId !== delegation.fromBotId && botId !== delegation.toBotId)
    ) {
      continue
    }
    byIndex.set(index, { index, botId, text: message.body, createdAt: message.createdAt })
  }
  return [...byIndex.values()].sort((left, right) => left.index - right.index)
}

export function useDiscussionTurns(
  delegation: DelegationView,
  kind: 'direct' | 'group',
  enabled: boolean
): { turns: DiscussionTurn[]; loading: boolean; failed: boolean; retry: () => void } {
  const { conversationId, id, originMessageId } = delegation
  const wanted = delegation.discussion?.turnCount ?? 0
  const { cached, pushed } = useChatStoreSelection((_snapshot, store) => ({
    cached:
      (enabled &&
        (kind === 'group'
          ? store.getCachedGroupHistory(conversationId)
          : store.getCachedHistory(conversationId)
        )?.messages) ||
      NO_MESSAGES,
    pushed: enabled ? store.getRecentMessages(conversationId) : NO_MESSAGES
  }))
  const [paged, setPaged] = useState<{ id: string; messages: readonly MessageView[] }>({
    id,
    messages: NO_MESSAGES
  })
  const [outcome, setOutcome] = useState<'idle' | 'loading' | 'failed'>('idle')
  const [attempt, setAttempt] = useState(0)
  const older = paged.id === id ? paged.messages : NO_MESSAGES
  const turns = useMemo(
    () => selectDiscussionTurns([...older, ...cached, ...pushed], { id, ...pairIds(delegation) }),
    // The pair of one delegation never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [older, cached, pushed, id]
  )
  const missing = enabled && turns.length < wanted

  useEffect(() => {
    const { api } = getChatClientStore()
    if (!missing || !api) {
      return
    }
    let stopped = false
    const load = async (): Promise<boolean> => {
      const read = kind === 'group' ? api.groupHistory : api.history
      const found: MessageView[] = []
      let beforeSequence: number | null = null
      for (let page = 0; page < MAX_PAGES && !stopped; page += 1) {
        const result = await read({
          conversationId,
          ...(beforeSequence !== null ? { beforeSequence } : {})
        })
        if (!result.ok) {
          return false
        }
        const { messages, hasMore, nextBeforeSequence } = result.value
        found.push(...messages.filter((message) => extractDiscussionId(message.metadata) === id))
        // The card's own message comes before every turn.
        const reachedStart = messages.some(({ serverId }) => serverId === originMessageId)
        if (reachedStart || !hasMore || nextBeforeSequence === null) {
          break
        }
        beforeSequence = nextBeforeSequence
      }
      if (!stopped) {
        setPaged({ id, messages: found })
      }
      return true
    }
    setOutcome('loading')
    void load()
      .catch(() => false)
      .then((ok) => {
        if (!stopped) {
          setOutcome(ok ? 'idle' : 'failed')
        }
      })
    return () => {
      stopped = true
    }
  }, [missing, wanted, attempt, conversationId, id, kind, originMessageId])

  return {
    turns,
    loading: missing && outcome === 'loading',
    failed: missing && outcome === 'failed',
    retry: () => setAttempt((count) => count + 1)
  }
}

function pairIds({ fromBotId, toBotId }: DelegationView) {
  return { fromBotId, toBotId }
}
