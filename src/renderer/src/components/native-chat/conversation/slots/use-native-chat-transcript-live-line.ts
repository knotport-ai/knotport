import { useMemo } from 'react'
import type { NativeChatTurnActivity } from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-activity'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import {
  nativeChatLiveLine,
  type NativeChatLiveLine
} from '../../../../../../shared/native-chat/transcript/row-content/native-chat-live-line'
import { isNativeChatRowInLiveWorkingTurn } from '../../../../../../shared/native-chat/transcript/turns/native-chat-live-turn-membership'
import {
  nativeChatFootThought,
  type NativeChatAwaitedPrompt
} from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-foot-status'
import type { NativeChatTranscriptSlotsInput } from './native-chat-transcript-input'

/** What the line under the transcript is told of the live turn. */
export type NativeChatTranscriptLine = {
  /** The row drawn under the transcript, if any. */
  tailRow: 'awaiting-input' | 'activity' | null
  thinking: boolean
  stopping?: boolean
  turnActivity?: NativeChatTurnActivity | null
  waitingFor?: string | null
  /** What a person is awaited for, which the line says instead. */
  awaited?: NativeChatAwaitedPrompt | null
}

const NO_ROWS: readonly NativeChatMessage[] = []

/** What the live turn is doing now, and the thought that line stands for, whose own row it replaces. */
export function useNativeChatTranscriptLiveLine(
  {
    tailRow,
    thinking,
    stopping = false,
    turnActivity,
    waitingFor,
    awaited = null
  }: NativeChatTranscriptLine,
  {
    messages,
    turnKeys,
    liveTurnKey,
    unresolvedRowIds,
    isWorking,
    lifecycleWorking
  }: Pick<
    NativeChatTranscriptSlotsInput,
    'messages' | 'turnKeys' | 'liveTurnKey' | 'unresolvedRowIds' | 'isWorking' | 'lifecycleWorking'
  >,
  /** `messages` as of their last save, row for row. */
  structureRows: readonly NativeChatMessage[]
): { liveLine: NativeChatLiveLine | null; footThoughtId: string | undefined } {
  const activityText = turnActivity?.text
  const retry = turnActivity?.retry ?? null
  const draws = tailRow === 'activity'
  const working = isWorking || lifecycleWorking
  // Which rows are in the live turn is structure: found once per save, not per streamed frame.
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
  // An id, so the thought's text streaming in rebuilds nothing.
  return {
    liveLine,
    footThoughtId: nativeChatFootThought({ line: liveLine, awaiting: awaited })?.message.id
  }
}
