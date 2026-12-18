import { useCallback, useEffect, useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { conversationOriginKey } from '@/store/slices/ui/conversation-associated-tabs'
import type { ConversationThread } from '@/store/slices/ui/conversation-threads'
import type { DirectConversationView } from '../../../../../shared/conversations/chat-view'
import { parsePrivateVoiceMessageBody } from '../../../../../shared/conversations/chat-attachments'
import type { AccountId } from '../../../../../shared/conversations/people'
import { buildAnchoredDiscussionsByMessageId } from '../../conversations/message-actions/MessageDiscussionLink'
import {
  useConversationMessageInteractions,
  type ConversationMessageSummary
} from '../../conversations/message-actions/use-conversation-message-interactions'
import { usePrivateModeContextMenu } from '../../forward-message/use-conversation-message-context-menu'
import { sortTranscriptMessagesChronologically } from '../ChatBotWorkingRow'
import type { ContactView } from '../people-view-model'
import type { PrivateChatMessage } from './private-mode-types'

const NO_THREADS: readonly ConversationThread[] = []

/** Message interactions + compact full context menu wiring for PrivateModeChatPane. */
export function usePrivateModeMessageFlow({
  person,
  accountId,
  conversation,
  peerEndpointId,
  messages,
  paneRootRef,
  textareaRef
}: {
  person: Pick<ContactView, 'id' | 'name' | 'handle' | 'face'>
  accountId?: AccountId
  conversation: DirectConversationView | null
  peerEndpointId: string
  messages: readonly PrivateChatMessage[]
  paneRootRef: React.RefObject<HTMLDivElement | null>
  textareaRef: React.RefObject<HTMLTextAreaElement | null>
}) {
  const t = useTranslate()
  const origin = useMemo(
    () =>
      accountId
        ? {
            kind: 'people' as const,
            accountId,
            originId: person.id,
            conversationId: conversation?.id ?? null
          }
        : null,
    [accountId, conversation?.id, person.id]
  )
  const originKey = useMemo(() => (origin ? conversationOriginKey(origin) : ''), [origin])
  const threads = useAppStore(
    (s) => (originKey ? s.conversationThreadsByKey[originKey] : undefined) ?? NO_THREADS
  )
  const activeThreadId = useAppStore((s) =>
    originKey ? (s.activeConversationThreadByKey[originKey] ?? null) : null
  )
  const activeThread = useMemo(
    () => (activeThreadId ? (threads.find((entry) => entry.id === activeThreadId) ?? null) : null),
    [activeThreadId, threads]
  )
  const anchoredDiscussionsByMessageId = useMemo(
    () => buildAnchoredDiscussionsByMessageId(threads, messages),
    [messages, threads]
  )
  const openDiscussionThread = useCallback(
    (threadId: string) => {
      if (origin) {
        useAppStore.getState().selectConversationThread(origin, threadId)
      }
    },
    [origin]
  )

  useEffect(() => {
    if (origin && messages.length > 0) {
      useAppStore.getState().hydrateConversationThreadsFromMessages(origin, messages)
    }
  }, [messages, origin])
  const threadScopedMessages = useMemo(
    () =>
      activeThread
        ? messages.filter((msg) => msg.threadId === activeThread.id)
        : messages.filter((msg) => !msg.threadId),
    [activeThread, messages]
  )

  const messageSummaries = useMemo<ConversationMessageSummary[]>(
    () =>
      threadScopedMessages.map((msg) => {
        const isBot = msg.senderKind === 'bot' || Boolean(msg.botMeta)
        const isOwn = !isBot && msg.direction === 'outgoing'
        const authorName = isBot
          ? (msg.botMeta?.botName ?? 'Bot')
          : isOwn
            ? t('bots.groups.you', 'You')
            : person.name
        const hasVoice = parsePrivateVoiceMessageBody(msg.body) !== null
        return {
          id: msg.messageId,
          encrypted: true,
          timestamp: Date.parse(msg.createdAt),
          selectable: msg.deliveryState !== 'queued_offline',
          body: hasVoice ? t('voice.bubble.voiceMessage', 'Voice message') : msg.body,
          authorName,
          isOwn,
          senderKind: isBot ? 'bot' : 'person'
        }
      }),
    [person.name, t, threadScopedMessages]
  )

  const scopeKey = activeThread
    ? `private:${peerEndpointId}:thread:${activeThread.id}`
    : `private:${peerEndpointId}`
  const interactions = useConversationMessageInteractions({
    scopeKey,
    sourceLabel: activeThread ? `${person.name} · ${activeThread.title}` : person.name,
    messages: messageSummaries,
    scrollContainerRef: paneRootRef,
    onFocusComposer: () => textareaRef.current?.focus(),
    onOpenDiscussion: accountId
      ? (msg) => {
          useAppStore.getState().openMessageDiscussion(
            {
              kind: 'people',
              accountId,
              originId: person.id,
              conversationId: conversation?.id ?? null
            },
            {
              messageId: msg.id,
              authorName: msg.authorName,
              snippet: msg.body,
              defaultTitle: t('conversations.thread.discussion', 'Discussion')
            }
          )
        }
      : undefined,
    allowReport: true
  })

  const visibleMessages = useMemo(
    () =>
      sortTranscriptMessagesChronologically(
        threadScopedMessages.filter((msg) => !interactions.deletedIdSet.has(msg.messageId))
      ),
    [interactions.deletedIdSet, threadScopedMessages]
  )
  const messageTextById = useMemo(
    () => new Map(visibleMessages.map((msg) => [msg.messageId, msg.body])),
    [visibleMessages]
  )
  const contextMenu = usePrivateModeContextMenu({
    rootRef: paneRootRef,
    inputRef: textareaRef,
    messageTextById,
    conversationMessageActions: interactions.menuActions,
    forwardContext: {
      sourceLabel: person.name,
      defaultPeerName: person.name,
      defaultPeerId: person.id,
      ...(person.face.kind === 'generated'
        ? { defaultPeerAvatarSeed: person.face.seed }
        : { defaultPeerAvatarUrl: person.face.src }),
      conversationOrigin: accountId
        ? {
            kind: 'people',
            accountId,
            originId: person.id,
            conversationId: conversation?.id ?? null
          }
        : null
    }
  })

  return {
    origin,
    originKey,
    scopeKey,
    activeThread,
    anchoredDiscussionsByMessageId,
    openDiscussionThread,
    visibleMessages,
    interactions,
    contextMenu
  }
}
