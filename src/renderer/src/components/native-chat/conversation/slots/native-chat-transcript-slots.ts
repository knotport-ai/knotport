// Count only rendered rows: virtualized entries reserve height even when React would render null.

import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { nativeChatAutomationTurnKeys } from '../../../../../../shared/native-chat/transcript/turns/native-chat-automation-turns'
import { nativeChatActingTurnKeys } from '../../../../../../shared/native-chat/transcript/turns/native-chat-acting-turns'
import { isNativeChatKnotportCard } from '../../../../../../shared/native-chat/native-chat-knotport-card'
import { isNativeChatRowInLiveWorkingTurn } from '../../../../../../shared/native-chat/transcript/turns/native-chat-live-turn-membership'
import { nativeChatTurnBarRows } from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-grouping'
import {
  nativeChatTurnFold,
  nativeChatTurnFoldRow
} from '../../../../../../shared/native-chat/transcript/folding/native-chat-turn-fold'
import { foldAdjacentProviderFailoverNotices } from './native-chat-provider-failover-fold'
import { foldNativeChatRestartResumeSlots } from './native-chat-restart-resume-slots'
import { nativeChatRowRendersContent } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-row-content'
import {
  drawsNonSuppressedUsageLimitRow,
  nativeChatTurnUsageLimits
} from './native-chat-usage-limit-notice-row'
import { nativeChatMarkdownImageSources } from '../../markdown/native-chat-markdown-image-sources'
import { NATIVE_CHAT_SUBAGENT_HEAD_PX } from '../../viewport/virtualization/native-chat-row-height-estimate'
import { nativeChatMessageSlotHeight } from './native-chat-message-slot-height'
import type { NativeChatSubagentHead } from '../../subagents/native-chat-subagent-scope'
import { compareNativeChatDisplayMessages as compareMessages } from '../../../../../../shared/native-chat/transcript/messages/native-chat-message-order'
import { isImageOperation } from '../../../../../../shared/native-chat/transcript/images/native-chat-generated-image'
import {
  nativeChatRowRendersProse,
  nativeChatRowSpeaksOrActs
} from '../../../../../../shared/native-chat/transcript/folding/native-chat-trailing-run'
import { nativeChatRowOnlyRunsCalls } from '../../../../../../shared/native-chat/transcript/turns/native-chat-live-steps'
import { nativeChatTranscriptWorkRuns } from '../../tools/runs/native-chat-transcript-work-runs'
import { nativeChatGroupedSlots } from './native-chat-bot-chat-folds'
import {
  markNativeChatActivityJoins,
  markNativeChatTurnContinuations
} from './native-chat-activity-row-joins'
import {
  nativeChatAgentRowHasImages,
  nativeChatAgentRowWords
} from '../../messages/rows/native-chat-message-row-words'

import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'
import {
  nativeChatSlotOffersFork,
  type NativeChatSideChatForkPoint
} from '../../messages/actions/native-chat-side-chat-fork-point'
import { chargeNativeChatResponseControls } from './native-chat-response-controls-height'
import { nativeChatFootTurnSlot } from './native-chat-foot-turn-slot'
import { markNativeChatTurnBarJoins } from './native-chat-turn-bar-joins'
import { nativeChatBotIntroTurn, nativeChatShownRows } from './native-chat-quiet-turn-rows'
import { nativeChatUndrawnAnswerSlots } from './native-chat-undrawn-quiet-answers'
import type { Translate } from '../../../../i18n/use-translate'
import type {
  NativeChatFootTurnSlot,
  NativeChatTranscriptSlot,
  NativeChatMessageSlot
} from './native-chat-transcript-slot-types'
export {
  type NativeChatTranscriptSlot,
  type NativeChatSubagentHeadSlot,
  type NativeChatMessageSlot
} from './native-chat-transcript-slot-types'

const NO_SUBAGENT_HEADS: readonly NativeChatSubagentHead[] = []

export function buildNativeChatTranscriptSlots(
  input: NativeChatTranscriptSlotsInput,
  t?: Translate
): NativeChatTranscriptSlot[] {
  return buildNativeChatTranscript(input, t).slots
}

