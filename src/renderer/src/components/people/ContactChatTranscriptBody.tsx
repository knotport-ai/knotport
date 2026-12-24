import { useTranslate } from '@/i18n/use-translate'
import type { ConversationTranscriptControl } from '@/lib/list-interaction/chat-transcript-window'
import { useAppStore } from '@/store'
import type { ConversationOrigin } from '@/store/slices/ui/conversation-associated-tabs'
import type { ConversationThread } from '@/store/slices/ui/conversation-threads'
import type { Bot } from '../../../../shared/bot-types'
import type {
  ActiveAgentRunView,
  ClientMessageId,
  DirectConversationView,
  MessageView,
  RetryUnsentMessage
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import {
  ConversationPinnedBar,
  type PinnedMessagePreview
} from '../conversations/message-actions/ConversationPinnedBar'
import { ThreadAnchorContextQuote } from '../conversations/message-actions/ThreadAnchorContextQuote'
import type { AnchoredDiscussionInfo } from '../conversations/message-actions/MessageDiscussionLink'
import type { ConversationDelegationsState } from '../conversations/use-conversation-delegations'
import { ContactChatEmptyState } from './ContactChatEmptyState'
import { ContactChatStatusBanners } from './ContactChatHeader'
import type { MentionLabelHint } from './message-mention-segments'
import type { ContactView } from './people-view-model'
import { ContactChatTranscriptScroll } from './ContactChatTranscriptScroll'

/** Pinned-message bar, status notices, and transcript/empty body for 1:1 DM. */
export function ContactChatTranscriptBody({
  origin,
  activeThread,
  pinnedMessages,
  reachable,
  error,
  loadingInitial,
  scrollRef,
  stickToBottomRef,
  followLatestRef,
  hasMore,
  loadingEarlier,
  messages,
  activeRuns,
  conversation,
  ownBots,
  accountId,
  person,
  delegations,
  mentionHints,
  highlightedMessageId,
  activeFindMessageId,
  quotedMessageId,
  anchoredDiscussionsByMessageId,
  selectionMode,
  selectedIds,
  floatingHeader,
  findBar,
  transcriptControlRef,
  onHighlightMessage,
  onStickToBottomChange,
  onToggleSelect,
  onJumpToMessage,
  onOpenDiscussionThread,
  onUnpin,
  onLoadEarlier,
  onRetry,
  onEdit,
  onDiscard,
  onReply
}: {
  origin: ConversationOrigin
  activeThread: ConversationThread | null
  pinnedMessages: readonly PinnedMessagePreview[]
  reachable: boolean
  error: string | null
  loadingInitial: boolean
  scrollRef: React.RefObject<HTMLDivElement | null>
  stickToBottomRef: React.MutableRefObject<boolean>
  followLatestRef?: React.Ref<() => void>
  hasMore: boolean
  loadingEarlier: boolean
  messages: readonly MessageView[]
  activeRuns: readonly ActiveAgentRunView[]
  conversation: DirectConversationView | null
  ownBots: readonly Bot[]
  accountId: AccountId
  person: ContactView
  delegations: ConversationDelegationsState
  mentionHints: readonly MentionLabelHint[]
  highlightedMessageId: string | null
  activeFindMessageId?: string | null
  quotedMessageId?: string | null
  anchoredDiscussionsByMessageId?: ReadonlyMap<string, AnchoredDiscussionInfo>
  selectionMode: boolean
  selectedIds: ReadonlySet<string>
  floatingHeader?: React.ReactNode
  findBar?: React.ReactNode
  transcriptControlRef?: React.MutableRefObject<ConversationTranscriptControl | null>
  onHighlightMessage?: (messageId: string) => void
  onStickToBottomChange?: (atEnd: boolean) => void
  onToggleSelect: (messageId: string, shift?: boolean) => void
  onJumpToMessage: (messageId: string) => void
  onOpenDiscussionThread?: (threadId: string) => void
  onUnpin: (messageId: string) => void
  onLoadEarlier: () => void
  onRetry: RetryUnsentMessage
  onEdit?: (message: MessageView) => void
  onDiscard: (clientId: ClientMessageId) => void
  onReply: (message: MessageView) => void
}): React.JSX.Element {
  const t = useTranslate()
  const threadTopContext = activeThread ? (
    <ThreadAnchorContextQuote
      thread={activeThread}
      onJumpToAnchor={(anchorId) => {
        useAppStore.getState().selectConversationThread(origin, null)
        requestAnimationFrame(() => onJumpToMessage(anchorId))
      }}
    />
  ) : null
  return (
    <>
      <ConversationPinnedBar
        pinnedMessages={pinnedMessages}
        onJumpToMessage={onJumpToMessage}
        onUnpin={onUnpin}
      />
      <ContactChatStatusBanners reachable={reachable} error={error} />
      {floatingHeader}
      <div className="relative flex min-h-0 flex-1 flex-col [--native-chat-find-top-inset:2.25rem]">
        {findBar}
        {messages.length === 0 && activeRuns.length === 0 ? (
          activeThread ? (
            <div className="flex flex-1 flex-col px-4 pt-11 pb-7 sm:px-5">
              <div className="mx-auto w-full max-w-(--chat-content-max-width)">
                {threadTopContext}
              </div>
              <div className="flex flex-1 items-center justify-center p-6 text-center text-xs text-muted-foreground">
                {t('conversations.thread.emptyDiscussion', 'Start discussing this message below.')}
              </div>
            </div>
          ) : (
            <ContactChatEmptyState person={person} loadingInitial={loadingInitial} />
          )
        ) : (
          <ContactChatTranscriptScroll
            scrollRef={scrollRef}
            stickToBottomRef={stickToBottomRef}
            followLatestRef={followLatestRef}
            hasMore={activeThread ? false : hasMore}
            loadingEarlier={loadingEarlier}
            messages={messages}
            activeRuns={activeRuns}
            resetKey={
              activeThread
                ? `${conversation?.id ?? person.id}:thread:${activeThread.id}`
                : (conversation?.id ?? person.id)
            }
            topContext={threadTopContext}
            conversation={conversation}
            ownBots={ownBots}
            accountId={accountId}
            person={person}
            delegations={delegations}
            mentionHints={mentionHints}
            highlightedMessageId={highlightedMessageId}
            activeFindMessageId={activeFindMessageId}
            quotedMessageId={quotedMessageId}
            anchoredDiscussionsByMessageId={anchoredDiscussionsByMessageId}
            selectionMode={selectionMode}
            selectedIds={selectedIds}
            transcriptControlRef={transcriptControlRef}
            onHighlightMessage={onHighlightMessage}
            onStickToBottomChange={onStickToBottomChange}
            onToggleSelect={onToggleSelect}
            onJumpToMessage={onJumpToMessage}
            onOpenDiscussionThread={onOpenDiscussionThread}
            onLoadEarlier={onLoadEarlier}
            onRetry={onRetry}
            onEdit={onEdit}
            onDiscard={onDiscard}
            onReply={onReply}
          />
        )}
      </div>
    </>
  )
}
