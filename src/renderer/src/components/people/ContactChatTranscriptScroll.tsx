import { NativeChatLinkPeekProvider } from '../native-chat/links/previews/native-chat-link-peek-context'
import { isDirectSystemNotice } from './ContactChatSystemNotice'
import { useBurstMotionMessages } from './burst/use-burst-motion-messages'
import { useTranscriptMessageMotion } from './message-motion/use-transcript-message-motion'
import { Loader2 } from 'lucide-react'
import { useCallback, useImperativeHandle, useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ConversationTranscriptControl } from '@/lib/list-interaction/chat-transcript-window'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type {
  ActiveAgentRunView,
  ClientMessageId,
  DirectConversationView,
  MessageView,
  RetryUnsentMessage
} from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import type { AnchoredDiscussionInfo } from '../conversations/message-actions/MessageDiscussionLink'
import { useTranscriptExitMotion } from '../conversations/delete-motion/use-transcript-exit-motion'
import type { ConversationDelegationsState } from '../conversations/use-conversation-delegations'
import { personFaceOf } from '../bots/BotGroupMosaic'
import { RowTimelineDrum } from '../conversations/timeline/RowTimelineDrum'
import { timelineSenderAvatars } from '../conversations/timeline/timeline-sender-avatars'
import type { ForwardedAvatarDirectory } from '../forward-message/ForwardedMessageCard'
import type { TimelineItem } from '../native-chat/viewport/timeline/timeline-item'
import { useTimelineFit } from '../native-chat/viewport/timeline/use-timeline-fit'
import { NativeChatJumpToLatest } from '../native-chat/viewport/scroll/NativeChatJumpToLatest'
import { useConversationScroll } from './use-chat-transcript-scroll'
import { ContactChatTranscriptMessages } from './ContactChatTranscriptMessages'
import { ContactChatVirtualizedList } from './ContactChatVirtualizedList'
import type { MentionLabelHint } from './message-mention-segments'
import type { ContactView } from './people-view-model'
import { useContactChatTranscriptVirtualization } from './use-contact-chat-transcript-virtualization'
import { useContactChatTimelineItems } from './use-contact-chat-timeline-items'
import { useStableRowHandlers } from './use-stable-row-handlers'

const messageId = (message: MessageView): string => message.clientId

