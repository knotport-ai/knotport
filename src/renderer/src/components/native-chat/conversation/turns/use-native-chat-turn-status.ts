import { useLayoutEffect, useMemo, useState } from 'react'
import {
  NATIVE_CHAT_UNANCHORED_TURN_KEY,
  reduceNativeChatTurnTiming,
  selectNativeChatTurnStatuses,
  type NativeChatSettledTurns,
  type NativeChatTurnStatus,
  type NativeChatTurnTimingByTurn
} from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-status'

const OPENING_TURN_STATUS: NativeChatTurnStatus = {
  startedAt: null,
  thinking: false,
  workedSeconds: null,
  opening: true
}

export function useNativeChatTurnStatus({
  turnKeys,
  liveTurnKey,
  isWorking,
  opening = false,
  workingStartedAt,
  settledTurns,
  thinking = false
}: {
  /** Each row's turn, as `nativeChatTurnMembership` places it. */
  turnKeys: readonly (string | undefined)[]
  /** The live turn, whose bar carries the running clock (`nativeChatTurnMembership`). */
  liveTurnKey: string | undefined
  isWorking: boolean
  /** The live turn's message is on its way to the host. Its bar is drawn at once, stopped at zero, so
   *  the rows under it do not move when the host takes the message and the clock starts. */
  opening?: boolean
  workingStartedAt?: number | null
  /** Recorded durations (the host's journal or the transcript); they outrank what this client observed. */
  settledTurns?: NativeChatSettledTurns | null
  /** Whether the turn is reasoning right now, derived from its journal content. */
  thinking?: boolean
}): {
  active: NativeChatTurnStatus | null
  completedByTurn: Readonly<Record<string, NativeChatTurnStatus>>
} {
  const activeTurnKey = liveTurnKey ?? NATIVE_CHAT_UNANCHORED_TURN_KEY
  const [timingByTurn, setTimingByTurn] = useState<NativeChatTurnTimingByTurn>({})
  const validTurnKeys = useMemo(
    () => new Set(turnKeys.filter((turnKey) => turnKey !== undefined)),
    [turnKeys]
  )

  useLayoutEffect(() => {
    setTimingByTurn((current) =>
      reduceNativeChatTurnTiming(current, {
        activeTurnKey,
        validTurnKeys,
        isWorking,
        workingStartedAt,
        now: Date.now()
      })
    )
  }, [activeTurnKey, isWorking, validTurnKeys, workingStartedAt])

  // Stable identity keeps status-only renders from rebuilding transcript slots.
  return useMemo(() => {
    const statuses = selectNativeChatTurnStatuses(timingByTurn, {
      activeTurnKey,
      isWorking,
      workingStartedAt,
      thinking,
      settledByTurn: settledTurns ?? undefined
    })
    return opening ? { ...statuses, active: OPENING_TURN_STATUS } : statuses
  }, [timingByTurn, activeTurnKey, isWorking, opening, workingStartedAt, thinking, settledTurns])
}
