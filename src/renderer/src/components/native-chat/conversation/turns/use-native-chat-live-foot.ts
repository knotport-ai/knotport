import { useMemo } from 'react'
import type { NativeChatLiveLine } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-live-line'
import { isNativeChatRowInLiveWorkingTurn } from '../../../../../../shared/native-chat/transcript/turns/native-chat-live-turn-membership'
import {
  nativeChatLiveSteps,
  NO_NATIVE_CHAT_LIVE_STEPS
} from '../../../../../../shared/native-chat/transcript/turns/native-chat-live-steps'
import type { NativeChatAwaitingInput } from '../../../../../../shared/native-chat/transcript/turns/native-chat-terminal-turn'
import type { NativeChatAwaitedPrompt } from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-foot-status'
import type { NativeChatTurnRows } from '../slots/use-native-chat-turn-membership'
import type { useNativeChatShownRows } from '../slots/use-native-chat-shown-rows'
import type { NativeChatLiveFoot } from './NativeChatTurnFoot'

const UNNAMED_PROMPT: NativeChatAwaitedPrompt = { kind: 'question', since: null }

/** What the foot line draws while a turn runs or waits on a person; null once neither is so. */
export function useNativeChatLiveFoot({
  shown,
  turnRows,
  working,
  line,
  awaitingInput,
  awaitedPrompt,
  turnStatus
}: {
  shown: ReturnType<typeof useNativeChatShownRows>
  turnRows: Pick<NativeChatTurnRows, 'liveTurnKey' | 'unresolvedRowIds'>
  working: boolean
  line: NativeChatLiveLine | null
  awaitingInput: NativeChatAwaitingInput | null
  awaitedPrompt: NativeChatAwaitedPrompt | null
  turnStatus: NativeChatLiveFoot['turnStatus']
}): NativeChatLiveFoot | null {
  const { turnKeys } = shown
  const { liveTurnKey, unresolvedRowIds } = turnRows
  // Saved rows hold while a reply streams, so the turn's steps are read once per step, not per frame.
  const rows = shown.structureMessages ?? shown.messages
  const steps = useMemo(
    () =>
      working
        ? nativeChatLiveSteps(rows, (index) =>
            isNativeChatRowInLiveWorkingTurn(
              turnKeys[index],
              liveTurnKey,
              working,
              unresolvedRowIds?.has(rows[index]!.id)
            )
          )
        : NO_NATIVE_CHAT_LIVE_STEPS,
    [liveTurnKey, rows, turnKeys, unresolvedRowIds, working]
  )
  const awaits = awaitingInput === 'unshown' || (working && awaitingInput !== null)
  if (line === null && !awaits) {
    return null
  }
  return {
    line,
    awaiting: awaits ? (awaitedPrompt ?? UNNAMED_PROMPT) : null,
    steps,
    turnStatus
  }
}
