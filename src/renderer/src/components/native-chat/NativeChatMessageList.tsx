import { NativeChatBotTaskRequests } from './NativeChatBotTaskRequests'
import type { NativeChatMessageListProps } from './native-chat-message-list-props'
import { nativeChatTranscriptOuterClass } from './appearance/native-chat-appearance-style'
import { NativeChatTranscriptViewport } from './NativeChatTranscriptViewport'
import { useNativeChatToolRunScroll as useToolRunScroll } from './viewport/scroll/native-chat-transcript-scroll-context'
import { NativeChatTranscriptColumn } from './NativeChatTranscriptColumn'
import { NativeChatNewRowsAnnouncement } from './viewport/new-rows/NativeChatNewRowsMarker'
import { useNativeChatNewRowsMarker } from './viewport/new-rows/native-chat-new-rows-marker'
import { useNativeChatReaderActs } from './viewport/new-rows/use-native-chat-reader-acts'
import { useNativeChatRowTypography } from './viewport/virtualization/use-native-chat-row-typography'
import { useNativeChatShownRows } from './conversation/slots/use-native-chat-shown-rows'
import { useCallback, useMemo, useRef } from 'react'
import { useAppStore } from '@/store'
import {
  nativeChatShowsTurnDiffSummary,
  nativeChatStepDensity
} from '../../../../shared/native-chat/settings/native-chat-appearance-settings'
import { useNativeChatTranscriptProjection } from './conversation/projection/use-native-chat-transcript-projection'
import { useNativeChatQuestionReceipts } from './conversation/projection/use-native-chat-question-receipts'
import { useNativeChatTaskListPredecessors } from './tools/use-native-chat-task-list-predecessors'
import { useNativeChatTurnStatus } from './conversation/turns/use-native-chat-turn-status'
import { useNativeChatTranscriptThinking } from './conversation/turns/use-native-chat-transcript-thinking'
import { NativeChatTurnFoot } from './conversation/turns/NativeChatTurnFoot'
import { useNativeChatHeldTurns } from './conversation/turns/use-native-chat-held-turns'
import { useNativeChatEndedTurnFold } from './conversation/turns/use-native-chat-ended-turn-fold'
import { nativeChatFootJoinsAbove } from './conversation/slots/native-chat-activity-row-joins'
import {
  NativeChatTranscriptItems,
  NativeChatWaitingTranscriptItems
} from './viewport/virtualization/NativeChatTranscriptItems'
import { useNativeChatTranscriptRowContext } from './conversation/slots/use-native-chat-transcript-row-context'
import { splitNativeChatSlotsWaitingBehindLiveTurn } from './conversation/slots/native-chat-transcript-slot-selection'
import { useNativeChatTranscriptSlots } from './conversation/slots/use-native-chat-transcript-slots'
import { useNativeChatTranscriptWindow } from './viewport/virtualization/use-native-chat-transcript-window'
import { useNativeChatHistoryRetention } from './viewport/history/use-native-chat-history-retention'
import { useNativeChatSubagentScope } from './subagents/use-native-chat-subagent-scope'
import {
  useNativeChatSideChatForkOffer,
  useNativeChatSideChatForkPointReport
} from './messages/actions/use-native-chat-side-chat'
import { useNativeChatTranscriptScroll } from './viewport/scroll/use-native-chat-transcript-scroll'
import { useNativeChatOlderHistoryAutoload } from './viewport/history/use-native-chat-older-history-autoload'
import { NativeChatOlderHistoryRow } from './viewport/history/NativeChatOlderHistoryRow'
import { NativeChatTimelineDrum } from './viewport/timeline/NativeChatTimelineDrum'
import { useNativeChatTimeline } from './viewport/timeline/use-native-chat-timeline'
import {
  useNativeChatNavigation,
  useNativeChatNavigationRequest
} from './viewport/navigation/use-native-chat-transcript-navigation'
import { useNativeChatReaderScrollInput } from './viewport/scroll/native-chat-reader-scroll-input'
import { useNativeChatMessageListHandle } from './messages/actions/use-native-chat-reveal-latest'
import { NativeChatBotFindUnfoldedContext } from './viewport/find/native-chat-find-query'

import { useNativeChatTurnDiffs } from './tools/diffs/use-native-chat-turn-diffs'
import { useNativeChatTurnOpenedPullRequests } from './tools/pull-requests/use-native-chat-turn-opened-pull-requests'
import { NativeChatPullRequestChangeContext } from './tools/pull-requests/NativeChatOpenedPullRequestCard'
import { useNativeChatTranscriptTail } from './conversation/slots/native-chat-transcript-tail-row'
import { useRereadWorkersOnNewRows } from './native-chat-workers-context'
import { NativeChatBotHomeScope } from './NativeChatBotHomeScope'

