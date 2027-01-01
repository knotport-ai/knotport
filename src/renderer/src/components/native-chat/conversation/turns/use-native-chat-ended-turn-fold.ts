import { useCallback, useEffectEvent, useLayoutEffect, useRef } from 'react'
import type { NativeChatStepDensity } from '../../../../../../shared/native-chat/settings/native-chat-appearance-settings'
import type { NativeChatRunToggled } from '../../tools/runs/native-chat-run-toggle-context'
import type { NativeChatHeldTurns } from './use-native-chat-held-turns'

/** Folds a turn's steps as it ends, before the end paints, for a reader at the latest messages. One
 *  reading further up keeps every row where it is, and one who shows every step keeps the ended turn
 *  open until another begins. A turn where they opened a run or a thought stays open until they close it.
 *  Returns the callback those report the reader's clicks to. */
export function useNativeChatEndedTurnFold(
  { runningTurnKeys, noteRunToggled, foldEndedTurns }: NativeChatHeldTurns,
  {
    density,
    turnKeyOfMessage,
    isFollowingEnd
  }: {
    density: NativeChatStepDensity
    turnKeyOfMessage: (messageId: string) => string | undefined
    isFollowingEnd: () => boolean
  }
): NativeChatRunToggled {
  const watched = useRef<readonly string[]>([])
  const foldEnded = useEffectEvent(() => {
    const began = runningTurnKeys.some((turnKey) => !watched.current.includes(turnKey))
    watched.current = runningTurnKeys
    if ((began || density === 'summary') && isFollowingEnd()) {
      foldEndedTurns()
    }
  })
  // A turn ending and a turn beginning are the two moments that fold; the reader's own moves are not.
  const running = runningTurnKeys.join('\n')
  useLayoutEffect(() => foldEnded(), [running])
  const turnOf = useRef(turnKeyOfMessage)
  useLayoutEffect(() => {
    turnOf.current = turnKeyOfMessage
  })
  return useCallback(
    (messageId, open, key = messageId) => {
      const turnKey = turnOf.current(messageId)
      if (turnKey !== undefined) {
        noteRunToggled(turnKey, key, open)
      }
    },
    [noteRunToggled]
  )
}
