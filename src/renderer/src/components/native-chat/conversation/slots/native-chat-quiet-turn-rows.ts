import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { nativeChatQuietTurns as quietTurns } from '../../../../../../shared/native-chat/transcript/turns/native-chat-quiet-turns'
import { foldBotItemNotes } from '../../../../../../shared/bots/bot-item-note-runs'
import {
  nativeChatGeneratedImageAnswers,
  type NativeChatMarkdownImageSources
} from '../../../../../../shared/native-chat/transcript/images/native-chat-generated-image-answers'
import { nativeChatEventPlan } from '../../../../../../shared/native-chat/transcript/events/native-chat-event-plan'
import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'
import type { NativeChatTranscriptSlot } from './native-chat-transcript-slots'
import { settleNativeChatAnsweredAsks } from './native-chat-answered-asks'
import {
  nativeChatSilentTurns,
  type NativeChatHiddenTurns
} from '../../../../../../shared/native-chat/transcript/bot-chat/native-chat-silent-turns'
import { nativeChatBotChatShownRows, nativeChatBotTimedAnchors } from './native-chat-bot-chat-folds'
import { nativeChatRowShowsItem } from './native-chat-item-target'
import { projectBotChatDecisions } from '../../../../../../shared/native-chat/transcript/bot-chat/native-chat-bot-chat-rows'

const NO_QUIET: NativeChatHiddenTurns = { rows: new Set(), turns: new Set() }

/** The rows and turn bars quiet turns hide (a turn with a diff or an opened PR stays), split into
 *  those gone and those still fading out (`leavingTurnKeys`). A bot's chat also takes back the turns
 *  that left nothing to see; elsewhere every turn's bar stays unless the turn ended on the marker. */
function nativeChatQuietTurns(
  input: NativeChatTranscriptSlotsInput,
  rows: readonly NativeChatMessage[],
  pending: (rowId: string) => boolean
): { quiet: NativeChatHiddenTurns; leaving: NativeChatHiddenTurns } {
  const { turnKeys, turnDiffs, openedPullRequests, turnStatuses, leavingTurnKeys } = input
  const all = input.botChat
    ? nativeChatSilentTurns(input, rows, pending)
    : quietTurns(
        rows,
        turnKeys,
        turnStatuses.completedByTurn,
        (key) => turnDiffs.has(key) || openedPullRequests?.has(key) === true
      )
  if (!leavingTurnKeys?.size) {
    return { quiet: all, leaving: NO_QUIET }
  }
  const split = (leaving: boolean): NativeChatHiddenTurns => ({
    rows: new Set(
      [...all.rows].filter((index) => leavingTurnKeys.has(turnKeys[index]!) === leaving)
    ),
    turns: new Set([...all.turns].filter((key) => leavingTurnKeys.has(key) === leaving))
  })
  return { quiet: split(false), leaving: split(true) }
}

/** The rows the transcript draws from: item notes folded (in a bot's chat, bookkeeping left to the item
 *  page), generated images answered, then an automation run's tries that couldn't start merged into
 *  its row past what quiet turns hide. What agents and workers sent never merges here: each keeps its
 *  row, so the updates fold (`native-chat-update-strips`) counts and opens every one of them. */
export function nativeChatShownRows(
  input: NativeChatTranscriptSlotsInput,
  settledTurnKeys: ReadonlySet<string>,
  imageSources: NativeChatMarkdownImageSources
) {
  const { turnKeys, turnDiffs, openedPullRequests, workers = [] } = input
  const notes = foldBotItemNotes(input.messages, turnKeys, !input.botChat)
  const asked = projectBotChatDecisions(input.botChat ? notes : [], input.decisionScope)
  const settled = settleNativeChatAnsweredAsks(
    input.messages,
    input.botChat ? nativeChatBotChatShownRows(notes, input.revealedBotItemUid, asked) : notes,
    asked,
    input.askAnswered,
    input.decisionScope?.botId
  )
  const decisions = settled.pending
  const rows = nativeChatGeneratedImageAnswers(
    settled.rows,
    turnKeys,
    settledTurnKeys,
    imageSources
  )
  const quietTurns = nativeChatQuietTurns(input, rows, (rowId) => decisions.has(rowId))
  const { revealedBotItemUid } = input
  const revealedIndex = revealedBotItemUid
    ? rows.findLastIndex((row) =>
        nativeChatRowShowsItem(row, decisions.get(row.id), revealedBotItemUid)
      )
    : -1
  const showRevealed = (turns: NativeChatHiddenTurns): NativeChatHiddenTurns =>
    turns.rows.has(revealedIndex)
      ? { ...turns, rows: new Set([...turns.rows].filter((index) => index !== revealedIndex)) }
      : turns
  const quiet = showRevealed(quietTurns.quiet)
  const leaving = showRevealed(quietTurns.leaving)
  const timedAnchors = nativeChatBotTimedAnchors(rows, input.timedRows)
  const messages = nativeChatEventPlan(rows, {
    turnKeys,
    workers,
    quiet,
    separatesEvents: (message) =>
      input.unfoldBotUpdates === true ||
      message.from !== undefined ||
      message.agentStart === true ||
      timedAnchors.has(message.id),
    turnEndsDrawing: (key) => turnDiffs.has(key) || openedPullRequests?.has(key) === true
  })
  return { quiet, leaving, messages, decisions, asks: settled.asks }
}

/** A new bot's first turn when it only greeted: the intro already shows its start time, so its
 *  bar and response actions don't draw. One that ran tools (an import) or failed keeps them. */
export function nativeChatBotIntroTurn(
  input: Pick<NativeChatTranscriptSlotsInput, 'turnKeys' | 'turnStatuses'>,
  messages: readonly NativeChatMessage[]
): string | undefined {
  const { turnKeys, turnStatuses } = input
  const kickoff = messages.findIndex((message) => message.knotportNotice === 'bot-created')
  const key = kickoff === -1 ? undefined : turnKeys[kickoff]
  if (key === undefined) {
    return undefined
  }
  const verdict = turnStatuses.completedByTurn[key]?.verdict
  const ranTools = messages.some(
    (message, index) =>
      turnKeys[index] === key && message.blocks.some((block) => block.type === 'tool-call')
  )
  return ranTools || (verdict !== undefined && verdict !== 'success') ? undefined : key
}

/** A settling quiet turn's row that fades out whole: one of its hidden rows, or the row holding only
 *  its bar. */
export function nativeChatSlotLeavesWhole(slot: NativeChatTranscriptSlot): boolean {
  return (
    slot.kind === 'message' &&
    (slot.leaving === 'row' ||
      (slot.leaving === 'bar' && !slot.drawsMessage && !slot.turnDiff && !slot.openedPullRequests))
  )
}
