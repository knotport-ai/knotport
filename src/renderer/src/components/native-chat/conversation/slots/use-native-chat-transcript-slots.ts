import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { NativeChatVisualOwnerContext } from '../../media/visuals/native-chat-visual-owner'
import {
  nativeChatMarkdownImageSources,
  nativeChatVisualMarkdownImageSources
} from '../../markdown/native-chat-markdown-image-sources'
import { useContext, useDeferredValue, useMemo, useState } from 'react'
import { useRevealedBotItemUid } from '@/lib/agent-session/open/bot-link-item-target'
import type { AgentSessionTurnRetryActivity } from '../../../../../../shared/agent-session/agent-session-wire'
import {
  nativeChatLiveLine,
  type NativeChatLiveLine
} from '../../../../../../shared/native-chat/transcript/row-content/native-chat-live-line'
import { isNativeChatRowInLiveWorkingTurn } from '../../../../../../shared/native-chat/transcript/turns/native-chat-live-turn-membership'
import type { NativeChatTranscriptSlot } from './native-chat-transcript-slots'
import type { NativeChatFootTurnSlot } from './native-chat-transcript-slot-types'
import type { NativeChatSideChatForkPoint } from '../../messages/actions/native-chat-side-chat-fork-point'
import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'
import { createNativeChatStreamedTranscript } from './native-chat-transcript-streamed-slots'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { useNativeChatWorkers } from '../../native-chat-workers-context'
import { useBotRequestFoldedMail } from '../../bot-request-folded-mail'
import { NativeChatToolRunWindowContext } from '../../tools/runs/native-chat-tool-run-window-context'
import { useBotForWorkspace } from '@/components/bots/bot-workspace'
import { useSharedTaskRequests } from '@/components/bots/items/shared-task-requests-store'
import { NativeChatBotAnswerContext } from '../../messages/rows/native-chat-bot-answer-context'
import { useNativeChatAntigravityAuth } from '../../antigravity-auth/native-chat-antigravity-auth'
import { antigravityNoticeOffersAuthRecovery } from '../../antigravity-auth/NativeChatAntigravityAuthRecovery'
import { NativeChatInSubagentSheet } from '../../subagents/native-chat-subagent-sheet-context'
import { nativeChatUsageLimitNoticeDraws } from './native-chat-usage-limit-notice-row'
import { useNativeChatKnotportStopView } from '../../messages/notices/native-chat-knotport-stop-context'
import { nativeChatTranscriptUsageLimitTurnItemId } from '../../usage/native-chat-usage-limit-dock-state'
import { useUsageLimitContinueClock } from '../../usage/use-usage-limit-continue-clock'
import {
  NO_LEAVING_TURNS,
  useNativeChatQuietTurnLeave
} from '../turns/use-native-chat-quiet-turn-leave'

/** Choose slots/activity together so reasoning shown by the activity line never also gets a transcript row. */

const ALWAYS_DRAW_USAGE_LIMIT = (): boolean => true