/** The transcript's slots and, when asked (`forkOffer`), where a side chat forks. */
export function buildNativeChatTranscript(
  input: NativeChatTranscriptSlotsInput,
  t?: Translate
): {
  slots: NativeChatTranscriptSlot[]
  forkPoint: NativeChatSideChatForkPoint | null
  /** Settled quiet turns, drawn or still fading out. */
  quietTurnKeys: ReadonlySet<string>
  /** The foot turn's status; null while no turn stands there, or when it settled quietly. */
  footTurn: NativeChatFootTurnSlot | null
} {
  const {
    imageSources = nativeChatMarkdownImageSources,
    unresolvedRowIds,
    typography,
    turnKeys,
    liveTurnKey,
    receipts,
    turnStatuses,
    turnDiffs,
    openedPullRequests: openedPullRequestsByTurn,
    expandedTurnKeys,
    isWorking,
    lifecycleWorking,
    subagentHeads = NO_SUBAGENT_HEADS,
    liveReasoningId = null,
    forkOffer,
    usageLimitNoticeDraws,
    footTurnKey
  } = input
  const settledTurnKeys = new Set(
    Object.entries(turnStatuses.completedByTurn)
      .filter(([, status]) => status.workedSeconds != null)
      .map(([turnKey]) => turnKey)
  )
  const { quiet, leaving, messages, decisions } = nativeChatShownRows(
    input,
    settledTurnKeys,
    imageSources
  )
  const automationTurns = nativeChatAutomationTurnKeys(messages, turnKeys)
  const actingTurns = nativeChatActingTurnKeys(messages, turnKeys)
  const working = isWorking || lifecycleWorking
  const workingRows = messages.map((message, index) =>
    isNativeChatRowInLiveWorkingTurn(
      turnKeys[index],
      liveTurnKey,
      working,
      unresolvedRowIds?.has(message.id)
    )
  )
  const undrawn = nativeChatUndrawnAnswerSlots(input, messages, {
    automationTurns,
    actingTurns,
    workingRows,
    hidden: quiet.rows
  })
  // Liveness follows the turn frontier, not a call’s stale running flag; undrawn answers are no frontier.
  const trailingRunIndex = messages.findLastIndex(
    (row, i) =>
      !undrawn.rows.has(i) &&
      nativeChatRowSpeaksOrActs(row, nativeChatRowRendersProse(row), receipts)
  )
  // Share row rendering facts with fold selection so answer detection agrees with visible prose.
  const foldRows = messages.map((message, index) =>
    nativeChatTurnFoldRow(message, turnKeys[index], receipts.get(message.id), input.botAnswers)
  )
  const { foldedRows, foldableTurnKeys } = nativeChatTurnFold({
    rows: foldRows,
    settledTurnKeys,
    expandedTurnKeys
  })
  const bars = nativeChatTurnBarRows(messages, turnKeys)
  const introTurn = nativeChatBotIntroTurn(input, messages)
  // Turn rows can interleave with other prompts; emit one rollup after their last row.
  const lastRowByTurn = new Map<string, number>()
  // A failed turn keeps its own cause after the chat moves to a different provider.
  const usageLimits = nativeChatTurnUsageLimits(messages, turnKeys, usageLimitNoticeDraws)
  turnKeys.forEach((turnKey, index) => {
    if (turnKey !== undefined) {
      lastRowByTurn.set(turnKey, index)
    }
  })
  const slots: NativeChatTranscriptSlot[] = []
  let nextHead = 0
  /** Heads whose first row comes before `message`; undefined flushes the rest. */
  const pushHeadsBefore = (message: NativeChatMessage | undefined): void => {
    for (; nextHead < subagentHeads.length; nextHead += 1) {
      const head = subagentHeads[nextHead]!
      if (message !== undefined && compareMessages(head.first.message, message) >= 0) {
        return
      }
      slots.push({
        kind: 'subagent',
        agentId: head.agentId,
        turnKey: head.first.turnKey,
        entry: head.entry,
        estimatedHeight: NATIVE_CHAT_SUBAGENT_HEAD_PX * (typography?.spacingScale ?? 1)
      })
    }
  }
  for (const [index, message] of messages.entries()) {
    if (!input.unfoldBotUpdates && quiet.rows.has(index)) {
      continue
    }
    pushHeadsBefore(message)
    const turnKey = turnKeys[index]
    const receipt = receipts.get(message.id)
    const bar = turnKey === undefined || turnKey === introTurn ? undefined : bars.get(turnKey)
    // A turn's bar draws at its first row, so a message folded into it (a steer) carries none.
    const status =
      turnKey === undefined ||
      turnKey === footTurnKey ||
      bar?.index !== index ||
      quiet.turns.has(turnKey)
        ? undefined
        : turnKey === liveTurnKey
          ? (turnStatuses.active ?? undefined)
          : (turnStatuses.completedByTurn[turnKey] ?? undefined)
    const endsTurn = turnKey !== undefined && lastRowByTurn.get(turnKey) === index
    const turnDiff = endsTurn ? turnDiffs.get(turnKey) : undefined
    const openedPullRequests = endsTurn ? openedPullRequestsByTurn?.get(turnKey) : undefined
    // An undrawn answer draws only its bar, as a folded row does.
    const folded = !input.unfoldBotUpdates && (foldedRows.has(index) || undrawn.rows.has(index))
    // Exclude nondrawing folded rows so virtualized estimates cannot leave empty gaps.
    const drawsRow =
      receipt !== undefined ||
      (!folded &&
        message.mergedInto === undefined &&
        (isNativeChatKnotportCard(message) || nativeChatRowRendersContent(message.blocks)) &&
        drawsNonSuppressedUsageLimitRow(message, usageLimitNoticeDraws) &&
        // The foot names the calls under way, so a row of nothing else would be an empty gap.
        !(footTurnKey !== undefined && workingRows[index] && nativeChatRowOnlyRunsCalls(message)) &&
        message.id !== liveReasoningId)
    if (drawsRow || status || turnDiff || openedPullRequests) {
      slots.push({
        kind: 'message',
        message,
        turnKey,
        activeTurnIsWorking: workingRows[index]!,
        trailingRun: index === trailingRunIndex,
        receipt,
        status: status ?? undefined,
        ...(turnKey && status?.verdict === 'failure' && usageLimits.has(turnKey)
          ? usageLimits.get(turnKey)
          : {}),
        statusAbove: bar?.above === true && status !== undefined,
        ...(!input.unfoldBotUpdates && leaving.rows.has(index)
          ? { leaving: 'row' as const }
          : status !== undefined && leaving.turns.has(turnKey!) && { leaving: 'bar' as const }),
        folded,
        drawsMessage: drawsRow,
        turnFolds: turnKey !== undefined && foldableTurnKeys.has(turnKey),
        ...(turnKey !== undefined && automationTurns.has(turnKey) && { inAutomationTurn: true }),
        ...(turnKey !== undefined && actingTurns.has(turnKey) && { inActingTurn: true }),
        turnDiff,
        openedPullRequests,
        estimatedHeight: nativeChatMessageSlotHeight(
          message,
          { receipt, status: status ?? undefined, turnDiff, openedPullRequests, folded },
          typography
        )
      })
    }
  }
  pushHeadsBefore(undefined)
  // Item notes cluster; a bot's chat folds its background updates instead.
  const drawn = foldAdjacentProviderFailoverNotices(
    nativeChatGroupedSlots(
      nativeChatTranscriptWorkRuns(foldNativeChatRestartResumeSlots(slots, typography), typography),
      input,
      decisions
    )
  )
  // One action holder per turn: its last drawn response with words, else (when folding hid them)
  // its last drawn image response. Tools and thoughts never hold them.
  const lastWordsByTurn = new Map<string, NativeChatMessageSlot>()
  const lastImageByTurn = new Map<string, NativeChatMessageSlot>()
  let newestOffered: NativeChatMessageSlot | undefined
  for (const slot of drawn) {
    if (slot.kind !== 'message') {
      continue
    }
    if (forkOffer && nativeChatSlotOffersFork(slot, forkOffer)) {
      newestOffered = slot
    }
    if (slot.turnKey === undefined) {
      continue
    }
    slot.endsResponse = false
    if (!slot.drawsMessage || slot.message.role !== 'assistant' || slot.turnKey === introTurn) {
      continue
    }
    if (
      !slot.message.blocks.some(isImageOperation) &&
      nativeChatAgentRowWords(slot.message, t).length > 0
    ) {
      lastWordsByTurn.set(slot.turnKey, slot)
    } else if (nativeChatAgentRowHasImages(slot.message, t)) {
      lastImageByTurn.set(slot.turnKey, slot)
    }
  }
  for (const slot of lastWordsByTurn.values()) {
    slot.endsResponse = true
  }
  for (const [turnKey, slot] of lastImageByTurn) {
    if (!lastWordsByTurn.has(turnKey)) {
      slot.endsResponse = true
    }
  }
  const latestResponse = drawn.findLast(
    (slot) =>
      slot.kind === 'message' &&
      slot.drawsMessage &&
      !slot.receipt &&
      slot.message.role === 'assistant' &&
      (slot.endsResponse === true ||
        (slot.endsResponse === undefined && nativeChatAgentRowWords(slot.message, t).length > 0))
  )
  if (latestResponse?.kind === 'message' && !undrawn.inLaterTurn(latestResponse)) {
    latestResponse.latestResponse = true
  }
  // A settled turn the reader has not opened shows only what it keeps (subagent and task rows) above its answer.
  markNativeChatTurnContinuations(
    drawn,
    (turnKey) => !settledTurnKeys.has(turnKey) || expandedTurnKeys.has(turnKey),
    typography
  )
  if (input.inSubagentSheet !== true) {
    chargeNativeChatResponseControls(drawn, typography)
  }
  markNativeChatActivityJoins(drawn, typography)
  markNativeChatTurnBarJoins(drawn, typography)
  return {
    slots: drawn,
    footTurn: nativeChatFootTurnSlot({
      ...input,
      isHidden: (key) => key === introTurn || quiet.turns.has(key) || leaving.turns.has(key),
      folds: foldableTurnKeys,
      usageLimits
    }),
    quietTurnKeys: leaving.turns.size ? new Set([...quiet.turns, ...leaving.turns]) : quiet.turns,
    forkPoint: forkOffer ? undrawn.forkPoint(newestOffered, forkOffer, working) : null
  }
}
