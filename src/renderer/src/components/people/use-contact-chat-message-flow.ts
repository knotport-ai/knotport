import { orderTranscriptMessages } from '../../../../shared/conversations/message-send-order'
import { messageSelectionFields } from '@/components/forward-message/message-batch'
import { useCallback, useEffect, useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { conversationOriginKey } from '@/store/slices/ui/conversation-associated-tabs'
import type { ConversationThread } from '@/store/slices/ui/conversation-threads'
import type { Bot } from '../../../../shared/bot-types'
import { extractVoiceAttachments } from '../../../../shared/conversations/chat-attachments'
import type {
  ClientMessageId,
  DirectConversationView,
  MessageView
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import {
  buildQuotedMessageMetadata,
  buildThreadMessageMetadata,
  extractMessageThreadId
} from '../conversations/message-actions/message-quote-model'
import { isDiscussionTurn } from '../../../../shared/conversations/message-thread'
import { useReplyQuotes } from '../conversations/message-actions/use-reply-quotes'
import { buildAnchoredDiscussionsByMessageId } from '../conversations/message-actions/MessageDiscussionLink'
import {
  useConversationMessageInteractions,
  type ConversationMessageSummary
} from '../conversations/message-actions/use-conversation-message-interactions'
import { captionlessAttachmentText } from '../conversations/attachment-preview-text'
import type { NativeChatComposerInput } from '../native-chat/composer/editor/native-chat-composer-input'
import { deleteChatMessageForEveryone } from './delete-chat-message'
import type { MentionLabelHint } from './message-mention-segments'
import { contactDisplayName, type ContactView } from './people-view-model'

export { useContactChatComposerHandlers } from './use-contact-chat-composer-handlers'

const NO_THREADS: readonly ConversationThread[] = []

/** Thread scoping + message actions (Quote, Open discussion, Pin, Select, Report, Delete) for 1:1 People DMs. */
export function useContactChatMessageFlow({
  accountId,
  person,
  conversation,
  messages,
  ownBots,
  scrollRef,
  onRevealMessage,
  inputRef,
  onDiscard
}: {
  accountId: AccountId
  person: ContactView
  conversation: DirectConversationView | null
  messages: readonly MessageView[]
  ownBots: readonly Bot[]
  scrollRef: React.RefObject<HTMLDivElement | null>
  onRevealMessage?: (
    messageId: string,
    options?: { align?: 'start' | 'center' | 'end'; highlight?: boolean }
  ) => void
  inputRef: React.RefObject<NativeChatComposerInput | null>
  onDiscard: (clientId: ClientMessageId) => void
}) {
  const t = useTranslate()
  const localName = contactDisplayName(person)
  const origin = useMemo(
    () => ({
      kind: 'people' as const,
      accountId,
      originId: person.id,
      conversationId: conversation?.id ?? null
    }),
    [accountId, conversation?.id, person.id]
  )
  const originKey = useMemo(() => conversationOriginKey(origin), [origin])
  const threads = useAppStore((s) => s.conversationThreadsByKey[originKey] ?? NO_THREADS)
  const activeThreadId = useAppStore((s) => s.activeConversationThreadByKey[originKey] ?? null)
  const activeThread = useMemo(
    () => (activeThreadId ? (threads.find((entry) => entry.id === activeThreadId) ?? null) : null),
    [activeThreadId, threads]
  )
  const anchoredDiscussionsByMessageId = useMemo(
    () => buildAnchoredDiscussionsByMessageId(threads, messages),
    [messages, threads]
  )
  const openDiscussionThread = useCallback(
    (threadId: string) => useAppStore.getState().selectConversationThread(origin, threadId),
    [origin]
  )
  useEffect(() => {
    if (messages.length > 0) {
      useAppStore.getState().hydrateConversationThreadsFromMessages(origin, messages)
    }
  }, [messages, origin])
  const threadScopedMessages = useMemo(() => {
    if (activeThread) {
      return messages.filter((msg) => extractMessageThreadId(msg.metadata) === activeThread.id)
    }
    return messages.filter(
      (msg) => extractMessageThreadId(msg.metadata) === null && !isDiscussionTurn(msg)
    )
  }, [activeThread, messages])

  const authorNameOf = useCallback(
    (msg: MessageView): string => {
      if (msg.senderKind !== 'bot') {
        return msg.senderId === accountId ? t('bots.groups.you', 'You') : person.name
      }
      return (
        conversation?.botMembers?.find((b) => b.botId === msg.senderBotId)?.displayName ??
        ownBots.find((b) => b.id === msg.senderBotId)?.name ??
        'Bot'
      )
    },
    [accountId, conversation?.botMembers, ownBots, person.name, t]
  )
  const messageSummaries = useMemo<ConversationMessageSummary[]>(
    () =>
      orderTranscriptMessages(threadScopedMessages).map((msg) => {
        const isBot = msg.senderKind === 'bot'
        const isOwn = !isBot && msg.senderId === accountId
        const hasVoice = extractVoiceAttachments(msg.metadata).length > 0
        const selection = messageSelectionFields(msg)
        return {
          id: msg.clientId,
          conversationId: selection.conversationId,
          timestamp: selection.timestamp,
          encrypted: selection.encrypted,
          selectable: selection.selectable,
          get media() {
            return selection.media
          },
          body: msg.body || (hasVoice ? t('voice.bubble.voiceMessage', 'Voice message') : ''),
          attachmentText: captionlessAttachmentText(msg, t),
          authorName: authorNameOf(msg),
          ...(isBot || isOwn ? {} : { localAuthorName: localName }),
          isOwn,
          senderKind: isBot ? 'bot' : 'person',
          canDiscardOutbox: msg.state === 'failed' || msg.state === 'queued',
          deleteScope:
            msg.serverId === null ? undefined : msg.senderId === accountId ? 'everyone' : 'me'
        }
      }),
    [accountId, authorNameOf, localName, t, threadScopedMessages]
  )

  const interactions = useConversationMessageInteractions({
    scopeKey: activeThread
      ? `direct:${person.id}:thread:${activeThread.id}`
      : `direct:${conversation?.id ?? person.id}`,
    sourceLabel: activeThread ? `${person.name} · ${activeThread.title}` : person.name,
    messages: messageSummaries,
    scrollContainerRef: scrollRef,
    onRevealMessage,
    onFocusComposer: () => inputRef.current?.focus(),
    onDiscardOutbox: (id) => {
      const found = threadScopedMessages.find((m) => m.clientId === id)
      if (found) {
        onDiscard(found.clientId)
      }
    },
    onOpenDiscussion: (msg) => {
      useAppStore.getState().openMessageDiscussion(origin, {
        messageId: messages.find((m) => m.clientId === msg.id)?.serverId ?? msg.id,
        clientMessageId: msg.id,
        authorName: msg.localAuthorName ?? msg.authorName,
        snippet: msg.body,
        defaultTitle: t('conversations.thread.discussion', 'Discussion')
      })
    },
    onDeleteForEveryone: (id) =>
      deleteChatMessageForEveryone(threadScopedMessages.find((m) => m.clientId === id)),
    allowReport: true
  })

  const shownMessages = useMemo(
    () => threadScopedMessages.filter((msg) => !interactions.deletedIdSet.has(msg.clientId)),
    [interactions.deletedIdSet, threadScopedMessages]
  )
  const visibleMessages = useReplyQuotes({
    shown: shownMessages,
    messages,
    accountId,
    authorNameOf
  })

  const mentionHints = useMemo<MentionLabelHint[]>(
    () => [
      { kind: 'person', label: person.name },
      ...(conversation?.botMembers ?? [])
        .filter((b) => b.displayName)
        .map((b): MentionLabelHint => ({ kind: 'bot', label: b.displayName })),
      ...ownBots
        .filter((b) => b.name)
        .map((b): MentionLabelHint => ({ kind: 'bot', label: b.name }))
    ],
    [conversation?.botMembers, ownBots, person.name]
  )

  const enrichSendMetadata = (
    base: Record<string, unknown> | undefined
  ): Record<string, unknown> | undefined => {
    let next = base
    if (interactions.quotedMessage) {
      next = buildQuotedMessageMetadata(interactions.quotedMessage, next)
    }
    if (activeThread) {
      next = buildThreadMessageMetadata(activeThread, next)
    }
    return next
  }

  return {
    origin,
    originKey,
    activeThread,
    anchoredDiscussionsByMessageId,
    openDiscussionThread,
    visibleMessages,
    mentionHints,
    enrichSendMetadata,
    interactions
  }
}
