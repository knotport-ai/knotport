// Turns a bot's chat takes back once they end: nobody asked for them, they went well, and they left
// nothing to see. What opened such a turn and the cards it made (item changes, started workers) still
// draw; its steps and its "Worked for" bar don't. One list says what keeps a turn, whether the bot
// ended it on the quiet marker or without a word: a person behind it, words, an image, a file change,
// a pull request, a failed or stopped step, a failed hook, a prompt, an item question still open, a
// plan or notice, a background task, or a start that isn't loaded. A turn that failed, was stopped or
// isn't settled keeps its bar too.
import type { NativeChatResolvedPrompt } from '../../input/questions/native-chat-resolution-receipt'
import type { NativeChatMessage } from '../../native-chat-types'
import { isNativeChatKnotportCard } from '../../native-chat-knotport-card'
import { buildEditSummaries } from '../../tools/native-chat-edit-cards'
import { nativeChatToolRunOutcome } from '../../tools/native-chat-tool-run-outcome'
import { nativeChatBotChatRowKind } from './native-chat-bot-chat-rows'
import { nativeChatTurnFoldRow } from '../folding/native-chat-turn-fold'
import { nativeChatNoticeBlock } from '../notices/native-chat-notice'
import {
  nativeChatRowStaysInQuietTurn,
  nativeChatTurnSettledQuietly,
  readNativeChatQuietTurnRow
} from '../turns/native-chat-quiet-turns'
import type { NativeChatTurnStatus } from '../turns/native-chat-turn-status'
import { isNativeChatPersonsMail } from './native-chat-persons-mail'

/** What tells how a chat's turns went, by the key of each. */
export type NativeChatSilentTurnsInput = {
  /** Each row's turn. */
  turnKeys: readonly (string | undefined)[]
  turnDiffs: ReadonlyMap<string, unknown>
  openedPullRequests?: ReadonlyMap<string, unknown>
  receipts: ReadonlyMap<string, NativeChatResolvedPrompt>
  turnStatuses: { completedByTurn: Readonly<Record<string, NativeChatTurnStatus>> }
  /** Whether the rows are known to hold the oldest turn from its start. */
  oldestTurnIsWhole?: boolean
}

export type NativeChatHiddenTurns = {
  /** Rows that don't draw, by index. */
  rows: ReadonlySet<number>
  /** Turns whose bar doesn't draw. */
  turns: ReadonlySet<string>
}

const keepsTurn = new WeakMap<NativeChatMessage, boolean>()

function rowKeepsTurn(message: NativeChatMessage): boolean {
  let keeps = keepsTurn.get(message)
  if (keeps === undefined) {
    keeps = fromPerson(message) || leavesSomething(message)
    keepsTurn.set(message, keeps)
  }
  return keeps
}

/** Whether the row says a person is behind the turn: they typed it, sent it through another agent,
 *  answered a card or made the bot. A step's result that lost its call can be stored as a user row;
 *  it is still a step. */
function fromPerson(message: NativeChatMessage): boolean {
  return (
    message.knotportNotice !== undefined ||
    isNativeChatPersonsMail(message) ||
    (message.role === 'user' &&
      message.from === undefined &&
      message.automationRun === undefined &&
      !message.blocks.some((block) => block.type === 'tool-result'))
  )
}

function leavesSomething(message: NativeChatMessage): boolean {
  const card = isNativeChatKnotportCard(message)
  const facts = nativeChatTurnFoldRow(message, undefined, undefined)
  const { openedPullRequest, hasImages, reply } = readNativeChatQuietTurnRow(message)
  return (
    reply === 'prose' ||
    hasImages ||
    openedPullRequest ||
    // A background task or subagent may still report, and a failure has to stay explained.
    (facts.outlivesTurn && !card) ||
    facts.reportsFailure ||
    facts.explainsTurn ||
    facts.failedHook ||
    facts.asks ||
    (card
      ? nativeChatBotChatRowKind(message) === 'kept'
      : message.role === 'system' && nativeChatNoticeBlock(message.blocks) !== undefined) ||
    buildEditSummaries(message.blocks).size > 0 ||
    stepsFailed(message)
  )
}

function stepsFailed(message: NativeChatMessage): boolean {
  if (!message.blocks.some((block) => block.type === 'tool-call' || block.type === 'tool-result')) {
    return false
  }
  const outcome = nativeChatToolRunOutcome(message.blocks, { activeTurnIsWorking: false })
  return outcome.failedCallCount > 0 || outcome.interruptedCallCount > 0
}

/** What a bot's chat hides of its turns that went by without a word. `rows`: the rows as they draw,
 *  one per input row; `pending`: the ids of those that ask the owner something still open. */
export function nativeChatSilentTurns(
  {
    turnKeys,
    turnDiffs,
    openedPullRequests,
    receipts,
    turnStatuses: { completedByTurn },
    oldestTurnIsWhole = false
  }: NativeChatSilentTurnsInput,
  rows: readonly NativeChatMessage[],
  pending: (rowId: string) => boolean
): NativeChatHiddenTurns {
  const turns = new Set<string>()
  const kept = new Set<string>()
  const firstTurn = turnKeys.find((key) => key !== undefined)
  rows.forEach((message, index) => {
    const key = turnKeys[index]
    if (key === undefined || kept.has(key)) {
      return
    }
    const opens = !turns.has(key)
    if (
      // The oldest loaded turn may start on an earlier page, with a person's message.
      (opens && !oldestTurnIsWhole && key === firstTurn && message.id !== key) ||
      (opens &&
        (!nativeChatTurnSettledQuietly(completedByTurn[key]) ||
          turnDiffs.has(key) ||
          openedPullRequests?.has(key) === true)) ||
      receipts.has(message.id) ||
      pending(message.id) ||
      rowKeepsTurn(message)
    ) {
      turns.delete(key)
      kept.add(key)
      return
    }
    turns.add(key)
  })
  const hidden = new Set<number>()
  rows.forEach((message, index) => {
    const key = turnKeys[index]
    if (key !== undefined && turns.has(key) && !nativeChatRowStaysInQuietTurn(message)) {
      hidden.add(index)
    }
  })
  return { rows: hidden, turns }
}
