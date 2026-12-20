import { NativeChatLinkPeekProvider } from '../native-chat/links/previews/native-chat-link-peek-context'
import { Loader2 } from 'lucide-react'
import { useCallback, useMemo, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ConversationTranscriptControl } from '@/lib/list-interaction/chat-transcript-window'
import type { Bot } from '../../../../shared/bot-types'
import type {
  ClientMessageId,
  EndedAgentRunView,
  GroupConversationView,
  MessageView
} from '../../../../shared/conversations/chat-view'
import type { DelegationView } from '../../../../shared/conversations/delegation-wire'
import type { AccountId } from '../../../../shared/conversations/people'
import type { ForwardedAvatarDirectory } from '../forward-message/ForwardedMessageCard'
import type { AnchoredDiscussionInfo } from '../conversations/message-actions/MessageDiscussionLink'
import { useStableRowHandlers } from '../people/use-stable-row-handlers'
import type { MentionLabelHint } from '../people/message-mention-segments'
import {
  useAnchoredLoadEarlier,
  useChatTranscriptAutoScroll,
  useChatTranscriptJumpToLatest,
  useChatTranscriptResize
} from '../people/use-chat-transcript-scroll'
import { NativeChatJumpToLatest } from '../native-chat/viewport/scroll/NativeChatJumpToLatest'
import { personFaceOf } from './BotGroupMosaic'
import { extractUnifiedGroupRailItems } from './rail/group-message-rail-items'
import { GroupMessageRail } from './rail/GroupMessageRail'
import { useGroupMessageRail } from './rail/use-group-message-rail'
import type { UnifiedGroupAgentRunView } from './UnifiedGroupChatParts'
import { UnifiedGroupVirtualizedList } from './UnifiedGroupVirtualizedList'
import { useUnifiedGroupTranscriptVirtualization } from './use-unified-group-transcript-virtualization'

const NO_ENDED_RUNS: readonly EndedAgentRunView[] = []
const NOOP = (): void => {}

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
  onHighlightMessage?: (messageId: string) => void
  onStickToBottomChange?: (atEnd: boolean) => void
  onToggleSelect?: (messageId: string, shift?: boolean) => void
  onJumpToMessage?: (messageId: string) => void
  onOpenDiscussionThread?: (threadId: string) => void
  onRetry: (clientId: ClientMessageId) => void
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
  const railItems = useMemo(
    () =>
      extractUnifiedGroupRailItems({
        group,
        accountId,
        messages: virt.visibleMessages,
        delegations,
        localBots
      }),
    [group, accountId, virt.visibleMessages, delegations, localBots]
  )
  const handleBeforeRailScroll = useCallback(() => {
    stickToBottomRef.current = false
    onStickToBottomChange?.(false)
  }, [onStickToBottomChange])
  const rail = useGroupMessageRail({
    scrollRef,
    items: railItems,
    onBeforeScroll: handleBeforeRailScroll,
    virtualizedRail: virt.virtualizedRail
  })

  useChatTranscriptResize(scrollRef, stickToBottomRef, {
    virtualized: virt.transcriptWindow.virtualized,
    scrollToEnd: virt.transcriptWindow.scrollToEnd
  })
  const jump = useChatTranscriptJumpToLatest(scrollRef, stickToBottomRef, {
    virtualized: virt.transcriptWindow.virtualized,
    scrollToEnd: virt.transcriptWindow.scrollToEnd,
    onStickToBottomChange
  })
  useChatTranscriptAutoScroll({
    scrollRef,
    stickToBottomRef,
    prependAnchorRef,
    messages: virt.visibleMessages,
    activeRuns: virt.reconciledRuns,
    scrollOnInitial: true,
    virtualized: virt.transcriptWindow.virtualized,
    scrollToEnd: virt.transcriptWindow.scrollToEnd
  })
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
      <div
        ref={scrollRef}
        data-group-chat-scroll=""
        data-conversation-transcript-scroll=""
        onScroll={(event) => {
          const el = event.currentTarget
          jump.onScroll(el)
          if (hasMore && !loadingEarlier && onLoadEarlier && el.scrollTop < 32) {
            handleLoadEarlier()
          }
        }}
        className="scrollbar-sleek h-full overflow-x-hidden overflow-y-auto [overflow-anchor:none] [scrollbar-gutter:stable_both-edges]"
      >
        <div
          className={cn(
            'flex min-h-full flex-col justify-end pt-10 pb-2',
            rail.visible ? 'px-11' : 'px-4 sm:px-5'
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
                  disabled={loadingEarlier}
                  data-group-chat-load-earlier=""
                  onClick={handleLoadEarlier}
                >
                  {loadingEarlier ? <Loader2 className="size-3.5 animate-spin" /> : null}
                  {t('people.chat.loadEarlier', 'Load earlier messages')}
                </Button>
              </div>
            ) : null}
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
          </div>
        </div>
      </div>
      <GroupMessageRail rail={rail} scrollRef={scrollRef} onSelect={rail.jumpToItem} />
      <NativeChatJumpToLatest visible={jump.showJump} onJump={jump.jumpToLatest} />
    </div>
  )
  return (
    <NativeChatLinkPeekProvider fileLinkContext={null}>{transcript}</NativeChatLinkPeekProvider>
  )
}
