import { agentJournalToolCallLifecycle } from '../../../agent-session/journal/agent-journal-tool-call-lifecycle'
import { isNativeChatAskCall } from '../../input/questions/native-chat-ask-row'
import {
  isToolCallBlock,
  type NativeChatBlock,
  type NativeChatMessage,
  type NativeChatToolCallBlock
} from '../../native-chat-types'

/** The whole seconds a step took so far, or took: the status line and the printed line share it. */
export function nativeChatStepSeconds(startedAt: number, endedAt: number): number {
  return Math.max(0, Math.floor((endedAt - startedAt) / 1000))
}

/** Seconds of a finished call, or null when the host did not see both its ends. */
export function nativeChatCallSeconds(
  call: Pick<NativeChatToolCallBlock, 'startedAt' | 'completedAt'>
): number | null {
  return call.startedAt === undefined || call.completedAt === undefined
    ? null
    : nativeChatStepSeconds(call.startedAt, call.completedAt)
}

export type NativeChatLiveSteps = {
  /** Calls under way, in the order they started. A question put to the person is a wait, not a step. */
  running: readonly NativeChatToolCallBlock[]
  /** When the newest finished step ended, which is when the present one began. */
  lastEndedAt: number | null
  /** Calls that failed on their own; one the person stopped is not counted. */
  failed: number
}

export const NO_NATIVE_CHAT_LIVE_STEPS: NativeChatLiveSteps = {
  running: [],
  lastEndedAt: null,
  failed: 0
}

/** The live turn's steps, read once per saved change of its rows. */
export function nativeChatLiveSteps(
  rows: readonly NativeChatMessage[],
  inLiveTurn: (index: number) => boolean
): NativeChatLiveSteps {
  const running: NativeChatToolCallBlock[] = []
  let lastEndedAt: number | null = null
  let failed = 0
  const ended = (at: number | null | undefined): void => {
    if (at != null && (lastEndedAt === null || at > lastEndedAt)) {
      lastEndedAt = at
    }
  }
  for (const [index, row] of rows.entries()) {
    if (!inLiveTurn(index)) {
      continue
    }
    if (row.role === 'reasoning' || row.role === 'assistant') {
      ended(row.completedAt)
    }
    for (const block of row.blocks) {
      if (!isToolCallBlock(block) || isNativeChatAskCall(block)) {
        continue
      }
      ended(block.completedAt)
      const lifecycle = agentJournalToolCallLifecycle(block)
      if (lifecycle === 'running') {
        running.push(block)
      } else if (lifecycle === 'failed') {
        failed += 1
      }
    }
  }
  return { running, lastEndedAt, failed }
}

/** A call under way that the status line names, so the transcript prints it only once it ends. */
export function isNativeChatCallUnderWay(block: NativeChatBlock): boolean {
  return (
    isToolCallBlock(block) &&
    agentJournalToolCallLifecycle(block) === 'running' &&
    !isNativeChatAskCall(block)
  )
}

/** Whether a row holds calls under way and nothing else. */
export function nativeChatRowOnlyRunsCalls(row: Pick<NativeChatMessage, 'blocks'>): boolean {
  return row.blocks.length > 0 && row.blocks.every(isNativeChatCallUnderWay)
}
