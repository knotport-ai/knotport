// What an opened delegation's activity is built from: its ledgers, read again each time it changes, and
// the words of its turns and reports, which are ordinary messages of the chat.
import { useEffect, useMemo, useState } from 'react'
import type { MessageView } from '../../../../shared/conversations/chat-view'
import type { DelegationCommentView } from '../../../../shared/conversations/delegation-comment'
import type {
  DelegationEventView,
  DelegationView
} from '../../../../shared/conversations/delegation-wire'
import type { DiscussionSteeringView } from '../../../../shared/conversations/discussion'
import type { DiscussionEventView } from '../../../../shared/conversations/discussion-events'
import { getChatClientStore } from '../people/chat-client-store'
import { useDiscussionTurns } from '../people/delegations/use-discussion-turns'
import { useChatStoreSelection } from '../people/use-chat-store-selection'
import { buildDelegationChain } from './delegation-item-chain'
import type { ChainReport, ChainStep } from './delegation-item-chain-step'

type Ledgers = {
  id: string
  delegationEvents: readonly DelegationEventView[]
  discussionEvents: readonly DiscussionEventView[]
  steering: readonly DiscussionSteeringView[]
  comments: readonly DelegationCommentView[]
}

const NO_MESSAGES: readonly MessageView[] = []

/** What the opening bot told the chat about this discussion. Anyone else's message is never a report. */
export function selectDiscussionReports(
  messages: readonly MessageView[],
  { id, fromBotId }: Pick<DelegationView, 'id' | 'fromBotId'>
): ChainReport[] {
  const found = new Map<string, ChainReport>()
  for (const {
    serverId,
    senderKind,
    senderBotId,
    metadata,
    body,
    createdAt,
    deletedAt
  } of messages) {
    const outcome = metadata?.discussion_outcome
    if (
      serverId &&
      !deletedAt &&
      senderKind === 'bot' &&
      senderBotId &&
      senderBotId === fromBotId &&
      typeof outcome === 'object' &&
      outcome !== null &&
      'id' in outcome &&
      outcome.id === id
    ) {
      found.set(serverId, { messageId: serverId, botId: senderBotId, text: body, createdAt })
    }
  }
  return [...found.values()]
}

export function useDelegationItemHistory(
  delegation: DelegationView,
  kind: 'direct' | 'group'
): { steps: ChainStep[]; loading: boolean; failed: boolean; retry: () => void } {
  const { id, conversationId, version, discussion } = delegation
  const hasDiscussion = Boolean(discussion)
  const talk = useDiscussionTurns(delegation, kind, hasDiscussion)
  const { cached, pushed } = useChatStoreSelection((_snapshot, store) => ({
    cached:
      (hasDiscussion &&
        (kind === 'group'
          ? store.getCachedGroupHistory(conversationId)
          : store.getCachedHistory(conversationId)
        )?.messages) ||
      NO_MESSAGES,
    pushed: hasDiscussion ? store.getRecentMessages(conversationId) : NO_MESSAGES
  }))
  const [ledgers, setLedgers] = useState<Ledgers | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const discussionVersion = discussion?.version
  useEffect(() => {
    const { api } = getChatClientStore()
    if (!api) {
      return
    }
    let stopped = false
    const read = async (): Promise<boolean> => {
      const [request, talkEvents] = await Promise.all([
        api.getDelegation({ delegationId: id }),
        hasDiscussion ? api.listDiscussionEvents({ delegationId: id }) : null
      ])
      if (!stopped) {
        setLedgers((last) => {
          const kept = last?.id === id ? last : null
          return {
            id,
            delegationEvents: request.ok ? request.value.events : (kept?.delegationEvents ?? []),
            steering: request.ok ? request.value.steering : (kept?.steering ?? []),
            comments: request.ok ? request.value.comments : (kept?.comments ?? []),
            discussionEvents: talkEvents?.ok ? talkEvents.value : (kept?.discussionEvents ?? [])
          }
        })
      }
      return request.ok && talkEvents?.ok !== false
    }
    void read()
      .catch(() => false)
      .then((ok) => {
        if (!stopped) {
          setFailed(!ok)
        }
      })
    return () => {
      stopped = true
    }
  }, [id, version, discussionVersion, hasDiscussion, attempt])

  const own = ledgers?.id === id ? ledgers : null
  const steps = useMemo(() => {
    const messages = [...cached, ...pushed]
    // The service sends only the start of a long message; the chat has all of it.
    const whole = new Map<string | null, MessageView>(
      messages.map((message) => [message.serverId, message])
    )
    return buildDelegationChain({
      delegation,
      delegationEvents: own?.delegationEvents ?? [],
      discussionEvents: own?.discussionEvents ?? [],
      turns: talk.turns,
      steering: (own?.steering ?? []).map((message) => ({
        ...message,
        text: whole.get(message.messageId)?.body ?? message.text
      })),
      comments: own?.comments ?? [],
      reports: selectDiscussionReports(messages, delegation)
    })
  }, [cached, delegation, own, pushed, talk.turns])
  return {
    steps,
    loading: (own === null && !failed) || talk.loading,
    failed: failed || talk.failed,
    retry: () => {
      setAttempt((count) => count + 1)
      talk.retry()
    }
  }
}
