import { isInternalJournalMessage } from '../../../../../../shared/bots/bot-visible-text'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { projectNativeChatTaskListFrame } from '../../../../../../shared/native-chat/input/task-lists/native-chat-task-list-frames'
import { NativeChatGoalRows } from '../../../../../../shared/native-chat/transcript/turns/native-chat-thread-goal-rows'
import { nativeChatRowRendersProse } from '../../../../../../shared/native-chat/transcript/folding/native-chat-trailing-run'
import { isNativeChatContextClear } from '../../../../../../shared/agent-session/conversation-context/agent-session-context-clear'
import {
  noteRevisedInPlace,
  positionsRevisedFrom
} from '../../../../../../shared/agent-session/view/revised-in-place-lists'

// Keep legitimate compact agent cards. Suppress rejected mail and flattened internal prompts
// before the transcript, its Find index and accessibility labels are derived.
function hidesWords(row: NativeChatMessage): boolean {
  if (row.role !== 'user' && row.role !== 'assistant') {
    return false
  }
  const text = row.blocks.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('\n')
  if (row.from && row.from.kind !== 'agent') {
    return true
  }
  return isInternalJournalMessage({ role: row.role }, text)
}

const wordless = new WeakMap<NativeChatMessage, NativeChatMessage>()

/** The row without words nobody should read, or null when that leaves none. The agent's steps and
 *  images can share a row with its quiet marker, so an answer loses only the words. */
function withoutHiddenWords(row: NativeChatMessage): NativeChatMessage | null {
  if (!hidesWords(row)) {
    return row
  }
  if (row.role !== 'assistant' || row.from || !row.blocks.some((block) => block.type !== 'text')) {
    return null
  }
  let rest = wordless.get(row)
  if (!rest) {
    rest = { ...row, blocks: row.blocks.filter((block) => block.type !== 'text') }
    wordless.set(row, rest)
  }
  return rest
}

type Projected = {
  input: readonly NativeChatMessage[]
  hideGoals: boolean
  output: NativeChatMessage[]
  /** Where each input row is in the output, or -1 when it was hidden or folded into another row. */
  outputAt: readonly number[]
}

/** These independent transforms consume folded rows; unchanged rows need no block inspection. */
export function createNativeChatConversationProjection() {
  const rows = new WeakMap<NativeChatMessage, NativeChatMessage>()
  let previous: Projected | null = null
  return (messages: readonly NativeChatMessage[], hideGoals: boolean): NativeChatMessage[] => {
    const at =
      previous?.hideGoals === hideGoals ? positionsRevisedFrom(messages, previous.input) : undefined
    const revised = at && previous && reviseInPlace(previous, messages, at)
    if (revised) {
      previous = { ...previous!, input: messages, output: revised }
      return revised
    }
    const goals = new NativeChatGoalRows()
    const next = goals.messages
    const outputAt: number[] = []
    // A projection belongs to one host session. Keep only the newest anchor of each setup,
    // including when an older page is prepended. Never drop mixed prose or legacy text rows.
    const anchors = new Map<string, number>()
    const hidden = new Set<number>()
    for (const [index, source] of messages.entries()) {
      if (source.role !== 'system' || source.blocks.length !== 1) {
        continue
      }
      const block = source.blocks[0]
      const ref = block?.type === 'text' && block.googleSetup
      if (!ref) {
        continue
      }
      const key = JSON.stringify([ref.botId, ref.runId])
      const earlier = anchors.get(key)
      if (earlier !== undefined) {
        hidden.add(earlier)
      }
      anchors.set(key, index)
    }
    for (const source of messages) {
      let message = hidden.has(outputAt.length) ? null : withoutHiddenWords(source)
      if (!message) {
        outputAt.push(-1)
        continue
      }
      if (source.role === 'system') {
        let row = rows.get(source)
        if (!row) {
          const projected = projectNativeChatTaskListFrame(source)
          row = projected
          rows.set(source, row)
        }
        message = row
      }
      goals.append(message, hideGoals)
      outputAt.push(next.at(-1) === message && message === source ? next.length - 1 : -1)
    }
    goals.finish()
    const output = previous?.output ?? []
    const unchanged =
      output.length === next.length && next.every((message, index) => output[index] === message)
    previous = { input: messages, hideGoals, outputAt, output: unchanged ? output : next }
    return previous.output
  }
}

/** A non-system row whose prose-ness holds places no goal summary or check mark, so it replaces
 *  its own output row; anything else is projected in full. */
function reviseInPlace(
  previous: Projected,
  messages: readonly NativeChatMessage[],
  at: readonly number[]
): NativeChatMessage[] | undefined {
  let output: NativeChatMessage[] | undefined
  const positions: number[] = []
  for (const index of at) {
    const prior = previous.input[index]!
    const message = messages[index]!
    const position = previous.outputAt[index]!
    if (
      prior.role === 'system' ||
      prior.role !== message.role ||
      hidesWords(message) ||
      position < 0 ||
      previous.output[position] !== prior ||
      isNativeChatContextClear(prior) ||
      isNativeChatContextClear(message) ||
      nativeChatRowRendersProse(prior) !== nativeChatRowRendersProse(message)
    ) {
      return undefined
    }
    ;(output ??= previous.output.slice())[position] = message
    positions.push(position)
  }
  if (!output) {
    return previous.output
  }
  noteRevisedInPlace(output, previous.output, positions)
  return output
}