export function NativeChatMessageList({
  ref,
  session,
  journalItems,
  journalSubmissions,
  journalLatestTurn: latestTurn,
  journalHostWork: hostWork,
  subagentRoster,
  subagentView,
  timelineOutline = null,
  isVisible = true,
  isWorking,
  expandSignal,
  workingStartedAt,
  settledTurns,
  deliveryNotices,
  timedRows,
  awaitingInput = null,
  awaitedPrompt = null,
  turnActivity,
  stopping = false,
  runtimeContext,
  botHome,
  turnBot,
  structuredAttachments = false
}: NativeChatMessageListProps): React.JSX.Element {
  const receipts = useNativeChatQuestionReceipts(journalItems)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const transcriptSource = structuredAttachments ? 'structured' : session.agent
  const transcriptKey = `${transcriptSource}:${session.sessionId ?? ''}:${subagentView?.agentId ?? ''}:${session.conversationKey ?? ''}`

  const { hasMore, loadingEarlier: paging, loadEarlier } = session
  const historyRetention = useNativeChatHistoryRetention({
    ...session,
    isVisible,
    root: contentRef,
    sourceKey: `${transcriptSource}:${session.sessionId}`
  })

  const { messages: conversation, subagentRows } = useNativeChatTranscriptProjection(
    session,
    journalItems,
    journalSubmissions,
    latestTurn
  )
  const scope = useNativeChatSubagentScope({
    view: subagentView,
    conversation,
    subagentRows,
    roster: subagentRoster,
    journalItems,
    journalSubmissions,
    latestTurn,
    isWorking
  })
  const { agentId: subagentId, messages, turnRows, working, rowsInOrder } = scope
  useRereadWorkersOnNewRows(journalItems?.length ?? 0)
  // Pending/failed reads cannot page; recovery remounts the sentinel to recheck its range.
  const showOlderHistory = hasMore && session.readPhase === 'ready' && scope.pagesHistory
  // Ids never change with a reply's text, so the set holds while one streams.
  const saved = turnRows.structureMessages ?? messages
  const loadedMessageIds = useMemo(() => new Set(saved.map(({ id }) => id)), [saved])
  const taskListPredecessors = useNativeChatTaskListPredecessors(messages)
  const { liveTurnKey } = turnRows
  const shown = useNativeChatShownRows(turnRows)
  const { messages: rows, turnKeys, structureMessages } = shown
  const latestTurnKey = turnKeys.findLast((key) => key !== undefined)
  // The clock starts once the host has the opening message; the status line holds its place until then.
  const opening = liveTurnKey !== undefined && deliveryNotices?.get(liveTurnKey)?.sending === true
  const runningTurnKey = working || opening ? liveTurnKey : undefined
  const heldTurns = useNativeChatHeldTurns(transcriptKey, runningTurnKey ? [runningTurnKey] : [])
  const density = useAppStore((state) => nativeChatStepDensity(state.settings))
  const showTurnDiffs = useAppStore((state) => nativeChatShowsTurnDiffSummary(state.settings))
  const turns = scope.conversationTurns
  const turnDiffs = useNativeChatTurnDiffs(showTurnDiffs && !turnBot ? turns : null, rowsInOrder)
  const openedPullRequests = useNativeChatTurnOpenedPullRequests(turns, rowsInOrder)
  const turnStatuses = useNativeChatTurnStatus({
    turnKeys,
    liveTurnKey,
    isWorking: working && !opening,
    opening,
    workingStartedAt,
    settledTurns,
    thinking: useNativeChatTranscriptThinking(journalItems, latestTurn, subagentId !== null)
  })
  // Only unshown prompts need a waiting tail row; prompt cards explain their own wait.
  const { tailRow, waitingFor, awaited } = useNativeChatTranscriptTail(working, awaitingInput, {
    shown,
    liveTurnKey,
    deliveryNotices,
    inSubagent: subagentId !== null,
    agent: session.agent,
    awaitedPrompt
  })
  const { measureContent, typography } = useNativeChatRowTypography(
    contentRef,
    isVisible,
    density === 'every-step'
  )
  const {
    slots: allSlots,
    liveLine,
    forkPoint,
    botChat,
    unfoldedForFind
  } = useNativeChatTranscriptSlots({
    transcriptKey,
    timedRows,
    typography,
    agentName: session.agent,
    messages: rows,
    structureMessages,
    unresolvedRowIds: turnRows.unresolvedRowIds,
    turnKeys,
    liveTurnKey,
    receipts,
    turnStatuses,
    turnDiffs,
    openedPullRequests: openedPullRequests.byTurn,
    expandedTurnKeys: heldTurns.expandedTurnIds,
    isWorking: working,
    lifecycleWorking: subagentId === null && session.transcriptLifecycle?.state === 'working',
    subagentHeads: scope.heads,
    forkOffer: useNativeChatSideChatForkOffer(latestTurnKey),
    line: {
      tailRow,
      thinking: turnStatuses.active?.thinking === true,
      stopping,
      activityText: turnActivity?.text,
      retry: turnActivity?.retry ?? null,
      waitingFor
    }
  })
  useNativeChatSideChatForkPointReport(forkPoint)
  // A message waiting behind the live turn draws after that turn's live activity, not inside it.
  const { slots, waitingSlots } = useMemo(
    () =>
      splitNativeChatSlotsWaitingBehindLiveTurn(
        allSlots,
        journalItems,
        stopping,
        journalSubmissions,
        { latestTurn, ...hostWork }
      ),
    [allSlots, journalItems, stopping, journalSubmissions, latestTurn, hostWork]
  )
  const navigationRequest = useNativeChatNavigationRequest(slots, transcriptKey, isVisible)
  const newRows = useNativeChatNewRowsMarker(
    slots,
    waitingSlots,
    heldTurns.expandedTurnIds,
    isVisible && session.readCurrent === true,
    transcriptKey
  )
  const transcriptWindow = useNativeChatTranscriptWindow({
    scrollRef,
    slots,
    unfoldedForFind,
    isVisible,
    // Rail jumps, diff reveals and subagent reveals share one mutually exclusive pin.
    revealIndex: navigationRequest.revealIndex,
    newRowsMarkerIndex: newRows.index,
    typography,
    transcriptKey
  })
  const transcriptScroll = useNativeChatTranscriptScroll({
    scrollRef,
    contentRef,
    itemCount: slots.length,
    layoutRevision: deliveryNotices,
    isWorking: working,
    showsTailRow: liveLine !== null || awaited !== null,
    isVisible,
    alignToViewportTop: transcriptWindow.alignToViewportTop,
    isAlignPending: transcriptWindow.isAlignPending,
    scrollToEnd: transcriptWindow.scrollToEnd,
    restoreScrollOffset: transcriptWindow.restoreScrollOffset,
    consumeProgrammaticScroll: transcriptWindow.consumeProgrammaticScroll,
    reconcileReaderScroll: transcriptWindow.reconcileReaderScroll,
    onLeaveEnd: historyRetention.leaveEnd,
    onReturnToEnd: historyRetention.returnToEnd,
    transcriptKey
  })
  const { showJump, onScroll, scrollToBottom, readerAtEnd, scrollMessageToTop, readerLeavesEnd } =
    transcriptScroll
  const onRunToggled = useNativeChatEndedTurnFold(heldTurns, {
    density,
    turnKeyOfMessage: (messageId) => turnKeys[rows.findIndex(({ id }) => id === messageId)],
    isFollowingEnd: transcriptScroll.isFollowingEnd
  })
  const toolRunScroll = useToolRunScroll(scrollRef, isVisible, transcriptWindow, transcriptScroll)
  const olderHistory = useNativeChatOlderHistoryAutoload({
    scrollRef,
    historyKey: `${transcriptSource}:${session.sessionId ?? ''}:${session.olderHistoryGeneration}`,
    isVisible,
    hasMore: showOlderHistory,
    autoLoad: historyRetention.autoLoadHistory,
    onManualLoad: readerLeavesEnd,
    loadingEarlier: paging,
    loadEarlier
  })
  const timeline = useNativeChatTimeline({
    scrollRef,
    shown: subagentId === null,
    slots,
    outline: timelineOutline,
    bot: turnBot ?? null,
    agent: session.agent,
    botChat,
    awaitingInput: awaitingInput !== null
  })
  const navigation = useNativeChatNavigation({
    request: navigationRequest,
    rail: timeline.jumps,
    slots,
    waitingSlots,
    conversation,
    subagentRows,
    roster: subagentRoster,
    journalItems,
    subagentId,
    transcriptKey,
    session,
    isVisible,
    loadEarlier: olderHistory.loadEarlier,
    holdHistory: historyRetention.leaveEnd,
    releaseHistory: historyRetention.returnToEnd,
    scrollRef,
    scrollMessageToTop,
    readerLeavesEnd,
    readerAtEnd,
    scrollToBottom
  })
  const onReaderScroll = useCallback(() => {
    navigation.beginNavigation()
    transcriptScroll.recordReaderScroll()
  }, [navigation, transcriptScroll])
  const { onReaderAct, onTranscriptFocus } = useNativeChatReaderActs(
    transcriptWindow.releaseEndPin,
    newRows.readerActed
  )
  const readerInput = useNativeChatReaderScrollInput(scrollRef, {
    onReaderScroll,
    onTakeScroll: transcriptWindow.cancelAlign,
    onReaderAct,
    onLeaveEnd: readerLeavesEnd,
    onScrollGesture: transcriptScroll.forwardedGesture
  })
  useNativeChatMessageListHandle(ref, {
    readerAtEnd,
    navigation,
    scrollToBottom,
    onSent: newRows.dismiss,
    revealFindMatch: readerInput.revealFindMatch,
    slots: allSlots
  })

  const rowContext = useNativeChatTranscriptRowContext({
    transcriptKey,
    session,
    turnBot,
    hostWork,
    structuredAttachments,
    expandSignal: expandSignal || density === 'every-step',
    revealedDiff: navigationRequest.revealedDiff,
    taskListPredecessors,
    expandedTurnIds: heldTurns.expandedTurnIds,
    latestTurnKey,
    deliveryNotices,
    runtimeContext,
    onToggleExpandedTurn: heldTurns.toggleTurn,
    onOpenSubagent: scope.open,
    onScrollMessageToTop: scrollMessageToTop,
    readerAtEnd,
    onRevealDiff: navigation.revealDiff
  })

  return (
    <NativeChatBotHomeScope kickoff={botHome} isVisible={isVisible}>
      <NativeChatPullRequestChangeContext.Provider value={openedPullRequests.latestChangeKey}>
        <div className="relative flex min-h-0 flex-1 flex-col bg-chat-pane">
          {scope.header}
          <NativeChatTranscriptViewport
            scrollRef={scrollRef}
            scrollerProps={{ onScroll, onFocus: onTranscriptFocus, ...readerInput.scrollerProps }}
            toolRunScroll={toolRunScroll}
            forwardedGesture={readerInput.forwardedGesture}
            // An older window's end isn't the latest, so the jump stays offered there.
            showJump={showJump || session.returnToLive !== undefined}
            onJump={navigation.jumpToLatest}
            label={scope.regionLabel}
            memoryKey={transcriptKey}
            overlays={
              <>
                <NativeChatTimelineDrum
                  key={session.transcriptIdentity ?? session.sessionId}
                  timeline={timeline}
                  scrollRef={scrollRef}
                  readRowStart={transcriptWindow.readRowStart}
                  onReaderScroll={readerInput.railWheel}
                  navigation={navigation}
                />
                <NativeChatNewRowsAnnouncement marked={newRows.marker !== undefined} />
              </>
            }
          >
            {showOlderHistory && (
              <NativeChatOlderHistoryRow olderHistory={olderHistory} loadingEarlier={paging} />
            )}
            <div className={nativeChatTranscriptOuterClass(timeline.fits, scope.inSheet, botChat)}>
              <NativeChatTranscriptColumn
                ref={measureContent}
                botFindUnfolded={unfoldedForFind}
                onRunToggled={onRunToggled}
              >
                <NativeChatBotFindUnfoldedContext value={botChat ? unfoldedForFind : undefined}>
                  {scope.lead}
                  <NativeChatTranscriptItems
                    transcriptKey={transcriptKey}
                    navigationRequest={navigationRequest}
                    slots={slots}
                    timedRows={timedRows}
                    loadedMessageIds={loadedMessageIds}
                    context={rowContext}
                    window={transcriptWindow}
                    isFollowingEnd={transcriptScroll.isFollowingEnd}
                    newRowsMarker={newRows.marker}
                  />
                  <NativeChatTurnFoot
                    line={liveLine}
                    awaiting={awaited}
                    joinsAbove={nativeChatFootJoinsAbove(slots.at(-1), typography)}
                    isFollowingEnd={transcriptScroll.isFollowingEnd}
                  />
                  <NativeChatWaitingTranscriptItems slots={waitingSlots} context={rowContext} />
                </NativeChatBotFindUnfoldedContext>
              </NativeChatTranscriptColumn>
            </div>
          </NativeChatTranscriptViewport>
          <NativeChatBotTaskRequests
            botHome={botHome}
            sessionId={session.sessionId}
            messages={messages}
            shown={isVisible && subagentId === null}
            runtimeContext={runtimeContext}
          />
        </div>
      </NativeChatPullRequestChangeContext.Provider>
    </NativeChatBotHomeScope>
  )
}
