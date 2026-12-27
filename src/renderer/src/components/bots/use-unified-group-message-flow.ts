import type { ConversationSendPreparation } from '../conversations/use-conversation-outgoing'
import { orderTranscriptMessages } from '../../../../shared/conversations/message-send-order'
import { messageSelectionFields } from '@/components/forward-message/message-batch'
import { useCallback, useEffect, useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { conversationOriginKey } from '@/store/slices/ui/conversation-associated-tabs'
import type { ConversationThread } from '@/store/slices/ui/conversation-threads'
import type { Bot } from '../../../../shared/bot-types'
import { isDiscussionTurn } from '../../../../shared/conversations/message-thread'
import { extractVoiceAttachments } from '../../../../shared/conversations/chat-attachments'
import type {
  ClientMessageId,
  EndedAgentRunView,
  GroupConversationView,
  MessageMentionView,
  MessageView,
  RetryUnsentMessage
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import type { PrivateCopilotConversationSnapshot } from '../../../../shared/conversations/private-copilot'
import type { PrivateCopilotTrayActionOverrides } from '../conversations/private-copilot/PrivateCopilotTray'
import type { UnifiedGroupAgentRunView } from './UnifiedGroupChatParts'
import {
  extractMessageThreadId,
  filterAgentRunsForThread
} from '../conversations/message-actions/message-quote-model'
import { useReplyQuotes } from '../conversations/message-actions/use-reply-quotes'
import { buildAnchoredDiscussionsByMessageId } from '../conversations/message-actions/MessageDiscussionLink'
import {
  useConversationMessageInteractions,
  type ConversationMessageSummary
} from '../conversations/message-actions/use-conversation-message-interactions'
import { captionlessAttachmentText } from '../conversations/attachment-preview-text'
import { deleteChatMessageForEveryone } from '../people/delete-chat-message'

export type UnifiedGroupChatViewProps = {
  group: GroupConversationView
  accountId: AccountId
  messages: readonly MessageView[]
  localBots: readonly Bot[]
  activeRuns?: readonly UnifiedGroupAgentRunView[]
  endedRuns?: readonly EndedAgentRunView[]
  delegations?: readonly DelegationView[]
  onSend: (
    text: string,
    mentions?: MessageMentionView[],
    metadata?: Record<string, unknown>,
    preparation?: ConversationSendPreparation
  ) => void
  onRetry: RetryUnsentMessage
  onDiscard: (clientId: ClientMessageId) => void
  onManageMembers: () => void
  initialDraft?: string
  onDraftChange?: (draft: string) => void
  nowMs?: number
  hasMore?: boolean
  loadingInitial?: boolean
  loadError?: unknown
  onRetryLoad?: () => void
  loadingEarlier?: boolean
  onLoadEarlier?: () => void
  hasOlderLoaded?: boolean
  onTrimOlderHistory?: () => void
  privateCopilotOverride?: PrivateCopilotConversationSnapshot | null
  privateCopilotInitialOpen?: boolean
  privateCopilotInitialShowAll?: boolean
  privateCopilotActions?: PrivateCopilotTrayActionOverrides
}

const NO_THREADS: readonly ConversationThread[] = []

export function useThreadScopedRuns<
  Run extends { threadId?: string | null; triggerMessageId?: string | null }
>(runs: readonly Run[], threadId: string | null, messages: readonly MessageView[]): Run[] {
  return useMemo(
    () => filterAgentRunsForThread(runs, threadId, messages),
    [runs, threadId, messages]
  )
}

/** Thread scoping + message actions (Quote, Open discussion, Pin, Select, Report, Delete) for UnifiedGroupChat. */
export function useUnifiedGroupMessageFlow({
  group,
  accountId,
  messages,
  localBots,
  isClosed,
  rootRef,
  onRevealMessage,
  inputRef,
  onDiscard
}: {
  group: GroupConversationView
  accountId: AccountId
  messages: readonly MessageView[]
  localBots: readonly Bot[]
  isClosed: boolean
  rootRef: React.RefObject<HTMLDivElement | null>
  onRevealMessage?: (
    messageId: string,
    options?: { align?: 'start' | 'center' | 'end'; highlight?: boolean }
  ) => void
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  onDiscard: (clientId: ClientMessageId) => void
}) {
  const t = useTranslate()
  const origin = useMemo(
    () => ({
      kind: 'group' as const,
      accountId,
      originId: group.id,
      conversationId: group.id
    }),
    [accountId, group.id]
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
    (threadId: string) => {
      useAppStore.getState().selectConversationThread(origin, threadId)
    },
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

  // The server lets a group's owner delete anyone's message for everyone.
  const ownsGroup = group.members.some(
    (m) => m.accountId === accountId && m.role === 'owner' && m.membershipState === 'active'
  )
  const authorNameOf = useCallback(
    (msg: MessageView): string => {
      if (msg.senderKind === 'bot') {
        return (
          group.botMembers.find((b) => b.botId === msg.senderBotId)?.displayName ??
          localBots.find((b) => b.id === msg.senderBotId)?.name ??
          'Bot'
        )
      }
      return msg.senderId === accountId
        ? t('bots.groups.you', 'You')
        : group.members.find((m) => m.accountId === msg.senderId)?.displayName || msg.senderId
    },
    [accountId, group.botMembers, group.members, localBots, t]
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
          isOwn,
          senderKind: isBot ? 'bot' : 'person',
          canDiscardOutbox: msg.state === 'failed' || msg.state === 'queued',
          deleteScope:
            msg.serverId === null
              ? undefined
              : msg.senderId === accountId || ownsGroup
                ? 'everyone'
                : 'me'
        }
      }),
    [accountId, authorNameOf, ownsGroup, t, threadScopedMessages]
  )

  const interactions = useConversationMessageInteractions({
    scopeKey: activeThread ? `group:${group.id}:thread:${activeThread.id}` : `group:${group.id}`,
    sourceLabel: activeThread ? `${group.title} · ${activeThread.title}` : group.title,
    messages: messageSummaries,
    scrollContainerRef: rootRef,
    onRevealMessage,
    onFocusComposer: () => inputRef.current?.focus(),
    onDiscardOutbox: (id) => {
      const found = threadScopedMessages.find((m) => m.clientId === id)
      if (found) {
        onDiscard(found.clientId)
      }
    },
    onOpenDiscussion: isClosed
      ? undefined
      : (msg) => {
          useAppStore.getState().openMessageDiscussion(origin, {
            messageId: messages.find((m) => m.clientId === msg.id)?.serverId ?? msg.id,
            clientMessageId: msg.id,
            authorName: msg.authorName,
            snippet: msg.body,
            defaultTitle: t('bots.groups.newThreadTab', 'New thread')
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

  const handleCreateThread = useCallback(() => {
    if (isClosed) {
      return
    }
    useAppStore.getState().createConversationThread(origin, {
      title: t('bots.groups.newThreadTab', 'New thread'),
      activate: true
    })
  }, [isClosed, origin, t])

  return {
    origin,
    originKey,
    threads,
    activeThread,
    anchoredDiscussionsByMessageId,
    openDiscussionThread,
    visibleMessages,
    interactions,
    handleCreateThread
  }
}

export function useEditGroupUnsentMessage(
  draft: string,
  handleDraftChange: (next: string, caret: number) => void,
  inputRef: React.RefObject<HTMLTextAreaElement | null>,
  isClosed: boolean,
  onDiscard: (clientId: ClientMessageId) => void
) {
  // Edit on an unsent message: its text goes back into the composer (after any draft), then the
  // unsent copy leaves the transcript.
  return useCallback(
    (message: MessageView) => {
      if (isClosed) {
        return
      }
      const current = draft.trimEnd()
      const next = current ? `${current}\n${message.body}` : message.body
      handleDraftChange(next, next.length)
      inputRef.current?.focus()
      onDiscard(message.clientId)
    },
    [draft, handleDraftChange, inputRef, isClosed, onDiscard]
  )
}