const NO_ROWS: readonly NativeChatMessage[] = []
export function useNativeChatTranscriptSlots({
  line,
  structureMessages,
  agentName,
  ...input
}: Omit<NativeChatTranscriptSlotsInput, 'liveReasoningId' | 'workers' | 'usageLimitNoticeDraws'> & {
  /** `messages` as of their last change other than a streaming reply's text, row for row. */
  structureMessages?: readonly NativeChatMessage[]
  agentName?: string
  line: {
    /** The row drawn under the transcript, if any. */
    tailRow: 'awaiting-input' | 'activity' | null
    thinking: boolean
    stopping?: boolean
    activityText?: string | null
    retry?: AgentSessionTurnRetryActivity | null
    waitingFor?: string | null
  }
}): {
  slots: NativeChatTranscriptSlot[]
  forkPoint: NativeChatSideChatForkPoint | null
  liveLine: NativeChatLiveLine | null
  footTurn: NativeChatFootTurnSlot | null
  botChat: boolean
  unfoldedForFind: boolean
} {
  const visualOwner = useContext(NativeChatVisualOwnerContext)
  const inSubagentSheet = useContext(NativeChatInSubagentSheet)
  const antigravityAuth = useNativeChatAntigravityAuth()
  const authDetection = antigravityAuth?.detection ?? null
  const authKeyAndAdc = antigravityAuth?.keyAndAdc ?? false
  const knotportStopView = useNativeChatKnotportStopView()
  const transcriptUsageLimitTurn = nativeChatTranscriptUsageLimitTurnItemId(knotportStopView)
  const hasStopView =
    knotportStopView.usageLimitCut !== undefined || knotportStopView.currentTurnItemId !== undefined
  const usageLimitCutTurnId = knotportStopView.usageLimitCut?.turnItemId
  const {
    usageLimitTurnItemId,
    currentTurnItemId,
    usageLimitContinueAt,
    usageLimitLimitedAccount
  } = knotportStopView
  const usageLimitContinueClockAt =
    usageLimitLimitedAccount === undefined &&
    usageLimitContinueAt !== undefined &&
    Number.isFinite(usageLimitContinueAt)
      ? usageLimitContinueAt
      : undefined
  const usageLimitContinueReady = useUsageLimitContinueClock(usageLimitContinueClockAt)
  // Subagent sheets have no dock card of their own, so keep their usage-limit rows visible.
  const usageLimitNoticeDraws = useMemo<((message: NativeChatMessage) => boolean) | undefined>(
    () =>
      inSubagentSheet
        ? ALWAYS_DRAW_USAGE_LIMIT
        : nativeChatUsageLimitNoticeDraws(
            transcriptUsageLimitTurn,
            authDetection
              ? (block) =>
                  antigravityNoticeOffersAuthRecovery(
                    { detection: authDetection, keyAndAdc: authKeyAndAdc },
                    agentName,
                    block,
                    hasStopView
                      ? {
                          usageLimitCut:
                            usageLimitCutTurnId !== undefined
                              ? { turnItemId: usageLimitCutTurnId }
                              : null,
                          usageLimitTurnItemId,
                          currentTurnItemId,
                          usageLimitContinueAt,
                          usageLimitLimitedAccount
                        }
                      : undefined,
                    usageLimitContinueReady && usageLimitContinueClockAt !== undefined
                      ? usageLimitContinueClockAt
                      : undefined
                  )
              : undefined
          ),
    [
      inSubagentSheet,
      transcriptUsageLimitTurn,
      authDetection,
      authKeyAndAdc,
      agentName,
      hasStopView,
      usageLimitCutTurnId,
      usageLimitTurnItemId,
      currentTurnItemId,
      usageLimitContinueAt,
      usageLimitLimitedAccount,
      usageLimitContinueReady,
      usageLimitContinueClockAt
    ]
  )
  const workers = useNativeChatWorkers()
  const bot = useBotForWorkspace(
    visualOwner?.worktreeId ?? null,
    visualOwner ? getRuntimeTargetHostId(visualOwner.target) : undefined
  )
  const botChat = bot !== null
  const { tasks } = useSharedTaskRequests(
    bot?.hostId === 'local' && !bot.remoteBot && !bot.shareViewer
  )
  const decisionScope = useMemo(
    () => (bot ? { hostId: bot.hostId, botId: bot.id, views: tasks } : undefined),
    [bot, tasks]
  )
  const revealedBotItemUid = useRevealedBotItemUid(visualOwner?.sessionId)
  const botAnswers = useContext(NativeChatBotAnswerContext) || botChat
  const { findActive } = useContext(NativeChatToolRunWindowContext)
  const unfoldedForFind = useDeferredValue(botChat && findActive, false)
  const imageSources = visualOwner
    ? nativeChatVisualMarkdownImageSources
    : nativeChatMarkdownImageSources
  const {
    messages,
    unresolvedRowIds,
    typography,
    turnKeys,
    liveTurnKey,
    receipts,
    turnStatuses,
    turnDiffs,
    openedPullRequests,
    expandedTurnKeys,
    isWorking,
    lifecycleWorking,
    subagentHeads,
    forkOffer,
    timedRows,
    footTurnKey
  } = input
  const { tailRow, thinking, stopping = false, activityText, retry = null, waitingFor } = line
  const draws = tailRow === 'activity'
  const working = isWorking || lifecycleWorking
  // Which rows are in the live turn is structure: found once per save, not per streamed frame.
  const structureRows = structureMessages?.length === messages.length ? structureMessages : messages
  const foldedRequestMail = useBotRequestFoldedMail(botChat ? structureRows : undefined)
  const liveTurnHasRows = useMemo(
    () =>
      structureRows.some((message, index) =>
        isNativeChatRowInLiveWorkingTurn(
          turnKeys[index],
          liveTurnKey,
          working,
          unresolvedRowIds?.has(message.id)
        )
      ),
    [structureRows, turnKeys, liveTurnKey, working, unresolvedRowIds]
  )
  const liveLine = useMemo(
    () =>
      nativeChatLiveLine({
        draws,
        thinking,
        stopping,
        activityText,
        retry,
        waitingFor,
        messages: liveTurnHasRows ? messages : NO_ROWS,
        inLiveWorkingTurn: (index) =>
          isNativeChatRowInLiveWorkingTurn(
            turnKeys[index],
            liveTurnKey,
            working,
            unresolvedRowIds?.has(messages[index]!.id)
          )
      }),
    [
      activityText,
      retry,
      waitingFor,
      draws,
      liveTurnHasRows,
      liveTurnKey,
      messages,
      stopping,
      thinking,
      turnKeys,
      unresolvedRowIds,
      working
    ]
  )
  const liveReasoningId = liveLine?.reasoning?.message.id ?? null
  const [leavingTurnKeys, setLeavingTurnKeys] = useState(NO_LEAVING_TURNS)
  // Built from the saved rows, so a live window that only grows a reply rebuilds no structure.
  const saved = structureRows
  const buildInput = useMemo(
    () => ({
      imageSources,
      unresolvedRowIds,
      typography,
      turnKeys,
      liveTurnKey,
      receipts,
      turnStatuses,
      turnDiffs,
      openedPullRequests,
      expandedTurnKeys,
      isWorking,
      lifecycleWorking,
      subagentHeads,
      liveReasoningId,
      footTurnKey,
      forkOffer,
      workers,
      leavingTurnKeys,
      botAnswers,
      botChat,
      decisionScope,
      revealedBotItemUid,
      usageLimitNoticeDraws,
      unfoldBotUpdates: unfoldedForFind,
      inSubagentSheet,
      foldedRequestMail,
      timedRows: botChat ? timedRows : undefined
    }),
    [
      botAnswers,
      botChat,
      decisionScope,
      revealedBotItemUid,
      unfoldedForFind,
      inSubagentSheet,
      foldedRequestMail,
      timedRows,
      leavingTurnKeys,
      usageLimitNoticeDraws,
      workers,
      expandedTurnKeys,
      footTurnKey,
      imageSources,
      forkOffer,
      isWorking,
      lifecycleWorking,
      liveReasoningId,
      liveTurnKey,
      openedPullRequests,
      receipts,
      subagentHeads,
      turnDiffs,
      turnKeys,
      turnStatuses,
      typography,
      unresolvedRowIds
    ]
  )
  const [streamedTranscript] = useState(createNativeChatStreamedTranscript)
  const { slots, forkPoint, footTurn, quietTurnKeys } = useMemo(
    () => streamedTranscript(buildInput, saved, messages),
    [streamedTranscript, buildInput, saved, messages]
  )
  useNativeChatQuietTurnLeave({
    quietTurnKeys,
    liveTurnKey,
    working: isWorking || lifecycleWorking,
    leaving: leavingTurnKeys,
    setLeaving: setLeavingTurnKeys
  })
  return { slots, forkPoint, liveLine, footTurn, botChat, unfoldedForFind }
}
