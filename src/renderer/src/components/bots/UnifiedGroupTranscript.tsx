import { NativeChatLinkPeekProvider } from '../native-chat/links/previews/native-chat-link-peek-context'
import { useBurstMotionMessages } from '../people/burst/use-burst-motion-messages'
import { useTranscriptMessageMotion } from '../people/message-motion/use-transcript-message-motion'
import { useCallback, useImperativeHandle, useMemo, useRef } from 'react'
import { DuotoneMessages } from '@/components/icons/duotone-icons'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/skeleton'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ConversationTranscriptControl } from '@/lib/list-interaction/chat-transcript-window'
import type { Bot } from '../../../../shared/bot-types'
import type {
  ClientMessageId,
  EndedAgentRunView,
  GroupConversationView,
  MessageView,
  RetryUnsentMessage
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import type { ForwardedAvatarDirectory } from '../forward-message/ForwardedMessageCard'
import { captionlessAttachmentText } from '../conversations/attachment-preview-text'
import { useTranscriptExitMotion } from '../conversations/delete-motion/use-transcript-exit-motion'
import type { AnchoredDiscussionInfo } from '../conversations/message-actions/MessageDiscussionLink'
import { useStableRowHandlers } from '../people/use-stable-row-handlers'
import type { MentionLabelHint } from '../people/message-mention-segments'
import {
  useAnchoredLoadEarlier,
  useConversationPrependAnchor,
  useConversationScroll
} from '../people/use-chat-transcript-scroll'
import { conversationTimelineItems } from '../conversations/timeline/conversation-timeline-items'
import { RowTimelineDrum } from '../conversations/timeline/RowTimelineDrum'
import { timelineSenderAvatars } from '../conversations/timeline/timeline-sender-avatars'
import type { TimelineItem } from '../native-chat/viewport/timeline/timeline-item'
import { useTimelineFit } from '../native-chat/viewport/timeline/use-timeline-fit'
import { NativeChatJumpToLatest } from '../native-chat/viewport/scroll/NativeChatJumpToLatest'
import { personFaceOf } from './BotGroupMosaic'
import type { UnifiedGroupAgentRunView } from './UnifiedGroupChatParts'
import { UnifiedGroupVirtualizedList } from './UnifiedGroupVirtualizedList'
import {
  isGroupSystemOrEventMessage,
  useUnifiedGroupTranscriptVirtualization
} from './use-unified-group-transcript-virtualization'

const NO_ENDED_RUNS: readonly EndedAgentRunView[] = []
const NOOP = (): void => {}

const messageId = (message: MessageView): string => message.clientId

export function UnifiedGroupTranscript({
  group,
  accountId,
  messages,
  localBots,
  activeRuns,
  endedRuns = NO_ENDED_RUNS,
  reconcileKey,
  delegations,
  nowMs,
  hasMore = false,
  loadingInitial = false,
  loadError = null,
  onRetryLoad,
  loadingEarlier = false,
  onLoadEarlier,
  highlightedMessageId = null,
  activeFindMessageId = null,
  quotedMessageId = null,
  anchoredDiscussionsByMessageId,
  topContext = null,
  findBar = null,
  selectionMode = false,
  selectedIds,
  transcriptControlRef,
  followLatestRef,
  onHighlightMessage,
  onStickToBottomChange,
  onToggleSelect,
  onJumpToMessage,
  onOpenDiscussionThread,
  onRetry,
  onEdit,
  onDiscard,
  onReply
}: {
  group: GroupConversationView
  accountId: AccountId
  messages: readonly MessageView[]
  localBots: readonly Bot[]
  activeRuns: readonly UnifiedGroupAgentRunView[]
  endedRuns?: readonly EndedAgentRunView[]
  reconcileKey?: string
  delegations: readonly DelegationView[]
  nowMs?: number
  hasMore?: boolean
  loadingInitial?: boolean
  loadError?: unknown
  onRetryLoad?: () => void
  loadingEarlier?: boolean
  onLoadEarlier?: () => void
  highlightedMessageId?: string | null
  activeFindMessageId?: string | null
  quotedMessageId?: string | null
  anchoredDiscussionsByMessageId?: ReadonlyMap<string, AnchoredDiscussionInfo>
  topContext?: React.ReactNode
  findBar?: React.ReactNode
  selectionMode?: boolean
  selectedIds?: ReadonlySet<string>
  transcriptControlRef?: React.MutableRefObject<ConversationTranscriptControl | null>
  followLatestRef?: React.Ref<() => void>
  onHighlightMessage?: (messageId: string) => void
  onStickToBottomChange?: (atEnd: boolean) => void
  onToggleSelect?: (messageId: string, shift?: boolean) => void
  onJumpToMessage?: (messageId: string) => void
  onOpenDiscussionThread?: (threadId: string) => void
  onRetry: RetryUnsentMessage
  onEdit?: (message: MessageView) => void
  onDiscard: (clientId: ClientMessageId) => void
  onReply: (message: MessageView) => void
}): React.JSX.Element {
  const t = useTranslate()
  const rowHandlers = useStableRowHandlers({
    onToggleSelect,
    onJumpToMessage,
    onOpenDiscussionThread,
    onRetry,
    onEdit,
    onDiscard,
    onReply
  })
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottomRef = useRef(true)
  const prependAnchorRef = useRef<number | null>(null)
  const handleLoadEarlier = useAnchoredLoadEarlier(
    scrollRef,
    prependAnchorRef,
    onLoadEarlier ?? NOOP
  )

  const virt = useUnifiedGroupTranscriptVirtualization({
    scrollRef,
    stickToBottomRef,
    group,
    accountId,
    messages,
    activeRuns,
    endedRuns,
    reconcileKey,
    hasMore,
    loadingEarlier,
    onLoadEarlier: onLoadEarlier ? handleLoadEarlier : undefined,
    highlightedMessageId,
    activeFindMessageId,
    quotedMessageId,
    onHighlightMessage,
    transcriptControlRef
  })

  const forwardAvatarDirectory = useMemo<ForwardedAvatarDirectory>(
    () => ({
      localBots,
      groupBots: group.botMembers,
      people: group.members.map((member) => ({
        id: member.accountId,
        name: member.displayName || member.accountId,
        face: personFaceOf(member.accountId, member.avatarUrl)
      }))
    }),
    [group.botMembers, group.members, localBots]
  )
  const timelineItems = useMemo(
    () =>
      conversationTimelineItems({
        roster: group,
        accountId,
        messages: virt.visibleMessages,
        delegations,
        localBots,
        attachmentText: (message) => captionlessAttachmentText(message, t)
      }),
    [group, accountId, virt.visibleMessages, delegations, localBots, t]
  )
  const timelineAvatars = useMemo(
    () =>
      timelineSenderAvatars(timelineItems, {
        people: forwardAvatarDirectory.people ?? [],
        botMembers: group.botMembers,
        localBots
      }),
    [forwardAvatarDirectory.people, group.botMembers, localBots, timelineItems]
  )
  useConversationPrependAnchor(
    scrollRef,
    prependAnchorRef,
    virt.visibleMessages,
    virt.transcriptWindow.virtualized,
    loadingEarlier
  )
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
    isGroupSystemOrEventMessage
  )
  useTranscriptMessageMotion({
    scrollRef,
    followingRef: stickToBottomRef,
    messages: motionMessages,
    threadKey: virt.resolvedResetKey
  })
  const timelineFits = useTimelineFit(scrollRef)
  const { slotIndexByMessageId } = virt
  const slotIndexOf = useCallback(
    (item: TimelineItem) => slotIndexByMessageId.get(item.rowId),
    [slotIndexByMessageId]
  )

  const mentionHints = useMemo<MentionLabelHint[]>(() => {
    const hints: MentionLabelHint[] = []
    for (const bot of group.botMembers) {
      if (bot.displayName) {
        hints.push({ kind: 'bot', label: bot.displayName })
      }
    }
    for (const bot of localBots) {
      if (bot.name) {
        hints.push({ kind: 'bot', label: bot.name })
      }
    }
    for (const member of group.members) {
      if (member.displayName) {
        hints.push({ kind: 'person', label: member.displayName })
      }
    }
    return hints
  }, [group.botMembers, group.members, localBots])

  const transcript = (
    <div className="relative min-h-0 flex-1 [--native-chat-find-top-inset:2.25rem]">
      {findBar}
      {exitMotion}
      <div
        ref={scrollRef}
        tabIndex={0}
        data-group-chat-scroll=""
        data-conversation-transcript-scroll=""
        onScroll={(event) => {
          const el = event.currentTarget
          if (hasMore && !loadingEarlier && onLoadEarlier && el.scrollTop < 32) {
            handleLoadEarlier()
          }
        }}
        className="scrollbar-sleek h-full overflow-x-hidden overflow-y-auto [overflow-anchor:none] [scrollbar-gutter:stable_both-edges]"
      >
        <div
          className={cn(
            'flex min-h-full flex-col justify-end pt-10 pb-2',
            timelineFits ? 'px-11' : 'px-4 sm:px-5'
          )}
        >
          <div
            data-group-transcript-column=""
            data-native-chat-transcript-column=""
            className="mx-auto w-full max-w-(--chat-content-max-width)"
          >
            {topContext}
            {hasMore && onLoadEarlier ? (
              <div className="mb-4 flex justify-center">
                <Button
                  type="button"
                  variant="ghost-inset"
                  size="xs"
                  busy={loadingEarlier}
                  data-group-chat-load-earlier=""
                  onClick={handleLoadEarlier}
                >
                  {t('people.chat.loadEarlier', 'Load earlier messages')}
                </Button>
              </div>
            ) : null}
            {virt.slots.length === 0 && !hasMore ? (
              loadingInitial ? (
                <div
                  role="status"
                  aria-label={t('bots.groups.loadingMessages', 'Loading messages…')}
                  className="space-y-3 py-8"
                >
                  <Skeleton shape="control" className="h-12 w-3/5" />
                  <Skeleton shape="control" className="h-12 w-2/3" />
                  <Skeleton shape="control" className="h-10 w-1/2" />
                </div>
              ) : loadError ? (
                (() => {
                  const failure = describeLoadFailure(
                    loadError,
                    t('emptyState.bots.messagesNoun', 'messages'),
                    t,
                    { title: t('emptyState.bots.messagesLoadFailed', 'Couldn’t load messages') }
                  )
                  return (
                    <EmptyState
                      size="page"
                      kind={failure.kind}
                      title={failure.title}
                      description={failure.description}
                      details={failure.details}
                      secondaryAction={
                        onRetryLoad ? { retry: true, onClick: onRetryLoad } : undefined
                      }
                    />
                  )
                })()
              ) : (
                <EmptyState
                  size="page"
                  kind="first-use"
                  picture={<DuotoneMessages size={48} />}
                  title={t('emptyState.bots.noMessagesYet', 'No messages yet')}
                  description={t(
                    'emptyState.bots.noMessagesGroupDescription',
                    'Mention bots with @Name or @everyone to start.'
                  )}
                />
              )
            ) : (
              <UnifiedGroupVirtualizedList
                slots={virt.slots}
                virtualized={virt.transcriptWindow.virtualized}
                virtualItems={virt.transcriptWindow.virtualItems}
                totalSize={virt.transcriptWindow.totalSize}
                measureElement={virt.transcriptWindow.measureElement}
                group={group}
                accountId={accountId}
                localBots={localBots}
                visibleMessages={virt.visibleMessages}
                delegations={delegations}
                byTriggerMessageKey={virt.byTriggerMessageKey}
                bottomRuns={virt.bottomRuns}
                allActiveRunIds={virt.allActiveRunIds}
                workingOrderByRunId={virt.workingOrderByRunId}
                resolvedResetKey={virt.resolvedResetKey}
                latestMessageKey={virt.latestMessageKey}
                latestMessageBotId={virt.latestMessageBotId}
                forwardAvatarDirectory={forwardAvatarDirectory}
                mentionHints={mentionHints}
                nowMs={nowMs}
                highlightedMessageId={highlightedMessageId}
                anchoredDiscussionsByMessageId={anchoredDiscussionsByMessageId}
                selectionMode={selectionMode}
                selectedIds={selectedIds}
                rowHandlers={rowHandlers}
              />
            )}
          </div>
        </div>
      </div>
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
    </div>
  )
  return (
    <NativeChatLinkPeekProvider fileLinkContext={null}>{transcript}</NativeChatLinkPeekProvider>
  )
}