export function ContactChatTranscriptScroll({
  scrollRef,
  stickToBottomRef,
  followLatestRef,
  hasMore,
  loadingEarlier,
  messages,
  activeRuns,
  resetKey,
  topContext = null,
  conversation,
  ownBots,
  accountId,
  person,
  delegations,
  mentionHints,
  highlightedMessageId = null,
  activeFindMessageId = null,
  quotedMessageId = null,
  anchoredDiscussionsByMessageId,
  selectionMode = false,
  selectedIds,
  transcriptControlRef,
  onHighlightMessage,
  onStickToBottomChange,
  onToggleSelect,
  onJumpToMessage,
  onOpenDiscussionThread,
  onLoadEarlier,
  onRetry,
  onEdit,
  onDiscard,
  onReply
}: {
  scrollRef: React.RefObject<HTMLDivElement | null>
  stickToBottomRef: React.MutableRefObject<boolean>
  followLatestRef?: React.Ref<() => void>
  hasMore: boolean
  loadingEarlier: boolean
  messages: readonly MessageView[]
  activeRuns: readonly ActiveAgentRunView[]
  resetKey?: string
  topContext?: React.ReactNode
  conversation: DirectConversationView | null
  ownBots: readonly Bot[]
  accountId: AccountId
  person: ContactView
  delegations: ConversationDelegationsState
  mentionHints: readonly MentionLabelHint[]
  highlightedMessageId?: string | null
  activeFindMessageId?: string | null
  quotedMessageId?: string | null
  anchoredDiscussionsByMessageId?: ReadonlyMap<string, AnchoredDiscussionInfo>
  selectionMode?: boolean
  selectedIds?: ReadonlySet<string>
  transcriptControlRef?: React.MutableRefObject<ConversationTranscriptControl | null>
  onHighlightMessage?: (messageId: string) => void
  onStickToBottomChange?: (atEnd: boolean) => void
  onToggleSelect?: (messageId: string, shift?: boolean) => void
  onJumpToMessage?: (messageId: string) => void
  onOpenDiscussionThread?: (threadId: string) => void
  onLoadEarlier: () => void
  onRetry: RetryUnsentMessage
  onEdit?: (message: MessageView) => void
  onDiscard: (clientId: ClientMessageId) => void
  onReply: (message: MessageView) => void
}): React.JSX.Element {
  const rowHandlers = useStableRowHandlers({
    onToggleSelect,
    onJumpToMessage,
    onOpenDiscussionThread,
    onRetry,
    onEdit,
    onDiscard,
    onReply
  })
  const forwardAvatarDirectory = useMemo<ForwardedAvatarDirectory>(
    () => ({
      localBots: ownBots,
      groupBots: conversation?.botMembers,
      people: [{ id: person.id, name: person.name, face: person.face }]
    }),
    [conversation?.botMembers, ownBots, person.face, person.id, person.name]
  )
  const virt = useContactChatTranscriptVirtualization({
    scrollRef,
    stickToBottomRef,
    messages,
    activeRuns,
    resetKey,
    conversation,
    accountId,
    personId: person.id,
    hasMore,
    loadingEarlier,
    onLoadEarlier,
    highlightedMessageId,
    activeFindMessageId,
    quotedMessageId,
    onHighlightMessage,
    transcriptControlRef
  })

  const follow = useConversationScroll(
    scrollRef,
    stickToBottomRef,
    virt.resolvedResetKey,
    onStickToBottomChange,
    virt.transcriptWindow.programmaticScrollMarks,
    virt.cancelReveal
  )
  const exitMotion = useTranscriptExitMotion({
    scrollRef,
    transcriptKey: virt.resolvedResetKey,
    messages: virt.visibleMessages,
    messageId,
    remeasureRows: virt.transcriptWindow.remeasureRows
  })
  useImperativeHandle(followLatestRef, () => follow.resumeAfterCommit, [follow.resumeAfterCommit])
  const motionMessages = useBurstMotionMessages(
    virt.visibleMessages,
    accountId,
    isDirectSystemNotice
  )
  useTranscriptMessageMotion({
    scrollRef,
    followingRef: stickToBottomRef,
    messages: motionMessages,
    threadKey: virt.resolvedResetKey
  })
  const timelineItems = useContactChatTimelineItems({
    messages: virt.visibleMessages,
    conversation,
    ownBots,
    accountId,
    person,
    delegations
  })
  const timelineAvatars = useMemo(
    () =>
      timelineSenderAvatars(timelineItems, {
        people: [
          { id: accountId, face: personFaceOf(accountId, null) },
          { id: person.id, face: person.face }
        ],
        botMembers: conversation?.botMembers,
        localBots: ownBots
      }),
    [accountId, conversation?.botMembers, ownBots, person.face, person.id, timelineItems]
  )
  const timelineFits = useTimelineFit(scrollRef)
  const { slotIndexByMessageId } = virt
  const slotIndexOf = useCallback(
    (item: TimelineItem) => slotIndexByMessageId.get(item.rowId),
    [slotIndexByMessageId]
  )
  const t = useTranslate()
  const scroller = (
    <div
      ref={scrollRef}
      data-native-chat-scroll=""
      data-conversation-transcript-scroll=""
      tabIndex={0}
      aria-label={t('components.native-chat.transcriptLabel', 'Conversation')}
      onScroll={(event) => {
        const el = event.currentTarget
        if (hasMore && !loadingEarlier && el.scrollTop < 32) {
          onLoadEarlier()
        }
      }}
      className="scrollbar-sleek relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto [overflow-anchor:none] [scrollbar-gutter:stable_both-edges] focus-visible:outline-none"
    >
      <div
        className={cn(
          'flex min-h-full flex-col justify-end pt-11 pb-2',
          timelineFits ? 'px-11' : 'px-4 sm:px-5'
        )}
      >
        <div
          data-contact-transcript-column=""
          data-native-chat-transcript-column=""
          className="mx-auto w-full max-w-(--chat-content-max-width)"
        >
          {topContext}
          {hasMore ? (
            <div className="mb-4 flex justify-center">
              <Button
                type="button"
                variant="ghost-inset"
                size="xs"
                disabled={loadingEarlier}
                data-contact-chat-load-earlier=""
                onClick={onLoadEarlier}
              >
                {loadingEarlier ? <Loader2 className="size-3.5 animate-spin" /> : null}
                {t('people.chat.loadEarlier', 'Load earlier messages')}
              </Button>
            </div>
          ) : null}
          {virt.transcriptWindow.virtualized ? (
            <ContactChatVirtualizedList
              slots={virt.slots}
              virtualItems={virt.transcriptWindow.virtualItems}
              totalSize={virt.transcriptWindow.totalSize}
              measureElement={virt.transcriptWindow.measureElement}
              visibleMessages={virt.visibleMessages}
              byTriggerMessageKey={virt.byTriggerMessageKey}
              bottomRuns={virt.bottomRuns}
              allActiveRunIds={virt.allActiveRunIds}
              workingOrderByRunId={virt.workingOrderByRunId}
              resolvedResetKey={virt.resolvedResetKey}
              latestMessageKey={virt.latestMessageKey}
              latestMessageBotId={virt.latestMessageBotId}
              conversation={conversation}
              ownBots={ownBots}
              accountId={accountId}
              person={person}
              delegations={delegations}
              forwardAvatarDirectory={forwardAvatarDirectory}
              mentionHints={mentionHints}
              highlightedMessageId={highlightedMessageId}
              anchoredDiscussionsByMessageId={anchoredDiscussionsByMessageId}
              selectionMode={selectionMode}
              selectedIds={selectedIds}
              rowHandlers={rowHandlers}
            />
          ) : (
            <ContactChatTranscriptMessages
              messages={messages}
              activeRuns={activeRuns}
              resetKey={resetKey}
              conversation={conversation}
              ownBots={ownBots}
              accountId={accountId}
              person={person}
              delegations={delegations}
              mentionHints={mentionHints}
              highlightedMessageId={highlightedMessageId}
              anchoredDiscussionsByMessageId={anchoredDiscussionsByMessageId}
              selectionMode={selectionMode}
              selectedIds={selectedIds}
              {...rowHandlers}
              onReply={rowHandlers.onReply ?? onReply}
            />
          )}
        </div>
      </div>
    </div>
  )
  // Floats over the transcript's positioned box, whose bottom edge meets the composer.
  return (
    <NativeChatLinkPeekProvider fileLinkContext={null}>
      {scroller}
      {exitMotion}
      {timelineFits ? (
        <RowTimelineDrum
          key={virt.resolvedResetKey}
          items={timelineItems}
          avatars={timelineAvatars}
          scrollRef={scrollRef}
          readRowStarts={virt.transcriptWindow.readRowStarts}
          slotIndexOf={slotIndexOf}
          beforeScroll={follow.beforeTimelineScroll}
          reachEnd={follow.resume}
        />
      ) : null}
      <NativeChatJumpToLatest visible={follow.showJump} onJump={follow.resume} />
    </NativeChatLinkPeekProvider>
  )
}
